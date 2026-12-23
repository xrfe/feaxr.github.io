// Illustrative hero models. No measured or calibrated fields.
const HeroPhysics=(()=>{
  const palette=[[22,52,230],[0,234,255],[20,238,88],[255,240,0],[255,48,16]];
  const stress=(reference,load)=>reference*load;
  const loadAt=t=>.5+.5*Math.cos(2*Math.PI*t);
  // Low frequency-thickness limit of the fundamental symmetric plate mode.
  // Steel E in Pa, density in kg/m³. Direct arrivals along the PZT centerline.
  const speed=Math.sqrt(200e9/(7850*(1-.3**2)));
  const pitch=.0005,frequency=100000,tx=271;
  const wavelength=speed/frequency/pitch;
  const travel=us=>us*1e-6*speed/pitch;
  function envelope(d){
    return d>0&&d<4*wavelength?Math.sin(Math.PI*d/(4*wavelength))**2:0;
  }
  function scan(t){
    // Orthographic projection of a constant-speed circular contour.
    const a=2*Math.PI*t+.36;
    return [753+395*Math.cos(a),370+81*Math.sin(a)];
  }
  return {stress,loadAt,palette,speed,travel,wavelength,tx,envelope,scan};
})();
if(typeof module!=='undefined')module.exports=HeroPhysics;

// Decode the illustrative rainbow map once per visit, retaining its mesh
// shading separately. The reference field is not an FE solution.
async function bladeMap(image){
  let source=image;
  if(location.protocol==='file:'){
    if(!window.bladeReference)await new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='assets/blade-reference.js';script.onload=resolve;script.onerror=reject;
      document.head.append(script);
    });
    source=new Image();source.src=window.bladeReference;
  }
  await source.decode();
  const work=document.createElement('canvas');
  work.width=768;work.height=1024;
  const c=work.getContext('2d');
  c.drawImage(source,768-source.naturalWidth,0);
  const pixels=c.getImageData(0,0,768,1024);
  work.width=0;
  const data=pixels.data,values=new Uint16Array(data.length/4);
  for(let i=0;i<data.length;i+=4){
    const r=data[i],g=data[i+1],b=data[i+2],hi=Math.max(r,g,b),delta=hi-Math.min(r,g,b);
    if(hi<20||delta<12)continue;
    let hue=hi===r?(g-b)/delta:hi===g?2+(b-r)/delta:4+(r-g)/delta;
    if(hue<-.5)hue+=6;
    const v=Math.round(255*Math.max(0,Math.min(1,1-hue/4)));
    values[i/4]=v*256+hi;
  }
  const lut=new Uint32Array(65536),out=new Uint32Array(data.buffer);
  return (ctx,load)=>{
    const colors=HeroPhysics.palette;
    for(let i=0;i<=255;i++){
      const v=4*HeroPhysics.stress(i/255,load),j=Math.min(3,Math.floor(v));
      const [r,g,b]=colors[j].map((n,k)=>n+(colors[j+1][k]-n)*(v-j));
      for(let l=0;l<256;l++){
        const f=l/255;
        lut[i*256+l]=0xff000000|(b*f<<16)|(g*f<<8)|(r*f|0);
      }
    }
    for(let i=0;i<values.length;i++)if(values[i])out[i]=lut[values[i]];
    ctx.putImageData(pixels,0,0);
  };
}

function drawPlate(ctx,t){
  const {tx,travel,wavelength,envelope,scan}=HeroPhysics;
  const us=160*((2*t)%1),front=travel(us);
  ctx.clearRect(0,0,1536,1024);
  function halo(x,y,r,color,a){
    if(a<=0)return;
    const gradient=ctx.createRadialGradient(x,y,0,x,y,r);
    gradient.addColorStop(0,color);gradient.addColorStop(1,color+'00');
    ctx.globalAlpha=a;ctx.fillStyle=gradient;
    ctx.fillRect(x-r,y-r,r*2,r*2);
    ctx.globalAlpha=1;
  }
  // Show only the first symmetric extensional packet as signed strain
  // through the section. Its thickness profile is uniform to leading order.
  ctx.save();ctx.beginPath();ctx.rect(94,708,1351,88);ctx.clip();
  for(let x=94;x<1445;x+=2){
    const u=front-Math.abs(x-tx),a=envelope(u);
    if(!a)continue;
    const s=Math.cos(2*Math.PI*u/wavelength);
    ctx.globalAlpha=a*(.16+.72*Math.abs(s));
    ctx.fillStyle=s<0?'#06378a':'#00eaff';
    ctx.fillRect(x,708,2,88);
    if(s>.88){
      ctx.globalAlpha=a*(s-.88)*8;
      ctx.fillStyle='#caffff';ctx.fillRect(x,708,2,88);
    }
  }
  // Highlight successive tensile crests within the AR section.
  for(const sign of [-1,1])for(let k=1;k<4;k++){
    const radius=front-k*wavelength;
    if(radius<=0)continue;
    const x=tx+sign*radius;
    halo(x,752,61,'#00daff',.56*envelope(k*wavelength));
    ctx.globalAlpha=envelope(k*wavelength);
    ctx.fillStyle='#d9ffff';ctx.fillRect(x-1.5,708,3,88);
  }
  ctx.restore();
  for(const x of [tx,764,1260]){
    const a=envelope(front-Math.abs(x-tx));
    halo(x,808,90,x===tx?'#45eaff':'#bcff18',a*.85);
    ctx.globalAlpha=a;ctx.lineWidth=5;ctx.strokeStyle=x===tx?'#79faff':'#ceff34';
    ctx.beginPath();ctx.ellipse(x,806,88,12,0,0,Math.PI);ctx.stroke();ctx.globalAlpha=1;
  }
  // Trail is scan history, not predicted temperature. Beam is an AR ray.
  const [x,y]=scan(t);
  ctx.save();
  ctx.lineCap='round';
  for(let j=65;j>0;j--){
    ctx.beginPath();ctx.moveTo(...scan(t-j*.001));ctx.lineTo(...scan(t-(j-1)*.001));
    ctx.globalAlpha=(1-j/66)**2;
    ctx.strokeStyle=j>16?'#ff5900':'#ffb329';ctx.lineWidth=7;ctx.stroke();
  }
  ctx.globalAlpha=1;
  const bx=753+(x-753)*.75;
  const beam=ctx.createLinearGradient(bx,0,x,y);
  beam.addColorStop(0,'#ff742000');beam.addColorStop(.78,'#ff86399a');beam.addColorStop(1,'#ffeaab');
  ctx.beginPath();ctx.moveTo(bx,0);ctx.lineTo(x,y);
  ctx.strokeStyle=beam;ctx.lineWidth=9;ctx.globalAlpha=.23;ctx.stroke();
  ctx.globalAlpha=1;ctx.lineWidth=3;ctx.stroke();
  halo(x,y,66,'#ff6500',.94);halo(x,y,28,'#ffcc49',1);
  ctx.fillStyle='white';ctx.beginPath();ctx.ellipse(x,y,10,5,0,0,Math.PI*2);ctx.fill();
  // Short-lived spatter marks originate at earlier positions of the spot.
  ctx.lineWidth=2;
  for(let n=0;n<10;n++){
    const age=(t*25+n*.618)%1;
    const [px,py]=scan(t-age*.009);
    const vx=54*Math.sin(13*n),vy=38+26*Math.cos(23*n);
    ctx.globalAlpha=(1-age)*.88;ctx.strokeStyle='#ffc073';
    ctx.beginPath();
    for(const a of [age*.79,age])ctx.lineTo(px+vx*a,py-vy*a+20*a*a);
    ctx.stroke();
  }
  ctx.restore();
  return us;
}

function heroField(canvas){
  const blade=canvas.classList.contains('blade-field');
  const dialog=canvas.closest('dialog'),controls=dialog?.querySelector('.leak-controls');
  const slider=controls?.querySelector('input'),clock=controls?.querySelector('.leak-clock');
  const ctx=canvas.getContext('2d');
  const image=canvas.parentElement.querySelector(blade?'img[src$="stress-twin.webp"]':'img[src$="slm-plate.webp"]');
  let active=false,playing=false,frame,last,render,revision=0;
  let phase=blade ? .09 : .22,manual=null;
  function draw(){
    const load=manual??HeroPhysics.loadAt(phase);
    let us;
    if(blade){
      if(!render)return;
      render(ctx,load);
      if(!dialog){
        ctx.fillStyle='#caff16';ctx.font='bold 28px Consolas, monospace';
        ctx.fillText('LOAD',14,128);
        ctx.font='42px Consolas, monospace';ctx.fillStyle='white';
        ctx.fillText(Math.round(load*100)+'%',12,180);
        ctx.fillStyle='#38413a';ctx.fillRect(14,201,154,5);
        ctx.fillStyle='#caff16';ctx.fillRect(14,201,154*load,5);
      }
    }else us=drawPlate(ctx,phase);
    if(!controls)return;
    slider.value=Math.round(blade?100*load:1000*phase);
    clock.textContent=blade?slider.value+'%':Math.round(360*phase)+'° · '+Math.floor(us)+' µs';
    slider.setAttribute('aria-valuetext',blade?slider.value+' percent':Math.round(360*phase)+' degrees, pulse time '+Math.floor(us)+' microseconds');
  }
  function tick(now){
    last??=now;
    if(now-last>=31){
      phase=(phase+(now-last)/6000)%1;
      last=now;
      draw();
    }
    frame=requestAnimationFrame(tick);
  }
  function sync(on,run){
    if(on===active&&run===playing)return;
    active=on;playing=run;
    cancelAnimationFrame(frame);last=null;
    if(!active){
      revision++;render=null;
      canvas.width=canvas.height=0;
      return;
    }
    if(!canvas.width){
      canvas.width=blade?768:1536;canvas.height=1024;
      if(blade){
        const id=++revision;
        bladeMap(image).then(fn=>{
          if(id!==revision)return;
          render=fn;draw();
        }).catch(error=>console.warn('Stress field unavailable',error));
      }
    }
    draw();
    if(run)frame=requestAnimationFrame(tick);
  }
  if(controls){
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    const button=controls.querySelector('button');
    let auto=!reduced.matches,inView=false;
    function update(){
      button.textContent=auto?'Pause':'Play';
      sync(inView,auto);
    }
    slider.oninput=()=>{
      auto=false;
      if(blade)manual=Number(slider.value)/100;
      else phase=Number(slider.value)/1000;
      update();if(active)draw();
    };
    button.onclick=()=>{
      if(manual!==null){
        phase=1-Math.acos(2*manual-1)/(2*Math.PI);
        manual=null;
      }
      auto=!auto;update();
    };
    reduced.addEventListener('change',()=>{if(reduced.matches){auto=false;update()}});
    observeDemo(canvas.parentElement,(_,moving)=>{inView=moving;update()});
  }
  return {sync};
}
if(typeof document!=='undefined'){
  for(const canvas of document.querySelectorAll('.cutaway .blade-field,.cutaway .plate-field'))heroField(canvas);
}
