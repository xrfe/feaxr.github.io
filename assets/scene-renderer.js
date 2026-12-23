// Perspective-correct software rasterization keeps the 3D view available
// even when the browser has disabled GPU acceleration. Coordinates are
// camera metres (+x right, +y down, +z away), shared with the solver.
function sceneRenderer(canvas,ctx,photo){
  const {width:W,height:H}=canvas, count=W*H;
  let image,pixels,owner,depth,surface,layer,coords;
  const tex=photo.getContext('2d',{willReadFrequently:true});
  const lookup=colors.map(c=>c.match(/\d+/g).map(Number));
  let camera,texture,scene,view,previous,projected,nLayer,plane,particles;
  function projection(yaw,pitch,zoom,near){
    const a=yaw*Math.PI/180,b=pitch*Math.PI/180;
    const c=Math.cos(a),s=Math.sin(a),u=Math.cos(b),v=Math.sin(b);
    // At zero yaw and pitch the eye is at the original pinhole. Pull back
    // during orbit, keeping both the mesh and the air grid in front.
    const orbit=Math.min(1,Math.hypot(yaw,pitch)/42);
    const bounds=Math.max(2.78,...scene.points.map(([x,y,z])=>Math.hypot(x,y,z-1.83*near)/near+.25));
    const distanceScale=1.83+orbit*(bounds-1.83);
    const f=zoom*650*Math.min(1,scene.aspect/1.5);
    return (x,y,z)=>{
      const dz=z-1.83*near;
      const side=c*x+s*dz,forward=c*dz-s*x;
      const distance=distanceScale*near+v*y+u*forward;
      return [W*.5+f*side/distance,H*.5+f*(u*y-v*forward)/distance,1/distance];
    };
  }
  // Barycentric weights are divided by view-space depth before interpolation.
  function raster(a,b,c,write){
    const minX=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0])));
    const maxX=Math.min(W-1,Math.max(a[0],b[0],c[0]));
    const minY=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1])));
    const maxY=Math.min(H-1,Math.max(a[1],b[1],c[1]));
    const bx=b[0]-a[0],by=b[1]-a[1],cx=c[0]-a[0],cy=c[1]-a[1];
    const det=bx*cy-by*cx;
    if(Math.abs(det)<1e-8)return;
    for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++){
      const j=((x-a[0])*cy-(y-a[1])*cx)/det;
      const k=((y-a[1])*bx-(x-a[0])*by)/det;
      if(j< -1e-7||k< -1e-7||j+k>1.0000001)continue;
      const i=1-j-k,d=i*a[2]+j*b[2]+k*c[2],p=x+y*W;
      if(d<depth[p])continue;
      write(p,d,i*a[2]/d,j*b[2]/d,k*c[2]/d);
    }
  }
  function prepare(mesh,solution,mode,pose){
    if(!image){
      image=ctx.createImageData(W,H);pixels=image.data;
      owner=new Int32Array(count);depth=new Float32Array(count);
      surface=new Uint8ClampedArray(pixels.length);
      layer=new Int32Array(count);coords=new Int32Array(count);
    }
    const {yaw,pitch,zoom,near,alpha}=pose;
    const settings=[yaw,pitch,zoom,near,mode>=4?4:mode,mode<4?alpha:0].join('/');
    if(mesh===scene&&view===settings&&previous===solution)return;
    if(!texture)texture=tex.getImageData(0,0,photo.width,photo.height).data;
    scene=mesh;view=settings;previous=solution;plane=null;particles=null;
    camera=projection(yaw,pitch,zoom,near);
    projected=mesh.points.map(v=>camera(v[0],v[1],v[2]));
    depth.fill(0);owner.fill(-1);surface.fill(0);
    const range=Math.max(...solution.temperature)-20||1;
    const fields=mesh.points.map((v,i)=>mode===3?(solution.temperature[i]-20)/range:v[5]);
    for(const [i,j,k] of mesh.faces){
      const a=mesh.points[i],b=mesh.points[j],c=mesh.points[k];
      raster(projected[i],projected[j],projected[k],(p,d,l,m,n)=>{
        depth[p]=d;
        owner[p]=l>m&&l>n?i:m>n?j:k;
        const u=Math.round((a[3]*l+b[3]*m+c[3]*n)*(photo.width-1));
        const v=Math.round((a[4]*l+b[4]*m+c[4]*n)*(photo.height-1));
        const t=4*(u+v*photo.width),q=4*p;
        const value=Math.min(1,Math.max(0,fields[i]*l+fields[j]*m+fields[k]*n));
        let tint=lookup[Math.round(value*255)],opacity=mode>=4?0:alpha;
        if(mode===2){
          const edge=Math.min(l,m,n)<.047;
          tint=edge?[193,253,65]:[6,38,51];
          opacity=edge?.9:.54;
        }
        if(mode===3&&value>.04&&Math.abs(value*10-Math.round(value*10))<.028)tint=[255,255,240];
        for(let r=0;r<3;r++)surface[q+r]=texture[t+r]*(1-opacity)+tint[r]*opacity;
        surface[q+3]=255;
      });
    }
  }
  function pin(pos,label,tint){
    const [x,y,d]=pos;
    if(x<0||x>=W||y<0||y>=H||d+.0001<depth[Math.floor(y)*W+Math.floor(x)])return;
    ctx.save();ctx.translate(x,y);
    ctx.strokeStyle=tint;ctx.lineWidth=2;ctx.fillStyle='#041014d9';
    ctx.beginPath();ctx.arc(0,0,9,0,Math.PI*2);ctx.fill();ctx.stroke();
    ctx.font='bold 16px Consolas,monospace';
    const width=ctx.measureText(label).width+18;
    const side=x+37+width>W?-1:1,up=y<48?1:-1;
    const left=side===1?37:-37-width;
    ctx.beginPath();ctx.moveTo(side*6,up*6);ctx.lineTo(side*23,up*29);ctx.lineTo(side*40,up*29);ctx.stroke();
    ctx.fillRect(left,up*29-15,width,30);
    ctx.fillStyle=tint;ctx.fillText(label,left+9,up*29+6);ctx.restore();
  }
  function render(mode,source,solution,alpha){
    ctx.clearRect(0,0,W,H);
    image.data.set(surface);ctx.putImageData(image,0,0);
    if(mode===3&&alpha)pin(projected[source],solution.temperature[source].toFixed(1)+' °C','#ffffff');
  }
  function projectCell(grid,x,y,z){
    return camera((x-19.5)*grid.h,(y-12.5)*grid.h,(z+10.5)*grid.h);
  }
  // Reproject the section texture only when the camera or plane moves.
  // Pixel addresses also provide the inverse map for selecting a voxel.
  function mapSlice(grid,row){
    if(plane===row)return;
    plane=row;coords.fill(-1);nLayer=0;
    const {W:n,D:m}=Volume;
    const corners=[[-.5,m-.5],[n-.5,m-.5],[n-.5,-.5],[-.5,-.5]]
      .map(([x,z])=>projectCell(grid,x,row,z));
    for(const odd of [false,true]){
      raster(corners[0],corners[odd?2:1],corners[odd?3:2],(p,d,a,b,c)=>{
        if(coords[p]>=0)return;
        const u=Math.min(519,Math.max(0,Math.floor(520*(odd?b:1-a))));
        const v=Math.min(519,Math.max(0,Math.floor(520*(odd?1-a:c))));
        const x=Math.floor(u/13),z=39-Math.floor(v/13);
        if(!grid.mask[x+row*n+z*Volume.S])return;
        coords[p]=u+v*520;layer[nLayer++]=p;
      });
    }
  }
  function visible([x,y,d]){
    return x>=0&&y>=0&&x<W&&y<H&&d>=depth[(y|0)*W+(x|0)];
  }
  function volumeMarks(grid,values,sound,t,alpha){
    const {W:n,H:h,D:m,S,N}=Volume;
    if(!particles||particles.data!==values){
      particles={data:values,paths:[],dots:[]};
      if(sound){
        for(let z=0;z<m;z+=2)for(let y=0;y<h;y+=2)for(let x=0;x<n;x+=2){
          const i=z*S+y*n+x;
          if(!grid.mask[i])continue;
          const pos=projectCell(grid,x,y,z);
          if(visible(pos))particles.dots.push([i,pos[0],pos[1]]);
        }
      }else{
        // Steady streamline integration through the full velocity volume.
        // Nearest-cell sampling and dimensionless steps are for visualization.
        for(let y0=1;y0<h;y0+=3)for(let z0=1;z0<m;z0+=3){
          const path=[];
          let x=0,y=y0,z=z0;
          for(let j=0;j<260;j++){
            const a=Math.round(x),b=Math.round(y),c=Math.round(z);
            if(a<0||b<0||c<0||a>=n||b>=h||c>=m)break;
            const i=a+b*n+c*S;
            if(!grid.mask[i])break;
            const p=projectCell(grid,x,y,z);
            path.push(visible(p)?p:null);
            x+=values[i*3]*.17;y+=values[i*3+1]*.17;z+=values[i*3+2]*.17;
          }
          if(path.length>10)particles.paths.push(path);
        }
      }
    }
    ctx.save();
    ctx.globalCompositeOperation='lighter';
    if(sound){
      for(const [i,x,y] of particles.dots){
        const v=values[t*N+i],level=Math.abs(v);
        if(level<.012)continue;
        ctx.globalAlpha=alpha*Math.min(.85,level*5);
        ctx.fillStyle=v>0?'#ff792f':'#17dfff';
        const r=1+Math.min(2,level*10);
        ctx.fillRect(x-r,y-r,2*r,2*r);
      }
    }else{
      ctx.lineCap='round';
      particles.paths.forEach((path,j)=>{
        const end=Math.floor((t+j*67)%(path.length+23));
        for(let a=Math.max(end-22,1);a<=Math.min(path.length-1,end);a++){
          const from=path[a-1],to=path[a];
          if(!from||!to)continue;
          const strength=1-(end-a)/23;
          ctx.globalAlpha=alpha*strength;
          ctx.strokeStyle=strength>.88?'#deff90':'#45e4ff';
          ctx.lineWidth=1+strength*1.5;
          ctx.beginPath();ctx.moveTo(from[0],from[1]);ctx.lineTo(to[0],to[1]);ctx.stroke();
        }
      });
    }
    ctx.restore();
  }
  function overlay(grid,row,section,alpha,sound,source,probe,reading,values,t){
    mapSlice(grid,row);
    pixels.set(surface);
    if(alpha){
      const src=section.getImageData(18,24,520,520).data;
      for(let i=0;i<nLayer;i++){
        const p=layer[i],q=4*p,t=4*coords[p];
        const edge=coords[p]%520<2||coords[p]%520>=518||coords[p]<1040||coords[p]>=518*520;
        const opacity=alpha*(sound?Math.min(1,.22+Math.abs(src[t]-src[t+2])/150):1);
        for(let k=0;k<3;k++)pixels[q+k]=surface[q+k]*(1-opacity)+(edge?244:src[t+k])*opacity;
        if(!surface[q+3]){
          for(let k=0;k<3;k++)pixels[q+k]=edge?244:src[t+k];
          pixels[q+3]=255*opacity;
        }
      }
    }
    ctx.putImageData(image,0,0);
    if(values&&alpha)volumeMarks(grid,values,sound,t,alpha);
    if(sound&&alpha){
      pin(projectCell(grid,...source),'S','#ffa355');
      pin(projectCell(grid,...probe),'R '+reading+' Pa','#5deeff');
    }
  }
  return {
    prepare,render,overlay,
    clearField(){plane=particles=null},
    invalidate(){
      image=pixels=owner=depth=surface=layer=coords=null;
      camera=texture=scene=view=previous=projected=plane=particles=null;
    },
    pick:(x,y)=>owner[Math.floor(y)*W+Math.floor(x)],
    sectionPoint(x,y){
      const i=coords[Math.floor(y)*W+Math.floor(x)];
      return plane==null||i<0?null:[18+i%520,24+Math.floor(i/520)];
    }
  };
}

