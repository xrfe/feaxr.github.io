// Keep controls usable below the image on narrow screens, but only animate
// while the canvas itself is in view. A modal covers all other demos.
function observeDemo(panel, change){
  const area=panel.querySelector('.console')||panel;
  const view=area.querySelector('canvas')||area;
  const cutaways=document.querySelectorAll('dialog.cutaway');
  let shown=false,inView=false,away=false,active=false,animate=false;
  function sync(){
    const overlay=document.querySelector('.cutaway[open]');
    const next=shown&&!away&&!document.hidden&&(!overlay||overlay.contains(panel))&&(!panel.matches('details')||panel.open);
    const moving=next&&(view===area||inView);
    if(next===active&&moving===animate)return;
    active=next;animate=moving;
    change(active,animate);
  }
  const observer=new IntersectionObserver(entries=>{
    for(const e of entries){
      const visible=e.isIntersecting&&e.intersectionRect.height>0;
      if(e.target===area)shown=visible;
      else inView=visible;
    }
    sync();
  },{threshold:[0,.001]});
  observer.observe(area);
  if(view!==area)observer.observe(view);
  panel.addEventListener('toggle',sync);
  const modalObserver=new MutationObserver(sync);
  for(const modal of cutaways)modalObserver.observe(modal,{attributes:true,attributeFilter:['open']});
  document.addEventListener('visibilitychange',sync);
  window.addEventListener('pagehide',()=>{away=true;sync()});
  window.addEventListener('pageshow',()=>{away=false;sync()});
}
// Keep the spoken value (including units) in sync with the visible readout.
function showValue(input,value){
  if(input.getAttribute('aria-valuetext')===value)return;
  input.previousElementSibling.textContent=value;
  input.setAttribute('aria-valuetext',value);
}
function releaseCanvas(canvas){
  // Drop the bitmap without changing the intrinsic layout on return.
  const width=canvas.width;
  canvas.width=0;
  canvas.width=width;
}

const menu = document.querySelector('#menu');
const nav = document.querySelector('#nav');
function toggleMenu(open) {
  nav.classList.toggle('open', open);
  menu.setAttribute('aria-expanded', open);
  if(open)nav.querySelector('a').focus({preventScroll:true});
}
menu.onclick = () => toggleMenu(!nav.classList.contains('open'));
nav.onclick = () => toggleMenu(false);
document.addEventListener('focusin',event=>{
  if(nav.classList.contains('open')&&!nav.contains(event.target)&&event.target!==menu)toggleMenu(false);
});
matchMedia('(max-width:760px)').addEventListener('change',e=>{
  if(!e.matches)toggleMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && nav.classList.contains('open')) {
    toggleMenu(false);
    menu.focus();
  }
});
document.addEventListener('click', event => {
  if (!event.target.closest('header')) toggleMenu(false);
});

// Reveal only on explicit navigation or a summary activation. Restoring
// offscreen simulations and refreshing fields must never move the page.
function linkedDemo(hash){
  const target=document.getElementById(hash.slice(1));
  return target?.matches('details.lab, details.experiment')?target:null;
}
function openLinkedDemo(hash){
  const demo=linkedDemo(hash);
  if(!demo)return;
  demo.open=true;
  demo.querySelector('summary').focus({preventScroll:true});
}
document.addEventListener('click',e=>{
  const link=e.target.closest('a[href^="#"]');
  if(link&&!e.defaultPrevented&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey)openLinkedDemo(link.hash);
});
window.addEventListener('hashchange',()=>openLinkedDemo(location.hash));
openLinkedDemo(location.hash);
for(const demo of document.querySelectorAll('details.lab, details.experiment')){
  demo.querySelector('summary').addEventListener('click',()=>requestAnimationFrame(()=>{
    // Keep the address shareable without adding history entries for toggles.
    if(demo.open||linkedDemo(location.hash)===demo){
      const target=demo.open?demo:demo.closest('.pillar');
      history.replaceState(history.state,'','#'+target.id);
    }
    if(!demo.open)return;
    const rect=demo.getBoundingClientRect();
    if(rect.top<0||(rect.top>Math.max(16,innerHeight*.12)&&rect.bottom>innerHeight))
      demo.scrollIntoView({block:'start'});
  }));
}

const lime='#caff16',cyan='#45e7fb',orange='#ff9262',tau=Math.PI*2;
const palette=['#244e92','#04a3c8','#40eac8','#d8fa54','#ff963c','#ff385a'];
const colors=Array.from({length:256},(_,i)=>{
  const t=i/255*4.999,k=Math.floor(t);
  return 'rgb('+[1,3,5].map(j=>{
    const channel=h=>parseInt(palette[h].slice(j,j+2),16);
    return Math.round(channel(k)+(t-k)*(channel(k+1)-channel(k)));
  }).join(',')+')';
});
const color=t=>colors[Math.round(Math.min(1,Math.max(0,t))*255)];
function renderer(ctx,angle,scale,tilt,offset=242){
  const C=Math.cos(angle),S=Math.sin(angle),V=Math.sqrt(1-tilt**2);
  function project(x,y,z=0){
    return [450+scale*(x*C-y*S),offset+scale*((x*S+y*C)*tilt-z*V)];
  }
  function line(points,stroke,width=1,fill=null){
    ctx.beginPath();
    for(const p of points)ctx.lineTo(p[0],p[1]);
    if(fill){ctx.closePath();ctx.fillStyle=fill;ctx.fill()}
    if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke()}
  }
  function dot([x,y],r,fill,ratio=1){
    ctx.beginPath();ctx.ellipse(x,y,r,r*ratio,0,0,tau);
    ctx.fillStyle=fill;ctx.fill();
  }
  function glow([x,y],r,tint){
    const g=ctx.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,tint);g.addColorStop(1,tint+'00');
    dot([x,y],r,g);
  }
  return {project,line,dot,glow};
}
function drawPack(ctx,data,f,mode,angle,index){
  const scale=810/Math.max(45,53*Math.abs(Math.cos(angle))+16*Math.abs(Math.sin(angle)));
  const tilt=.68;
  const {project,line,dot,glow}=renderer(ctx,angle,scale,tilt,258);
  const pos=(x,y,z=0)=>project(x-26,y-7.5,z);
  const grid=mode===2, startX=Math.floor(index/6)%7*8,startY=Math.floor(index/42)%2*8;
  const cells=[];
  for(let x=0;x<53;x++)for(let y=0;y<16;y++){
    const i=x*16+y, p=pos(x,y);
    const dx=Math.max(0,startX-x,x-startX-7),dy=Math.max(0,startY-y,y-startY-7);
    const tint=grid?(!dx&&!dy?lime:dx+dy===1?cyan:'#547795'):
      mode?color(data.current[i]/16):color((f.t[i]-25)/40);
    if(grid){
      if(x)line([pos(x-1,y),p],'#335060',1.4);
      if(y)line([pos(x,y-1),p],'#335060',1.4);
    }
    cells.push({p,tint,x,y});
  }
  if(grid){
    for(let x=0;x<53;x+=8)for(let y=0;y<16;y+=8){
      const a=x-.5,b=Math.min(x+7.5,52.5),d=y-.5;
      line([pos(a,d),pos(b,d),pos(b,d+8),pos(a,d+8),pos(a,d)],'#6f92a4',1.5);
    }
  }
  cells.sort((a,b)=>a.p[1]-b.p[1]);
  for(const {p:[x,y],tint} of cells){
    if(grid){dot([x,y],3.5,tint);continue}
    const r=scale*.46;
    ctx.fillStyle='#153146';ctx.fillRect(x-r,y-28,2*r,28);
    ctx.fillStyle=tint;ctx.globalAlpha=.46;ctx.fillRect(x-r+1,y-28,r*.94,28);ctx.globalAlpha=1;
    dot([x,y-28],r,'#061a24',tilt);
    dot([x,y-28],r-.9,tint,tilt);
    dot([x,y-28],r*.43,'#07182988',tilt);
  }
  if(mode===1){
    // Series bus connections and parallel branch currents, schematic overlay.
    for(let x=0;x<=53;x++)line([pos(x-.5,-.4,2.6),pos(x-.5,15.4,2.6)],'#ffffff70',1);
    for(let x=0;x<53;x++)for(let y=0;y<16;y++){
      const v=data.current[x*16+y];
      if(v>0)dot(pos(x-.5+(index*.012*v%1),y,2.6),1.75,'white');
    }
  }
}
function drawSonar(ctx,data,f,mode,angle,index){
  const {project,line,dot,glow}=renderer(ctx,angle,130,.46,345);
  const pos=([x,y,z])=>project(x-2.25,y,z);
  for(let k=-4;k<=4;k++){
    line([pos([0,k/2,0]),pos([4.5,k/2,0])],'#254153');
    line([pos([(k+4)*.5625,-2,0]),pos([(k+4)*.5625,2,0])],'#254153');
  }
  const a=pos([0,0,0]),b=pos(f.point),base=pos([...f.point.slice(0,2),0]);
  line(data.frames.map(v=>pos(v.point)),'#456777',1.6);
  line([base,b],'#829598',1);
  line([a,b],cyan,1.5);
  if(mode){
    const [x,y,z]=f.point,r=Math.hypot(x,y);
    const u=[-y/r,x/r,0],v=[-z*x/r/f.range,-z*y/r/f.range,r/f.range];
    // Display every tenth crest of the locally plane return wave.
    // Only the animation clock is slowed. Spacing follows the echo frequency.
    const spacing=10*343/(data.frequency+f.value);
    for(let d=(343*f.time/1200)%spacing;d<f.range;d+=spacing){
      const ring=[];
      for(let j=0;j<=64;j++){
        ring.push(pos(f.point.map((p,k)=>p*(1-d/f.range)+(.09+.16*d)*(u[k]*Math.cos(j*tau/64)+v[k]*Math.sin(j*tau/64)))));
      }
      line(ring,'#73eff4a0',1.6);
    }
  }
  for(let i=0;i<65;i++){
    const v=data.frames[(index-i+300)%300];
    ctx.globalAlpha=1-i/65;
    dot(pos(v.point),4,v.radial<0?lime:orange);
  }
  ctx.globalAlpha=1;
  for(let j=1;j<=4;j++){
    const r=12*j;
    line(Array.from({length:61},(_,k)=>[a[0]+r*Math.cos(k*tau/60),a[1]+r*.46*Math.sin(k*tau/60)]),'#45e7fb80');
  }
  glow(a,36,cyan);dot(a,6,'white');
  const tint=f.radial<0?lime:orange;
  glow(b,53,tint);dot(b,12,tint);dot([b[0]-3,b[1]-4],4,'white');
  dot(base,5,tint,.46);
}
function drawScan(ctx,data,f,mode,angle,index){
  const {project,line,dot,glow}=renderer(ctx,angle,22,.72,250);
  const pos=(x,y)=>project(x-16,y-7);
  const xy=Array.from({length:495},(_,i)=>pos(i%33+(mode===2?f.u[i*2]*32:0),Math.floor(i/33)+(mode===2?f.u[i*2+1]*32:0)));
  const corners=[pos(0,0),pos(32,0),pos(32,14),pos(0,14)];
  for(let j=17;j>0;j-=2)line(corners.map(([x,y])=>[x,y+j]),'#213648',1,'#10232e');
  data.elements.forEach(({nodes},e)=>{
    const value=mode===1?(f.temp[e]-25)/260:f.stress[e]/180;
    line(nodes.map(k=>xy[k]),'#08131e97',.9,color(value));
  });
  if(mode===2)line([...corners,corners[0]],'white',1.6);
  else{
    for(let i=0;i<5;i++){
      const pass=data.path.slice(27*i,27*i+Math.max(0,Math.min(27,index-30*i+1)));
      if(pass.length)line(pass.map(([x,y])=>pos(x,y)),'#ffffff77',2);
    }
    if(f.head){
      const p=pos(...f.head);
      line([[p[0],0],p], '#fefa7c66',9);
      line([[p[0],0],p], 'white',2);
      glow(p,42,'#ffe74b');dot(p,5,'white');
    }
  }
}

const definitions=[
  [drawPack,.22,['25 °C|65+ °C','0 A|16 A','Block • lime    /    Halo • cyan    /    8 × 8 threads']],
  [drawSonar,-.38,['Approach • lime    /    Recede • orange','Return wave · Every 10th crest · Schematic']],
  [drawScan,-.24,['0 MPa|180+ MPa','25 °C|285+ °C','0 MPa|180+ MPa']]
];
document.querySelectorAll('.lab').forEach((lab,id)=>{
  const find=q=>lab.querySelector(q);
  const canvas=find('.scene'),ctx=canvas.getContext('2d');
  const chart=find('.chart').getContext('2d');
  const params=[...lab.querySelectorAll('.param')], modes=[...lab.querySelectorAll('.modes button')];
  const [render,initial,keys]=definitions[id];
  find('.console').insertAdjacentHTML('afterend',`
    <div class="performance">
      <div><span>Compute</span><b class="engine" role="status">Preparing…</b></div>
      <div><span>Full solve</span><b class="duration">—</b></div>
      <div><span>GPU pass</span><b class="kernel">—</b></div>
      <div><span>Playback</span><b class="fps">—</b></div>
      <div class="controls">
        <select aria-label="Compute preference"><option value="auto">Auto</option><option value="cpu">CPU only</option></select>
        <button class="rerun">Run again</button>
      </div>
    </div>`);
  find('.method').insertAdjacentHTML('beforeend',`<p>Auto uses hardware WebGPU when available and otherwise runs the CPU solver. Full solve measures the complete sequence, including initial setup, data transfers and readback. GPU pass uses browser timestamps where available. A dash means no timing was resolved. Playback counts displayed simulation updates from cached results, independently of compute speed. Use Run again to measure a warm solve.</p>`+
    (id===2?'<p>The CPU builds the fixed mesh and its linear elastic response matrix once. WebGPU advances the heat field and computes strain, displacement and stress for every frame.</p>':''));
  const duration=ms=>ms==null?'—':ms===0?'Below timer resolution':ms.toFixed(ms<1?3:1)+' ms';
  const play=find('.play'), time=find('.time');
  let data,index,mode=id===1?1:0,angle=initial,active=false,visible=false,playing=!matchMedia('(prefers-reduced-motion: reduce)').matches;
  let timer,request,limit,high,low,revision=0;
  function draw(){
    const f=data.frames[index];
    ctx.clearRect(0,0,900,480);
    render(ctx,data,f,mode,angle,index);
    const end=id===2&&index===limit;
    const stats=id===0?[['Hottest cell',f.value.toFixed(1)+' °C'],['Joule heating',data.heat.reduce((a,b)=>a+b,0).toFixed(0)+' W']]:
      id===1?[['Range',f.range.toFixed(2)+' m'],['Echo shift',f.value.toFixed(1)+' Hz']]:
      [[end?'Residual peak':'Peak stress',f.value.toFixed(1)+' MPa'],['Hottest element',Math.max(...f.temp).toFixed(0)+' °C']];
    find('.readout').innerHTML=stats.map(([k,v])=>'<span>'+k+'<strong>'+v+'</strong></span>').join('');
    time.value=index;
    find('.clock').textContent=end?'Cooled':id===0?(f.time/60).toFixed(1)+' min':f.time.toFixed(2)+' s';
    time.setAttribute('aria-valuetext',find('.clock').textContent);
    const y=v=>100-92*(v-low)/(high-low||1);
    chart.clearRect(0,0,540,108);
    chart.beginPath();chart.moveTo(0,y(0));chart.lineTo(540,y(0));chart.strokeStyle='#486074';chart.stroke();
    for(const n of [limit,index]){
      chart.beginPath();
      for(let j=0;j<=n;j++)chart.lineTo(540*j/limit,y(data.frames[j].value));
      chart.strokeStyle=n===index?lime:'#506675';chart.lineWidth=3;chart.stroke();
    }
    chart.beginPath();chart.arc(540*index/limit,y(f.value),5,0,tau);chart.fillStyle='white';chart.fill();
  }
  function run(){
    clearInterval(timer);
    find('.fps').textContent='—';
    let start=performance.now(),updates=0;
    play.textContent=playing?'Pause':index===limit?'Replay':'Play';
    if(!data||!lab.open||!playing||!visible)return;
    timer=setInterval(()=>{
      index=(index+1)%(limit+1);draw();
      updates++;
      const now=performance.now();
      if(now-start>=600){
        find('.fps').textContent=(updates*1000/(now-start)).toFixed(1)+' fps';
        start=now;updates=0;
      }
      if(index===limit&&id!==1){playing=false;run()}
    },id===1?1000*data.frames[limit].time/limit:70);
  }
  async function rebuild(version){
    const forceCPU=find('select').value==='cpu';
    const current=()=>active&&version===revision;
    if(!current())return;
    if(forceCPU)Compute.release(id);
    const result=await Compute.solve(id,...params.map(p=>p.valueAsNumber),forceCPU,current);
    if(!current()||!result)return;
    data=result.data;
    find('.engine').textContent=result.backend==='CPU'&&!forceCPU?'CPU fallback':result.backend;
    find('.duration').textContent=duration(result.ms);
    find('.kernel').textContent=duration(result.gpuMs);
    find('.rerun').disabled=false;
    limit=data.frames.length-1;
    time.max=limit;
    index=index??[63,75,79][id];
    const values=data.frames.map(f=>f.value);
    low=id===0?25:Math.min(0,...values);high=Math.max(...values);
    draw();run();
  }
  function paramChanged(){
    params.forEach(p=>{
      const value=p.dataset.unit?p.value+' '+p.dataset.unit:(+p.value?'Outside in':'Adjacent');
      showValue(p,value);
    });
    clearTimeout(request);
    if(!active)return;
    find('.engine').textContent='Solving…';
    find('.duration').textContent=find('.kernel').textContent='—';
    find('.rerun').disabled=true;
    request=setTimeout(rebuild,id===2?100:35,++revision);
  }
  function select(i){
    mode=i;
    modes.forEach((b,k)=>b.setAttribute('aria-pressed',k===mode));
    find('.key').innerHTML=keys[mode].replace('|','<i></i>')+(mode===2&&id===2?' · 32× deformation':'');
    find('.explain').textContent=id===0&&mode===2?'Each dot represents one cell. The highlighted block reads the cyan neighbors to update its temperatures. The highlight illustrates the workgroup layout, not execution order.':id===0&&mode===1?'White markers show relative branch current between series buses. Lower resistance draws more current. The wiring overlay is schematic.':find('.explain').dataset.original;
    if(data)draw();
  }
  find('.explain').dataset.original=find('.explain').textContent;
  modes.forEach((button,i)=>button.onclick=()=>select(i));
  params.forEach(p=>p.oninput=paramChanged);
  find('select').onchange=paramChanged;
  find('.rerun').onclick=paramChanged;
  window.addEventListener('compute-lost',()=>{
    if(find('.engine').textContent==='WebGPU')paramChanged();
  });
  play.onclick=()=>{if(!data)return;if(index===limit)index=0;playing=!playing;run();draw()};
  function seek(i){if(!data)return;index=i;playing=false;draw();run()}
  time.oninput=()=>seek(+time.value);
  find('.end').onclick=()=>data&&seek(id===1?data.frames.reduce((best,f,j)=>f.range<data.frames[best].range?j:best,0):limit);
  if(id===0)find('.guide button').onclick=()=>{
    params[0].value=144;params[1].value=0;
    playing=false;index=limit??180; // 15 minutes at 5 s per frame
    select(0);run();paramChanged();
    params[1].focus({preventScroll:true});
    find('.console').scrollIntoView({block:'nearest'});
  };
  find('.reset').onclick=()=>{
    params.forEach(p=>p.value=p.defaultValue);angle=initial;index=0;playing=false;
    select(id===1?1:0);paramChanged();
  };
  let drag;
  const hint=document.createElement('div');
  hint.className='view-hint';
  hint.textContent='↔ Drag to rotate';
  find('.modes').append(hint);
  canvas.tabIndex=0;
  canvas.setAttribute('aria-label',canvas.getAttribute('aria-label')+' Use left and right arrows to rotate.');
  const range=[.38,.59,.32][id];
  canvas.onkeydown=e=>{
    if(!data||!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();
    angle=Math.max(-range,Math.min(range,angle+(e.key==='ArrowLeft'?-.05:.05)));
    draw();
  };
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=[e.clientX,angle]};
  canvas.onpointermove=e=>{
    if(!drag||!data)return;
    angle=Math.max(-range,Math.min(range,drag[1]+(e.clientX-drag[0])/canvas.clientWidth*1.5));draw();
  };
  canvas.onlostpointercapture=()=>drag=null;
  observeDemo(lab,(on,moving)=>{
    visible=moving;
    if(on===active){run();return}
    active=on;
    if(on){select(mode);paramChanged();return}
    clearInterval(timer);clearTimeout(request);revision++;
    data=drag=null;
    Compute.release(id);
    releaseCanvas(canvas);releaseCanvas(chart.canvas);
    find('.fps').textContent=find('.engine').textContent='—';
  });
});

