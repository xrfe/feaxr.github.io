// Inference runs off the UI thread. The worker receives pixels, never a file URL.
function depthWorker(){
  let session;
  onmessage=async({data})=>{
    try{
      if(!session){
        const moduleURL=URL.createObjectURL(new Blob([data.module],{type:'text/javascript'}));
        ort.env.wasm.numThreads=1;
        const wasmURL=URL.createObjectURL(new Blob([data.wasm],{type:'application/wasm'}));
        ort.env.wasm.wasmPaths={mjs:moduleURL,wasm:wasmURL};
        
        session=await ort.InferenceSession.create(data.weights,{executionProviders:['wasm']});
        URL.revokeObjectURL(moduleURL);URL.revokeObjectURL(wasmURL);
      }
      const input=new ort.Tensor('float32',data.pixels,[1,3,data.h,data.w]);
      const outputs=await session.run({[session.inputNames[0]]:input});
      const tensor=outputs[session.outputNames[0]];
      const depth=tensor.data.slice();
      postMessage({depth,w:tensor.dims.at(-1),h:tensor.dims.at(-2)},[depth.buffer]);
    }catch(e){postMessage({error:String(e)})}
  };
}
function loadLocal(src){
  return new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=src;
    script.onload=()=>{script.remove();resolve()};
    script.onerror=()=>{script.remove();reject(Error('Failed to load '+src))};
    document.head.append(script);
  });
}
// Share only in-flight script loads, including a rapid close/reopen.
let loadingModel;
const weightFiles=[
  "assets/depth/weights-fcf51f1b2303-1.js",
  "assets/depth/weights-fcf51f1b2303-2.js",
  "assets/depth/weights-fcf51f1b2303-3.js"
];
function depthAssets(){
  return loadingModel??=Promise.allSettled(['assets/depth/runtime.js',...weightFiles].map(loadLocal))
    .then(results=>{
      const failed=results.find(r=>r.status==='rejected');
      if(failed)throw failed.reason;
      const parts=window.feaxrWeightParts;
      if(!weightFiles.every((_,i)=>typeof parts?.[i]==='string'))throw Error('Incomplete depth model');
      return [...window.runtimeBundle,parts];
    }).finally(()=>{loadingModel=window.runtimeBundle=window.feaxrWeightParts=null});
}
function decodeBase64(s){
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(s);
  const binary=atob(s),bytes=new Uint8Array(binary.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
}
function assembleWeights(parts){
  const bytes=new Uint8Array(27258801);
  let offset=0;
  for(const part of parts){
    const block=decodeBase64(part);
    bytes.set(block,offset);
    offset+=block.length;
  }
  if(offset!==bytes.length)throw Error('Invalid depth model length');
  return bytes;
}
async function estimateDepth(bitmap,signal,onLoaded){
  const image=document.createElement('canvas');
  const scale=350/Math.max(bitmap.width,bitmap.height);
  const w=image.width=14*Math.max(7,Math.round(bitmap.width*scale/14));
  const h=image.height=14*Math.max(7,Math.round(bitmap.height*scale/14));
  const context=image.getContext('2d');
  context.drawImage(bitmap,0,0,w,h);
  const rgba=context.getImageData(0,0,w,h).data;
  const pixels=new Float32Array(w*h*3);
  for(let i=0;i<w*h;i++)for(let k=0;k<3;k++)
    pixels[i+w*h*k]=(rgba[i*4+k]/255-[.485,.456,.406][k])/[.229,.224,.225][k];
  const data={pixels,w,h},transfer=[pixels.buffer];
  image.width=0;
  const [ortCode,module,wasm,weights]=await depthAssets();
  signal.throwIfAborted();
  onLoaded();
  data.module=module;data.wasm=decodeBase64(wasm);data.weights=assembleWeights(weights);
  transfer.push(data.wasm.buffer,data.weights.buffer);
  const url=URL.createObjectURL(new Blob([ortCode,'\n(',depthWorker.toString(),')()'],{type:'text/javascript'}));
  let thread,timeout,abort;
  try{
    thread=new Worker(url);
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason);
      signal.addEventListener('abort',abort,{once:true});
      timeout=setTimeout(()=>reject(Error('Depth estimation timed out')),90000);
      thread.onerror=e=>reject(Error(e.message));
      thread.onmessage=e=>e.data.error?reject(Error(e.data.error)):resolve(e.data);
      thread.postMessage(data,transfer);
    });
  }finally{
    clearTimeout(timeout);
    signal.removeEventListener('abort',abort);
    thread?.terminate();
    URL.revokeObjectURL(url);
  }
}

// Map relative disparity to the chosen near and far planes, then back-project.
function surfaceMesh(pred,aspect,near){
  const nx=Math.max(12,Math.round(72*Math.min(1,aspect)));
  const ny=Math.max(12,Math.round(72*Math.min(1,1/aspect)));
  const {depth,w,h}=pred;
  let lo=Infinity,hi=-Infinity;
  for(const v of depth){lo=Math.min(v,lo);hi=Math.max(v,hi)}
  if(!Number.isFinite(hi-lo))throw Error('Invalid depth values');
  const points=[],faces=[];
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const u=i/nx,v=j/ny;
    const d=(depth[Math.round(v*(h-1))*w+Math.round(u*(w-1))]-lo)/(hi-lo||1);
    const z=3*near/(1+2*d);
    const a=points.length;
    points.push([(u-.5)*z*2/Math.sqrt(3),(v-.5)*z*2/Math.sqrt(3)/aspect,z,u,v,d]);
    if(j&&i)faces.push([a-nx-2,a-1,a],[a-nx-2,a,a-nx-1]);
  }
  return {points,faces,nx,ny,aspect};
}

// P1 surface FEM. Local diffusion weights are half the opposite cotangent.
// Lumped heat loss makes the insulated-boundary system positive definite.
function heatSolve(mesh,source,power){
  const {points,faces}=mesh,n=points.length;
  const area=new Float64Array(n),diag=area.slice(),edges=[];
  const distance=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
  for(const tri of faces){
    const [i,j,k]=tri;
    const a=distance(points[j],points[k]),b=distance(points[i],points[k]),c=distance(points[i],points[j]);
    const fourArea=Math.sqrt(Math.max(1e-24,4*b*c-(b+c-a)**2));
    const opposite=[a,b,c];
    for(let q=0;q<3;q++){
      const u=tri[(q+1)%3],v=tri[(q+2)%3];
      const weight=.5*(a+b+c-2*opposite[q])/fourArea;
      edges.push([u,v,weight]);
      diag[u]+=weight;diag[v]+=weight;area[tri[q]]+=fourArea/12;
    }
  }
  const x=new Float64Array(n),r=x.slice(),p=x.slice(),ap=x.slice();
  const dot=(a,b)=>{let s=0;for(let i=0;i<n;i++)s+=a[i]*b[i];return s};
  let sum=0;
  for(let i=0;i<n;i++){
    diag[i]+=8*area[i];
    sum+=(r[i]=area[i]*Math.exp(-distance(points[source],points[i])/(2*.085**2)));
  }
  for(let i=0;i<n;i++){
    r[i]*=power/sum;p[i]=r[i]/diag[i];
  }
  let rz=dot(p,r),initial=dot(r,r),relative=1;
  for(let it=0;it<800&&relative>1e-12;it++){
    for(let i=0;i<n;i++)ap[i]=8*area[i]*p[i];
    for(let e=0;e<edges.length;e++){
      const [u,v,w]=edges[e],flow=w*(p[u]-p[v]);
      ap[u]+=flow;ap[v]-=flow;
    }
    const alpha=rz/dot(p,ap);
    let next=0;
    for(let i=0;i<n;i++){
      x[i]+=alpha*p[i];r[i]-=alpha*ap[i];next+=r[i]*r[i]/diag[i];
    }
    relative=dot(r,r)/initial;
    for(let i=0;i<n;i++)p[i]=r[i]/diag[i]+next/rz*p[i];
    rz=next;
  }
  if(!(relative<1e-8))throw Error('Solver did not converge. Try a different view.');
  return {temperature:x.map(v=>v+20),loss:8*dot(x,area),residual:Math.sqrt(relative)};
}

(()=>{
  const panel=document.querySelector('#spatial'),find=s=>panel.querySelector(s);
  const canvas=find('canvas'),ctx=canvas.getContext('2d');
  const box=find('.console'),dialog=find('#scene-dialog'),expandButton=find('.expand');
  const change=find('.change'),choices=find('#image-choices');
  function showChoices(on){
    choices.hidden=!on;
    change.setAttribute('aria-expanded',on);
  }
  change.onclick=()=>showChoices(choices.hidden);
  const modes=['Photo','Depth','Mesh','Heat','3D','Airflow','Acoustics'].map(title=>
    Array.from(panel.querySelectorAll('.modes button')).find(b=>b.textContent===title));
  const texture=document.createElement('canvas');
  texture.width=960;texture.height=640;
  const [camera,library]=panel.querySelectorAll('input[type=file]');
  const [angle,near,power,tilt]=panel.querySelectorAll('.instruments input[type=range]');
  const zoom=find('.zoom'),opacity=find('.opacity');
  const renderer=sceneRenderer(canvas,ctx,texture);
  const volume=fieldView(panel,canvas,ctx,renderer);
  const projection=find('.projection'),tools=find('.orbit-tools');
  let overlay=true;
  const progress=find('.progress'),build=find('.analyse');
  let photo,pred,mesh,solution,source,mode=0,busy=false,version=0;
  function controls(){
    // Preserve the layout while the offscreen mesh is released and restored.
    const ready=!!(mesh||pred);
    find('.modes').hidden=!ready;
    find('.setup').hidden=ready;
    build.textContent=busy?'Building mesh…':file?'Build 3D mesh':'Try the workbench';
    find('.example').hidden=!file;
    find('.explore-flow').hidden=!ready||mode!==4;
    change.hidden=!ready;
    find('.export').hidden=!ready;
    angle.parentElement.hidden=!mode||(mode>=5&&!overlay);
    near.parentElement.hidden=!ready;
    power.parentElement.hidden=mode!==3;
    if(!ready)showChoices(true);
    modes.forEach((button,i)=>{
      button.disabled=busy||!photo||(i>0&&!mesh);
      button.setAttribute('aria-pressed',mode===i);
    });
    [angle,near,power].forEach((e,i)=>{
      e.disabled=busy||!mesh;
      showValue(e,e.value+['°',' m',' W'][i]);
    });
    const plane=(mode>=5&&!overlay)||!mode;
    canvas.classList.toggle('orbiting',mode>0&&!plane&&!busy);
    tools.hidden=!mode&&!dialog.open;
    projection.hidden=mode<5;
    tilt.parentElement.hidden=plane;
    for(const [i,b] of [...projection.children].entries())b.setAttribute('aria-pressed',overlay===(i===0));
    for(const [slider,unit] of [[zoom,'%'],[opacity,'%'],[tilt,'°']]){
      showValue(slider,slider.value+unit);
      slider.disabled=busy||!mesh;
    }
    opacity.parentElement.hidden=plane||(mode!==3&&mode<5);
    find('.lens').hidden=find('.orbit-note').hidden=find('.home-view').hidden=plane;
    build.disabled=busy||!photo;
    find('.export').disabled=busy||!mesh;
    find('.capture').disabled=find('.file').disabled=find('.example').disabled=busy;
  }
  function draw(){
    if(!active)return;
    controls();
    if(mode)renderer.prepare(mesh,solution,mode,{yaw:+angle.value,pitch:+tilt.value,zoom:zoom.value/100,near:+near.value,alpha:opacity.value/100});
    else renderer.invalidate();
    volume.set(mode,mesh,+near.value,overlay,opacity.value/100);
    if(mode>=5)return;
    if(mesh&&mode<5)progress.textContent=mode===3?'CPU FEM · '+heatTime+' ms · Tap the surface to move the heater.':
      mode===0?'Original image · Select a view above to inspect the model.':'Select Heat, Airflow or Acoustics to explore a field.';
    ctx.clearRect(0,0,900,580);
    const key=find('.key');
    if(!photo)return;
    if(!mode){
      const scale=Math.min(900/photo.width,580/photo.height);
      const w=photo.width*scale,h=photo.height*scale;
      ctx.drawImage(photo,(900-w)/2,(580-h)/2,w,h);
      key.textContent='Input image · Local processing';
      return;
    }
    const {temperature}=solution,max=Math.max(...temperature);
    renderer.render(mode,source,solution,opacity.value/100);
    key.innerHTML=mode===3?'20 °C <i></i> '+max.toFixed(1)+' °C':mode===4?'Estimated surface · Drag to explore depth':mode===2?mesh.faces.length+' triangles · '+mesh.points.length+' vertices':'Far <i></i> Near';
  }
  let heatTime;
  function solve(rebuild){
    const start=performance.now();
    if(rebuild)mesh=surfaceMesh(pred,photo.width/photo.height,+near.value);
    source??=Math.floor(mesh.points.length/2);
    try{
      solution=heatSolve(mesh,source,+power.value);
      heatTime=(performance.now()-start).toFixed(0);
    }catch(e){pred=mesh=null;mode=0;progress.textContent=e.message}
    draw();
  }
  // Offscreen, retain just the compressed input and the small depth estimate
  // needed to restore the user's work. Explicit close forgets both.
  let active=false,file=null,inference,loadingPhoto,benchLoad;
  function benchSource(){
    return benchLoad??=loadLocal('assets/studio.js').then(()=>window.studioPhoto)
      .finally(()=>{benchLoad=window.studioPhoto=null});
  }
  async function loadPhoto(next,restore=false){
    const id=++version;
    if(!active){
      if(panel.open){file=next;pred=source=null;mode=0}
      return;
    }
    const img=new Image();
    loadingPhoto=img;
    const url=next&&URL.createObjectURL(next);
    try{
      const src=url||await benchSource();
      if(id!==version)return;
      img.src=src;
      await img.decode();
      if(id!==version)return;
      renderer.invalidate();
      texture.width=960;
      texture.getContext('2d').drawImage(img,0,0,texture.width,texture.height);
      file=next;photo=img;
      if(!restore){
        if(dialog.open)expand(false);
        showChoices(true);
        overlay=true;zoom.value=100;tilt.value=angle.value=0;
        near.value=next ? 1 : .4;
        pred=mesh=solution=source=null;mode=0;
      }
      if(pred){solve(true);return}
      progress.textContent=next?'Ready for local depth estimation.':'Workbench · Assumed scale for a 25 cm instrument.';
      draw();
    }catch(e){
      if(id===version)progress.textContent=next?'Could not decode image. Try JPEG or PNG.':'Choose a photo to start.';
    }finally{
      if(url)URL.revokeObjectURL(url);
      if(loadingPhoto===img)loadingPhoto=null;
    }
  }
  find('.example').onclick=()=>loadPhoto(null);
  find('.capture').onclick=()=>camera.click();
  find('.file').onclick=()=>library.click();
  for(const input of [camera,library])input.onchange=()=>{
    const next=input.files[0];input.value='';
    if(next){
      if(!active&&panel.open)near.value=1;
      loadPhoto(next);
    }
  };
  build.onclick=async()=>{
    if(!active||busy||!photo||pred)return;
    const id=++version;
    inference=new AbortController();
    const keyboard=build.matches(':focus-visible');
    busy=true;controls();progress.textContent='Loading the depth model and runtime…';
    try{
      const result=await estimateDepth(photo,inference.signal,()=>{
        progress.textContent='Estimating depth on this device…';
      });
      if(id!==version)return;
      pred=result;
      showChoices(false);
      angle.value=0;tilt.value=0;zoom.value=100;mode=4;source=null;solve(true);
      if(mesh&&keyboard&&document.activeElement===document.body){
        busy=false;
        controls();
        modes[4].focus();
      }
    }catch(e){
      if(id!==version)return;
      console.warn(e);progress.textContent='Depth model unavailable. Check the connection and browser memory, then retry.';
    }finally{
      if(id===version){inference=null;busy=false;controls()}
    }
  };
  modes.forEach((b,i)=>b.onclick=()=>{mode=i;draw()});
  find('.explore-flow').onclick=()=>{
    modes[5].click();
    modes[5].focus({preventScroll:true});
    find('.viewport').scrollIntoView({block:'nearest'});
  };
  function cameraChanged(){
    if(!mesh||busy)return;
    if(!mode)mode=4;
    draw();
  }
  angle.oninput=tilt.oninput=zoom.oninput=opacity.oninput=cameraChanged;
  [...projection.children].forEach((button,i)=>button.onclick=()=>{overlay=!i;draw()});
  find('.home-view').onclick=()=>{
    angle.value=0;tilt.value=0;zoom.value=100;cameraChanged();
  };
  // Keep the inline footprint while the same canvas is in the top layer.
  const spacer=document.createElement('div');
  function expand(on){
    if(on===dialog.open)return;
    box.classList.toggle('immersive',on);
    document.documentElement.classList.toggle('scene-open',on);
    expandButton.textContent=on?'Exit view':'Expand';
    expandButton.setAttribute('aria-pressed',on);
    find('.orbit-note').textContent=on?'Drag to orbit · Pinch or scroll to zoom':'Drag to orbit · Pinch to zoom · Expand for wheel zoom';
    if(on){
      box.before(spacer);
      dialog.append(box);
      dialog.showModal();
      box.scrollTop=0;
    }else{
      dialog.close();
      spacer.replaceWith(box);
      controls();
    }
    if(panel.open)expandButton.focus({preventScroll:true});
  }
  expandButton.onclick=()=>{
    if(!dialog.open)spacer.style.height=box.offsetHeight+'px';
    expand(!dialog.open);
  };
  dialog.oncancel=e=>{e.preventDefault();expand(false)};
  dialog.onkeydown=e=>{
    if(e.key!=='Tab')return;
    const stops=[...box.querySelectorAll('button:enabled,input:enabled,[tabindex="0"]')].filter(el=>el.getClientRects().length);
    const first=stops[0],last=stops.at(-1);
    if(e.shiftKey?document.activeElement===first:document.activeElement===last){
      e.preventDefault();
      (e.shiftKey?last:first).focus();
    }
  };
  panel.addEventListener('toggle',()=>{
    if(!panel.open){
      expand(false);
      file=pred=source=null;mode=0;
      overlay=true;zoom.value=100;tilt.value=angle.value=0;near.value=.4;
      volume.set(0,null,+near.value,true,opacity.value/100);
      controls();
    }
  });
  near.oninput=()=>{if(mode===0)mode=2;if(mode>=5)controls();else solve(true)};
  near.onchange=()=>{if(mode>=5)solve(true)};
  power.oninput=()=>{mode=3;solve(false)};
  canvas.onclick=e=>{
    if(!mesh||!mode||busy||moved)return;
    const box=canvas.getBoundingClientRect(),x=(e.clientX-box.left)*900/box.width,y=(e.clientY-box.top)*580/box.height;
    if(volume.place(x,y))return;
    const hit=renderer.pick(x,y);
    if(hit<0)return;
    source=hit;mode=3;solve(false);
  };

  const pointers=new Map();
  let start,moved=false,pending;
  const canOrbit=()=>canvas.classList.contains('orbiting');
  function pose(){
    const [a,b]=pointers.values();
    return {x:a.x,y:a.y,angle:+angle.value,tilt:+tilt.value,zoom:+zoom.value,
      distance:b?Math.max(1,Math.hypot(b.x-a.x,b.y-a.y)):0};
  }
  function updateCamera(){
    if(pending)return;
    pending=requestAnimationFrame(()=>{pending=null;if(canOrbit())cameraChanged()});
  }
  const yaw=value=>((value+540)%360+360)%360-180;
  canvas.onpointerdown=e=>{
    if(!pointers.size)moved=false;
    if(!mesh||!canOrbit()||e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,e);
    start=pose();
    if(pointers.size>1)moved=true;
  };
  canvas.onpointermove=e=>{
    if(!canOrbit()||!pointers.has(e.pointerId))return;
    pointers.set(e.pointerId,e);
    const now=pose(),dx=now.x-start.x,dy=now.y-start.y;
    if(!moved&&Math.hypot(dx,dy)<4)return;
    moved=true;
    if(start.distance)zoom.value=start.zoom*now.distance/start.distance;
    else{
      angle.value=yaw(start.angle+dx*155/canvas.clientWidth);
      tilt.value=start.tilt-dy*110/canvas.clientHeight;
    }
    updateCamera();
  };
  canvas.onlostpointercapture=canvas.onpointercancel=canvas.onpointerup=e=>{
    if(pointers.delete(e.pointerId)&&pointers.size)start=pose();
  };
  canvas.addEventListener('wheel',e=>{
    if(!dialog.open||!canOrbit()||e.ctrlKey||!e.deltaY)return;
    e.preventDefault();
    zoom.value=+zoom.value*Math.exp(-Math.sign(e.deltaY)*.1);
    updateCamera();
  },{passive:false});
  canvas.onkeydown=e=>{
    if(!canOrbit())return;
    switch(e.key){
      case 'ArrowLeft': angle.value=yaw(+angle.value-5);break;
      case 'ArrowRight': angle.value=yaw(+angle.value+5);break;
      case 'ArrowDown': tilt.value=+tilt.value-5;break;
      case 'ArrowUp': tilt.value=+tilt.value+5;break;
      case '+':case '=':zoom.value=+zoom.value+10;break;
      case '-':zoom.value=+zoom.value-10;break;
      default:return;
    }
    e.preventDefault();updateCamera();
  };
  find('.export').onclick=()=>{
    const obj='# FEAXR estimated surface in metres. Assumed near plane '+near.value+' m, horizontal FOV 60 degrees.\n'+
      mesh.points.map(([x,y,z])=>'v '+x+' '+(-y)+' '+(-z)).concat(mesh.faces.map(f=>'f '+f.map(i=>i+1).join(' '))).join('\n');
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([obj],{type:'text/plain'}));
    a.download='feaxr-scene.obj';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
  };
  observeDemo(panel,(on,moving)=>{
    volume.visibility(moving);
    if(on===active)return;
    active=on;
    if(on){
      loadPhoto(file,true);
      return;
    }
    ++version;
    inference?.abort();inference=null;busy=false;
    cancelAnimationFrame(pending);pending=null;
    pointers.clear();start=null;
    if(loadingPhoto)loadingPhoto.removeAttribute('src');
    if(photo)photo.removeAttribute('src');
    photo=loadingPhoto=mesh=solution=null;
    volume.suspend();renderer.invalidate();
    texture.width=0;releaseCanvas(canvas);
    controls();
  });
  controls();
})();



