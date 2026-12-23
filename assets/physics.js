// SI units unless noted. Deterministic, indexed frames allow time scrubbing.
const Physics = (() => {
  function pack(amps, cooling) {
    const current = new Float64Array(848), heat = current.slice();
    for (let s=0; s<53; s++) {
      let sum=0;
      for (let p=0;p<16;p++) {
        const i=s*16+p;
        // Equal open-circuit voltages. Synthetic resistance distribution.
        const r=.018*(1+.09*Math.sin(i*17)+.48*Math.exp(-((s-34)**2+(p-6)**2)/19));
        current[i]=1/r;
        sum+=current[i];
      }
      for(let i=s*16;i<(s+1)*16;i++){
        current[i]*=amps/sum;
        heat[i]=current[i]*amps/sum;
      }
    }
    let t=current.slice().fill(25), next=t.slice();
    const frames=[];
    for(let step=0;step<=180;step++){
      frames.push({time:step*5,t:t.slice(),value:Math.max(...t)});
      for(let i=0;i<t.length;i++){
        const y=i%16;
        const flux=(i>=16?t[i-16]-t[i]:0)+(i<832?t[i+16]-t[i]:0)+
          (y?t[i-1]-t[i]:0)+(y<15?t[i+1]-t[i]:0);
        const edge=Number(!y||y===15)+Number(i<16||i>=832);
        next[i]=t[i]+5/65*(heat[i]+.24*flux-(.045+edge*cooling)*(t[i]-25));
      }
      [t,next]=[next,t];
    }
    return {frames,current,heat};
  }

  function sonar(speed,frequency) {
    const frames=[];
    for(let i=0;i<=300;i++){
      const a=i/300*2*Math.PI, time=a/speed;
      const point=[2.8+1.45*Math.cos(a),1.4*Math.sin(a),1.2+.68*Math.sin(2*a)];
      const velocity=[-1.45*Math.sin(a),1.4*Math.cos(a),1.36*Math.cos(2*a)].map(v=>v*speed);
      const range=Math.hypot(...point);
      const radial=point.reduce((sum,x,k)=>sum+x*velocity[k],0)/range;
      frames.push({time,point,range,radial,value:-2*frequency*radial/(343+radial)});
    }
    return {frames,frequency};
  }

  // Linear triangular plane-stress elements on a 1 mm grid, unit thickness.
  // Fix the origin and one transverse DOF to remove rigid motion only.
  const nx=32, ny=14, count=(nx+1)*(ny+1);
  let system;
  function assemble(){
    const E=70000, nu=.33, D=E/(1-nu*nu), G=E/(2*(1+nu));
    const n=count*2, band=2*(nx+2)+1;
    const K=Array.from({length:n},()=>new Float64Array(band+1));
    const elements=[];
    function triangle(nodes){
      const x=nodes.map(k=>k%(nx+1)),y=nodes.map(k=>Math.floor(k/(nx+1)));
      // Counterclockwise unit right triangles, twice the area is one.
      const dx=[y[1]-y[2],y[2]-y[0],y[0]-y[1]];
      const dy=[x[2]-x[1],x[0]-x[2],x[1]-x[0]];
      const ids=nodes.flatMap(k=>[2*k,2*k+1]);
      const B=ids.map((id,j)=>j%2?[0,dy[j>>1],dx[j>>1]]:[dx[j>>1],0,dy[j>>1]]);
      const DB=B.map(([a,b,c])=>[D*(a+nu*b),D*(b+nu*a),G*c]);
      ids.forEach((r,i)=>ids.forEach((s,j)=>{
        if(r>=s)K[r][r-s]+=.5*B[i].reduce((sum,v,k)=>sum+v*DB[j][k],0);
      }));
      elements.push({nodes,ids,DB});
    }
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
      const a=y*(nx+1)+x,b=a+nx+1;
      triangle([a,a+1,b+1]);triangle([a,b+1,b]);
    }
    const fixed=[0,1,2*nx+1];
    for(const j of fixed){
      K[j].fill(0);K[j][0]=1;
      for(let i=j+1;i<=Math.min(n-1,j+band);i++)K[i][i-j]=0;
    }
    // Banded Cholesky, reused for every heat step and scan pattern.
    for(let i=0;i<n;i++)for(let j=Math.max(0,i-band);j<=i;j++){
      let v=K[i][i-j];
      for(let k=Math.max(0,i-band);k<j;k++)v-=K[i][i-k]*K[j][j-k];
      K[i][i-j]=i===j?Math.sqrt(v):v/K[j][0];
    }
    function solve(strain){
      const u=new Float64Array(n);
      for(let e=0;e<elements.length;e++){
        const {ids,DB}=elements[e];
        for(let j=0;j<6;j++)u[ids[j]]+=.5*strain[e]*(DB[j][0]+DB[j][1]);
      }
      fixed.forEach(k=>u[k]=0);
      for(let i=0;i<n;i++){
        for(let k=1;k<=Math.min(i,band);k++)u[i]-=K[i][k]*u[i-k];
        u[i]/=K[i][0];
      }
      for(let i=n-1;i>=0;i--){
        for(let k=1;k<=Math.min(n-1-i,band);k++)u[i]-=K[i+k][k]*u[i+k];
        u[i]/=K[i][0];
      }
      const stress=new Float64Array(elements.length);
      for(let e=0;e<elements.length;e++){
        const {ids,DB}=elements[e];
        let a=-E/(1-nu)*strain[e],b=a,c=0;
        for(let j=0;j<6;j++){
          const v=u[ids[j]];
          a+=DB[j][0]*v;b+=DB[j][1]*v;c+=DB[j][2]*v;
        }
        stress[e]=Math.sqrt(a*a-a*b+b*b+3*c*c);
      }
      return {stress,u};
    }
    return {elements,solve};
  }
  function scanPath(pattern){
    const path=[];
    const rows=pattern===1?[3,11,5,9,7]:[3,5,7,9,11];
    rows.forEach((y,r)=>{
      for(let j=0;j<27;j++)path.push([r%2?29-j:3+j,y]);
    });
    return path;
  }
  // Node-centred control volumes at insulated boundaries are half width.
  // Reflection doubles the remaining normal flux on each boundary.
  function insulatedLaplacian(T,i){
    const x=i%(nx+1),y=Math.floor(i/(nx+1)),t=T[i];
    return (x?T[i-1]:T[i+1])+(x<nx?T[i+1]:T[i-1])+
      (y?T[i-nx-1]:T[i+nx+1])+(y<ny?T[i+nx+1]:T[i-nx-1])-4*t;
  }
  function* scanFrames(power,pattern){
    system ||= assemble();
    const {elements,solve}=system;
    const path=scanPath(pattern);
    let T=new Float64Array(count), next=T.slice();
    const peak=T.slice(),frames=[];
    // Temperature rise above ambient. Explicit diffusion, insulated edges,
    // uniform loss to substrate. Source off while changing tracks.
    for(let frame=0;frame<=200;frame++){
      const row=Math.floor(frame/30), pos=frame%30;
      const head=row<5&&pos<27?path[row*27+pos]:null;
      for(let sub=0;sub<4;sub++){
        for(let i=0;i<count;i++){
          const x=i%(nx+1),y=Math.floor(i/(nx+1));
          const lap=insulatedLaplacian(T,i);
          const source=head?power*.25*Math.exp(-((x-head[0])**2+(y-head[1])**2)/1.6):0;
          next[i]=T[i]+.12*lap-.025*T[i]+source;
          peak[i]=Math.max(peak[i],next[i]);
        }
        [T,next]=[next,T];
      }
      if(frame===200)T.fill(0); // Fully cooled limit, not another finite step.
      const temp=new Float64Array(elements.length);
      const strain=temp.map((_,e)=>{
        const [a,b,c]=elements[e].nodes;
        const rise=(T[a]+T[b]+T[c])/3;
        const maxRise=(peak[a]+peak[b]+peak[c])/3;
        temp[e]=25+rise;
        return 23e-6*rise-1.5e-3*Math.min(1,Math.max(0,(maxRise-70)/140));
      });
      const {stress,u}=solve(strain);
      frames.push({temp,stress,u,head,time:(frame+1)*.01,value:Math.max(...stress)});
      yield;
    }
    return {frames,elements,path};
  }
  function scan(power,pattern){
    const steps=scanFrames(power,pattern);
    let step;
    do{step=steps.next()}while(!step.done);
    return step.value;
  }
  // Yield to input and visibility callbacks during longer CPU solves.
  async function scanAsync(power,pattern,current){
    const steps=scanFrames(power,pattern);
    let start=performance.now();
    while(current()){
      const step=steps.next();
      if(step.done)return step.value;
      if(performance.now()-start>=12){
        await new Promise(resolve=>setTimeout(resolve,0));
        start=performance.now();
      }
    }
    return null;
  }
  return {pack,sonar,scan,scanAsync,scanPath,assemble,insulatedLaplacian,releaseScan(){system=null}};
})();
if(typeof module!=='undefined')module.exports=Physics;

