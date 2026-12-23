// Each dispatch completes one independent field or one stencil step.
// Buffer offsets and sizes below are in f32 values, not bytes.
const kernels = {
  common: `
struct Params { a:f32, b:f32, step:u32, pad:u32 }
@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var<storage,read_write> result: array<f32>;
@group(0) @binding(2) var<storage,read_write> work: array<f32>;
@group(0) @binding(3) var<storage,read> response: array<f32>;
`,
  pack: `
// 848 currents, 848 heating powers, 181 temperature fields.
fn conductance(x:u32,y:u32)->f32 {
  let delta=vec2f(f32(x)-34.,f32(y)-6.);
  return 1./(.018*(1.+.09*sin(f32(x*16u+y)*17.)+.48*exp(-dot(delta,delta)/19.)));
}
@compute @workgroup_size(8,8)
fn electrical(@builtin(global_invocation_id) g:vec3u) {
  if(g.x>=53u){return;}
  let i=g.x*16u+g.y;
  var total=0.;
  for(var j=0u;j<16u;j++){total+=conductance(g.x,j);}
  let drop=p.a/total;
  let current=drop*conductance(g.x,g.y);
  result[i]=current;
  result[i+848u]=current*drop;
  result[i+1696u]=25.;
}
@compute @workgroup_size(8,8)
fn thermal(@builtin(global_invocation_id) g:vec3u) {
  if(g.x>=53u){return;}
  let i=g.x*16u+g.y;
  let k=1696u+848u*p.step+i;
  let t=result[k];
  var flux=0.;
  var edges=0.;
  if(g.x>0u){flux+=result[k-16u]-t;}else{edges+=1.;}
  if(g.x<52u){flux+=result[k+16u]-t;}else{edges+=1.;}
  if(g.y>0u){flux+=result[k-1u]-t;}else{edges+=1.;}
  if(g.y<15u){flux+=result[k+1u]-t;}else{edges+=1.;}
  result[k+848u]=t+(result[848u+i]+.24*flux-(.045+edges*p.b)*(t-25.))/13.;
}`,
  sonar: `
@compute @workgroup_size(64)
fn echoes(@builtin(global_invocation_id) g:vec3u) {
  if(g.x>300u){return;}
  let a=f32(g.x)/300.*6.28318530718;
  let point=vec3f(2.8+1.45*cos(a),1.4*sin(a),1.2+.68*sin(2.*a));
  let v=vec3f(-1.45*sin(a),1.4*cos(a),1.36*cos(2.*a))*p.a;
  let r=length(point);
  let radial=dot(point,v)/r;
  let i=7u*g.x;
  result[i]=a/p.a;
  result[i+1u]=point.x;
  result[i+2u]=point.y;
  result[i+3u]=point.z;
  result[i+4u]=r;
  result[i+5u]=radial;
  result[i+6u]=-2.*p.b*radial/(343.+radial);
}`,
  scan: `
// Ping-pong temperature and running peak. Every fourth step stores a
// snapshot for the parallel element and displacement kernels below.
@compute @workgroup_size(64)
fn diffuse(@builtin(global_invocation_id) g:vec3u){
  let i=g.x;
  if(i>=495u){return;}
  let x=i%33u;
  let y=i/33u;
  let k=(p.step%2u)*990u+i;
  let dest=((p.step+1u)%2u)*990u+i;
  let t=work[k];
  var lap=0.;
  // Mirrored ghost nodes for insulated edges and corners.
  if(x>0u){lap+=work[k-1u]-t;}else{lap+=work[k+1u]-t;}
  if(x<32u){lap+=work[k+1u]-t;}else{lap+=work[k-1u]-t;}
  if(y>0u){lap+=work[k-33u]-t;}else{lap+=work[k+33u]-t;}
  if(y<14u){lap+=work[k+33u]-t;}else{lap+=work[k-33u]-t;}
  let frame=p.step/4u;
  let row=frame/30u;
  let j=frame%30u;
  var source=0.;
  if(row<5u && j<27u){
    let track=array<f32,5>(3.,11.,5.,9.,7.);
    let head=vec2f(select(3.+f32(j),29.-f32(j),row%2u==1u),
                   select(3.+2.*f32(row),track[row],p.b>0.));
    let d=vec2f(f32(x),f32(y))-head;
    source=p.a*.25*exp(-dot(d,d)/1.6);
  }
  let next=t+.12*lap-.025*t+source;
  let peak=max(next,work[k+495u]);
  work[dest]=next;
  work[dest+495u]=peak;
  if(p.step%4u==3u){
    let slot=1980u+frame*990u+i;
    work[slot]=select(next,0.,frame==200u);
    work[slot+495u]=peak;
  }
}
fn nodes(e:u32)->vec3u{
  let a=e/2u+e/64u;
  return select(vec3u(a,a+1u,a+34u),vec3u(a,a+34u,a+33u),e%2u==1u);
}
fn average(k:u32,t:vec3u)->f32{
  return (work[k+t.x]+work[k+t.y]+work[k+t.z])/3.;
}
// Layout of result per frame: 896 temperatures, 990 displacements, 896 stresses.
@compute @workgroup_size(64)
fn strains(@builtin(global_invocation_id) g:vec3u){
  let k=1980u+g.y*990u;
  let tri=nodes(g.x);
  let rise=average(k,tri);
  let peak=average(k+495u,tri);
  result[2782u*g.y+g.x]=25.+rise;
  work[200970u+896u*g.y+g.x]=23e-6*rise-.0015*clamp((peak-70.)/140.,0.,1.);
}
// Linear elasticity on a fixed mesh: U = K^-1 F(eigenstrain).
// Each column of response is the displacement for unit element strain.
@compute @workgroup_size(64)
fn displace(@builtin(global_invocation_id) g:vec3u){
  if(g.x>=990u){return;}
  var total=0.;
  for(var e=0u;e<896u;e++){
    total+=response[990u*e+g.x]*work[200970u+896u*g.y+e];
  }
  result[2782u*g.y+896u+g.x]=total;
}
fn displacement(k:u32,i:u32)->vec2f{
  return vec2f(result[k+2u*i],result[k+2u*i+1u]);
}
@compute @workgroup_size(64)
fn stresses(@builtin(global_invocation_id) g:vec3u){
  let tri=nodes(g.x);
  let k=2782u*g.y+896u;
  let a=displacement(k,tri.x);
  let b=displacement(k,tri.y);
  let c=displacement(k,tri.z);
  let odd=g.x%2u==1u;
  let dx=select(b-a,b-c,odd);
  let dy=select(c-b,c-a,odd);
  let strain=vec2f(dx.x,dy.y)-vec2f(work[200970u+896u*g.y+g.x]);
  let s=(strain+.33*strain.yx)*(70000./(1.-.33*.33));
  let shear=(dx.y+dy.x)*(70000./2.66);
  result[k+990u+g.x]=sqrt(dot(s,s)-s.x*s.y+3.*shear*shear);
}`
};

