// Coordinates are registered to reactor-cutaway.webp (1536 x 1024).
// The drawing is schematic. Propagation uses a planar air gap in an
// unsheared coordinate system, then 1D travel inside each air column.
const LeakSound=(()=>{
  const source={x:844,y:691},slope=-.10;
  const metresPerUnit=.0005, speed=343, frequency=28000, cycles=8;
  const wavelength=speed/frequency/metresPerUnit;
  const packet=cycles*wavelength;
  const distance=us=>us*1e-6*speed/metresPerUnit;
  const guides=[
    {label:'Left',x:615,y:647,top:194},
    {label:'Center',x:809,y:608,top:194},
    {label:'Right',x:1001,y:618,top:194}
  ];
  for(const g of guides){
    const dx=g.x-source.x;
    g.gap=Math.hypot(dx,g.y-source.y-slope*dx);
    g.path=g.gap+g.y-g.top;
    g.arrival=g.path/distance(1);
  }
  // Windowed 28 kHz example from broadband leak noise. Normalize each
  // path independently. No inference about leak rate or sensor gain.
  function envelope(d){
    return d>0&&d<packet?Math.sin(Math.PI*d/packet)**2:0;
  }
  function pressure(d){
    return envelope(d)*Math.cos(2*Math.PI*d/wavelength);
  }
  return {guides,source,slope,distance,pressure,envelope,wavelength,packet,cycles};
})();
if(typeof module!=='undefined')module.exports=LeakSound;

function reactorWaves(canvas,controls){
  const {guides,source,slope,distance,pressure,envelope,wavelength,packet,cycles}=LeakSound;
  const ctx=canvas.getContext('2d');
  const duration=1300, slowdown=2500; // microseconds in the model
  const slider=controls?.querySelector('input'),clock=controls?.querySelector('.leak-clock');
  const series=[];
  if(controls)for(const g of guides){
    const box=document.createElement('div');
    box.innerHTML='<span>'+g.label+'</span><span>'+g.arrival.toFixed(0)+' µs</span>'+
      '<svg viewBox="0 0 180 32" preserveAspectRatio="none" aria-hidden="true"><path/></svg>';
    controls.querySelector('.receivers').append(box);
    series.push({box,path:box.querySelector('path')});
  }

  // Only the overlay region needs a bitmap. Keep the underlying image fixed.
  let visible=false,playing=false,frame=null,previous=null,elapsed=0;
  const cyan='#12ddff',white='#caffff',lime='#caff16';
  function glow(x,y,r,color,alpha){
    if(alpha<=0)return;
    const gradient=ctx.createRadialGradient(x,y,0,x,y,r);
    gradient.addColorStop(0,color);gradient.addColorStop(1,color+'00');
    ctx.fillStyle=gradient;ctx.globalAlpha=alpha;ctx.fillRect(x-r,y-r,r*2,r*2);
  }
  function fronts(d){
    if(d>=packet+360)return;
    ctx.save();
    // Limit the visible fronts to the air space beneath the cladding.
    ctx.beginPath();
    ctx.moveTo(502,713);ctx.quadraticCurveTo(509,630,600,619);
    ctx.lineTo(1064,564);ctx.quadraticCurveTo(1128,561,1147,657);
    ctx.lineTo(844,691);ctx.lineTo(504,725);ctx.closePath();ctx.clip();
    ctx.translate(source.x,source.y);
    ctx.transform(1,slope,0,1,0,0);
    for(let k=1;k<cycles;k++){
      const radius=d-k*wavelength;
      if(radius<=0||radius>350)continue;
      const level=envelope(k*wavelength)*Math.min(1,(350-radius)/90);
      ctx.beginPath();ctx.arc(0,0,radius,Math.PI,2*Math.PI);
      ctx.lineWidth=15;ctx.strokeStyle=cyan;ctx.globalAlpha=.18*level;ctx.stroke();
      ctx.lineWidth=6;ctx.globalAlpha=.74*level;ctx.stroke();
      ctx.lineWidth=2.5;ctx.strokeStyle=white;ctx.globalAlpha=level;ctx.stroke();
    }
    ctx.restore();
    glow(source.x,source.y,47,'#ff8a22',.8*envelope(d));
  }
  function tube(g,d){
    const entered=d-g.gap,received=d-g.path;
    if(entered<=0||received>=packet)return;
    const {x,y,top}=g;
    glow(x,y,21,cyan,envelope(entered));
    // Retarded distance d - (gap + height) drives the pressure at each
    // position. Crests stop at the microphone, with no outgoing pulse.
    const start=Math.max(top,y-entered),end=Math.min(y,y-entered+packet);
    ctx.save();
    ctx.beginPath();ctx.rect(x-14,top,28,y-top);ctx.clip();
    const haze=ctx.createLinearGradient(0,y-entered,0,y-entered+packet);
    haze.addColorStop(0,'#04cfff00');haze.addColorStop(.5,'#00cfff');haze.addColorStop(1,'#04cfff00');
    ctx.fillStyle=haze;ctx.globalAlpha=.32;ctx.fillRect(x-11,start,22,end-start);
    ctx.globalAlpha=.94;ctx.fillRect(x-4,start,8,end-start);
    for(let k=1;k<cycles;k++){
      const v=y-entered+k*wavelength;
      if(v<top-8||v>y+8)continue;
      const strength=envelope(k*wavelength);
      glow(x,v,15,cyan,strength);
      ctx.globalAlpha=strength;ctx.fillStyle=white;
      ctx.fillRect(x-4,v-4,8,8);
    }
    ctx.restore();
    const level=envelope(received);
    if(!level)return;
    glow(x,top,34,cyan,level);
    glow(x+20,130,24,lime,level);
    ctx.globalAlpha=level;ctx.lineWidth=3;ctx.strokeStyle=lime;
    ctx.beginPath();ctx.roundRect(x-34,111,68,83,7);ctx.stroke();
    ctx.beginPath();
    for(let i=-23;i<=23;i++)ctx.lineTo(x+i,158-12*pressure(received-(23-i)*.9));
    ctx.stroke();
  }
  function traces(d){
    // A moving window of the last 450 µs of normalized pressure.
    series.forEach(({box,path},i)=>{
      const u=d-guides[i].path;
      box.classList.toggle('received',u>=0);
      let points='M0 16';
      if(u>0&&u<packet+distance(450)){
        for(let x=0;x<=180;x++){
          const sample=pressure(u-distance((180-x)*2.5));
          points+='L'+x+' '+(16-14*sample).toFixed(1);
        }
      }else points+='H180';
      path.setAttribute('d',points);
    });
    const us=Math.round(elapsed);
    slider.value=us;
    clock.textContent=us+' µs';
    slider.setAttribute('aria-valuetext',us+' microseconds');
  }
  function draw(){
    ctx.setTransform(1,0,0,1,-464,-80);
    ctx.clearRect(464,80,720,660);
    const d=distance(elapsed);
    // Overlap successive packets in the small carousel preview only.
    if(!controls){
      const period=distance(duration/2);
      for(const s of [d%period,d%period+period]){
        fronts(s);
        for(const guide of guides)tube(guide,s);
      }
    }else{
      fronts(d);
      for(const guide of guides)tube(guide,d);
      traces(d);
    }
  }
  function tick(now){
    if(previous===null)previous=now;
    if(now-previous>=1000/64){
      elapsed=(elapsed+(now-previous)*1000/slowdown)%duration;
      previous=now;
      draw();
    }
    frame=requestAnimationFrame(tick);
  }
  function sync(on,run){
    if(on===visible&&playing===run)return;
    visible=on;playing=run;
    cancelAnimationFrame(frame);frame=previous=null;
    if(!visible){
      if(canvas.width)canvas.width=canvas.height=0;
      return;
    }
    if(!canvas.width){
      canvas.width=720;canvas.height=660;
      if(!controls)elapsed=210;
    }
    draw();
    if(playing)frame=requestAnimationFrame(tick);
  }
  if(controls){
    const motion=matchMedia('(prefers-reduced-motion: reduce)');
    const play=controls.querySelector('.leak-play');
    let inView=false,auto=!motion.matches;
    function update(){
      play.textContent=auto?'Pause':'Play';
      sync(inView,auto);
    }
    play.onclick=()=>{auto=!auto;update()};
    slider.oninput=()=>{
      auto=false;elapsed=Number(slider.value);update();
      if(visible)draw();
    };
    motion.addEventListener('change',()=>{if(motion.matches){auto=false;update()}});
    const dialog=canvas.closest('dialog');
    dialog.addEventListener('close',()=>{
      if(dialog.open)return;
      auto=!motion.matches;elapsed=auto?0:220;inView=false;update();
    });
    elapsed=auto?0:220;
    observeDemo(canvas.parentElement,(_,moving)=>{inView=moving;update()});
  }
  return {sync};
}
if(typeof document!=='undefined'){
  const viewer=document.querySelector('#reactor-detail');
  reactorWaves(viewer.querySelector('.leak-waves'),viewer.querySelector('.leak-controls'));
}
