// Cell-centred Cartesian air grid. x right, y down the image, z away from camera.
const Volume=(()=>{
  const W=40,H=26,D=40,S=W*H,N=S*D,last=192,sweeps=320;
  const offsets=[-1,1,-W,W,-S,S];
  function domain(mesh,near){
    const h=near*.06,depth=new Float32Array(S).fill(D);
    // Orthographic z-buffer. Fill from first triangle hit to back wall.
    if(mesh){
      const pts=mesh.points.map(([x,y,z])=>[x/h+(W-1)/2,y/h+(H-1)/2,(z-.6*near)/h]);
      for(const face of mesh.faces){
        const [[x,y,z],[bx,by,bz],[cx,cy,cz]]=face.map(i=>pts[i]);
        const det=(bx-x)*(cy-y)-(cx-x)*(by-y);
        if(Math.abs(det)<1e-10)continue;
        const xmin=Math.max(0,Math.ceil(Math.min(x,bx,cx))),xmax=Math.min(W-1,Math.max(x,bx,cx));
        const ymin=Math.max(0,Math.ceil(Math.min(y,by,cy))),ymax=Math.min(H-1,Math.max(y,by,cy));
        for(let v=ymin;v<=ymax;v++)for(let u=xmin;u<=xmax;u++){
          const b=((u-x)*(cy-y)-(v-y)*(cx-x))/det;
          const c=((v-y)*(bx-x)-(u-x)*(by-y))/det;
          if(b>=-1e-6&&c>=-1e-6&&b+c<=1.000001)
            depth[v*W+u]=Math.min(depth[v*W+u],z+b*(bz-z)+c*(cz-z));
        }
      }
    }
    const mask=new Float32Array(N);
    let count=0;
    for(let i=0;i<N;i++){
      const x=i%W,y=Math.floor(i/W)%H,z=Math.floor(i/S);
      if(z+.5>=depth[i%S])continue;
      count++;
      const inside=[x>0,x<W-1,y>0,y<H-1,z>0,z<D-1];
      for(let j=0;j<6;j++){
        const k=i+offsets[j];
        if(inside[j]&&Math.floor(k/S)+.5<depth[k%S])mask[i]+=1<<j;
      }
    }
    return {mask,h,count,depth};
  }
  // Omit solid neighbors for zero normal flux. Each red/black half-sweep
  // reads only the opposite color. Pulse frames occupy disjoint ranges.
  const shader=`
  const N=${N}u;
  fn laplacian(i:u32,m:u32)->f32{
    var v=0.;
    let t=result[i];
    if((m&1u)!=0u){v+=result[i-1u]-t;}
    if((m&2u)!=0u){v+=result[i+1u]-t;}
    if((m&4u)!=0u){v+=result[i-${W}u]-t;}
    if((m&8u)!=0u){v+=result[i+${W}u]-t;}
    if((m&16u)!=0u){v+=result[i-${S}u]-t;}
    if((m&32u)!=0u){v+=result[i+${S}u]-t;}
    return v;
  }
  @compute @workgroup_size(64)
  fn flow(@builtin(global_invocation_id) g:vec3u){
    let i=g.x;
    if(i>=N){return;}
    let x=i%${W}u;
    let parity=(x+i/${W}u%${H}u+i/${S}u)%2u;
    let m=u32(response[i]);
    if(m==0u||x==0u||x==${W-1}u||parity!=p.step%2u){return;}
    result[i]+=1.86*laplacian(i,m)/f32(countOneBits(m));
  }
  @compute @workgroup_size(64)
  fn pulse(@builtin(global_invocation_id) g:vec3u){
    if(g.x>=N){return;}
    let m=u32(response[g.x]);
    if(m==0u){return;}
    let i=p.step*N+g.x;
    let lap=laplacian(i,m);
    if(p.step==0u){result[i+N]=result[i]+.125*lap;}
    else{result[i+N]=2.*result[i]-result[i-N]+.25*lap;}
  }`;
  function job(grid,source=null){
    const sound=source!==null;
    const {mask}=grid,initial=new Float32Array(N);
    const steps=sound?last:2*sweeps,name=sound?'pulse':'flow';
    const size=sound?N*(last+1):N;
    for(let i=0;i<N;i++)if(mask[i]){
      const x=i%W,y=Math.floor(i/W)%H,z=Math.floor(i/S);
      initial[i]=sound?Math.exp(-((x-source[0])**2+(y-source[1])**2+(z-source[2])**2)/12.5):x-(W-1)/2;
    }
    async function cpu(current=()=>true){
      const a=new Float32Array(size);
      a.set(initial);
      const degree=Array.from({length:64},(_,m)=>m.toString(2).split('1').length-1);
      let then=performance.now();
      for(let step=0;step<steps;step++){
        if(!current())return null;
        for(let z=0;z<D;z++)for(let y=0;y<H;y++){
          const start=sound?0:1+((1+y+z+step)&1);
          for(let x=start;x<(sound?W:W-1);x+=sound?1:2){
            const k=x+W*y+S*z,m=mask[k];
            if(!m)continue;
            const i=sound?k+step*N:k;
            const sum=((m&1)?a[i-1]:0)+((m&2)?a[i+1]:0)+
              ((m&4)?a[i-W]:0)+((m&8)?a[i+W]:0)+
              ((m&16)?a[i-S]:0)+((m&32)?a[i+S]:0);
            if(sound){
              const lap=sum-degree[m]*a[i];
              a[i+N]=step?2*a[i]-a[i-N]+.25*lap:a[i]+.125*lap;
            }else a[i]+=1.86*(sum/degree[m]-a[i]);
          }
        }
        if(step%8===7&&performance.now()-then>14){
          await new Promise(resolve=>setTimeout(resolve,0));then=performance.now();
        }
      }
      return a;
    }
    return {initial,mask,steps,size,name,shader,cpu,passes:[[name,Math.ceil(N/64),1,steps]]};
  }
  function velocity({mask},potential){
    const vectors=new Float32Array(N*3);
    let peak=0,residual=0,inlet=0,outlet=0;
    for(let i=0;i<N;i++)if(mask[i]){
      let divergence=0,squared=0;
      for(let a=0;a<3;a++){
        const stride=offsets[2*a+1];
        let minus=mask[i]&(1<<(2*a))?potential[i]-potential[i-stride]:0;
        let plus=mask[i]&(2<<(2*a))?potential[i+stride]-potential[i]:0;
        if(!a&&i%W===0){inlet+=plus;minus=plus}
        if(!a&&i%W===W-1){outlet+=minus;plus=minus}
        divergence+=plus-minus;
        const v=(plus+minus)*.5;
        vectors[3*i+a]=v;squared+=v*v;
      }
      peak=Math.max(peak,Math.sqrt(squared));residual=Math.max(residual,Math.abs(divergence));
    }
    return {vectors,peak,residual,inlet,outlet};
  }
  return {W,H,D,S,N,last,domain,job,velocity,dt:g=>.5*g.h/343};
})();
if(typeof module!=='undefined')module.exports=Volume;
