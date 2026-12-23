(() => {
  const hero=document.querySelector('.visual');
  const images=hero.querySelectorAll('img'),buttons=hero.querySelectorAll('[aria-pressed]');
  const hold=hero.querySelector('.hold');
  const titles=['Coolant leak detection · AR','Blade stress · XR','SLM twin · Lamb-wave sensing'];
  const reactor=hero.querySelector('.inspect-reactor'),slm=hero.querySelector('.inspect-slm');
  const motion=matchMedia('(prefers-reduced-motion:reduce)');
  const waves=reactorWaves(hero.querySelector('.leak-waves'));
  const fields=[waves,heroField(hero.querySelector('.blade-field')),heroField(hero.querySelector('.plate-field'))];
  let visible=false,paused=motion.matches,index=0,timer,preview=false;
  function syncWaves(){fields.forEach((f,i)=>f.sync(visible&&index===i,!paused||preview))}
  function show(i){
    index=i;
    hero.querySelector('.inspect-blade').hidden=i!==1;
    reactor.hidden=i!==0;
    syncWaves();
    slm.hidden=i!==2;
    images.forEach((img,k)=>{
      img.setAttribute('aria-hidden',i!==k);
      buttons[k].setAttribute('aria-pressed',i===k);
    });
    hero.querySelector('span').textContent='0'+(i+1)+' / '+titles[i]+' concept';
  }
  function cycle(stop,animatePreview=false){
    clearInterval(timer);
    paused=stop;
    preview=animatePreview;
    syncWaves();
    hold.textContent=stop&&!preview?'▶':'Ⅱ';
    hold.setAttribute('aria-label',preview?'Pause animation':stop?'Start rotation':'Pause rotation');
    if(!stop&&visible)timer=setInterval(()=>show((index+1)%3),6500);
  }
  buttons.forEach((b,i)=>b.onclick=()=>{cycle(true,!motion.matches);show(i)});
  hold.onclick=()=>cycle(preview||!paused);
  for(const button of document.querySelectorAll('.inspect-reactor,.inspect-slm,.inspect-blade')){
    const detail=document.getElementById(button.getAttribute('aria-controls'));
    if(hero.contains(button))button.onfocus=()=>cycle(true);
    button.onclick=()=>{
      if(hero.contains(button))cycle(true);
      detail.showModal();
      detail.scrollTop=0;
    };
    detail.onclick=e=>{if(e.target===detail)detail.close()};
  }
  motion.addEventListener('change',e=>{if(e.matches)cycle(true)});
  show(0);
  cycle(paused);
  observeDemo(hero,(on,moving)=>{visible=on&&moving;cycle(paused,preview)});
})();

const GrainModel=(()=>{
  const freq=Array.from({length:39},(_,i)=>2+i);
  const ks=freq.map(f=>2*Math.PI*f/5900); // inverse micrometres
  // Quadrature over standard-normal z. Number density weighted by grain volume.
  function spectrum(median,sigma){
    const bins=new Float64Array(ks.length);
    for(let j=-32;j<=32;j++){
      const z=j/6, a=median*.5*Math.exp(sigma*z),weight=Math.exp(-z*z/2)*a**6;
      for(let i=0;i<ks.length;i++)bins[i]+=weight/(1+4*ks[i]**2*a*a)**2;
    }
    // Overall gain is unknown, so remove the mean log power.
    let avg=0;
    for(let i=0;i<bins.length;i++)avg+=(bins[i]=10*Math.log10(bins[i]*ks[i]**4));
    return bins.map(x=>x-avg/bins.length);
  }
  let library;
  function fit(samples){
    if(!library){
      library=[];
      for(let m=10;m<=140;m+=2)for(let s=5;s<=65;s+=2)
        library.push({m,s:s/100,curve:spectrum(m,s/100)});
    }
    const mean=samples.reduce((a,b)=>a+b,0)/samples.length;
    let best=Infinity,estimate;
    function evaluate(item){
      let error=0;
      for(let i=0;i<samples.length;i++)error+=(samples[i]-mean-item.curve[i])**2;
      if(error<best){best=error;estimate=item}
    }
    for(const item of library)evaluate(item);
    // Refine between library entries along the coupled size/width valley.
    for(const scale of [1,.2,.04]){
      const center=estimate;
      for(let i=-6;i<=6;i++)for(let j=-4;j<=4;j++){
        const m=center.m+i*scale,s=center.s+j*.01*scale;
        if(m>=10&&m<=140&&s>=.05&&s<=.65)evaluate({m,s,curve:spectrum(m,s)});
      }
    }
    return {...estimate,error:Math.sqrt(best/samples.length),mean};
  }
  return {spectrum,fit,freq,release(){library=null}};
})();
(()=>{
  const panel=document.querySelector('#grain'),ctx=panel.querySelector('canvas').getContext('2d');
  const controls=Array.from(panel.querySelectorAll('input'));
  const noise=()=>GrainModel.freq.map(()=>Math.sqrt(-2*Math.log(1-Math.random()))*Math.cos(Math.random()*Math.PI*2));
  let active=false,samples=noise();
  function refresh(){
    if(!active)return;
    const [m,s,n]=controls.map(e=>+e.value);
    controls.forEach((e,i)=>showValue(e,[m+' µm',(s/100).toFixed(2),n+' dB'][i]));
    const obs=GrainModel.spectrum(m,s/100).map((v,i)=>v+n*samples[i]);
    const fit=GrainModel.fit(obs);
    panel.querySelector('.readout').innerHTML='<span>Fitted median<strong>'+fit.m.toFixed(1)+' µm</strong></span><span>Fitted σ<strong>'+fit.s.toFixed(2)+'</strong></span>';
    panel.querySelector('.fit-info').textContent='Fit RMSE '+fit.error.toFixed(2)+' dB · Estimated 10th–90th percentile range '+[ -1,1 ].map(k=>(fit.m*Math.exp(k*1.28155*fit.s)).toFixed(1)).join('–')+' µm. '+(fit.s<=.05||fit.s>=.65||fit.m===10||fit.m===140?'Fit is at a search limit.':'');
    const compact=ctx.canvas.clientWidth<520;
    ctx.canvas.height=compact?710:480;
    function plot(top,title,x0,x1,y0,y1){
      ctx.fillStyle='#f0f4f5';ctx.font=compact?'32px Arial':'21px Arial';ctx.textAlign='left';
      ctx.fillText(title,68,top);
      ctx.font=compact?'28px monospace':'17px monospace';ctx.textAlign='center';
      const left=compact?106:68,height=compact?218:140;
      const point=(x,y)=>[left+(766-left)*(x-x0)/(x1-x0),top+31+height-height*(y-y0)/(y1-y0)];
      for(let j=0;j<=4;j++){
        const x=x0+(x1-x0)*j/4;
        const [u,v]=point(x,y0);
        ctx.fillStyle='#26404e';ctx.fillRect(u,v-height,1,height);
        ctx.fillStyle='#bdcdd2';ctx.fillText(x.toFixed(1),u,v+(compact?37:25));
      }
      for(let j=0;j<=2;j++){
        const y=y0+(y1-y0)*j/2,v=point(x0,y)[1];
        ctx.fillStyle='#26404e';ctx.fillRect(left,v,766-left,1);
        ctx.fillStyle='#bdcdd2';ctx.fillText(y.toFixed(1),left/2,v+5);
      }
      return point;
    }
    function line(points,dash){
      ctx.beginPath();points.forEach(pt=>ctx.lineTo(...pt));
      ctx.lineWidth=3;ctx.strokeStyle=dash?'#d6dade':'#caff16';ctx.setLineDash(dash?[7,6]:[]);ctx.stroke();ctx.setLineDash([]);
    }
    const P=plot(compact?40:28,'Relative backscatter (dB)   /   Frequency (MHz)',2,40,Math.floor(Math.min(...obs))-2,Math.ceil(Math.max(...obs))+2);
    line(GrainModel.freq.map((f,i)=>P(f,fit.curve[i]+fit.mean)));
    ctx.fillStyle='#59dff3';
    GrainModel.freq.forEach((f,i)=>{ctx.beginPath();ctx.arc(...P(f,obs[i]),3.8,0,2*Math.PI);ctx.fill()});
    const pdf=(x,a,b)=>x?Math.exp(-.5*(Math.log(x/a)/b)**2)/(x*b*Math.sqrt(2*Math.PI)):0;
    const curve=(a,b)=>Array.from({length:601},(_,i)=>100*pdf(i/2,a,b));
    const truth=curve(m,s/100),inverted=curve(fit.m,fit.s);
    const Q=plot(compact?393:268,'Size density (% / µm)   /   Diameter (µm)',0,300,0,Math.max(...truth,...inverted)*1.1);
    line(inverted.map((v,i)=>Q(i/2,v)));line(truth.map((v,i)=>Q(i/2,v)),true);
  }
  controls.forEach(e=>e.oninput=refresh);
  observeDemo(panel,on=>{
    if(on===active)return;
    active=on;
    if(on)refresh();
    else{GrainModel.release();releaseCanvas(ctx.canvas)}
  });
  window.addEventListener('resize',refresh);
  panel.querySelector('button').onclick=()=>{samples=noise();refresh()};
  panel.querySelectorAll('button')[1].onclick=()=>{controls.forEach(e=>e.value=e.defaultValue);refresh()};
})();
