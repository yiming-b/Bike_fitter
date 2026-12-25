// Draws a solid 3-D cyclist (ray-marched distance field) whose true joint
// positions are known, to test the real pose model. Not a real person: results
// here show that the pipeline works, not how accurate it is on people.
import { pose, DEMO_BODY } from '../../bikefitter/web/js/simrider.js';
import { DemoSource } from '../../bikefitter/web/js/sources.js';

const W = 1280, H = 720, CAM = [0.08, 0.62, 3.5], F = 1230;
const DEPTH = { shoulder: 0.18, elbow: 0.215, wrist: 0.21, hip: 0.09, knee: 0.1, ankle: 0.115, heel: 0.115, toe: 0.125 };
const JO = Object.keys(DEPTH);
const LOOKS = [
  { skin: [0.78, 0.55, 0.42], top: [0.1, 0.3, 0.62], shorts: [0.03, 0.03, 0.04], wall: [0.72, 0.71, 0.68] },
  { skin: [0.3, 0.18, 0.12], top: [0.75, 0.2, 0.12], shorts: [0.04, 0.05, 0.09], wall: [0.62, 0.67, 0.68] },
  { skin: [0.88, 0.68, 0.56], top: [0.85, 0.85, 0.82], shorts: [0.05, 0.05, 0.05], wall: [0.36, 0.42, 0.45] },
];
const FS = `#version 300 es
precision highp float; out vec4 o; uniform vec3 N[8], R[8], B[12]; uniform vec3 skin, top, shorts, wall; uniform float ca;
float sm(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float cone(vec3 p,vec3 a,vec3 b,float r1,float r2){vec3 ba=b-a;float l2=dot(ba,ba),rr=r1-r2,a2=l2-rr*rr,il=1./l2;vec3 pa=p-a;float y=dot(pa,ba),z=y-l2;vec3 q=pa*l2-ba*y;float x2=dot(q,q),y2=y*y*l2,z2=z*z*l2,k=sign(rr)*rr*rr*x2;
 if(sign(z)*a2*z2>k)return sqrt(x2+z2)*il-r2;if(sign(y)*a2*y2<k)return sqrt(x2+y2)*il-r1;return(sqrt(x2*a2*il)+y*rr)*il-r1;}
float ell(vec3 p,vec3 r){float a=length(p/r),b=length(p/(r*r));return a*(a-1.)/b;}
float tor(vec3 p,float R0,float r){return length(vec2(length(p.xy)-R0,p.z))-r;}
vec2 mn(vec2 a,vec2 b){return a.x<b.x?a:b;}
// joints: 0 shoulder 1 elbow 2 wrist 3 hip 4 knee 5 ankle 6 heel 7 toe
vec2 limb(vec3 p,vec3 S,vec3 E,vec3 Wr,vec3 Hp,vec3 K,vec3 A,vec3 He,vec3 T){
 vec2 d; vec3 dn=normalize(A-K),bk=normalize(vec3(dn.y,-dn.x,0.)); if(bk.x>0.)bk=-bk;
 float th=cone(p,Hp,K,.088,.056); th=sm(th,cone(p,mix(Hp,K,.25)-bk*.012,mix(Hp,K,.75)-bk*.012,.078,.058),.05);
 float sh=cone(p,K,A,.052,.034); sh=sm(sh,ell(p-mix(K,A,.3)-bk*.018,vec3(.05,.085,.05)),.06); float leg=sm(th,sh,.03);
 float cut=dot(p-Hp,normalize(K-Hp))/length(K-Hp), sk=dot(p-K,dn)/length(A-K);
 d=vec2(leg,th<sh?(cut<.72?3.:1.):(sk>.72?6.:1.));
 vec3 fx=normalize(T-He),up=normalize(cross(vec3(0,0,1),fx)); float ft=cone(p,He+fx*.035+up*.035,T-fx*.035+up*.026,.038,.03); ft=sm(ft,cone(p,A,He+fx*.07+up*.04,.036,.038),.04);
 ft=max(ft,-dot(p-He,up)-.004); d=mn(d,vec2(ft,5.));
 float ar=sm(cone(p,S,E,.05,.038),cone(p,E,Wr,.037,.025),.02),ac=dot(p-S,normalize(E-S))/length(E-S); d=mn(d,vec2(ar,ac<.6&&dot(p-E,E-S)<0.?2.:1.));
 vec3 h=Wr+normalize(Wr-E)*.045; d=mn(d,vec2(sm(ell(p-h,vec3(.05,.03,.032)),cone(p,h,h+vec3(.045,-.035,0.),.013,.011),.02),1.)); return d;}
vec2 map(vec3 p){
 vec2 d=vec2(p.y+.268,9.); d=mn(d,vec2(p.z+1.6,8.));
 vec3 Hm=vec3(N[3].xy,0.),Sm=vec3(N[0].xy,0.),t=normalize(Sm-Hm),n=vec3(-t.y,t.x,0.);float L=length(Sm-Hm);
 if(length(p-(Hm+Sm)*.5-vec3(.05,0,0))<1.25){
 vec3 q=p; float az=abs(p.z);
 float b=cone(vec3(p.xy,max(az-.075,0.)),Hm+t*.02-n*.0,Hm+t*.12,.118,.112);
 b=sm(b,cone(vec3(p.xy,max(az-.06,0.)),Hm+t*.12+n*.012,Hm+t*L*.5+n*.022,.105,.105),.08);
 b=sm(b,cone(vec3(p.xy,max(az-.07,0.)),Hm+t*L*.5+n*.022,Hm+t*L*.82+n*.012,.112,.118),.08);
 b=sm(b,cone(vec3(p.xy,max(az-.13,0.)),Sm-t*.03,Sm+t*.01,.066,.058),.07);
 d=mn(d,vec2(b,dot(p-Hm,t)<.13?3.:2.));
 vec3 nk=Sm+t*.05+n*.03,hd=Sm+vec3(.135,.2,0.); d=mn(d,vec2(sm(cone(p,Sm+t*.02,hd-vec3(.03,.05,0.),.06,.052),ell(p-hd,vec3(.095,.115,.076)),.04),1.));
 vec3 f=normalize(vec3(.94,-.33,0.)),u=vec3(-f.y,f.x,0.); vec3 lp=vec3(dot(p-hd,f),dot(p-hd,u),p.z);
 d=mn(d,vec2(sm(ell(lp-vec3(.04,-.055,0.),vec3(.058,.05,.05)),cone(lp,vec3(.085,.012,0.),vec3(.108,-.022,0.),.01,.014),.03),1.));
 d=mn(d,vec2(ell(vec3(lp.xy,az)-vec3(-.012,-.015,.077),vec3(.017,.03,.01)),1.));
 d=mn(d,vec2(ell(vec3(lp.xy,az)-vec3(.078,.012,.034),vec3(.013,.008,.014)),7.));
 d=mn(d,vec2(ell(vec3(lp.xy,az)-vec3(.09,-.062,.0),vec3(.012,.006,.024)),11.));
 d=mn(d,vec2(max(ell(lp-vec3(-.012,.035,0.),vec3(.135,.115,.092)),-(lp.y-.032)),4.));
 }
 d=mn(d,limb(p,N[0],N[1],N[2],N[3],N[4],N[5],N[6],N[7])); d=mn(d,limb(p,R[0],R[1],R[2],R[3],R[4],R[5],R[6],R[7]));
 // bike: 0 rear axle 1 front axle 2 seat cluster 3 head top 4 head low 5 saddle nose 6 saddle tail 7 bar 8 crank 9 post top 10 stem
 for(int i=0;i<2;i++){vec3 w=p-B[i];d=mn(d,vec2(tor(w,.325,.014),7.));d=mn(d,vec2(tor(w,.303,.009),10.));float a=atan(w.y,w.x),r=length(w.xy);a=mod(a+(i==0?0.:ca),.3927)-.19635;d=mn(d,vec2(max(length(vec2(r*sin(a),w.z))-.0018,r-.3),10.));d=mn(d,vec2(cone(w,vec3(0,0,-.05),vec3(0,0,.05),.02,.02),7.));}
 vec3 O=vec3(0.); float fr=cone(p,O,B[2],.017,.015); fr=min(fr,cone(p,B[2],B[3],.016,.017)); fr=min(fr,cone(p,B[4],O,.021,.021)); fr=min(fr,cone(p,B[3],B[4],.021,.023));
 vec3 pz=vec3(p.xy,abs(p.z)),rz=vec3(B[0].xy,.055); fr=min(fr,cone(pz,vec3(0,0,.03),rz,.011,.009)); fr=min(fr,cone(pz,B[2]+vec3(0,0,.012),rz,.009,.008)); fr=min(fr,cone(pz,B[4]+vec3(0,0,.03),vec3(B[1].xy,.05),.015,.011)); d=mn(d,vec2(fr,4.));
 float k=cone(p,B[2],B[9],.014,.014); k=min(k,cone(pz,vec3(B[6].xy,.055)-vec3(0,.02,0),B[5]-vec3(0,.016,-.008),.024,.015)); k=min(k,cone(p,B[3],B[10],.017,.017));
 k=min(k,cone(pz,vec3(B[10].xy,0.),vec3(B[10].xy,.2),.015,.013)); vec3 hb=vec3(N[2].xy-vec2(0.,.035),.21); k=min(k,cone(pz,vec3(B[10].xy,.205),hb,.013,.02)); k=min(k,cone(pz,hb,hb+vec3(.055,.03,0),.019,.016)); k=min(k,cone(pz,hb+vec3(.02,-.01,0),hb+vec3(-.01,-.1,0),.012,.012)); k=min(k,cone(pz,hb+vec3(-.01,-.1,0),hb+vec3(-.11,-.11,0),.012,.012));
 k=min(k,cone(p,vec3(0,0,.075),B[8]+vec3(0,0,.075),.015,.011)); k=min(k,cone(p,vec3(0,0,-.075),-B[8]-vec3(0,0,.075),.015,.011)); k=min(k,tor(p-vec3(0,0,.055),.095,.006)); k=min(k,cone(p,B[8]+vec3(0,0,.08),B[8]+vec3(0,0,.15),.012,.014)); k=min(k,cone(p,-B[8]-vec3(0,0,.08),-B[8]-vec3(0,0,.15),.012,.014)); d=mn(d,vec2(k,7.));
 d=mn(d,vec2(min(cone(pz,rz+vec3(0,0,.03),vec3(B[0].x-.12,-.255,.25),.014,.014),cone(pz,rz+vec3(0,0,.03),vec3(B[0].x+.13,-.255,.25),.014,.014)),10.)); return d;}
vec3 nor(vec3 p){vec2 e=vec2(.0007,-.0007);return normalize(e.xyy*map(p+e.xyy).x+e.yyx*map(p+e.yyx).x+e.yxy*map(p+e.yxy).x+e.xxx*map(p+e.xxx).x);}
void main(){vec2 u=(gl_FragCoord.xy-vec2(${W / 2}.,${H / 2}.))/${F}.;vec3 ro=vec3(${CAM.join(',')}),rd=normalize(vec3(u,-1.));float t=2.4;vec2 h;for(int i=0;i<150;i++){h=map(ro+rd*t);if(h.x<.0006||t>9.)break;t+=h.x*.85;}
 vec3 p=ro+rd*t,n=nor(p),l=normalize(vec3(.45,.95,.9)),c; int m=int(h.y+.5);
 c=m==1?skin:m==2?top:m==3?shorts:m==4?vec3(.72,.1,.08):m==5?vec3(.85):m==6?vec3(.8):m==7?vec3(.025):m==8?wall:m==9?vec3(.33,.27,.21):m==10?vec3(.5):vec3(.5,.2,.18);
 float s=1.,q=.03;for(int i=0;i<28;i++){float e=map(p+n*.004+l*q).x;s=min(s,10.*e/q);q+=clamp(e,.015,.12);if(s<.02||q>2.)break;}s=clamp(s,0.,1.);
 float ao=clamp(1.-3.*(.08-map(p+n*.08).x)*2.,.35,1.); float df=max(dot(n,l),0.),fl=.5+.5*dot(n,normalize(vec3(-.5,.3,.7)));
 vec3 col=c*(1.15*df*s+.42*fl*ao+.12*ao); if(m!=8&&m!=9)col+=pow(max(dot(reflect(-l,n),-rd),0.),m==1?18.:40.)*s*(m==1?.09:.14);
 o=vec4(pow(col/(1.+.25*col),vec3(1./2.2)),1.);}`;

const gl = document.getElementById('c').getContext('webgl2', { preserveDrawingBuffer: true });
const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
const pr = gl.createProgram();
gl.attachShader(pr, sh(gl.VERTEX_SHADER, '#version 300 es\nvoid main(){gl_Position=vec4(vec2[](vec2(-1,-1),vec2(3,-1),vec2(-1,3))[gl_VertexID],0,1);}'));
gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
const U = (n) => gl.getUniformLocation(pr, n), m3 = (p, z = 0) => [p.x / 1000, p.y / 1000, z];
/** Metres to picture pixels, exactly as the shader's camera sees them. */
const project = ([x, y, z]) => { const d = CAM[2] - z; return { x: W / 2 + (F * (x - CAM[0])) / d, y: H / 2 - (F * (y - CAM[1])) / d }; };

const demo = new DemoSource(); // the demo's badly fitted bike
export const bike = demo.bike;
function draw(crank, look = 0) {
  const j = pose(bike, DEMO_BODY, crank), far = pose(bike, DEMO_BODY, (crank + 180) % 360), s = demo.saddle();
  const near = JO.map((k) => m3(j[k], DEPTH[k])), back = JO.map((k) => m3(far[k], -DEPTH[k]));
  const a = (crank * Math.PI) / 180, r = bike.crankLength, mid = { x: (s.nose.x + s.tail.x) / 2, y: (s.nose.y + s.tail.y) / 2 - 40 };
  const B = [bike.rearAxle, bike.frontAxle, { x: -150, y: 500 }, { x: 390, y: 545 }, { x: 430, y: 425 }, s.nose, s.tail, bike.bar, { x: r * Math.sin(a), y: r * Math.cos(a) }, mid, { x: bike.bar.x - 95, y: bike.bar.y - 45 }, { x: 0, y: 0 }].map((p) => m3(p));
  gl.uniform3fv(U('N'), near.flat()); gl.uniform3fv(U('R'), back.flat()); gl.uniform3fv(U('B'), B.flat()); gl.uniform1f(U('ca'), 0);
  for (const [k, x] of Object.entries(LOOKS[look])) gl.uniform3fv(U(k), x);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return Object.fromEntries(JO.map((k, i) => [k, project(near[i])]));
}
const R = bike.wheelDiameter / 2, f = bike.frontAxle, sd = demo.saddle(), P = (x, y) => project([x / 1000, y / 1000, 0]);
window.rider = {
  draw, jpeg: (c, l) => { const joints = draw(c, l); return { joints, img: document.getElementById('c').toDataURL('image/jpeg', 0.92) }; },
  bike, marks: { rearAxle: P(bike.rearAxle.x, bike.rearAxle.y), frontAxle: P(f.x, f.y), bb: P(0, 0), wheelTop: P(f.x, f.y + R), wheelBottom: P(f.x, f.y - R), wheelFront: P(f.x + R, f.y), wheelRear: P(f.x - R, f.y), saddleNose: P(sd.nose.x, sd.nose.y), saddleTail: P(sd.tail.x, sd.tail.y), bar: P(bike.bar.x, bike.bar.y) },
};
draw(100);
