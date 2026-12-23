// WebGPU compute only. Canvas rendering remains independent of the solver.
const Compute = (() => {
  const cpu=[Physics.pack, Physics.sonar, Physics.scanAsync];
  const sizes=[848*183,301*7,201*2782];
  const passes=[
    [['electrical',7,2],['thermal',7,2,180]],
    [['echoes',5,1]],
    [['diffuse',8,1,804],['strains',14,201],['displace',16,201],['stresses',14,201]]
  ];
  let session, lost=false;
  const failed=new Set();
  const prepared=[];
  const owners=new Set();
  let generation=0;
  function acquire(owner){
    owners.add(owner);
    return session??=open(generation);
  }
  function release(owner){
    if(owner===2)Physics.releaseScan();
    if(!owners.delete(owner))return;
    if(owner==='volume')volumePrograms.clear();
    else{
      const entry=prepared[owner];
      prepared[owner]=null;
      entry?.then(model=>model?.matrix.destroy(),()=>{});
    }
    if(owners.size)return;
    // A deliberate shutdown must not mark a future session as lost.
    const previous=session;
    generation++;session=null;
    previous?.then(gpu=>gpu?.device.destroy(),()=>{});
  }
  async function open(epoch){
    if(!navigator.gpu)return null;
    const adapter=await navigator.gpu.requestAdapter();
    if(epoch!==generation||!adapter||adapter.info?.isFallbackAdapter)return null;
    const timed=adapter.features.has('timestamp-query');
    const device=await adapter.requestDevice({requiredFeatures:timed?['timestamp-query']:[]});
    if(epoch!==generation){device.destroy();return null}
    device.lost.then(()=>{
      if(epoch!==generation)return;
      lost=true;window.dispatchEvent(new Event('compute-lost'));
    });
    const group=device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:16}},
      ...['storage','storage','read-only-storage'].map((type,i)=>({binding:i+1,visibility:GPUShaderStage.COMPUTE,buffer:{type}}))
    ]});
    const layout=device.createPipelineLayout({bindGroupLayouts:[group]});
    return {device,timed,group,layout};
  }

  async function prepare(gpu,id,needed){
    const {device,layout}=gpu;
    const module=device.createShaderModule({code:kernels.common+[kernels.pack,kernels.sonar,kernels.scan][id]});
    const pipelines=await Promise.all(passes[id].map(([entryPoint])=>
      device.createComputePipelineAsync({layout,compute:{module,entryPoint}})));
    if(!needed())return null;
    let mesh,columns;
    if(id===2){
      // One-time CPU setup. Superposition is valid only for fixed linear
      // elastic properties, boundary conditions and mesh connectivity.
      mesh=Physics.assemble();
      const basis=new Float64Array(896);
      columns=new Float32Array(896*990);
      for(let e=0;e<896;e++){
        basis[e]=1;
        columns.set(mesh.solve(basis).u,e*990);
        basis[e]=0;
        if(e%48===47){
          await new Promise(resolve=>setTimeout(resolve,0));
          if(!needed())return null;
        }
      }
    }
    const matrix=device.createBuffer({size:columns?.byteLength??4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    if(columns)device.queue.writeBuffer(matrix,0,columns);
    return {pipelines,matrix,mesh};
  }

  function unpack(id,raw,mesh,pattern){
    if(id===0){
      const frames=Array.from({length:181},(_,i)=>{
        const t=raw.subarray((i+2)*848,(i+3)*848);
        return {time:i*5,t,value:Math.max(...t)};
      });
      return {frames,current:raw.subarray(0,848),heat:raw.subarray(848,1696)};
    }
    if(id===1){
      return {frames:Array.from({length:301},(_,i)=>{
        const [time,x,y,z,range,radial,value]=raw.subarray(7*i,7*i+7);
        return {time,point:[x,y,z],range,radial,value};
      })};
    }
    const path=Physics.scanPath(pattern);
    const frames=Array.from({length:201},(_,i)=>{
      const k=2782*i;
      const temp=raw.subarray(k,k+896),u=raw.subarray(k+896,k+1886),stress=raw.subarray(k+1886,k+2782);
      const head=i<150&&i%30<27?path[Math.floor(i/30)*27+i%30]:null;
      return {time:(i+1)*.01,temp,u,stress,head,value:Math.max(...stress)};
    });
    return {frames,elements:mesh.elements,path};
  }

  async function dispatch(gpu,model,id,a,b,job,current){
    const {device,timed,group}=gpu;
    const {pipelines,matrix,mesh}=model;
    const U=GPUBufferUsage, bytes=(job?.size??sizes[id])*4;
    const buffers=[];
    const alloc=(size,usage)=>{
      const buf=device.createBuffer({size,usage});
      buffers.push(buf);
      return buf;
    };
    let queries;
    // Scope only synchronous encoding, avoiding overlapping async error scopes.
    device.pushErrorScope('validation');
    let pendingError;
    try{
      const stride=device.limits.minUniformBufferOffsetAlignment;
      const steps=job?.steps??[180,1,804][id];
      const params=new ArrayBuffer(steps*stride);
      const floats=new Float32Array(params),words=new Uint32Array(params);
      for(let i=0;i<steps;i++){
        const k=i*stride/4;
        floats[k]=a;floats[k+1]=b;words[k+2]=i;
      }
      const uniform=alloc(params.byteLength,U.UNIFORM|U.COPY_DST);
      device.queue.writeBuffer(uniform,0,params);
      const output=alloc(bytes,U.STORAGE|U.COPY_SRC|U.COPY_DST);
      if(job)device.queue.writeBuffer(output,0,job.initial);
      const scratch=alloc(id===2?(200970+896*201)*4:4,U.STORAGE);
      const read=alloc(bytes+16,U.COPY_DST|U.MAP_READ);
      const bind=device.createBindGroup({layout:group,entries:[
        {binding:0,resource:{buffer:uniform,size:16}},
        ...[output,scratch,matrix].map((buffer,i)=>({binding:i+1,resource:{buffer}}))
      ]});
      const encoder=device.createCommandEncoder();
      if(timed)queries=device.createQuerySet({type:'timestamp',count:2});
      const pass=encoder.beginComputePass(timed?{timestampWrites:{
        querySet:queries,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1
      }}:{});
      (job?.passes??passes[id]).forEach(([,x,y,n=1],k)=>{
        pass.setPipeline(pipelines[k]);
        for(let step=0;step<n;step++){
          pass.setBindGroup(0,bind,[step*stride]);
          pass.dispatchWorkgroups(x,y);
        }
      });
      pass.end();
      if(timed){
        const resolve=alloc(16,U.QUERY_RESOLVE|U.COPY_SRC);
        encoder.resolveQuerySet(queries,0,2,resolve,0);
        encoder.copyBufferToBuffer(resolve,0,read,0,16);
      }
      encoder.copyBufferToBuffer(output,0,read,16,bytes);
      device.queue.submit([encoder.finish()]);
      pendingError=device.popErrorScope();
      const error=await pendingError;
      if(!current())return null;
      if(error)throw error;
      await read.mapAsync(GPUMapMode.READ);
      if(!current())return null;
      const mapped=read.getMappedRange();
      const times=new BigUint64Array(mapped,0,2);
      const gpuMs=timed&&times[1]>times[0]?Number(times[1]-times[0])/1e6:null;
      const raw=new Float32Array(mapped,16).slice();
      read.unmap();
      if(job){
        if(lost||!raw.every(Number.isFinite))throw Error('Invalid volume output');
        return {raw,gpuMs};
      }
      const data=unpack(id,raw,mesh,b);
      if(id===1)data.frequency=b;
      if(lost||!data.frames.every(f=>Number.isFinite(f.value)))throw Error('Invalid compute output');
      return {data,gpuMs};
    }finally{
      if(!pendingError)await device.popErrorScope();
      buffers.forEach(buf=>buf.destroy());
      queries?.destroy();
    }
  }
  async function solve(id,a,b,forceCPU=false,current=()=>true){
    const start=performance.now();
    if(!forceCPU&&!lost&&!failed.has(id)){
      try{
        const gpu=await acquire(id);
        if(!current())return null;
        if(gpu&&!lost){
          if(!prepared[id]){
            const task=prepare(gpu,id,()=>prepared[id]===task&&!lost);
            prepared[id]=task;
          }
          const model=await prepared[id];
          if(!current()||!model)return null;
          const result=await dispatch(gpu,model,id,a,b,null,current);
          if(!current()||!result)return null;
          return {...result,backend:'WebGPU',ms:performance.now()-start};
        }
      }catch(error){
        if(!current())return null;
        failed.add(id);
        console.warn('WebGPU unavailable for this model. Using CPU.',error);
      }
    }
    const data=await cpu[id](a,b,current);
    if(!current())return null;
    return {data,backend:'CPU',ms:performance.now()-start,gpuMs:null};
  }
  const volumePrograms=new Map();
  async function volume(job,forceCPU=false,current=()=>true){
    const start=performance.now();
    if(!forceCPU&&!lost&&!failed.has(job.name)){
      let matrix;
      try{
        const gpu=await acquire('volume');
        if(!current())return null;
        if(gpu&&!lost){
          const {device,layout}=gpu;
          if(!volumePrograms.has(job.name)){
            const module=device.createShaderModule({code:kernels.common+job.shader});
            volumePrograms.set(job.name,device.createComputePipelineAsync({
              layout,compute:{module,entryPoint:job.name}
            }));
          }
          const pipeline=await volumePrograms.get(job.name);
          if(!current())return null;
          matrix=device.createBuffer({size:job.mask.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
          device.queue.writeBuffer(matrix,0,job.mask);
          const r=await dispatch(gpu,{pipelines:[pipeline],matrix},null,0,0,job,current);
          if(!current()||!r)return null;
          return {...r,backend:'WebGPU',ms:performance.now()-start};
        }
      }catch(error){
        if(!current())return null;
        failed.add(job.name);
        console.warn('Volume solver falling back to CPU',error);
      }finally{matrix?.destroy()}
    }
    const raw=await job.cpu(current);
    if(!current())return null;
    return {raw,backend:'CPU',gpuMs:null,ms:performance.now()-start};
  }
  return {solve,volume,release};
})();

