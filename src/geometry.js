'use strict';
(function (R) {
  const {sin,cos,PI,hypot} = Math;
  const tau=PI*2;
  const tone=(c,f)=>[c[0]*f,c[1]*f,c[2]*f];
  const plus=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
  const mul=(a,f)=>[a[0]*f,a[1]*f,a[2]*f];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const norm=a=>mul(a,1/(hypot(...a)||1));
  const faceNormal=(a,b,c)=>norm(cross([b[0]-a[0],b[1]-a[1],b[2]-a[2]],[c[0]-a[0],c[1]-a[1],c[2]-a[2]]));
  const turn=(m,v)=>[m[0]*v[0]+m[3]*v[1]+m[6]*v[2],m[1]*v[0]+m[4]*v[1]+m[7]*v[2],m[2]*v[0]+m[5]*v[1]+m[8]*v[2]];
  function transform(yaw,pitch,roll,scale=1) {
    const a=cos(yaw), b=sin(yaw), c=cos(pitch), d=sin(pitch), e=cos(roll), f=sin(roll);
    return [a*e-b*d*f,c*f,-b*e-a*d*f, -a*f-b*d*e,c*e,b*f-a*d*e, b*c,d,a*c].map(v=>v*scale);
  }
  class Mesh {
    constructor(){ this.data=[]; }
    tri(a,b,c,col,mat=0,n=faceNormal(a,b,c)){
      const [x,y,z]=n,[r,g,l]=col;
      this.data.push(a[0],a[1],a[2],x,y,z,r,g,l,mat,b[0],b[1],b[2],x,y,z,r,g,l,mat,c[0],c[1],c[2],x,y,z,r,g,l,mat);
    }
    quad(a,b,c,d,col,mat=0){
      const n=faceNormal(a,b,c);
      this.tri(a,b,c,col,mat,n);
      this.tri(a,c,d,col,mat,n);
    }
    box(x,y,z,w,h,d,col,mat=0) {
      const x0=x-w*.5,x1=x+w*.5,y0=y-h*.5,y1=y+h*.5,z0=z-d*.5,z1=z+d*.5;
      const a=[x0,y0,z0],b=[x1,y0,z0],c=[x1,y1,z0],e=[x0,y1,z0],
            f=[x0,y0,z1],g=[x1,y0,z1],i=[x1,y1,z1],j=[x0,y1,z1];
      this.quad(a,b,c,e,col,mat); this.quad(f,g,i,j,col,mat);
      this.quad(a,b,g,f,col,mat); this.quad(e,c,i,j,col,mat);
      this.quad(a,e,j,f,col,mat); this.quad(b,c,i,g,col,mat);
    }
    arc(x,y,z,inner,outer,depth,start,end,count,col,mat=0,sy=1){
      const point=(a,r,d)=>[x+cos(a)*r,y+sin(a)*r*sy,z+d];
      const f=depth*.5;
      for(let i=0;i<count;i++){
        const a=start+(end-start)*i/count,b=start+(end-start)*(i+1)/count;
        const p=point(a,inner,-f),q=point(a,outer,-f),r=point(b,outer,-f),s=point(b,inner,-f);
        this.quad(p,q,r,s,col,mat);
        if(depth) {
          this.rim=true;
          const t=point(a,inner,f),u=point(a,outer,f),v=point(b,outer,f),w=point(b,inner,f);
          this.quad(p,t,w,s,col,mat); this.quad(q,r,v,u,col,mat);
          if(!i) this.quad(p,q,u,t,col,mat);
          if(i===count-1) this.quad(r,s,w,v,col,mat);
          this.rim=false;
        }
      }
    }
    // Cross sections are [z, centre x, centre y, width radius, height radius].
    loft(sections,col,mat=5,sides=8,phase=PI/8) {
      let prev;
      for (let j=0;j<sections.length;j++){
        const [z,x,y,w,h]=sections[j],ring=[];
        for(let i=0;i<sides;i++){
          const a=tau*i/sides+phase;
          ring.push([x+w*cos(a),y+h*sin(a),z]);
        }
        for(let i=0;i<sides;i++){
          const k=(i+1)%sides;
          if(prev) this.quad(prev[i],ring[i],ring[k],prev[k],col,mat);
          if(j===0||j===sections.length-1) this.tri([x,y,z],ring[i],ring[k],col,mat);
        }
        prev=ring;
      }
    }
    // Connect closed profiles at arbitrary orientations.
    join(a,b,col,mat=5) {
      for(let i=0;i<a.length;i++){
        const j=(i+1)%a.length;
        this.quad(a[i],a[j],b[j],b[i],col,mat);
      }
      for(let i=1;i<a.length-1;i++) {
        this.tri(a[0],a[i],a[i+1],col,mat);
        this.tri(b[0],b[i],b[i+1],col,mat);
      }
    }
  }
  const steel=[.155,.192,.241], carbon=[.055,.076,.114], silver=[.67,.73,.782],
        white=[.965,.969,.952], ice=[.24,.95,1.], red=[1.,.161,.045], gold=[1.,.67,.08];
  const engines=[[-2.49,.11,-3.12],[2.49,.11,-3.12],[0,-.14,-2.72]];
  function buildShip(variant=-1) {
    const m=new Mesh();
    const player=variant<0;
    const ceramic=player?white:[[1,.312,.042],[.92,.89,.75],[.396,.52,.88]][variant];
    const stripe=player?red:[.12,.165,.215];
    const hot=player?ice:[1.,.62,.16];
    // Tapered keel, cockpit recess and an iridescent segmented canopy.
    m.loft([[-2.53,0,-.22,1.04,.78],[-1.4,0,-.08,1.52,.97],[1.34,0,.0,1.39,.94],[5.5,0,-.04,.39,.3],[6.1,0,.03,.07,.08]],carbon);
    m.loft([[-2.21,0,.195,1.17,.72],[-.9,0,.275,1.42,.88],[1.47,0,.25,1.24,.72],[5.67,0,.018,.246,.21]],ceramic);
    m.loft([[-1.84,0,.7,.86,.41],[-.72,0,.8,1.02,.61],[1.76,0,.67,.93,.64],[4,0,.37,.44,.26],[4.65,0,.28,.06,.06]],steel,5,12);
    m.loft([[-1.51,0,.9,.76,.37],[-.34,0,1.027,.89,.78],[.66,0,1.06,.923,.73],[1.99,0,.826,.828,.5],[3.86,0,.497,.34,.09]], [.024,.072,.142],6,14);
    m.loft([[-2.67,0,.42,.67,.25],[-2.05,0,.88,.87,.27],[-1.24,0,1.05,.8,.28],[-.87,0,1.15,.69,.18]],carbon);
    for(let j=0;j<5;j++) m.box(0,.81+j*.112,-2.48+j*.226,1.12-j*.064,.067,.095,j===0?hot:steel,j===0?4:5);
    for (const s of [-1,1]) {
      const P=(x,y,z)=>[x*s,y,z];
      function plate(a,thick,col,mat=5){
        const b=a.map(([x,y,z])=>[x,y-thick,z]); m.join(a,b,col,mat);
      }
      // Main swept wing, stepped leading edge, inset racing stripes.
      plate([P(.72,.09,3.71),P(4.95,-.02,-1.62),P(5.83,.13,-3.36),P(1.23,.11,-1.88)],.38,carbon);
      plate([P(1.06,.24,3.44),P(4.71,.117,-1.55),P(5.76,.245,-3.25),P(1.15,.24,-1.72)],.16,ceramic);
      plate([P(2.94,.303,1.01),P(3.637,.25,.105),P(4.89,.29,-2.91),P(4.15,.296,-2.661)],.062,stripe);
      plate([P(3.08,.336,-.48),P(3.227,.339,-.62),P(3.834,.34,-2.51),P(3.673,.33,-2.45)],.038,steel);
      plate([P(1.04,.41,2.72),P(2.35,.46,1.67),P(1.9,.5,-1.9),P(1.18,.54,-2.14)],.31,steel);
      for(let k=0;k<5;k++) m.box(1.51*s,.57,-1.72+k*.379,.55,.098,.21,carbon,5);
      m.loft([[-2.61,1.01*s,.023,.32,.35],[-1.193,1.24*s,.267,.37,.61],[2.34,1.14*s,.284,.37,.52],[4.83,.59*s,.04,.08,.12]],ceramic);
      m.loft([[-2.68,1.035*s,.16,.16,.183],[-1.47,1.288*s,.556,.126,.257],[1.88,1.278*s,.557,.1,.193],[4.1,.77*s,.144,.045,.061]],stripe);
      m.box(s*.99,.23,-2.683,.27,.078,.065,hot,4);
      // Tipped vertical stabilizers with a swept leading edge and trim.
      const fin=(base,high,c)=>{
        const a=[P(2.64+.68*base,.59+1.65*base,.14-2.56*base),
          P(2.64+.68*high,.59+1.65*high,.14-2.56*high),
          P(2.64+.68*high,.59+1.65*high,-2.23-1.12*high),
          P(2.64+.68*base,.59+1.65*base,-2.23-1.12*base)];
        m.join(a,a.map(([x,y,z])=>[x+.138*s,y,z]),c);
      };
      fin(0,.195,carbon);fin(.195,.71,ceramic);fin(.71,.90,stripe);fin(.90,1,carbon);
      m.loft([[-3.63,5.54*s,.201,.13,.15],[-2.44,5.36*s,.146,.23,.22],[-1.18,4.83*s,.11,.046,.07]],carbon);
      plate([P(5.13,.31,-1.75),P(5.68,.744,-2.83),P(5.91,.945,-3.76),P(5.39,.254,-3.48)],.085,stripe);
      m.box(s*5.54,.27,-3.636,.27,.104,.11,hot,4);
      // Separate engine cowlings and panel seams.
      const x=s*2.49;
      m.loft([[-2.66,x,.11,.83,.81],[-1.4,x,.14,.973,.89],[1.1,x,.18,.847,.76],[3.42,x,.092,.235,.31],[4.18,x,.091,.11,.12]],steel,5,12);
      m.loft([[-2.25,x,.117,.847,.842],[-1.32,x,.193,.997,.941],[.51,x,.225,.926,.91],[2.73,x,.161,.56,.494],[3.94,x,.072,.11,.135]],ceramic,5,12);
      m.loft([[-1.61,x,.19,1,.94],[-1.23,x,.195,1.014,.952]],stripe,5,12);
      m.loft([[.79,x,.231,.9,.872],[.98,x,.217,.869,.85]],stripe,5,12);
      m.loft([[-1.995,x,.857,.411,.144],[.24,x,.973,.563,.218],[1.88,x,.699,.26,.121]],carbon);
      for(let j=0;j<4;j++)m.box(x,1.092+j*.024,-1.21+j*.27,.705,.063,.119,j===0?hot:steel,j===0?4:5);
      m.box(x,.232,-2.718,1.69,.24,.435,steel,5);
    }
    for(const [x,y,z] of engines){
      const radius=x?.717:.843;
      const ring=(a,b,d,l,c,t=5)=>m.arc(x,y,z+d,a*radius,b*radius,l,0,tau,player?24:12,c,t);
      ring(.71,1.072,.32,.67,carbon);
      ring(.72,1.14,.214,.173,silver);
      ring(.78,1.109,.084,.141,carbon);
      ring(.869,.948,-.008,.067,hot,4);
      ring(.56,.839,-.047,.101,steel,7);
      ring(.0,.64,-.119,0,hot,4);
      ring(.0,.493,-.124,0,white,4);
      if(player) for(let k=0;k<16;k++)m.arc(x,y,z-.037,.962*radius,1.091*radius,.115,k*tau/16,k*tau/16+.22,1,steel,5);
    }
    return m;
  }
  Object.assign(R,{Mesh,faceNormal,tone,plus,mul,cross,norm,turn,transform,steel,carbon,silver,white,ice,red,gold,engines,buildShip});
})(Rush);
