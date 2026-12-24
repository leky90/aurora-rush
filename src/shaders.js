'use strict';
(function (R) {
  // World space is right, up, forward. Both camera passes share a projection
  // so the reflection lookup stays stable in steep banks and changing FOVs.
  const shadowSpace=`
uniform vec3 shadowOrigin;
vec3 lightSpace(vec3 p,vec3 anchor){
  const vec3 sunDir=normalize(vec3(.74,.89,.36));
  const vec3 side=normalize(vec3(.36,.0,-.74));
  const vec3 lift=cross(sunDir,side);
  vec3 v=p-anchor;
  return vec3(dot(v,side)/280.,dot(v,lift)/184.,-dot(v,sunDir)/320.);
}
`;
  // Disabled attributes default to (0,0,0,1) for ordinary meshes.
  const instances=`
layout(location=4) in vec4 offsetCos;
layout(location=5) in vec4 scaleSin;
layout(location=6) in vec4 colorMat;
vec3 rotateInstance(vec3 v){
  return vec3(v.x*offsetCos.w-v.z*scaleSin.w,v.y,v.z*offsetCos.w+v.x*scaleSin.w);
}
vec3 placed(vec3 p){
  return scaleSin.x>0. ? rotateInstance(p*scaleSin.xyz)+offsetCos.xyz : p;
}
`;
  // Sample only the current viewport. Allocations remain fixed as quality
  // changes and filtering cannot bleed into unused pixels of a larger target.
  const regionSampling=`
vec2 viewportUV(vec2 uv,vec2 span,vec2 texel){
  return clamp(uv*span,.5*texel,span-.5*texel);
}
`;
  const shadowV=`#version 300 es
precision highp float;
layout(location=0) in vec3 pos;
${shadowSpace}
${instances}
uniform float shadowZoom;
void main(){
  vec3 p=lightSpace(placed(pos),shadowOrigin);
  gl_Position=vec4(p.xy*shadowZoom,p.z,1.);
}
`;
  const shadowF=`#version 300 es
precision highp float;
void main(){}
`;
  const shadows=`
${shadowSpace}
uniform highp sampler2DShadow shadowMap,nearMap;
uniform vec3 nearOrigin;
uniform float nearZoom;
float sunlightAt(vec3 p){
  vec3 uvw=lightSpace(p,shadowOrigin)*.5+.5;
  float border=min(.5-abs(uvw.x-.5),.5-abs(uvw.y-.5));
  float visible=texture(shadowMap,uvw-vec3(.0,.0,.00045));
  float farLight=mix(1.,visible,smoothstep(.0,.115,border));
  if(nearZoom<1.)return farLight;
  vec3 close=lightSpace(p,nearOrigin);
  close.xy*=nearZoom;
  float zone=max(abs(close.x),abs(close.y));
  if(zone>=1.)return farLight;
  float nearLight=texture(nearMap,close*.5+vec3(.5,.5,.49968));
  return mix(nearLight,farLight,smoothstep(.68,1.,zone));
}
`;
  const camera = `
uniform vec3 eye, right, up, ahead;
uniform vec2 aspect,jitter;
uniform float mirror, time, tunnel, grove, speed, turbo;
uniform sampler2D noiseMap;
const vec3 sun = normalize(vec3(.432,.294,.886));
vec3 project(vec3 p){
  p.y *= mirror;
  vec3 delta = p - eye;
  return vec3(dot(delta,right)*aspect.x,dot(delta,up)*aspect.y,dot(delta,ahead));
}
vec4 clipPos(vec3 p){
  return vec4(p.xy+2.*jitter*p.z,p.z*1.00052-.62,p.z);
}
float noise(vec2 p){ return texture(noiseMap, p/256.).r; }
float fbm(vec2 p) {
  mat2 m=mat2(1.61,1.22,-1.22,1.61);
  float f=.51*noise(p); p=m*p+13.54;
  f+=.27*noise(p); p=m*p+3.42;
  f+=.14*noise(p); p=m*p+52.17;
  return f+.08*noise(p);
}
vec3 haze(vec3 dir) {
  float sunlight=pow(max(0.,dot(dir,sun)),5.);
  return mix(mix(vec3(.58,.735,.845),vec3(.60,.773,.76),grove),vec3(1.,.81,.60),sunlight*.57);
}
`;
  const quad = `#version 300 es
precision highp float;
out vec2 uv;
void main(){
  uv=vec2(float(gl_VertexID==1)*2.,float(gl_VertexID==2)*2.);
  gl_Position=vec4(uv*2.-1.,1.,1.);
}`;
  const sky = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 frag;
${camera}
void main(){
  vec2 ndc=((uv-jitter)*2.-1.)/aspect;
  vec3 d=normalize(ahead+ndc.x*right+ndc.y*up);
  d.y*=mirror;
  float h=max(0.,d.y),s=max(dot(d,sun),0.);
  vec3 col=mix(vec3(1.,.879,.701),vec3(.237,.613,.844),smoothstep(-.055,.235,h));
  col=mix(col,vec3(.035,.22,.499),smoothstep(.135,.65,h));
  col+=vec3(.234,.148,.019)*pow(s,11.);
  // Distant satellite with a thin atmospheric limb.
  vec3 moon=normalize(vec3(-.145,.32,.98));
  float radius=length(d-moon)/.113;
  if(radius<1.08){
    vec3 norm=normalize((d-moon)/.113 - moon*sqrt(max(0.,1.-radius*radius)));
    float crescent=smoothstep(-.56,.24,dot(norm,sun));
    float albedo=fbm(norm.xy*9.);
    col=mix(col,vec3(1.,.99,.926),(.24+.37*albedo)*crescent*(1.-smoothstep(.985,1.,radius)));
    col+=.32*exp(-abs(1.-radius)*80.)*(.25+.75*crescent);
  }
  vec2 p=d.xz/(h+.061);
  p*=vec2(2.6,5.1);
  p.x+=time*.012;
  float cloud=fbm(p+12.1);
  float ridge=fbm(p*2.24+cloud);
  float coverage=smoothstep(.48,.73,cloud*.79+ridge*.28);
  vec3 vapor=mix(vec3(.96,.98,1.),vec3(.54,.68,.807),smoothstep(.49,.79,cloud));
  vapor+=vec3(1.,.76,.53)*pow(s,13.)*.39;
  col=mix(col,vapor,coverage*smoothstep(.0,.13,h)*.84);
  col+=vec3(.291,.244,.132)*pow(s,60.)+.72*vec3(1.,.85,.62)*pow(s,550.);
  col+=vec3(.9,.81,.78)*smoothstep(.99952,.99963,s);
  frag=vec4(col,1.);
}`;
  const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 pos;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 tint;
layout(location=3) in float material;
${instances}
uniform mat3 model;
uniform vec3 origin,motor;
${camera}
out vec3 vPos, vNormal, vTint;
flat out int mat;
void main(){
  bool instance=scaleSin.x>0.;
  vPos=model*placed(pos)+origin;
  vNormal=instance?rotateInstance(normal/scaleSin.xyz):model*normal;
  vTint=instance?tint*colorMat.rgb:tint;
  mat=int(instance&&colorMat.w>0.?colorMat.w+.5:material+.5);
  // Turbine vanes rotate in local space. Calculate the lamp tint at the
  // vertices so neither the landscape nor the post pass pay per pixel.
  if(mat==16){
    float c=cos(motor.z),s=sin(motor.z);
    mat2 spin=mat2(c,s,-s,c);
    vPos=model*vec3(spin*pos.xy,pos.z)+origin;
    vNormal=model*vec3(spin*normal.xy,normal.z);
    mat=5;
  }else if(mat==14 || mat==15){
    float heat=smoothstep(.66,1.,motor.y);
    float braking=1.-smoothstep(.22,.61,motor.x);
    vec3 glow=mix(vec3(.025,.94,1.),vec3(.52,.74,1.),smoothstep(.72,.99,motor.x));
    glow=mix(glow,vec3(1.,.39,.022),braking);
    glow=mix(glow,vec3(1.,.09,.021),heat);
    vTint=glow*(mat==15?.89:1.03+motor.x*.46);
    mat=4;
  }
  if(instance&&mat==13){
    // Only distant pine silhouettes use the camera-facing mesh.
    vec3 d=eye-offsetCos.xyz;
    vec3 axis=normalize(vec3(-d.z,0.,d.x));
    vPos=offsetCos.xyz+axis*pos.x*scaleSin.x+vec3(0.,pos.y*scaleSin.y,0.);
    vNormal=vec3(axis.x*.4,.45,axis.z*.4-1.);
    mat=3;
  }
  gl_Position=clipPos(project(vPos));
}`;
  const surface = `#version 300 es
precision highp float;
${camera}
${shadows}
in vec3 vPos, vNormal, vTint;
flat in int mat;
out vec4 frag;
uniform vec3 ship, origin;
uniform float pulse,brakeSide,rollAngle;
void main(){
  vec3 p=vPos;
  if(mat>=10){
    vec3 n=normalize(vNormal);
    if(n.z>0.) n=-n;
    vec3 lightDir=normalize(vec3(.77*cos(rollAngle),.68-.77*sin(rollAngle),-.34));
    float beam=pow(.5+.5*cos(ship.z*.31416+p.z),5.)*tunnel;
    float rim=pow(1.-abs(dot(n,normalize(-p))),3.);
    vec3 fill=mix(vec3(.36,.48,.65),vec3(.22,.38,.56),tunnel);
    vec3 skin=vTint*(fill+max(dot(n,lightDir),.0)*vec3(.88,.76,.54)*(1.-tunnel*.8));
    skin+=vec3(.13,.27,.42)*(rim*.50+beam*.38);
    skin+=vec3(.015,.081,.132)*(turbo+pulse*.4);
    if(mat==11||mat==12){
      skin=vTint*(.8+turbo*.19);
      if(mat==12&&brakeSide*p.x>0.) skin=vec3(1.,.34,.034);
    }
    frag=vec4(skin,1.);
    return;
  }
  if (p.y<-.03 && mirror<0.) discard;
  // Remove fixtures as the chase camera passes through them.
  if(origin.y==0. && p.z<ship.z-2.9 && (mat==4 || mat==5) && abs(p.x-ship.x)<14.) discard;
  vec3 view=eye-p;
  if(mirror<0.) view.y=-eye.y-p.y;
  float dist=length(view);
  vec3 v=view/max(dist,.01);
  vec3 n=normalize(vNormal);
  if (dot(n,v)<0.) n=-n;
  vec3 tint=vTint;
  vec3 light=normalize(vec3(.74,.71,.36));
  float lambert=max(0.,dot(n,light));
  vec3 ambient=vec3(.456,.49,.58)+.14*n.y;
  vec3 direct=vec3(1.03,.89,.69)*lambert;
  float localTunnel=smoothstep(12775.,12818.,p.z)*(1.-smoothstep(17350.,17450.,p.z));
  vec3 c;
  if (mat==1 || mat==2) { // Sedimentary rock: fine bedding, fissures and broad slopes.
    vec2 plane=vec2(p.z+p.x*.61,p.y);
    float strata=p.y + 3.3*noise(plane*.024)+1.2*sin(p.z*.047+p.x*.022);
    float band=noise(vec2(.32*strata,1.3));
    float grain=noise(vec2(plane.x*.091,strata*1.19));
    float mottling=fbm(plane*vec2(.157,.321));
    float ledge=smoothstep(.58,.73,band);
    float streak=noise(plane*vec2(.75,.061));
    tint*=.43+.35*band+.23*grain+.43*mottling+.16*streak;
    tint=mix(tint,tint*vec3(1.14,1.33,1.46),ledge*.65);
    if(mat==2) {
      float moss=smoothstep(.34,.61,mottling+n.y*.34);
      tint=mix(tint,vec3(.26,.391,.105)*(.42+grain),moss*.8);
    }
    float sunpatch=smoothstep(.27,.60,noise(vec2(p.z*.013,p.y*.015-p.x*.009))) ;
    float openSky=smoothstep(-12.,85.,p.y);
    float occlusion=.53+.47*smoothstep(-1.,13.,p.y);
    vec3 shadow=mix(vec3(.30,.376,.53),vec3(.60,.67,.83),openSky);
    c=tint*(shadow + direct*(.42+.52*sunpatch)) * occlusion;
    c+=vec3(.045,.038,.052)*(1.-lambert);
  } else if(mat==3) { // Leaves, needles
    float openSky=clamp(.38+.016*p.y,.4,1.);
    c=tint*(ambient*.71+direct*.92+vec3(.35,.30,.14)*openSky);
    c+=vec3(.065,.102,.013)*max(0.,n.y)*openSky;
    float needles=noise(vec2(p.x+p.z,p.y)*vec2(2.6,4.6));
    c*=.59+.60*needles+.16*noise(p.yz*.61);
    c+=vec3(.076,.153,.044)*smoothstep(.52,.92,needles)*lambert;
  } else if(mat==4) { // Emissive paint
    c=tint;
  } else if (mat==5 || mat==6 || mat==7) { // Satin metal, canopy, engine panels
    vec3 ref=reflect(-v,n);
    float facing=clamp(dot(n,v),.0,1.);
    float fresnel=pow(1.-facing,3.);
    float shine=pow(max(0.,dot(ref,light)),46.);
    vec3 env=mix(vec3(.19,.113,.093),vec3(.484,.8,1.),smoothstep(-.1,.3,ref.y));
    env=mix(env,vec3(.25,.51,.78),localTunnel);
    float lamps=pow(.5+.5*cos((p.z+ref.z*11.)*.31416),12.);
    vec3 fill=mix(ambient+direct,vec3(.24,.34,.53)+vec3(.33,.74,.85)*lamps,localTunnel);
    c=tint*fill+env*(.035+fresnel*.5)+shine*.82;
    if(mat==6) {
      c=tint*fill+env*(.18+.64*fresnel)+shine;
      c+=vec3(.16,.34,.52)*smoothstep(.65,.98,ref.y);
    }
    if(mat==7) c+=vec3(.025,.32,.49)*(.25+.72*turbo)+vec3(.18,.49,.53)*pulse;
  } else if(mat==8) { // Tunnel lining
    float strip=pow(.5+.5*cos(p.z*.31416),3.);
    float seam=smoothstep(.965,1.,abs(sin(p.z*.392699)));
    c=tint*(.42+strip*.58-seam*.29)*(.87+noise(p.zy*1.5)*.23);
    c+=vec3(.014,.084,.168)*strip+vec3(.25,.058,.011)*exp(-abs(9.-p.y)*.28);
  } else if(mat==9) { // Falling water
    float mist=noise(vec2(p.z*2.,p.y*.11+time*3.))*.43+noise(vec2(p.z*.23,p.y*.04+time))*.42;
    c=tint*(.60+mist*.65);
  } else c=tint*(ambient+direct);
  if(mat!=4 && mat!=8 && dist<350. && localTunnel<1.){
    float vis=sunlightAt(p+.12*n);
    float shade=(1.-vis)*(1.-localTunnel)*(1.-smoothstep(148.,350.,dist));
    c*=mix(vec3(1.),vec3(.535,.655,.815),shade);
  }
  float fog=1.-exp(-dist*mix(.00242,.00355,grove));
  if(mat==4) fog*=.39;
  float scatter=pow(max(0.,dot(-v,sun)),11.);
  vec3 air=haze(-v)+vec3(.071,.048,.03)*scatter;
  if(mat==8 || localTunnel>.01) air=mix(air,vec3(.046,.104,.18),localTunnel);
  c=mix(c,air,fog);
  c+=vec3(.133,.078,.042)*scatter*smoothstep(4.,180.,dist)*(1.-localTunnel);
  frag=vec4(c,1.);
}`;
  // Project an actual plane. Hardware interpolates its depth for each
  // MSAA sample, allowing fragments behind rock and hulls to be rejected.
  const waterV = `#version 300 es
precision highp float;
${camera}
out vec3 delta;
void main(){
  vec2 corner=vec2(float(gl_VertexID==1),float(gl_VertexID==2))*4.-1.;
  delta=vec3(corner.x*1200.,-eye.y,corner.y*1200.);
  gl_Position=clipPos(vec3(dot(delta,right)*aspect.x,dot(delta,up)*aspect.y,dot(delta,ahead)));
}`;
  const water = `#version 300 es
precision highp float;
${camera}
in vec3 delta;
uniform vec2 viewport;
${shadows}
uniform sampler2D reflectionMap;
uniform vec2 reflectionRegion;
${regionSampling}
uniform vec3 ship,portDrive,starboardDrive;
out vec4 frag;
void main(){
  vec2 uv=gl_FragCoord.xy/viewport;
  float dist=length(delta);
  if(dist>1180.||delta.y>-.003*dist)discard;
  vec3 ray=delta/dist;
  vec3 p=eye+delta;
  vec2 a=p.xz*vec2(.55,1.65);
  a.y+=time*1.15;
  float chop=noise(a)*.44+noise(a*2.79-time*.55)*.18+noise(.45*a)*.38;
  vec2 ripple=vec2(chop-.49,noise(a*1.5+.34)-.5);
  vec2 local=p.xz-ship.xz;
  vec2 hull=local+vec2(1.8,.0);
  float shadow=1.-smoothstep(.0,1.,length(hull*vec2(.114,.149)));
  float wake=exp(-.12*abs(local.x))*(1.-smoothstep(.0,15.,abs(local.y+4.)));
  if(abs(local.y)<24.&&abs(local.x)<17.){
    // Track each drive in world space, including a banked fly-by.
    for(int i=0;i<2;i++){
      vec3 jet=(i==0?portDrive:starboardDrive);
      vec2 rail=p.xz-jet.xz;
      shadow=max(shadow,.77*(1.-smoothstep(.2,1.,length((rail+vec2(1.8,-1.1))*vec2(.38,.22)))));
      float spray=(1.-smoothstep(.22,1.66,abs(rail.x)))*(1.-smoothstep(1.,19.,abs(rail.y+6.)));
      wake+=spray*speed*(1.-smoothstep(5.,17.,jet.y))*(1.+chop);
    }
    wake=min(2.,wake);
  }
  vec2 coord=uv+(ripple*(.057+wake*.084)) / (1.+dist*.016);
  vec3 ref=texture(reflectionMap,viewportUV(coord,reflectionRegion,1./vec2(textureSize(reflectionMap,0)))).rgb;
  vec3 base=mix(vec3(.013,.335,.397),vec3(.012,.362,.335),grove);
  base=mix(base,vec3(.017,.072,.148),tunnel);
  float fresnel=pow(1.+ray.y,3.);
  vec3 c=mix(base*(.53+chop*.69),ref,.224+.71*fresnel);
  c+=vec3(.12,.79,.97)*wake*pow(chop,3.)*(1.+turbo);
  float lit=mix(sunlightAt(p),1.,tunnel+smoothstep(170.,315.,dist)*(1.-tunnel));
  c*=1.-shadow*.55;
  c*=mix(vec3(.69,.815,.893),vec3(1.),lit);
  vec3 rn=normalize(vec3(ripple.x*.29,1.,ripple.y*.26));
  float spec=pow(max(dot(reflect(ray,rn),sun),.0),340.);
  c+=vec3(1.,.91,.72)*spec*2.5*(1.-tunnel)*lit;
  c+=vec3(.10,.28,.30)*smoothstep(.66,.84,chop)*(.45+wake);
  c=mix(c,mix(haze(ray),vec3(.072,.15,.214),tunnel),smoothstep(28.,580.,dist)*.91);
  frag=vec4(c,1.);
}`;
  // One instance describes a whole ribbon. Reconstruct its four corners
  // on the GPU, keeping the same UV falloff and triangle diagonal.
  const glowV = `#version 300 es
precision highp float;
${camera}
layout(location=7) in vec2 corner;
layout(location=0) in vec3 startPoint;
layout(location=1) in vec3 endPoint;
layout(location=2) in vec3 startWidth;
layout(location=3) in vec3 endWidth;
layout(location=4) in vec3 startTint;
layout(location=5) in vec3 endTint;
layout(location=6) in vec2 limits;
out vec2 vUV;
out vec3 vColor;
void main(){
  bool end=corner.y>.5;
  float side=corner.x;
  vec3 p=end?endPoint+side*endWidth:startPoint+side*startWidth;
  vUV=vec2(side,end?limits.y:limits.x);
  vColor=end?endTint:startTint;
  gl_Position=clipPos(project(p));
}`;
  const streakV = `#version 300 es
precision highp float;
${camera}
layout(location=7) in vec2 corner;
layout(location=0) in vec4 seed;
out vec2 vUV;
out vec3 vColor;
uniform vec3 ship;
uniform float travel, damage;
void main(){
  bool spark=gl_InstanceID>=136;
  float depth=1.+mod(seed.x*83.-travel*.56,83.);
  vec3 p=eye+ahead*depth+right*((seed.w<.5?-1.:1.)*(6.+seed.y*21.))+up*((seed.z-.53)*21.);
  vec3 direction=ahead*(4.+8.*speed);
  vec3 color=vec3(.79,.9,1.)*(.08+.17*seed.w+turbo*.34)*speed*(1.-depth/84.);
  if(spark){
    p=ship+vec3((seed.x-.5)*17.,(seed.z-.5)*9.,-seed.w*11.)*(1.-damage)-vec3(0.,0.,2.);
    direction=vec3(0.,-.33,2.);
    color=vec3(1.9,.68,.12)*damage;
  }
  vec3 side=cross(-direction,p-eye);
  side*= (spark?.082:.023+.026*seed.y)/max(.0001,length(side));
  float u=corner.x;
  bool end=corner.y>.5;
  vColor=end?vec3(0.):color;
  vUV=vec2(u,0.);
  gl_Position=clipPos(project(p+(end?direction:vec3(0.))+side*u*(end?.14:1.)));
}`;
  const glowF = `#version 300 es
precision highp float;
in vec2 vUV;
in vec3 vColor;
out vec4 frag;
void main(){
  float energy=max(0.,1.-dot(vUV,vUV));
  frag=vec4(vColor*(energy*energy*energy),1.);
}`;
  const bloom = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 frag;
uniform sampler2D frame;
uniform vec2 px;
uniform float extract;
uniform vec2 region;
${regionSampling}
void main(){
  vec3 sum=vec3(0.);
  for (int i=-5; i<=5; i++) {
    vec3 col=texture(frame,viewportUV(uv+px*float(i),region,1./vec2(textureSize(frame,0)))).rgb;
    float intensity=max(col.b,max(col.g,col.r));
    sum+=col*mix(1.,smoothstep(.78,1.,intensity),extract)*exp(-float(i*i)*.079);
  }
  frag=vec4(sum*.162,1.);
}`;
  const post = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 frag;
uniform sampler2D frame, bloomMap;
uniform float speed, turbo, damage, pulse, time, antialias;
uniform highp sampler2D currentDepth, previousDepth;
uniform sampler2D historyMap;
uniform float temporal;
uniform vec2 center,region,bloomRegion,jitter,aspect,priorAspect,priorJitter;
uniform vec3 eye,up,right,ahead,priorEye,priorUp,priorRight,priorAhead;
${regionSampling}
vec4 sceneColor(vec2 coord){
  return texture(frame,viewportUV(coord+jitter,region,1./vec2(textureSize(frame,0))));
}
void main(){
  vec2 offset=uv-center;
  float r=length(offset);
  float edge=smoothstep(.22,.72,r);
  vec2 drift=offset*(.018+.076*turbo)*speed*edge;
  vec3 original=sceneColor(uv).rgb;
  vec3 base=original;
  if(antialias>.5){
    vec2 stepSize=1./(region*vec2(textureSize(frame,0)));
    vec3 nw=sceneColor(uv-stepSize*.55).rgb;
    vec3 ne=sceneColor(uv+vec2(.55,-.55)*stepSize).rgb;
    vec3 sw=sceneColor(uv+vec2(-.55,.55)*stepSize).rgb;
    vec3 se=sceneColor(uv+stepSize*.55).rgb;
    vec3 luma=vec3(.299,.587,.114);
    vec2 dir=vec2(dot(sw+se-nw-ne,luma),dot(nw+sw-ne-se,luma));
    float contrast=length(dir);
    dir=dir*stepSize*1.015/(contrast+.04);
    vec3 aa=(sceneColor(uv-dir).rgb+sceneColor(uv+dir).rgb)*.5;
    base=mix(base,aa,smoothstep(.12,.61,contrast)*.63);
    // Two-frame temporal upscaling. Only reuse matching surface depths.
    // Clamp history to the current neighbourhood to reject changing lights.
    if(temporal>.5){
      vec2 texel=1./vec2(textureSize(frame,0));
      float deviceZ=texture(currentDepth,viewportUV(uv+jitter,region,texel)).r;
      float z=.31/(1.00026-deviceZ);
      vec2 ray=(uv*2.-1.)/aspect;
      vec3 rel=eye-priorEye+z*(ahead+right*ray.x+up*ray.y);
      float priorZ=dot(rel,priorAhead);
      vec2 at=.5+.5*priorAspect*vec2(dot(rel,priorRight),dot(rel,priorUp))/max(.1,priorZ);
      if(z>34.&&deviceZ<.99999&&priorZ>0.&&all(lessThan(abs(at-.5),vec2(.499)))){
        vec2 prior=viewportUV(at+priorJitter,region,texel);
        float depth=.31/(1.00026-texture(previousDepth,prior).r);
        vec3 low=min(base,min(min(nw,ne),min(sw,se)));
        vec3 high=max(base,max(max(nw,ne),max(sw,se)));
        vec3 past=clamp(texture(historyMap,prior).rgb,low,high);
        float confidence=1.-smoothstep(.004,.025,abs(priorZ-depth)/priorZ);
        confidence*=1.-smoothstep(.08,.32,length(past-base));
        // Preserve fine edges while compensating for bilinear enlargement.
        base=mix(base,past,.38*confidence);
        base=clamp(base+.16*(base-.25*(nw+ne+sw+se)),low,high);
        drift=mix(drift,clamp(uv-at,vec2(-.022),vec2(.022)),.4*confidence*edge*speed);
      }
    }
  }
  vec3 c=base*.52;
  // All eight chromatic and motion taps coincide in the sharp centre.
  if(edge==0.){
    c+=original*.48;
    c.rb=mix(c.rb,original.rb,vec2(.48,.42));
  }else{
    for(int i=1;i<=6;i++) c+=sceneColor(uv-drift*float(i)/6.).rgb*.08;
    vec2 ca=offset*edge*(.0014+.004*turbo);
    c.r=mix(c.r,sceneColor(uv+ca).r,.48);
    c.b=mix(c.b,sceneColor(uv-ca).b,.42);
  }
  vec3 glow=texture(bloomMap,viewportUV(uv,bloomRegion,1./vec2(textureSize(bloomMap,0)))).rgb;
  c+=glow*(.153+turbo*.085);
  c=(c-.39)*1.096+.394;
  c=mix(vec3(dot(c,vec3(.28,.62,.10))),c,1.105);
  c*=1.-.41*smoothstep(.24,.78,distance(uv,vec2(.5,.5)));
  c+=vec3(.022,.39,.54)*edge*(turbo*.47+pulse*.66);
  c+=vec3(.85,.075,.015)*damage*edge*1.2;
  float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))+time*.02));
  frag=vec4(c+(grain-.5)*.013,1.);
}`;
  R.shaders = {shadow:[shadowV,shadowF],sky:[quad,sky], mesh:[vertex,surface], water:[waterV,water], glow:[glowV,glowF], streak:[streakV,glowF], bloom:[quad,bloom], post:[quad,post]};
})(Rush);
