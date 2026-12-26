// WebGL2 renderer: GPU skinning, area-light PBR, soft shadows, planar wet reflections, SSAO, bloom, DOF, shutter blur.
import { v3, Q, T, toMat, matMul } from '../engine/math.js';
const VS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec2 aU; layout(location=3) in uvec4 aB; layout(location=4) in vec4 aW;
uniform sampler2D uBones; uniform int uRow,uOff; uniform mat4 uVP; uniform mat4 uSM; uniform bool uStatic; uniform vec4 uClip; out vec3 vP,vN,vR; out vec2 vU; out vec4 vS; out float vC;
void main(){ vec3 P=aP,N=aN; if(!uStatic){ vec4 a=vec4(0),b=vec4(0),c=vec4(0); for(int i=0;i<4;i++){ float w=aW[i]; if(w>0.){ int o=(int(aB[i])+uOff)*3; a+=w*texelFetch(uBones,ivec2(o,uRow),0); b+=w*texelFetch(uBones,ivec2(o+1,uRow),0); c+=w*texelFetch(uBones,ivec2(o+2,uRow),0);} } vec4 q=vec4(aP,1); P=vec3(dot(a,q),dot(b,q),dot(c,q)); N=vec3(dot(a.xyz,aN),dot(b.xyz,aN),dot(c.xyz,aN)); }
 vP=P; vN=N; vR=aP; vU=aU; vS=uSM*vec4(P,1); vC=dot(uClip,vec4(P,1)); gl_Position=uVP*vec4(P,1); }`;
const COMMON = `
float h31(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float vn(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ return vn(p)*.5+vn(p*2.03)*.25+vn(p*4.1)*.125+vn(p*8.3)*.0625; }`;
const FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DShadow;
in vec3 vP,vN,vR; in vec2 vU; in vec4 vS; in float vC; layout(location=0) out vec4 oC;
uniform vec3 uEye; uniform int uMat; uniform vec3 uTint; uniform sampler2DShadow uSh; uniform sampler2D uSign,uRefl,uHeat,uTC,uTO,uTN; uniform vec3 uKeyD,uKeyC; uniform int uNL; uniform vec4 uLA[12],uLB[12]; uniform vec3 uLC[12]; uniform vec3 uAmbU,uAmbD; uniform vec4 uFog; uniform vec2 uRes; uniform float uTime,uGhost,uFlash; uniform vec3 uFlashP; uniform bool uMirror; uniform int uView; uniform vec3 uHL; uniform int uNS; uniform vec3 uSP[2],uSD[2];
const float PI=3.14159265;
${COMMON}
float D(float a,float nh){ float d=nh*nh*(a*a-1.)+1.; return a*a/(PI*d*d); }
float G(float a,float nv,float nl){ float k=a*.5+1e-4; return .25/((nv*(1.-k)+k)*(nl*(1.-k)+k)); }
vec3 Fr(vec3 f0,float vh){ return f0+(1.-f0)*pow(1.-vh,5.); }
float shadow(vec3 N){ vec3 p=vS.xyz/vS.w; if(any(greaterThan(abs(p-.5),vec3(.499)))) return 1.; float s=0.; float r=h31(vec3(gl_FragCoord.xy,1.))*6.283; mat2 m=mat2(cos(r),sin(r),-sin(r),cos(r)); vec2 k[8]=vec2[](vec2(.2,.1),vec2(-.4,.3),vec2(.1,-.55),vec2(.6,.45),vec2(-.75,-.3),vec2(.85,-.4),vec2(-.3,.9),vec2(.35,-.95)); for(int i=0;i<8;i++) s+=texture(uSh,vec3(p.xy+m*k[i]*1.7/2048.,p.z-.0009)); return s/8.; }
vec3 bump(vec3 N,vec3 P,float h,float k){ vec3 a=dFdx(P),b=dFdy(P); float hx=dFdx(h),hy=dFdy(h); vec3 r1=cross(b,N),r2=cross(N,a); float d=dot(a,r1); vec3 g=sign(d)*(hx*r1+hy*r2); return normalize(abs(d)*N-k*g); }
struct M{ vec3 alb,f0; float ro,sss,sheen,ao; vec3 em; vec3 N; };
vec3 envS(vec3 R,float ro){ // procedural night street used for soft reflections
 float u=R.z*.5+.5; vec3 c=mix(uAmbD,uAmbU,smoothstep(0.,1.,u)); float s=mix(18.,2.,ro); float a=atan(R.y,R.x);
 c+=uAmbU*2.4*pow(max(0.,cos((a-1.9))*sqrt(max(0.,1.-R.z*R.z))),s)*smoothstep(-.2,.35,R.z+.2); c+=vec3(1.,.36,.2)*.35*pow(max(0.,cos((a+1.3))),s)*(1.-abs(R.z)); c+=vec3(.75,.9,1.)*.55*pow(max(0.,R.z),mix(30.,2.5,ro)); return c; }
vec3 light(M m,vec3 P,vec3 V){ vec3 N=m.N; float nv=max(dot(N,V),.02),a=max(.03,m.ro*m.ro); vec3 R=reflect(-V,N),o=vec3(0);
 { vec3 L=uKeyD,H=normalize(L+V); float nl=dot(N,L),sh=shadow(N); vec3 w=mix(vec3(max(nl,0.)),max((nl+vec3(.34,.17,.12))/(1.+vec3(.34,.17,.12)),0.),m.sss); float dl=max(nl,0.); vec3 F=Fr(m.f0,max(dot(V,H),0.)); o+=uKeyC*(mix(vec3(sh),vec3(sqrt(sh),sh,sh),m.sss)*w*m.alb/PI+sh*dl*D(a,max(dot(N,H),0.))*G(a,nv,dl)*F); }
 for(int i=0;i<uNL;i++){ vec3 A=uLA[i].xyz-P,B=uLB[i].xyz-P,d=B-A; float rad=uLA[i].w,rng=uLB[i].w; float t=clamp(-dot(A,d)/max(dot(d,d),1e-4),0.,1.); vec3 C=A+d*t; float d2=dot(C,C); float at=1./(d2/1e4+.04); float win=clamp(1.-pow(d2/(rng*rng),2.),0.,1.); at*=win*win; if(at<=0.) continue; vec3 L=C/sqrt(d2); float nl=dot(N,L); vec3 w=mix(vec3(max((nl+.12)/1.12,0.)),max((nl+vec3(.38,.2,.15))/(1.+vec3(.38,.2,.15)),0.),m.sss);
  vec3 Ld=d; float RL=dot(R,Ld); float tt=clamp((dot(R,A)*RL-dot(A,Ld))/max(dot(Ld,Ld)-RL*RL,1e-3),0.,1.); vec3 S=A+d*tt; vec3 cr=dot(S,R)*R-S; S+=cr*clamp(rad/max(length(cr),1e-3),0.,1.); float dS=length(S); vec3 L2=S/dS,H=normalize(L2+V); float a2=clamp(a+rad/(2.*dS),0.,1.); float nl2=max(dot(N,L2),0.); vec3 F=Fr(m.f0,max(dot(V,H),0.)); o+=uLC[i]*at*(w*m.alb/PI+nl2*D(a,max(dot(N,H),0.))*(a*a)/(a2*a2)*G(a,nv,nl2)*F); }
 if(uFlash>0.){ vec3 L=uFlashP-P; float d2=dot(L,L); L/=sqrt(d2); float nl=max(dot(N,L),0.),at=uFlash/(d2/400.+.25); vec3 H=normalize(L+V); o+=vec3(1.,.62,.28)*at*nl*(m.alb/PI+D(max(a,.08),max(dot(N,H),0.))*G(a,nv,nl)*m.f0); }
 for(int i=0;i<uNS;i++){ vec3 L=uSP[i]-P; float d2=dot(L,L); L/=sqrt(d2); float co=dot(-L,uSD[i]),k=.10*smoothstep(.72,.86,co)+.35*smoothstep(.93,.955,co)+.75*smoothstep(.962,.995,co); if(k<=0.) continue; float nl=max(dot(N,L),0.); vec3 H=normalize(L+V); o+=vec3(130.,122.,106.)*k/(d2/1.6e5+.22)*nl*(m.alb/PI+D(max(a,.06),max(dot(N,H),0.))*G(a,nv,nl)*m.f0); } // flashlights
 float u=N.z*.5+.5; vec3 amb=mix(uAmbD,uAmbU,u); o+=amb*m.alb*m.ao; vec3 Fa=m.f0+(max(vec3(1.-m.ro),m.f0)-m.f0)*pow(1.-nv,5.); o+=envS(R,m.ro)*Fa*m.ao*mix(1.,.75,m.ro); o+=m.sheen*pow(1.-nv,3.5)*amb*1.6; return o+m.em; }
void main(){ if(vC<0.) discard; vec3 V=normalize(uEye-vP); vec3 N=normalize(vN); if(dot(N,V)<0.&&uMat!=6) N=-N; M m; m.em=vec3(0); m.sss=0.; m.sheen=0.; m.ao=1.; m.f0=vec3(.04); m.N=N; float dist=length(uEye-vP);
 float det=1.-smoothstep(60.,190.,dist);
 if(uMat==0){ float n=fbm(vR*1.4),p=vn(vR*26.),q=vn(vR*vec3(9.,9.,9.)); vec3 c=mix(vec3(.62,.44,.345),vec3(.71,.535,.435),n); c=mix(c,vec3(.66,.36,.29),.30*smoothstep(.45,.75,fbm(vR*.62+7.))); m.alb=c*c; m.ro=mix(.44,.58,q)+.06*p; m.sss=1.; m.f0=vec3(.028); float hh=vn(vR*34.)*.5+vn(vR*17.)*.6; m.N=bump(N,vP,hh,.011*det); }
 else if(uMat==1){ vec2 w=vU*uTint.x; float tw=sin((w.x+w.y)*6.283)*.5+.5; float fz=fbm(vR*3.); vec3 c=mix(vec3(.0125,.0135,.017),vec3(.021,.022,.028),tw*.5+fz*.5); m.alb=c; m.ro=.74+.12*fz; m.sheen=.32; m.f0=vec3(.035); m.N=bump(N,vP,tw*.6+vn(vR*14.)*.5+fbm(vR*1.1)*3.,.010*det); }
 else if(uMat==2){ float fz=fbm(vR*3.); m.alb=vec3(.015,.0155,.019)*(.8+.5*fz); m.ro=.72; m.sheen=.6; m.N=bump(N,vP,vn(vR*12.)+fbm(vR*1.)*3.,.012*det); }
 else if(uMat==3){ m.alb=vec3(.012,.0105,.01); m.ro=.26+.18*fbm(vR*1.3); m.f0=vec3(.05); m.N=bump(N,vP,fbm(vR*5.),.02*det); }
 else if(uMat==4){ float n=fbm(vR*2.2),s=vn(vR*vec3(2.,26.,26.)); m.f0=mix(vec3(.115,.118,.128),vec3(.21,.205,.2),smoothstep(.42,.8,n)*.5)*uTint; m.alb=vec3(.006); m.ro=clamp(.27+.17*n+.05*s,.08,1.); m.N=bump(N,vP,s*.5+vn(vR*30.)*.4,.0035*det); }
 else if(uMat==5){ // environment surfaces: uv.x = kind
  float k=floor(vU.x+.5); vec3 q=vP; if(k<.5){ float n=fbm(q*.012),g=fbm(q*.35),pu=smoothstep(.40,.52,fbm(vec3(q.xy*.0065,3.))); m.alb=mix(vec3(.035,.036,.04),vec3(.018,.02,.024),n)*(.7+.6*g); m.ro=mix(.62,.045,pu); m.N=bump(N,vP,g*2.+vn(q*1.9)*1.2,.5*(1.-pu)*(1.-smoothstep(300.,900.,dist))); m.f0=vec3(.03); }
  else if(k<1.5){ float r=step(.5,fract(q.z/6.)); m.alb=vec3(.055,.06,.062)*(.7+.5*fbm(q*.05)); m.ro=.42; m.f0=vec3(.16); m.N=normalize(N+vec3(0,0,(fract(q.z/6.)-.5)*.9)); }
  else if(k<2.5){ vec2 b=abs(N.x)>.5?q.yz:q.xz; vec2 g=fract(b/vec2(15.,15.)); float e=min(min(g.x,1.-g.x),min(g.y,1.-g.y)); float j=smoothstep(.015,.04,e); vec3 id=vec3(floor(b/15.),1.); m.alb=mix(vec3(.03),mix(vec3(.10,.17,.155),vec3(.14,.2,.18),h31(id)),j); m.ro=mix(.8,.16+.1*h31(id+3.),j); m.f0=vec3(.045); m.N=normalize(N+(vec3(h31(id),h31(id+9.),h31(id+5.))-.5)*.035); }
  else if(k<3.5){ m.alb=vec3(.045,.04,.04)*(.6+.8*fbm(q*.06)); m.ro=.7; m.N=bump(N,vP,fbm(q*.5),.4); }
  else { m.alb=vec3(.02); m.f0=vec3(.5,.5,.52); m.ro=.32; } }
 else if(uMat==6){ vec4 s=texture(uSign,vU); m.alb=vec3(.01); m.ro=.3; m.em=s.rgb*s.rgb*uTint*(uMirror?1.:1.); }
 else if(uMat==9){ vec3 c=texture(uTC,vU).rgb,o=texture(uTO,vU).rgb,n=texture(uTN,vU).rgb*2.-1.; n=normalize(vec3(n.xy*.34,n.z)); c=pow(c,vec3(2.2)); c=mix(vec3(dot(c,vec3(.33))),c,.84)*vec3(.80,.78,.80); vec3 q1=dFdx(vP),q2=dFdy(vP); vec2 s1=dFdx(vU),s2=dFdy(vU); float dt=s1.x*s2.y-s2.x*s1.y; vec3 t=q1*s2.y-q2*s1.y,b=q2*s1.x-q1*s2.x; t=dt<0.?-t:t; b=dt<0.?-b:b; float il=inversesqrt(max(max(dot(t,t),dot(b,b)),1e-12)); m.N=normalize(t*il*n.x+b*il*n.y+N*n.z); m.ao=o.r; m.f0=vec3(.028); m.sss=1.; m.alb=c; m.ro=clamp(.40+.22*o.g,.3,.8); }
 else if(uMat==10){ float n=fbm(vR*3.); m.f0=vec3(.80,.58,.27)*(.8+.3*n); m.alb=vec3(.01); m.ro=.24+.14*n; }
 else if(uMat==11){ float n=fbm(vR*2.),p=vn(vR*60.); m.alb=vec3(.012,.0125,.014); m.f0=vec3(.075,.078,.085); m.ro=.36+.1*n; m.N=bump(N,vP,p,.0012*det); }
 else if(uMat==12){ m.alb=vec3(.014); m.ro=.75; m.N=bump(N,vP,vn(vR*40.),.003*det); }
 else if(uMat==13){ m.alb=vec3(.1); m.ro=.08; m.f0=vec3(.08); float r=length(vR.yz)/1.4; m.em=mix(vec3(9.,8.4,7.4),vec3(1.6,1.5,1.35),smoothstep(.1,1.,r)); }
 else if(uMat==14){ m.alb=vec3(.004); m.f0=vec3(.05); m.ro=.06; vec2 q=vU; vec2 e=step(vec2(.09,.05),q)*step(q,vec2(.91,.95)); float bar=step(.115,fract(q.y*7.))*step(q.x,.2+.68*h31(vec3(floor(q.y*7.),1.,2.))); vec3 a=mix(vec3(.05,.12,.24),vec3(.02,.05,.11),q.y); m.em=(a+e.x*e.y*bar*vec3(.16,.30,.52))*1.1; }
 else if(uMat==7){ m.alb=vec3(.5); m.ro=.6; }
 else { m.alb=uTint; m.ro=.5; }
 if(uView==1){ m.alb=vec3(.42); m.f0=vec3(.04); m.ro=.55; m.sss=0.; m.sheen=0.; m.em=vec3(0); if(uMat==4||uMat>=11) m.alb=vec3(.2,.22,.26); if(uMat==0||uMat==9) m.alb=vec3(.62,.44,.36); }
 vec3 c=light(m,vP,V);
 if(uMat==5&&vU.x<.5&&!uMirror&&uView==0){ vec2 sc=gl_FragCoord.xy/uRes; sc+=(m.N.xy)*.035; float nv=max(dot(N,V),.02); float fr=.03+.97*pow(1.-nv,5.); float lod=m.ro*7.; vec3 r=textureLod(uRefl,sc,lod).rgb; c+=r*mix(.25,1.,fr)*mix(.9,.35,smoothstep(.1,.6,m.ro))*(fr*2.2+.12); }
 if(uHL.x>0.) c=mix(c,uHL,.55);
 float fog=1.-exp(-max(0.,dist-150.)*uFog.w); c=mix(c,uFog.rgb,fog); if(any(isnan(c))||any(isinf(c))) c=uFog.rgb; c=clamp(c,vec3(0.),vec3(60.)); oC=vec4(c,uGhost); }`;
const DEPTH = `#version 300 es
precision highp float; void main(){}`;
const QUAD = `#version 300 es
out vec2 uv; void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); uv=p; gl_Position=vec4(p*2.-1.,0,1); }`;
const AO = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uD; uniform vec4 uProj; uniform vec2 uNF; uniform float uSeed;
float lin(float d){ return uNF.x*uNF.y/(uNF.y-d*(uNF.y-uNF.x)); } vec3 pos(vec2 u){ float z=lin(textureLod(uD,u,0.).r); return vec3((u*2.-1.)*uProj.xy*z,z); }
void main(){ vec3 p=pos(uv); if(p.z>uNF.y*.9){ o=vec4(1); return; } vec2 px=1./vec2(textureSize(uD,0)); vec3 a=pos(uv+vec2(px.x,0))-p,b=p-pos(uv-vec2(px.x,0)),c=pos(uv+vec2(0,px.y))-p,d=p-pos(uv-vec2(0,px.y)); vec3 dx=abs(a.z)<abs(b.z)?a:b,dy=abs(c.z)<abs(d.z)?c:d; vec3 N=normalize(cross(dy,dx)); if(N.z>0.) N=-N;
 float r0=clamp(p.z*.055,1.6,40.); float s=0.,ph=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uSeed)*6.283; const int K=14; for(int i=0;i<K;i++){ float t=(float(i)+.5)/float(K),an=ph+float(i)*2.39996,r=r0*t; vec2 q=uv+vec2(cos(an),sin(an))*r/(p.z*uProj.xy)*.5; vec3 v=pos(q)-p; float l=length(v); s+=max(0.,dot(v,N)/(l+.02)-.06)*smoothstep(r0*1.6,r0*.2,l); } o=vec4(clamp(1.-s*1.9/float(K),0.,1.)); }`;
const BLUR = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uT,uD; uniform vec2 uDir; uniform vec2 uNF; float lin(float d){ return uNF.x*uNF.y/(uNF.y-d*(uNF.y-uNF.x)); }
void main(){ float z=lin(textureLod(uD,uv,0.).r),w=0.,s=0.; for(int i=-3;i<=3;i++){ vec2 q=uv+uDir*float(i); float zz=lin(textureLod(uD,q,0.).r),k=exp(-abs(zz-z)/(z*.012))*exp(-float(i*i)*.12); s+=k*textureLod(uT,q,0.).r; w+=k; } o=vec4(s/w); }`;
const COMP = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uC,uA,uD; uniform vec2 uNF; uniform vec3 uDof; uniform float uAOk; float lin(float d){ return uNF.x*uNF.y/(uNF.y-d*(uNF.y-uNF.x)); }
void main(){ vec3 c=textureLod(uC,uv,0.).rgb; float a=mix(1.,textureLod(uA,uv,0.).r,uAOk); c*=mix(vec3(a),vec3(sqrt(a),a,a),.4); o=vec4(min(c,vec3(60.)),1); }`;
const DOF = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uC,uD; uniform vec2 uNF; uniform vec3 uDof; uniform vec2 uPx; float lin(float d){ return uNF.x*uNF.y/(uNF.y-d*(uNF.y-uNF.x)); } float coc(vec2 u){ float z=lin(textureLod(uD,u,0.).r); return clamp(uDof.y*abs(1./uDof.x-1./z)*100.,0.,uDof.z); }
void main(){ vec3 s=textureLod(uC,uv,0.).rgb; float w=1.,c0=coc(uv); if(uDof.y<=0.){ o=vec4(s,1); return; } for(int i=1;i<40;i++){ float r=sqrt(float(i)/40.)*uDof.z,a=float(i)*2.39996; vec2 q=uv+vec2(cos(a),sin(a))*r*uPx; float c=coc(q); float k=smoothstep(r-1.,r+1.,max(c,min(c0,c+2.))); s+=textureLod(uC,q,0.).rgb*k; w+=k; } o=vec4(s/w,1); }`;
const DOWN = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uC; uniform vec2 uPx; uniform float uTh; vec3 t(vec2 d){ return textureLod(uC,uv+d*uPx,0.).rgb; }
void main(){ vec3 c=t(vec2(0))*.25+(t(vec2(-1,-1))+t(vec2(1,-1))+t(vec2(-1,1))+t(vec2(1,1)))*.125+(t(vec2(-2,0))+t(vec2(2,0))+t(vec2(0,2))+t(vec2(0,-2)))*.0625; if(uTh>0.){ float l=max(c.r,max(c.g,c.b)); c*=smoothstep(uTh*.6,uTh*1.8,l); c=min(c,vec3(24.)); } o=vec4(c,1); }`;
const FINAL = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uC,uB0,uB1,uB2,uB3; uniform float uExp,uGrain,uSeed,uVig,uBloom,uCA; uniform vec3 uGradeS,uGradeH; uniform vec2 uRes;
vec3 aces(vec3 x){ const mat3 A=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777),B=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); x=A*x; x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.4329510)+.238081); return clamp(B*x,0.,1.); }
void main(){ vec2 d=uv-.5; float r2=dot(d,d); vec3 c; vec2 k=d*r2*uCA; c.r=textureLod(uC,uv+k,0.).r; c.g=textureLod(uC,uv,0.).g; c.b=textureLod(uC,uv-k,0.).b; vec3 b=textureLod(uB0,uv,0.).rgb*.35+textureLod(uB1,uv,0.).rgb*.3+textureLod(uB2,uv,0.).rgb*.22+textureLod(uB3,uv,0.).rgb*.18; c+=b*uBloom; c*=uExp*(1.-uVig*smoothstep(.12,.62,r2)); c=aces(c*1.5); float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(c*uGradeS,c*uGradeH,smoothstep(.0,.75,l)); c=mix(vec3(l),c,1.06); c=pow(clamp(c,0.,1.),vec3(1./2.2)); float n=fract(sin(dot(gl_FragCoord.xy+uSeed*91.7,vec2(12.9898,78.233)))*43758.5453); c+=(n-.5)*uGrain*(1.-l*.6); o=vec4(c,1); }`;
const FLASH = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform float uK,uSeed; void main(){ vec2 p=uv*2.-1.; float r=length(p),a=atan(p.y,p.x); float s=pow(abs(cos(a*2.5+uSeed)),9.)*.75+pow(abs(cos(a*1.5+uSeed*2.3)),22.)*.6; float c=exp(-r*r*18.)*3.2+exp(-r*(5.5-3.8*s))*s*1.7*(1.-smoothstep(.6,1.,r)); o=vec4(mix(vec3(1.,.42,.1),vec3(1.,.86,.6),clamp(c*.5,0.,1.))*c*uK*7.,0.); }`;
const FLASHV = `#version 300 es
uniform mat4 uVP; uniform vec3 uP,uX,uY; out vec2 uv; void main(){ vec2 p=vec2(gl_VertexID&1,gl_VertexID>>1); uv=p; gl_Position=uVP*vec4(uP+uX*(p.x*2.-1.)+uY*(p.y*2.-1.),1); }`;
const LINEV = `#version 300 es
layout(location=0) in vec3 aP; layout(location=1) in vec4 aC; uniform mat4 uVP; out vec4 c; void main(){ c=aC; gl_Position=uVP*vec4(aP,1); gl_PointSize=7.; }`;
const LINEF = `#version 300 es
precision highp float; in vec4 c; out vec4 o; void main(){ o=c; }`;

// matrices, column-major for GL. View space: X forward, Y right, Z up.
export function viewProj(p, q, tx, ty, n, f) {
  const X = Q.rot(q, [1, 0, 0]), Y = Q.rot(q, [0, 1, 0]), Z = Q.rot(q, [0, 0, 1]), a = (f + n) / (f - n),
    b = -2 * f * n / (f - n), dx = -v3.dot(X, p), dy = -v3.dot(Y, p), dz = -v3.dot(Z, p);
  return new Float32Array([
    Y[0] / tx, Z[0] / ty, a * X[0], X[0], Y[1] / tx, Z[1] / ty, a * X[1], X[1], Y[2] / tx, Z[2] / ty, a * X[2], X[2], dy / tx,
    dz / ty, a * dx + b, dx
  ]);
}

function ortho(c, d, r, depth) {
  const X = v3.mul(d, -1),
    u = Math.abs(d[2]) > .9 ? [1, 0, 0] : [0, 0, 1],
    Y = v3.norm(v3.cross(u, X)),
    Z = v3.cross(X, Y),
    p = v3.mad(c, d, depth / 2);
  const m = [Y, Z, X].map((a, k) => [a, k < 2 ? 1 / r : 2 / depth, k < 2 ? -v3.dot(a, p) / r : -v3.dot(a, p) * 2 / depth - 1]);
  const o = new Float32Array(16);
  for (let k = 0; k < 3; k++) {
    for (let j = 0; j < 3; j++) o[j * 4 + k] = m[k][0][j] * m[k][1];
    o[12 + k] = m[k][2];
  }
  o[15] = 1;
  return o;
}

const bias = m => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 3; r++) o[c * 4 + r] = m[c * 4 + r] * .5 + m[c * 4 + 3] * .5;
    o[c * 4 + 3] = m[c * 4 + 3];
  }
  return o;
};

const MAT = { cloth: 1, trouser: 2, leather: 3, steel: 4, hand: 9, brass: 10, anodised: 11, rubber: 12, lamp: 13, screen: 14 };

export class Gfx {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext(
      'webgl2',
      { antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true }
    );
    if (!gl) throw Error('WebGL2 is not available');
    this.canvas = canvas;
    if (!gl.getExtension('EXT_color_buffer_float')) throw Error('Float render targets are not available');
    gl.getExtension('OES_texture_float_linear');
    const pr = (v, f) => {
      const p = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
        const h = gl.createShader(t);
        gl.shaderSource(h, s);
        gl.compileShader(h);
        if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(h));
        gl.attachShader(p, h);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
      const u = {};
      for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
        const a = gl.getActiveUniform(p, i);
        u[a.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, a.name);
      }
      return { p, u };
    };
    this.P = {
      main: pr(VS, FS), depth: pr(VS, DEPTH), ao: pr(QUAD, AO), blur: pr(QUAD, BLUR), comp: pr(QUAD, COMP), dof: pr(QUAD, DOF),
      down: pr(QUAD, DOWN), final: pr(QUAD, FINAL), flash: pr(FLASHV, FLASH), line: pr(LINEV, LINEF)
    };
    this.vao0 = gl.createVertexArray();
    this.meshes = [];
    this.env = [];
    this.solid = [];
    this.boneTex = gl.createTexture();
    this.rows = 0;
    this.size = [0, 0];
    this.shadowN = 2048;
    const s = this.sh = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, s);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT32F, this.shadowN, this.shadowN);
    for (
      const [k, v] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
        [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
      ]
    ) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.shF = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shF);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, s, 0);
    gl.drawBuffers([gl.NONE]);
    this.white = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.sign = this.white;
    this.lineBuf = gl.createBuffer();
    this.lineVao = gl.createVertexArray();
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.bindVertexArray(null);
  }

  upload(m, stat) {
    const gl = this.gl, vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const b = (loc, a, n, int) => {
      const x = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, x);
      gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      int ? gl.vertexAttribIPointer(loc, n, gl.UNSIGNED_SHORT, 0, 0) : gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0);
    };
    b(0, m.P, 3);
    b(1, m.N, 3);
    b(2, m.U, 2);
    if (!stat) {
      b(3, m.BI, 4, true);
      b(4, m.BW, 4);
    } else {
      gl.disableVertexAttribArray(3);
      gl.vertexAttribI4ui(3, 0, 0, 0, 0);
    }
    const e = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.F, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, n: m.F.length };
  }

  setRig(rig) {
    this.rig = rig;
    this.meshes = rig.meshes.map(
      m => ({
        ...this.upload(m), name: m.name, tag: m.tag, mat: MAT[m.material], tx: m.material === 'hand' ? 'Hand' : null, prop: m.prop
      })
    );
    this.texs = {};
    for (const n of ['Hand'])
      this.texs[n] = ['BaseColor', 'ORM', 'Normal'].map((k, i) => {
        const gl = this.gl, t = gl.createTexture(), im = new Image();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          1,
          1,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          new Uint8Array([[40, 40, 44, 255], [255, 100, 200, 255], [128, 128, 255, 255]][i])
        );
        im.onload = () => {
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          const x = gl.getExtension('EXT_texture_filter_anisotropic');
          if (x) gl.texParameteri(gl.TEXTURE_2D, x.TEXTURE_MAX_ANISOTROPY_EXT, 8);
        };
        im.src = `/assets/tex/${n}_${k}.jpg`;
        return t;
      });
    this.twill = 60;
  }

  setSolid(parts) {
    const gl = this.gl;
    for (const p of this.solid) gl.deleteVertexArray(p.vao);
    this.solid = parts.map(p => ({ ...this.upload(p, true), mat: p.mat, tint: [1, 1, 1], shadow: true, reflect: true }));
  }

  setEnv(e) {
    const gl = this.gl;
    this.env = e.parts.map(
      p => ({
        ...this.upload(p, true), mat: p.mat, tint: p.tint || [1, 1, 1], shadow: p.shadow !== false, reflect: p.reflect !== false
      })
    );
    this.look = e.look;
    if (e.sign) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, e.sign);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      this.sign = t;
    }
  }

  tex(w, h, f, mips, depth) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, mips || 1, f, w, h);
    const l = depth ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips > 1 ? gl.LINEAR_MIPMAP_LINEAR : l);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, l);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  target(t, d) {
    const gl = this.gl, f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    if (t) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    if (d) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, d, 0);
    return f;
  }

  resize(w, h) {
    if (this.size[0] === w && this.size[1] === h) return;
    const gl = this.gl;
    this.size = [w, h];
    if (this.rt)
      for (const k of Object.values(this.rt)) {
        for (const a of [].concat(k)) {
          if (a instanceof WebGLTexture) gl.deleteTexture(a);
          else if (a instanceof WebGLFramebuffer) gl.deleteFramebuffer(a);
          else if (a instanceof WebGLRenderbuffer) gl.deleteRenderbuffer(a);
        }
      }
    const r = this.rt = {},
      S = Math.min(4, gl.getParameter(gl.MAX_SAMPLES)),
      F = gl.RGBA16F,
      rb = f => {
        const x = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, x);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, S, f, w, h);
        return x;
      };
    r.mc = rb(F);
    r.md = rb(gl.DEPTH_COMPONENT32F);
    r.mf = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, r.mf);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, r.mc);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, r.md);
    r.c = this.tex(w, h, F);
    r.d = this.tex(w, h, gl.DEPTH_COMPONENT32F, 1, true);
    r.f = this.target(r.c, r.d);
    r.fc = this.target(r.c);
    r.a = this.tex(w, h, gl.R8);
    r.af = this.target(r.a);
    r.b = this.tex(w, h, gl.R8);
    r.bf = this.target(r.b);
    r.k = this.tex(w, h, F);
    r.kf = this.target(r.k);
    r.acc = this.tex(w, h, gl.RGBA16F);
    r.accf = this.target(r.acc);
    const hw = w >> 1, hh = h >> 1;
    r.rc = this.tex(hw, hh, F, 8);
    r.rd = this.tex(hw, hh, gl.DEPTH_COMPONENT32F, 1, true);
    r.rf = this.target(r.rc, r.rd);
    r.bl = [];
    r.blf = [];
    this.bs = [];
    for (let i = 0; i < 4; i++) {
      const x = Math.max(2, w >> (i + 1) + (i > 0 ? i : 0)), y = Math.max(2, h >> (i + 1) + (i > 0 ? i : 0));
      r.bl.push(this.tex(x, y, F));
      r.blf.push(this.target(r.bl[i]));
      this.bs.push([x, y]);
    }
    this.canvas.width = w;
    this.canvas.height = h;
  }

  // rows: [{mats:Float32Array(n*12), props:[{mesh names, mat}]}]
  bones(rows) {
    const gl = this.gl, n = this.rig.n, NP = 16, W = (n + NP) * 3, H = rows.length;
    if (!this.bd || this.bd.length !== W * H * 4) this.bd = new Float32Array(W * H * 4);
    rows.forEach((r, y) => {
      this.bd.set(r.mats, y * W * 4);
      r.props.forEach((p, k) => this.bd.set(p.mat, (y * W + (n + k) * 3) * 4));
    });
    gl.bindTexture(gl.TEXTURE_2D, this.boneTex);
    if (this.bw !== W || this.rows !== H) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, W, H, 0, gl.RGBA, gl.FLOAT, this.bd);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.bw = W;
      this.rows = H;
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.FLOAT, this.bd);
  }

  drawBody(u, row, r, hide, depthOnly, hl) {
    const gl = this.gl;
    gl.uniform1i(u.uRow, row);
    gl.uniform1i(u.uStatic, 0);
    for (const m of this.meshes) {
      let offs = [0];
      if (m.prop) {
        offs = [];
        r.props.forEach((p, k) => { if (p.meshes.includes(m.name)) offs.push(this.rig.n + k); });
        if (!offs.length) continue;
      } else if (hide?.has(m.tag)) continue;
      if (!depthOnly) {
        gl.uniform1i(u.uMat, m.mat);
        if (m.tx) {
          this.tx(u.uTC, 5, this.texs[m.tx][0]);
          this.tx(u.uTO, 6, this.texs[m.tx][1]);
          this.tx(u.uTN, 7, this.texs[m.tx][2]);
        }
        if (m.mat === 1) gl.uniform3f(u.uTint, this.twill, 0, 0);
        else gl.uniform3f(u.uTint, 1, 1, 1);
        const h = hl?.[m.tag] || hl?.[m.name];
        gl.uniform3f(u.uHL, ...(h || [0, 0, 0]));
      }
      gl.bindVertexArray(m.vao);
      for (const o of offs) {
        gl.uniform1i(u.uOff, o);
        gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0);
      }
    }
  }

  drawEnv(u, depthOnly, mirror) {
    const gl = this.gl;
    gl.uniform1i(u.uStatic, 1);
    for (const e of this.solid.length ? [...this.env, ...this.solid] : this.env) {
      if (depthOnly && !e.shadow) continue;
      if (mirror && !e.reflect) continue;
      if (!depthOnly) {
        gl.uniform1i(u.uMat, e.mat);
        gl.uniform3f(u.uTint, ...e.tint);
        gl.uniform3f(u.uHL, 0, 0, 0);
      }
      gl.bindVertexArray(e.vao);
      gl.drawElements(gl.TRIANGLES, e.n, gl.UNSIGNED_INT, 0);
    }
  }

  full(p, set) {
    const gl = this.gl;
    gl.useProgram(p.p);
    set(p.u);
    gl.bindVertexArray(this.vao0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  tx(u, i, t) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(u, i);
  }

  // one linear HDR frame into rt.k
  frame(S) {
    // the narrower lens for hands and guns, as the game draws them
    const gl = this.gl,
      [w, h] = this.size,
      r = this.rt,
      L = S.look || this.look,
      tx = Math.tan(S.cam.fov * Math.PI / 360),
      ty = tx * h / w,
      near = S.near || 3,
      far = 6000,
      VP = viewProj(S.cam.p, S.cam.q, tx, ty, near, far),
      hf = S.cam.hands ? Math.tan(S.cam.hands * Math.PI / 360) : tx,
      HP = viewProj(S.cam.p, S.cam.q, hf, hf * h / w, near, far),
      kd = v3.norm(L.key),
      SM = ortho(v3.add(S.focus, [0, 0, 0]), kd, S.shadowR || 130, 1600);
    this.bones(S.rows);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shF);
    gl.viewport(0, 0, this.shadowN, this.shadowN);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.P.depth.p);
    let u = this.P.depth.u;
    gl.uniformMatrix4fv(u.uVP, false, SM);
    this.tx(u.uBones, 0, this.boneTex);
    gl.uniform1i(u.uOff, 0);
    this.drawBody(u, 0, S.rows[0], null, true);
    this.drawEnv(u, true);
    const pass = (vp, eye, mir) => {
      gl.useProgram(this.P.main.p);
      u = this.P.main.u;
      gl.uniformMatrix4fv(u.uVP, false, vp);
      gl.uniformMatrix4fv(u.uSM, false, bias(SM));
      this.tx(u.uBones, 0, this.boneTex);
      this.tx(u.uSh, 1, this.sh);
      this.tx(u.uSign, 2, this.sign);
      this.tx(u.uRefl, 3, mir ? this.white : r.rc);
      gl.uniform1i(u.uOff, 0);
      gl.uniform3f(u.uEye, ...eye);
      gl.uniform3f(u.uKeyD, ...kd);
      gl.uniform3f(u.uKeyC, ...L.keyC);
      gl.uniform3f(u.uAmbU, ...L.ambU);
      gl.uniform3f(u.uAmbD, ...L.ambD);
      gl.uniform4f(u.uFog, ...L.fog);
      gl.uniform2f(u.uRes, w, h);
      gl.uniform1f(u.uTime, S.time || 0);
      gl.uniform1f(u.uGhost, 1);
      gl.uniform1i(u.uMirror, mir ? 1 : 0);
      gl.uniform1i(u.uView, S.view || 0);
      gl.uniform4f(u.uClip, 0, 0, mir ? 1 : 0, mir ? .4 : 1);
      const N = Math.min(12, L.lights.length);
      gl.uniform1i(u.uNL, N);
      const a = [], b = [], c = [];
      for (const l of L.lights.slice(0, N)) {
        a.push(...l.a, l.r || 2);
        b.push(...(l.b || l.a), l.range || 900);
        c.push(...l.c);
      }
      if (N) {
        gl.uniform4fv(u.uLA, a);
        gl.uniform4fv(u.uLB, b);
        gl.uniform3fv(u.uLC, c);
      }
      gl.uniform1f(u.uFlash, S.flash?.k || 0);
      if (S.flash) gl.uniform3f(u.uFlashP, ...S.flash.p);
      const sp = S.rows[0].props.filter(q => q.meshes.includes('light_lens')).slice(0, 2).map(q => q.mat);
      gl.uniform1i(u.uNS, sp.length);
      if (sp.length) {
        gl.uniform3fv(u.uSP, sp.flatMap(m => [0, 1, 2].map(k => m[k * 4] * 7.6 + m[k * 4 + 3])));
        gl.uniform3fv(u.uSD, sp.flatMap(m => [m[0], m[4], m[8]]));
      }
    };
    const bg = L.fog;
    if (S.reflect !== false && !S.view) {
      // mirrored camera about z=0
      const e2 = [S.cam.p[0], S.cam.p[1], -S.cam.p[2]], vp = VP.slice();
      for (let k = 0; k < 4; k++) vp[8 + k] = -VP[8 + k];
      gl.bindFramebuffer(gl.FRAMEBUFFER, r.rf);
      gl.viewport(0, 0, w >> 1, h >> 1);
      gl.clearColor(bg[0], bg[1], bg[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.bindRow = 0;
      pass(vp, S.cam.p, true);
      this.drawBody(u, 0, S.rows[0], null, false);
      this.drawEnv(u, false, true);
      gl.bindTexture(gl.TEXTURE_2D, r.rc);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, r.mf);
    gl.viewport(0, 0, w, h);
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    pass(VP, S.cam.p, false);
    gl.uniformMatrix4fv(u.uVP, false, HP);
    this.drawBody(u, 0, S.rows[0], S.hide, false, S.highlight);
    gl.uniformMatrix4fv(u.uVP, false, VP);
    this.drawEnv(u, false);
    if (S.rows.length > 1) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
      for (let i = 1; i < S.rows.length; i++) {
        gl.blendColor(0, 0, 0, S.rows[i].alpha ?? .25);
        gl.uniform1i(u.uView, 1);
        this.drawBody(u, i, S.rows[i], S.hide, false, S.rows[i].hl);
      }
      gl.disable(gl.BLEND);
    }
    if (S.flash?.k > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      const p = this.P.flash;
      gl.useProgram(p.p);
      gl.uniformMatrix4fv(p.u.uVP, false, HP);
      const s = S.flash.size || 13;
      gl.uniform3f(p.u.uP, ...S.flash.p);
      gl.uniform3f(p.u.uX, ...v3.mul(Q.rot(S.cam.q, [0, 1, 0]), s));
      gl.uniform3f(p.u.uY, ...v3.mul(Q.rot(S.cam.q, [0, 0, 1]), s));
      gl.uniform1f(p.u.uK, S.flash.k);
      gl.uniform1f(p.u.uSeed, S.flash.seed || 0);
      gl.bindVertexArray(this.vao0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    if (S.lines?.length) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(S.lines), gl.DYNAMIC_DRAW);
      gl.useProgram(this.P.line.p);
      gl.uniformMatrix4fv(this.P.line.u.uVP, false, VP);
      gl.bindVertexArray(this.lineVao);
      if (S.linesTop) gl.disable(gl.DEPTH_TEST);
      gl.drawArrays(gl.LINES, 0, S.lines.length / 7);
      gl.enable(gl.DEPTH_TEST);
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, r.mf);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, r.f);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.disable(gl.DEPTH_TEST);
    const nf = [near, far];
    gl.bindFramebuffer(gl.FRAMEBUFFER, r.af);
    this.full(this.P.ao, u => {
      this.tx(u.uD, 0, r.d);
      gl.uniform4f(u.uProj, tx, ty, 0, 0);
      gl.uniform2f(u.uNF, ...nf);
      gl.uniform1f(u.uSeed, (S.seed || 0) * .37 % 1);
    });
    for (const [t, f, d] of [[r.a, r.bf, [1 / w, 0]], [r.b, r.af, [0, 1 / h]]]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      this.full(this.P.blur, u => {
        this.tx(u.uT, 0, t);
        this.tx(u.uD, 1, r.d);
        gl.uniform2f(u.uDir, ...d);
        gl.uniform2f(u.uNF, ...nf);
      });
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, r.kf);
    this.full(this.P.comp, u => {
      this.tx(u.uC, 0, r.c);
      this.tx(u.uA, 1, r.a);
      this.tx(u.uD, 2, r.d);
      gl.uniform1f(u.uAOk, S.ao ?? 1);
      gl.uniform2f(u.uNF, ...nf);
    });
    if (S.dof) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, r.fc);
      this.full(this.P.dof, u => {
        this.tx(u.uC, 0, r.k);
        this.tx(u.uD, 1, r.d);
        gl.uniform2f(u.uNF, ...nf);
        gl.uniform3f(u.uDof, S.dof.focus, S.dof.amount, S.dof.max || 9);
        gl.uniform2f(u.uPx, 1 / w, 1 / h);
      });
      return r.c;
    }
    return r.k;
  }

  // several shutter samples averaged in linear light, then graded
  render(samples, o = {}) {
    const gl = this.gl, r = this.rt, [w, h] = this.size;
    samples.forEach((S, i) => {
      const t = this.frame({ ...S, seed: i });
      gl.bindFramebuffer(gl.FRAMEBUFFER, r.accf);
      gl.viewport(0, 0, w, h);
      if (i) {
        gl.enable(gl.BLEND);
        gl.blendColor(0, 0, 0, 1 / (i + 1));
        gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
      }
      this.full(this.P.comp, u => {
        this.tx(u.uC, 0, t);
        this.tx(u.uA, 1, r.a);
        this.tx(u.uD, 2, r.d);
        gl.uniform1f(u.uAOk, 0);
        gl.uniform2f(u.uNF, 1, 2);
      });
      gl.disable(gl.BLEND);
    });
    let src = r.acc, sz = [w, h];
    for (let i = 0; i < 4; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, r.blf[i]);
      gl.viewport(0, 0, ...this.bs[i]);
      this.full(this.P.down, u => {
        this.tx(u.uC, 0, src);
        gl.uniform2f(u.uPx, 1.6 / sz[0], 1.6 / sz[1]);
        gl.uniform1f(u.uTh, i ? 0 : 1.1);
      });
      src = r.bl[i];
      sz = this.bs[i];
    }
    const L = samples[0].look || this.look;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    this.full(this.P.final, u => {
      this.tx(u.uC, 0, r.acc);
      r.bl.forEach((t, i) => this.tx(u['uB' + i], i + 1, t));
      gl.uniform1f(u.uExp, o.exposure ?? L.exposure ?? 1);
      gl.uniform1f(u.uGrain, o.grain ?? .035);
      gl.uniform1f(u.uSeed, (o.time || 0) % 7);
      gl.uniform1f(u.uVig, o.vignette ?? .55);
      gl.uniform1f(u.uBloom, o.bloom ?? .8);
      gl.uniform1f(u.uCA, o.ca ?? .012);
      gl.uniform3f(u.uGradeS, ...(L.gradeS || [1, 1, 1]));
      gl.uniform3f(u.uGradeH, ...(L.gradeH || [1, 1, 1]));
      gl.uniform2f(u.uRes, w, h);
    });
  }
}

export function propMat(t, slide) {
  const o = new Float32Array(12);
  toMat(slide ? { p: v3.add(t.p, Q.rot(t.q, [-slide, 0, 0])), q: t.q } : t, o, 0);
  return o;
}
