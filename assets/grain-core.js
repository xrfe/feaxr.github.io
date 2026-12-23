// Synthetic 3D microscopy. Units are micrometres, MHz and microseconds.
function grainPhysics(){
  const n=128, slab=n*n, size=slab*n, pitch=6, radius=46, height=80;
  const flip=new Uint8Array(n),cos=new Float64Array(n),sin=cos.slice();
  for(let i=0;i<n;i++){
    let j=i;
    for(let b=n;b>1;b>>=1){flip[i]=flip[i]*2+(j&1);j>>=1}
    cos[i]=Math.cos(i*2*Math.PI/n);
    sin[i]=Math.sin(i*2*Math.PI/n);
  }
  // Separable radix-2 complex FFT on a periodic, zero-padded grid.
  function fft(re,im,inverse=false){
    for(const stride of [1,n,slab]){
      for(let group=0;group<size;group+=stride*n)for(let lane=0;lane<stride;lane++){
        const base=group+lane;
        for(let i=0;i<n;i++)if(i<flip[i]){
          const a=base+i*stride,b=base+flip[i]*stride;
          let t=re[a];re[a]=re[b];re[b]=t;
          t=im[a];im[a]=im[b];im[b]=t;
        }
        for(let width=2;width<=n;width*=2)for(let i=0;i<n;i+=width){
          for(let j=0;j<width/2;j++){
            const a=base+(i+j)*stride,b=a+width/2*stride,k=j*n/width;
            const u=cos[k],v=inverse?sin[k]:-sin[k];
            const r=re[b]*u-im[b]*v,s=re[b]*v+im[b]*u;
            re[b]=re[a]-r;im[b]=im[a]-s;re[a]+=r;im[a]+=s;
          }
        }
      }
    }
    if(inverse)for(let i=0;i<size;i++){re[i]/=size;im[i]/=size}
  }
  // Precompute the frequency required to sample each spatial Fourier bin.
  const freq=new Float32Array(size);
  const bins=Array.from({length:n},(_,i)=>Math.min(i,n-i)**2);
  for(let i=0;i<size;i++)freq[i]=5900*Math.sqrt(bins[i%n]+bins[(i>>7)%n]+bins[i>>14])/(2*n*pitch);

  function specimen(seed){
    function random(){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      return seed/4294967296;
    }
    const points=[];
    while(points.length<1160){
      const x=radius*(random()*2-1),y=radius*(random()*2-1),z=height*(random()-.5);
      if(x*x+y*y>radius*radius)continue;
      points.push([x,y,z,2*random()-1]);
    }
    // Bin seeds by an upper bound on nearest-site distance from each tile.
    // For any point in the tile, sites farther than nearest + two tile
    // radii cannot own the point (triangle inequality).
    const buckets=new Map();
    function nearby(x,y,z){
      const bx=Math.floor(x/8),by=Math.floor(y/8),bz=Math.floor(z/8);
      const key=bx+32*by+1024*bz;
      if(!buckets.has(key)){
        const dist=points.map(p=>(bx*8+4-p[0])**2+(by*8+4-p[1])**2+(bz*8+4-p[2])**2);
        const max=(Math.sqrt(Math.min(...dist))+8*Math.sqrt(3))**2;
        buckets.set(key,points.filter((_,i)=>dist[i]<=max));
      }
      return buckets.get(key);
    }
    const input=new Float32Array(size),support=[];
    for(let i=0;i<size;i++){
      const x=i%n-63.5,y=(i>>7)%n-63.5,z=(i>>14)-63.5;
      if(x*x+y*y>radius*radius||Math.abs(z)>height/2)continue;
      let min=Infinity;
      const candidates=nearby(x,y,z);
      for(let j=0;j<candidates.length;j++){
        const p=candidates[j],d=(x-p[0])**2+(y-p[1])**2+(z-p[2])**2;
        if(d<min){min=d;input[i]=p[3]}
      }
      support.push(i);
    }
    const real=input.slice(),imag=new Float32Array(size);
    fft(real,imag);
    return {input,real,imag,support:Uint32Array.from(support),points};
  }

  function reconstruct(sample,limit){
    // Ideal monostatic Born data after dividing out known source and k² gain.
    // Complex samples are necessary; power alone cannot preserve locations.
    const real=new Float32Array(size),imag=new Float32Array(size);
    for(let i=0;i<size;i++){
      const f=freq[i];
      if(f<2||f>limit)continue;
      const weight=f<=.85*limit?1:.5+.5*Math.cos(Math.PI*(f/limit-.85)/.15);
      real[i]=sample.real[i]*weight;imag[i]=sample.imag[i]*weight;
    }
    fft(real,imag,true);
    const gradient=new Float32Array(size);
    let sumX=0,sumY=0,sumXX=0,sumYY=0,sumXY=0,peak=0;
    for(const i of sample.support){
      const x=sample.input[i],y=real[i];
      sumX+=x;sumY+=y;sumXX+=x*x;sumYY+=y*y;sumXY+=x*y;
      const g=Math.hypot(real[i+1]-real[i-1],real[i+n]-real[i-n],real[i+slab]-real[i-slab])/(2*pitch);
      gradient[i]=g;peak=Math.max(peak,g);
    }
    const m=sample.support.length;
    const correlation=(sumXY-sumX*sumY/m)/Math.sqrt((sumXX-sumX**2/m)*(sumYY-sumY**2/m));
    return {real,gradient,correlation,peak};
  }
  return {fft,specimen,reconstruct,n,size,pitch,radius,height};
}
if(typeof module!=='undefined')module.exports=grainPhysics();

function scanWorker(){
  const model=grainPhysics();
  let sample,seed;
  self.onmessage=({data})=>{
    let input;
    if(!sample||seed!==data.seed){
      seed=data.seed;
      sample=model.specimen(seed);
      input=sample.input.slice();
    }
    const solution=model.reconstruct(sample,data.limit);
    const transfers=[solution.real.buffer,solution.gradient.buffer];
    if(input)transfers.push(input.buffer);
    self.postMessage({input,solution,limit:data.limit},transfers);
  };
}
if(typeof document!=='undefined')(()=>{
  const panel=document.querySelector('#core'),find=q=>panel.querySelector(q);
  const canvas=find('canvas'),ctx=canvas.getContext('2d');
  const R=46,H=80,pitch=6;
  const band=find('.band'),cut=find('.cut'),gap=find('.gap'),zoom=find('.magnify'),spin=find('.spin');
  const modes=['contrast','input','gradient','volume'].map(field=>find('[data-field="'+field+'"]'));
  const palettes=[
    [[4,13,38],[7,48,104],[6,144,170],[96,213,211],[165,189,213],[121,102,153],[190,86,58],[250,168,97],[255,230,185]],
    [[5,14,34],[15,30,71],[31,48,113],[78,69,170],[70,144,239],[30,212,241],[132,249,255],[230,255,255]]
  ].map(stops=>Array.from({length:1024},(_,i)=>{
    const t=i/1024*(stops.length-1),lo=t|0;
    return stops[lo].map((v,j)=>v+(stops[lo+1][j]-v)*(t-lo));
  }));
  let opacityMap;
  let seed=38431,mode=3,sample,solution,angle=.7,tilt=.54;
  let spinning=!matchMedia('(prefers-reduced-motion: reduce)').matches,visible=false,drag=null,frame,last=0;
  const small=document.createElement('canvas'),off=small.getContext('2d');
  const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
  let worker,computing=false,queued=false,limit,active=false,warmup,raster;
  const readout=find('.readout');
  function update(){
    if(!active)return;
    clearTimeout(warmup);
    labels();
    if(computing){queued=true;return}
    computing=true;
    if(!solution){
      readout.textContent='Building volume…';
      ctx.clearRect(0,0,1080,820);
      ctx.fillStyle='#a4e6ff';ctx.font='28px Consolas, monospace';
      ctx.fillText('Simulating scattering…',54,410);
    }
    readout.setAttribute('aria-busy','true');
    if(!worker){
      const url=URL.createObjectURL(new Blob([grainPhysics.toString(),'\n(',scanWorker.toString(),')()'],{type:'text/javascript'}));
      worker=new Worker(url);URL.revokeObjectURL(url);
      worker.onerror=()=>{
        readout.textContent='Calculation unavailable. Reset to retry.';
        readout.setAttribute('aria-busy','false');
        worker.terminate();worker=null;computing=queued=false;
      };
      worker.onmessage=({data})=>{
        computing=false;
        if(data.input)sample={input:data.input};
        opacityMap=null;solution=data.solution;limit=data.limit;
        readout.innerHTML='<span>Correlation<strong>'+solution.correlation.toFixed(3)+'</strong></span><span>Cutoff period<strong>'+(2950/limit).toFixed(1)+' µm</strong></span>';
        readout.setAttribute('aria-busy','false');
        legend();render();startSpin();
        if(queued){queued=false;update()}
      };
    }
    worker.postMessage({seed,limit:+band.value});
  }
  function legend(){
    const signed=mode<2;
    find('.key').classList.toggle('grad',!signed);
    find('.key').innerHTML=signed?'−1 <i></i> +1 · Contrast':'0 <i></i> '+solution.peak.toFixed(3)+' µm⁻¹';
    find('.core-note').textContent=[
      'The colors show reconstructed acoustic contrast. Lower the upper frequency to see which details disappear. Values outside ±1 saturate.',
      'The input is a synthetic crystal mosaic. Compare it with Reconstruction at the same angle to see which grains the scan can distinguish.',
      'Bright areas mark steep changes in reconstructed contrast. Adjacent grains with similar contrast may appear as a single region.',
      'This translucent view combines gradients along each viewing ray. Rotate the core to inspect internal features, or reduce the retained height to reveal deeper layers.'
    ][mode];
    if(mode===3)find('.key').innerHTML='Faint <i></i> Strong · Edge response';
    modes.forEach((b,i)=>b.setAttribute('aria-pressed',mode===i));
  }
  function labels(){
    for(const [control,unit] of [[band,' MHz'],[gap,'%'],[cut,'%'],[zoom,'%']])
      showValue(control,control.value+unit);
    spin.textContent=spinning?'Pause':'Rotate';
  }
  // Orthographic ray / cylinder intersection. The same object coordinates
  // sample all three fields, including the exposed section faces.
  function render(){
    if(!active)return;
    if(!solution){labels();return}
    const moving=spinning||drag;
    const viewWidth=moving?(mode===3?540:864):1080,viewHeight=moving?(mode===3?410:656):820;
    // Overscan to fill the corners of the tilted view when zoomed in.
    const width=zoom.value>100?Math.ceil(viewWidth*1.2):viewWidth;
    const height=zoom.value>100?Math.ceil(viewHeight*1.38):viewHeight;
    if(!raster||small.width!==width){
      small.width=width;small.height=height;
      raster=off.createImageData(width,height);
    }else raster.data.fill(0);
    const data=raster,rgb=data.data;
    const ca=Math.cos(angle),sa=Math.sin(angle),ct=Math.cos(tilt),st=Math.sin(tilt);
    const spacing=gap.value*.285,retained=H*cut.value/100;
    const slabs=Math.ceil(retained/(H/3)-1e-8);
    const scale=viewHeight*.87/Math.max(2*R,ct*(H+2*spacing)+st*2*R)*zoom.value/100;
    const offset=(retained+(slabs-1)*spacing)/2;
    const field=mode===0?solution.real:mode===1?sample.input:solution.gradient;
    const palette=palettes[mode===2?1:0];
    const gain=mode===2?1/solution.peak:.5;
    if(mode===3&&!opacityMap){
      opacityMap=new Float32Array(solution.gradient.length);
      for(let j=0;j<opacityMap.length;j++){
        const g=solution.gradient[j]/solution.peak;
        opacityMap[j]=Math.min(.85,Math.max(0,g-.22)**2*.98);
      }
    }
    const left=Math.max(0,Math.ceil(width/2-scale*R)),right=Math.min(width-1,width-left);
    for(let sx=left;sx<=right;sx++){
      const x=(sx-width/2)/scale,front=Math.sqrt(Math.max(0,R*R-x*x));
      const normal=x/R;
      const shine=Math.exp(-((normal+.52)**2)*41)*.55+Math.exp(-((normal-.63)**2)*90)*.62;
      const rim=Math.abs(normal)**9;
      const sideLight=.58+.25*(front/R)-.14*normal+shine+.6*rim;
      for(let part=0;part<slabs;part++){
        const low=part*H/3,high=Math.min(retained,(part+1)*H/3);
        const top=height/2-(high+part*spacing-offset)*ct*scale;
        const split=top+front*st*scale,first=top-front*st*scale,bottom=split+(high-low)*ct*scale;
        for(let sy=Math.max(0,Math.ceil(first));sy<=Math.min(height-1,bottom);sy++){
          const cap=sy<=split;
          const y=cap?(sy-top)/(scale*st):front;
          if(mode===3){
            // Front-to-back integration through each slab. Accumulate premultiplied
            // emission and compose nearer slabs over the previously drawn ones.
            const z=high-((sy-top)/scale-y*st)/ct;
            const length=Math.min((y+front)/ct,(z-low)/st);
            let vx=64+x*ca-y*sa,vy=64+x*sa+y*ca,vz=24+z;
            let tr=1,glow=0;
            for(let t=0;t<length&&tr>.012;t+=.8){
              const a=opacityMap[(vx|0)+128*(vy|0)+16384*(vz|0)];
              glow+=tr*a*(.5+1.6*a)*(1-.58*t/98);
              tr*=1-a;
              vx+=.8*sa*ct;vy-=.8*ca*ct;vz-=.8*st;
            }
            const q=4*(sx+width*sy);
            const lip=Math.min(Math.abs(sy-split),bottom-sy,sy-first);
            const edge=lip<1?95:0;
            rgb[q]=rgb[q]*tr+14+Math.max(0,glow-.47)*420+edge;
            rgb[q+1]=rgb[q+1]*tr+15+glow*glow*285+edge;
            rgb[q+2]=rgb[q+2]*tr+35+glow*370+edge;
            rgb[q+3]=255;
            continue;
          }
          // Sample just inside the known mask to avoid a ring of zero padding.
          const k=45.25/R;
          const X=63.5+(x*ca-y*sa)*k,Y=63.5+(x*sa+y*ca)*k;
          const Z=clamp(23.5+high-(cap?0:(sy-split)/(ct*scale)),24,103);
          const p=(X|0)+128*(Y|0)+16384*(Z|0);
          const u=X%1,v=Y%1,w=Z%1;
          const a=field[p],b=field[p+1],c=field[p+128],d=field[p+129];
          const e=field[p+16384],f=field[p+16385],g=field[p+16512],h=field[p+16513];
          const ab=a+(b-a)*u,cd=c+(d-c)*u,ef=e+(f-e)*u,gh=g+(h-g)*u;
          const lo=ab+(cd-ab)*v,hi=ef+(gh-ef)*v;
          const val=lo+(hi-lo)*w;
          const dx=((b-a)*(1-v)+(d-c)*v)*(1-w)+((f-e)*(1-v)+(h-g)*v)*w;
          const dy=(cd-ab)*(1-w)+(gh-ef)*w;
          const dz=hi-lo;
          const slope=ca*dx+sa*dy;
          const contrast=mode===2?val*gain:.5+val*gain;
          const shade=palette[clamp(Math.round(contrast*1023),0,1023)];
          const slopeLight=mode===2?0:clamp(-.48*slope+.22*dz,-.4,.45);
          const boundary=Math.min(1,(dx*dx+dy*dy+dz*dz)*.73);
          const light=(cap?1.05-.16*y/R:sideLight)+slopeLight-(mode===2?0:.25*boundary);
          const lip=Math.min(Math.abs(sy-split),bottom-sy,sy-first);
          const spec=lip<1.3?82:(cap?2:shine*26+rim*48);
          const q=(sy*width+sx)*4;
          rgb[q]=shade[0]*light+spec;
          rgb[q+1]=shade[1]*light+spec;
          rgb[q+2]=shade[2]*light+spec*1.25;
          rgb[q+3]=255;
        }
      }
    }
    off.putImageData(data,0,0);
    ctx.clearRect(0,0,1080,820);
    ctx.save();
    ctx.translate(540,410);
    ctx.rotate(-.33);
    const factor=1080/viewWidth;
    ctx.drawImage(small,-width*factor/2,-height*factor/2,width*factor,height*factor);
    ctx.restore();
    const fontSize=clamp(Math.round(11700/canvas.clientWidth),21,43);
    ctx.save();
    ctx.shadowColor='#020712';ctx.shadowBlur=5;
    ctx.fillStyle='#bbd1e4';ctx.font=fontSize+'px Consolas,monospace';
    ctx.fillText(mode===0?'FFT  /  128³':mode===1?'INPUT  /  3D':mode===3?'VOLUME  /  3D':'∇  /  3D',28,23+fontSize);
    ctx.textAlign='right';
    ctx.fillText('Ø 552 µm',1052,23+fontSize);
    ctx.textAlign='left';
    const bar=(zoom.value>145?50:100);
    ctx.fillStyle='white';ctx.fillRect(28,784,scale*factor*bar/pitch,fontSize/7);
    ctx.fillText(bar+' µm',28,770);
    ctx.textAlign='right';ctx.fillStyle='#60e2fb';
    ctx.fillText(mode===1?'VORONOI':'2 – '+limit+' MHz',1052,784);
    ctx.restore();
  }
  function loop(t){
    if(!spinning||!visible||!panel.open)return;
    if(t-last>=45){
      angle+=Math.min(t-last,80)*.00021;
      last=t;render();
    }
    frame=requestAnimationFrame(loop);
  }
  function startSpin(){
    cancelAnimationFrame(frame);
    if(solution&&visible&&spinning)frame=requestAnimationFrame(loop);
  }
  function schedule(){
    labels();startSpin();
    if(active&&solution&&!spinning)render();
  }
  labels();
  spin.onclick=()=>{spinning=!spinning;schedule()};
  observeDemo(panel,(on,moving)=>{
    visible=moving;
    if(on===active){startSpin();return}
    active=on;
    if(on){
      // Skip expensive reconstruction when just scrolling past the open panel.
      warmup=setTimeout(update,160);
      return;
    }
    cancelAnimationFrame(frame);cancelAnimationFrame(pending);clearTimeout(warmup);
    if(worker){
      worker.onmessage=worker.onerror=null;
      worker.terminate();worker=null;
    }
    computing=queued=false;
    drag=sample=solution=opacityMap=raster=null;
    small.width=small.height=0;
    releaseCanvas(canvas);
    readout.setAttribute('aria-busy','false');
    readout.textContent='Ready';
  });
  new ResizeObserver(()=>{if(visible&&!spinning)render()}).observe(canvas);
  modes.forEach((b,i)=>b.onclick=()=>{
    mode=i;
    if(mode!==3)opacityMap=null;
    if(solution){legend();render()}
  });
  let pending;
  band.oninput=()=>{labels();cancelAnimationFrame(pending);pending=requestAnimationFrame(update)};
  for(const slider of [zoom,cut,gap])slider.oninput=()=>{labels();render()};
  find('.sample').onclick=()=>{seed++;update()};
  const resetView=()=>{angle=.7;tilt=.54;zoom.value=100;gap.value=62;cut.value=100;labels();render()};
  find('.home').onclick=resetView;
  find('.reset-core').onclick=()=>{
    seed=38431;band.value=165;mode=3;resetView();update();
  };
  canvas.onpointerdown=e=>{
    if(drag)return;
    spinning=false;canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,a:angle,b:tilt,id:e.pointerId};schedule();
  };
  canvas.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    angle=drag.a-(e.clientX-drag.x)*5/canvas.clientWidth;
    tilt=clamp(drag.b+(e.clientY-drag.y)*2/canvas.clientHeight,.09,1.49);render();
  };
  canvas.onlostpointercapture=()=>{drag=null;render()};
  canvas.onwheel=e=>{
    if(document.activeElement!==canvas||e.ctrlKey)return;
    e.preventDefault();zoom.value=+zoom.value-10*Math.sign(e.deltaY);labels();render();
  };
  canvas.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-'].includes(e.key))return;
    e.preventDefault();spinning=false;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight')angle+=e.key==='ArrowLeft'?.1:-.1;
    else if(e.key.startsWith('Arrow'))tilt=clamp(tilt+(e.key==='ArrowUp'?.08:-.08),.09,1.49);
    else zoom.value=+zoom.value+(e.key==='-'?-10:10);
    schedule();
  };
})();

