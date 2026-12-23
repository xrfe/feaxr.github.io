// Display one horizontal cut through the full 3D solution. Changing slice
// changes only the view. Source and probe retain their world coordinates.
function fieldView(panel,canvas,display,renderer){
  const section=document.createElement('canvas');
  section.width=canvas.width;section.height=canvas.height;
  const ctx=section.getContext('2d',{willReadFrequently:true});
  let overlay=true,opacity=.76;
  const {N,W,H,D,S,last}=Volume;
  const get=q=>panel.querySelector(q);
  const stats=get('#field-stats'),engine=get('.engine'),hint=get('.progress');
  const key=get('.key'),preferences=get('select');
  const marks=document.createElement('button');
  marks.className='marks';
  marks.setAttribute('aria-pressed','true');
  get('.projection').after(marks);
  marks.onclick=()=>{
    marks.setAttribute('aria-pressed',marks.getAttribute('aria-pressed')!=='true');
    redraw();
  };
  const ui=document.createElement('div');
  ui.className='field-tools';
  ui.innerHTML=`
    <label for="field-slice">Slice from top <span class="value" aria-hidden="true"></span><input id="field-slice" type="range" min="0" max="25" value="14"></label>
    <label for="field-speed">Reference speed <span class="value" aria-hidden="true"></span><input id="field-speed" type="range" min="0.1" max="3" value="1" step=".1"></label>
    <label for="field-pulse">Pulse time <span class="value" aria-hidden="true"></span><input id="field-pulse" type="range" min="0" max="192" value="19"></label>
    <div class="pick"><button aria-pressed="true">Source</button><button aria-pressed="false">Receiver</button></div>
    <div class="actions"><button class="motion">Pause</button><button class="restore">Reset field</button></div>`;
  get('.progress').after(ui);
  const [cut,speed,time]=ui.querySelectorAll('input'),pick=get('.pick'),motion=get('.motion');
  const tiny=document.createElement('canvas');
  tiny.width=W;tiny.height=D;
  const tc=tiny.getContext('2d');
  const under=document.createElement('canvas');under.width=900;under.height=580;
  const bg=under.getContext('2d');
  let active=false,sound=false,grid,meshRef,source,probe,selectProbe=false,backend;
  let serial=0,loading=false,playing=!matchMedia('(prefers-reduced-motion: reduce)').matches;
  let visible=false,clock=0,tick,phase=0,field,trace=[],peak=0,paths=[];
  const ix=([x,y,z])=>x+W*y+z*S;
  const X=18,Y=24,L=520,R=L/W;
  const px=x=>X+(x+.5)*R,py=z=>Y+L-(z+.5)*R;
  const cyan='#55e5ff',green='#caff16',peach='#ffac66';
  const ms=n=>n==null?'—':n.toFixed(n<1?3:1)+' ms';
  const stops=[[36,47,110],[19,126,186],[28,220,210],[186,252,85],[255,174,55],[253,74,47]];
  function rgb(v){
    if(sound){
      const a=Math.asinh(Math.abs(v)*160)/Math.asinh(160),target=v<0?[38,220,255]:[255,130,55];
      return [9,18,37].map((c,i)=>c+(target[i]-c)*a);
    }
    const t=Math.min(4.999,Math.max(0,5*v)),j=t|0;
    return stops[j].map((c,i)=>c+(stops[j+1][i]-c)*(t-j));
  }
  function line(c,coords,tint,width=1){
    c.strokeStyle=tint;c.lineWidth=width;c.beginPath();
    for(const p of coords)c.lineTo(...p);
    c.stroke();
  }
  function text(c,x,y,str,size=18,tint='#bcd0da'){
    c.fillStyle=tint;c.font=size+'px Consolas, monospace';c.fillText(str,x,y);
  }
  function marker(c,x,y,tint,r){
    c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=tint;c.fill();
  }
  function resetPoints(){
    // Keep both default markers inside the source camera's field of view.
    source=[13,+cut.value,5];probe=[26,+cut.value,5];
    for(const p of [source,probe]){
      const extent=grid.depth[p[0]+W*p[1]];
      p[2]=Math.max(1,Math.floor(extent*(p===source?.32:.65)));
      while(!grid.mask[ix(p)]&&p[2]>0)p[2]--;
    }
  }
  function labels(){
    if(!grid)return;
    showValue(cut,((+cut.value+.5)*grid.h).toFixed(2)+' m');
    showValue(speed,(+speed.value).toFixed(1)+' m/s');
    showValue(time,(time.value*Volume.dt(grid)*1000).toFixed(2)+' ms');
    motion.textContent=playing?'Pause':'Play';
    for(const [i,b] of [...pick.children].entries())b.setAttribute('aria-pressed',Boolean(i)===selectProbe);
  }
  function inset(c,y){
    // Oblique view of the same front surface. The cut follows the solid boundary.
    const proj=(x,row,z)=>[620+5.7*x-1.16*z,132+3.55*row-1.56*z];
    for(let j=0;j<H;j++){
      const points=[];
      for(let x=0;x<W;x++)points.push(proj(x,j,grid.depth[x+j*W]));
      line(c,points,'#477489',1.2);
    }
    for(let x=0;x<W;x+=2){
      const points=[];
      for(let j=0;j<H;j++)points.push(proj(x,j,grid.depth[x+j*W]));
      line(c,points,'#395e71');
    }
    const slice=[proj(0,y,0)];
    for(let x=0;x<W;x++)slice.push(proj(x,y,grid.depth[x+y*W]));
    slice.push(proj(W-1,y,0),slice[0]);
    line(c,slice,green,2);c.fillStyle='#ceff1840';c.fill();
    if(sound)for(const [p,tint] of [[source,peach],[probe,cyan]])marker(c,...proj(...p),tint,5);
    text(c,576,38,'VOLUME  /  3D',17,green);
    text(c,576,258,'Slice '+(y+1)+' of '+H,18);
  }
  function makePaths(y){
    // Projected streamlines, integrated on the slice, not 3D particle tracks.
    paths=[];
    const v=field.vectors;
    for(let j=0;j<29;j++)for(let k=0;k<3;k++){
      let x=k*W/3,z=(j+.5)*D/29-.5;
      const path=[];
      for(let n=0;n<80;n++){
        if(x<0||z<0||x>=W-.5||z>=D-.5)break;
        const i=ix([Math.round(x),y,Math.round(z)]);
        if(!grid.mask[i])break;
        path.push([px(x),py(z)]);
        x+=v[3*i]*.18;z+=v[3*i+2]*.18;
      }
      if(path.length>4)paths.push(path);
    }
  }
  function paintSlice(c,y){
    const image=tc.createImageData(W,D);
    for(let z=0;z<D;z++)for(let x=0;x<W;x++){
      const i=ix([x,y,z]);
      const value=sound?field.raw[time.value*N+i]:Math.hypot(...field.vectors.subarray(i*3,i*3+3))/field.slicePeak;
      image.data.set([...rgb(value),255],4*((D-z-1)*W+x));
    }
    tc.putImageData(image,0,0);
    c.imageSmoothingEnabled=false;c.drawImage(tiny,X,Y,L,L);
    for(let x=0;x<W;x++){
      const count=Math.min(D,Math.ceil(grid.depth[x+W*y]-.5)),h=(D-count)*R;
      c.fillStyle='#101f29';c.fillRect(X+x*R,Y,R,h);
      if(h){
        c.fillStyle='#203746';c.fillRect(X+x*R,Y,1,h);
        c.fillStyle='#9bbbc9';c.fillRect(X+x*R,Y+h-1,R,2);
      }
    }
    for(let j=0;j<=W;j+=5){
      line(c,[[X+j*R,Y],[X+j*R,Y+L]],'#ffffff16');
      line(c,[[X,Y+j*R],[X+L,Y+j*R]],'#ffffff16');
    }
    text(c,X,Y+L+25,'CAMERA SIDE',16);
    text(c,X+L-130,Y+L+25,(grid.h*W).toFixed(2)+' m wide',16);
  }
  function base(){
    const y=+cut.value;
    bg.fillStyle='#060e16';bg.fillRect(0,0,900,580);
    inset(bg,y);
    if(sound){
      trace=Array.from({length:last+1},(_,i)=>field.raw[i*N+ix(probe)]);
      peak=Math.max(.0001,...trace.map(Math.abs));
      text(bg,576,320,'RECEIVER  /  Pa',17,cyan);
      line(bg,[[576,463],[870,463]],'#68838c');
      line(bg,trace.map((v,i)=>[576+294*i/last,463-54*v/peak]),cyan,2);
      text(bg,576,549,'Peak |p| '+peak.toFixed(3)+' Pa',17);
      key.innerHTML='−1 Pa <i class="signed"></i> +1 Pa · asinh';
    }else{
      field.slicePeak=0;
      for(let z=0;z<D;z++)for(let x=0;x<W;x++){
        const j=ix([x,y,z])*3;
        field.slicePeak=Math.max(field.slicePeak,Math.hypot(...field.vectors.subarray(j,j+3)));
      }
      paintSlice(bg,y);makePaths(y);
      text(bg,576,322,'SLICE PEAK',17,green);
      text(bg,576,367,(field.slicePeak*speed.value).toFixed(2)+' m/s',34,'white');
      text(bg,576,426,'FLOW RATE',17,green);
      text(bg,576,470,(field.inlet*grid.h**2*speed.value).toFixed(3)+' m³/s',30,'white');
      text(bg,576,533,'Flux mismatch '+(100*Math.abs(field.inlet-field.outlet)/field.inlet).toFixed(3)+'%',16);
      key.innerHTML='0 <i class="speeds"></i> '+(field.slicePeak*speed.value).toFixed(2)+' m/s';
      for(let z=1;z<D;z+=4)for(let x=2;x<W;x+=4){
        const i=ix([x,y,z]);
        if(!grid.mask[i]||Math.hypot(field.vectors[3*i],field.vectors[3*i+2])<.015)continue;
        const a=Math.atan2(-field.vectors[3*i+2],field.vectors[3*i]);
        bg.save();bg.translate(px(x),py(z));bg.rotate(a);
        line(bg,[[-8,0],[8,0],[3,-4],[8,0],[3,4]],'#021423aa',2);bg.restore();
      }
    }
  }
  function draw(){
    ctx.drawImage(under,0,0);
    if(sound){
      paintSlice(ctx,+cut.value);
      for(const [p,tint,letter] of [[source,peach,'S'],[probe,cyan,'R']]){
        const x=px(p[0]),y=py(p[2]);
        if(p[1]!==+cut.value)continue;
        marker(ctx,x,y,'#02090d',13);text(ctx,x-6,y+7,letter,20,tint);
        ctx.strokeStyle=tint;ctx.lineWidth=2;ctx.stroke();
      }
      const x=576+294*time.value/last;
      line(ctx,[[x,402],[x,522]],'#ffffff90');
      text(ctx,576,368,trace[time.value].toFixed(4)+' Pa',32,'white');
    }else{
      paths.forEach((path,j)=>{
        const start=Math.floor((phase*speed.value+j*17)%(path.length+20))-14;
        for(let n=0;n<13;n++){
          const i=start+n;
          if(i<0||i+1>=path.length)continue;
          ctx.globalAlpha=(n+1)/15;
          line(ctx,[path[i],path[i+1]],'white',2.4);
        }
      });
      ctx.globalAlpha=1;
    }
    if(overlay){
      const values=marks.getAttribute('aria-pressed')==='true'?(sound?field.raw:field.vectors):null;
      renderer.overlay(grid,+cut.value,ctx,opacity,sound,source,probe,sound?trace[time.value].toFixed(3):'',values,sound?+time.value:phase*speed.value);
      get('.scene-hud').textContent=(sound?'PRESSURE   '+time.previousElementSibling.textContent:
        'AIRFLOW   '+(field.inlet*grid.h**2*speed.value).toFixed(2)+' m³/s')+'  /  Y '+cut.previousElementSibling.textContent;
    }else display.drawImage(section,0,0);
  }
  function animate(){
    cancelAnimationFrame(tick);
    if(!active||!field||!visible||!panel.open||!playing||loading)return;
    tick=requestAnimationFrame(t=>{
      if(t-clock>32){
        clock=t;
        if(sound){
          time.value=(+time.value+1)%(last+1);
          showValue(time,(time.value*Volume.dt(grid)*1000).toFixed(2)+' ms');
        }
        else phase++;
        draw();
      }
      animate();
    });
  }
  function redraw(){
    labels();
    if(!field||loading||!active)return;
    base();draw();animate();
  }
  function explain(){
    hint.textContent=sound?'Tap air to place the '+(selectProbe?'receiver':'source')+'. S and R appear on their own slices. Time is slowed.':'Top view · Arrows show projected flow. Dark regions are solid. Adjust the slice to inspect another height.';
    if(overlay)hint.textContent=sound?'Tap the pressure plane to place the '+(selectProbe?'receiver':'source')+'. Use Section to inspect the waveform.':'Move the slice through the scene. Arrows show in-plane flow. The optional 3D traces follow the full velocity field. Use Section for flow metrics.';
    if(!sound&&field&&(field.residual>.001||Math.abs(field.inlet-field.outlet)>.001*field.inlet))
      hint.textContent='The flow solver has not converged for this geometry. Treat the displayed values as preliminary.';
  }
  async function solve(){
    if(!active)return;
    const ticket=++serial;
    renderer.clearField();
    loading=true;field=null;animate();labels();
    engine.textContent='Solving…';
    stats.querySelector('.cells').textContent=grid.count.toLocaleString();
    stats.querySelector('.duration').textContent=stats.querySelector('.kernel').textContent='—';
    hint.textContent='Computing the 3D volume…';
    key.textContent='';
    get('.scene-hud').textContent='SOLVING…';
    display.clearRect(0,0,900,580);
    text(display,215,280,'Solving '+grid.count+' air cells…',30,green);
    const cpu=preferences.value==='cpu';
    if(cpu)Compute.release('volume');
    const result=await Compute.volume(Volume.job(grid,sound?source:null),cpu,()=>ticket===serial);
    if(ticket!==serial||!result)return;
    loading=false;backend=result.backend;
    field=sound?result:Volume.velocity(grid,result.raw);
    engine.textContent=backend==='CPU'&&preferences.value==='auto'?'CPU fallback':backend;
    stats.querySelector('.duration').textContent=ms(result.ms);
    stats.querySelector('.kernel').textContent=ms(result.gpuMs);
    explain();redraw();
  }
  function suspend(){
    serial++;active=loading=false;cancelAnimationFrame(tick);
    field=meshRef=grid=null;paths=[];trace=[];
    renderer.clearField();
    Compute.release('volume');
    section.width=under.width=0;
    engine.textContent='—';
  }
  function set(mode,mesh,near,isOverlay,alpha){
    const was=active,prev=sound;
    overlay=isOverlay;opacity=alpha;
    active=mode===5||mode===6;sound=mode===6;
    marks.hidden=!active||!overlay;
    marks.textContent=sound?'Pressure points':'3D traces';
    get('.scene-hud').hidden=!active||!overlay;
    stats.hidden=ui.hidden=!active;
    if(!active){
      if(was){
        suspend();
        hint.textContent='Tap the reconstructed surface to move the heater.';
      }
      if(!mesh)source=probe=null;
      return;
    }
    const changed=mesh!==meshRef;
    if(changed){
      if(!section.width)section.width=under.width=canvas.width;
      meshRef=mesh;
      grid=Volume.domain(mesh,near);
      if(!source||!grid.mask[ix(source)]||!grid.mask[ix(probe)])resetPoints();
    }
    pick.hidden=time.parentElement.hidden=!sound;
    speed.parentElement.hidden=sound;
    if(changed||!was||prev!==sound)solve();
    else if(!loading){explain();redraw()}
  }
  function place(x,y){
    if(!active)return false;
    if(loading||!sound)return true;
    if(overlay){
      const hit=renderer.sectionPoint(x,y);
      if(!hit){hint.textContent='Tap the colored plane, or switch to Section for a top view.';return true}
      [x,y]=hit;
    }
    if(sound&&!loading&&x>=X&&x<X+L&&y>=Y&&y<Y+L){
      const point=[Math.floor((x-X)/R),+cut.value,D-1-Math.floor((y-Y)/R)];
      if(!grid.mask[ix(point)])hint.textContent='Solid boundary. Select a point in the air region.';
      else if(selectProbe){probe=point;explain();redraw()}
      else{source=point;time.value=10;solve()}
    }
    return true;
  }
  cut.oninput=speed.oninput=redraw;
  time.oninput=()=>{playing=false;redraw()};
  motion.onclick=()=>{playing=!playing;redraw()};
  for(const [i,b] of [...pick.children].entries())b.onclick=()=>{selectProbe=Boolean(i);labels();explain()};
  get('.restore').onclick=()=>{
    if(!active)return;
    cut.value=14;speed.value=1;time.value=19;selectProbe=false;resetPoints();solve();
  };
  stats.querySelector('button').onclick=preferences.onchange=solve;
  window.addEventListener('compute-lost',()=>{if(active&&!loading&&backend==='WebGPU')solve()});
  ui.hidden=true;
  return {set,place,suspend,visibility(on){visible=on;animate()}};
}

