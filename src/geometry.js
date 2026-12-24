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
  // ÉN-02. A ceramic lifting body with a cut-out swallow tail. The two
  // forward turbine assemblies are separate from the magnetic yokes.
  function twinHull(){
    const m=new Mesh(),glass=[.012,.11,.19],teal=[.025,.5,.59];
    m.loft([[-3.4,0,-.24,.47,.28],[-2.4,0,-.13,1.55,.74],[.8,0,-.02,1.62,.8],
      [3.7,0,.04,1,.48],[5.05,0,.14,.11,.14]],carbon);
    m.loft([[-2.65,0,.1,1.46,.49],[-.32,0,.18,1.73,.79],[2.17,0,.28,1.28,.60],
      [4.9,0,.18,.18,.22]],white);
    m.loft([[-2.13,0,.53,1.17,.35],[-.97,0,.85,1.22,.87],[.7,0,.87,1.08,1],
      [2.75,0,.54,.65,.53],[3.77,0,.45,.07,.1]],glass,6,16);
    m.loft([[-3.5,0,.03,.38,.22],[-2.58,0,.33,1.24,.37],[-1.66,0,.83,1.11,.38],
      [-1.08,0,1.31,.74,.27]],steel);
    for(let j=0;j<5;j++)m.box(0,.45+j*.207,-3.06+j*.39,1.19+j*.088,.065,.18,j===0?ice:carbon,j===0?4:5);
    for(const s of [-1,1]){
      const p=(x,y,z)=>[s*x,y,z];
      const plate=(a,d,col,mat=5)=>m.join(a,a.map(([x,y,z])=>[x,y-d,z]),col,mat);
      // Outer leading spar, cutback and an inner gold pinstripe.
      plate([p(.88,.35,2.66),p(3.73,.18,5.22),p(4.55,.2,5.1),p(2.32,.13,-1.71),p(.77,.16,-2.24)],.47,carbon);
      plate([p(1.22,.46,1.5),p(3.59,.33,4.62),p(4.3,.31,4.58),p(2.17,.34,-1.67),p(1.28,.32,-1.98)],.18,white);
      plate([p(1.65,.49,1.4),p(3.64,.4,4.43),p(3.93,.4,4.45),p(2.31,.405,-.78)],.06,teal);
      plate([p(1.58,.52,.95),p(2.73,.51,2.2),p(2.82,.51,2.2),p(1.65,.52,.81)],.04,gold);
      // Swept twin tails, aft vents and navigation lights.
      plate([p(1.02,.27,.97),p(2.86,.26,.72),p(5.46,.56,-3.54),p(2.3,.39,-2.5)],.51,steel);
      plate([p(1.16,.47,.65),p(2.74,.42,.48),p(5.3,.72,-3.4),p(2.19,.58,-2.4)],.19,white);
      plate([p(2.47,.48,.25),p(2.8,.48,.16),p(5.46,.76,-3.52),p(4.03,.73,-3.01)],.09,teal);
      plate([p(3.48,.67,-1.83),p(4.01,.68,-1.83),p(4.34,.71,-2.32),p(3.77,.71,-2.32)],.04,gold);
      const fin=(l,h,c)=>{
        const edge=(a,z)=>p(2.13+1.29*a,.48+a*1.66,z-2.49*a);
        const f=[edge(l,0),edge(h,0),edge(h,-2.29+h*1.19),edge(l,-2.29+l*1.19)];
        m.join(f,f.map(([x,y,z])=>[x+s*.16,y,z]),c);
      };
      fin(0,.35,carbon);fin(.35,.73,white);fin(.73,.88,gold);fin(.88,1,teal);
      m.loft([[-3.88,s*5.38,.39,.13,.17],[-3.37,s*5.1,.34,.27,.31],[-.55,s*3.36,.26,.1,.1]],carbon);
      m.box(s*5.37,.41,-3.892,.24,.117,.13,ice,4);
      m.box(s*1.05,.1,-2.7,.72,.14,.14,ice,4);
      m.box(s*1.05,.09,-2.76,.39,.07,.06,white,4);
      for(let j=0;j<5;j++)m.box(s*(1.6+.078*j),.54,-1.91+.36*j,.36,.097,.17,j===1?ice:carbon,j===1?4:5);
    }
    return m;
  }

  // Built once, shared by both sides in either view. Positive X points
  // outboard. Materials 14–16 are driven by the individual turbine uniform.
  function buildMotor(){
    const m=new Mesh(),dark=[.024,.047,.086],teal=[.015,.52,.62],brass=[.89,.47,.081];
    const ring=(z,ri,ro,d,c,mat=5,n=28)=>m.arc(0,0,z,ri,ro,d,0,tau,n,c,mat);
    m.loft([[.35,0,0,1.12,1.13],[1.25,0,0,1.29,1.22],[3.8,0,.08,1.13,1.02],
      [5.2,0,.08,.65,.68],[5.78,0,.09,.35,.35]],steel,5,12);
    // Recessed iris, luminous annulus, copper heat vanes and central spindle.
    ring(.09,1.01,1.27,.43,dark);
    ring(-.13,.93,1.19,.14,silver);
    ring(-.17,.85,1.08,.17,carbon);
    ring(-.27,.92,1.02,.037,white,14);
    ring(-.11,0,.881,.04,dark);
    ring(-.154,.42,.73,.027,white,14);
    for(let i=0;i<20;i++){
      const a=tau*i/20;
      const blade=(r,b,z)=>[cos(a+b)*r,sin(a+b)*r,z];
      m.quad(blade(.27,0,-.204),blade(.79,.38,-.217),blade(.841,.50,-.146),blade(.31,.23,-.177),silver,16);
      m.arc(0,0,-.183,1.08,1.225,.097,a,a+.227,2,i%5===0?brass:steel,5);
      m.arc(0,0,-.245,1.127,1.172,0,a+.02,a+.183,1,ice,15);
    }
    ring(-.24,.34,.433,.22,steel);
    ring(-.36,.31,.39,.04,white,14);
    m.loft([[-.59,0,0,.14,.14],[-.4,0,0,.3,.3],[-.15,0,0,.36,.36]],dark,5,10);
    ring(-.603,0,.12,0,white,14,12);
    // Each shroud splits into two runners around a black cooling channel.
    for(const s of [-1,1]){
      const rail=(x,y,z,w,h)=>[z,s*x,y,w,h];
      m.loft([rail(.79,.96,.09,.42,.16),rail(.74,1.08,.68,.61,.25),
        rail(.55,1.16,2.43,.47,.27),rail(.45,.85,4.63,.33,.17),rail(.24,.61,5.7,.15,.08)],white);
      m.loft([rail(.79,.99,.5,.54,.29),rail(.783,1.02,.75,.59,.31)],teal);
      m.loft([rail(.82,.99,.8,.54,.3),rail(.82,1.02,.96,.56,.28)],gold);
      m.loft([rail(1.13,.08,.03,.18,.58),rail(1.23,.1,1.26,.25,.72),
        rail(1.09,.16,3.15,.2,.67),rail(.62,.33,5.25,.16,.26)],white);
      m.loft([rail(1.28,.13,.28,.08,.24),rail(1.47,.15,1.24,.08,.25),rail(1.22,.17,3.45,.1,.05)],teal);
      m.box(s*1.22,.04,-.065,.135,.46,.085,ice,14);
      for(let j=0;j<5;j++)m.box(s*(1.35+.024*j),.56,.56+j*.195,.08,.155,.092,dark,5);
    }
    m.loft([[.2,0,1.09,.42,.08],[1.3,0,1.21,.51,.22],[4.72,0,.9,.16,.13]],dark);
    for(let i=0;i<7;i++)m.box(0,1.33+.07*sin(i*.52),.5+i*.36,.69-.045*i,.082,.158,i<2?gold:silver,i===1?15:5);
    m.box(-1.23,-.16,.04,.49,.45,.72,dark,5);
    m.box(-1.27,-.16,-.34,.27,.21,.08,white,14);
    return m;
  }
  function buildShip(variant=-1) {
    if(variant<0)return twinHull();
    const m=new Mesh();
    const ceramic=[[1,.312,.042],[.92,.89,.75],[.396,.52,.88]][variant];
    const stripe=[.12,.165,.215];
    const hot=[1.,.62,.16];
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
      const ring=(a,b,d,l,c,t=5)=>m.arc(x,y,z+d,a*radius,b*radius,l,0,tau,12,c,t);
      ring(.71,1.072,.32,.67,carbon);
      ring(.72,1.14,.214,.173,silver);
      ring(.78,1.109,.084,.141,carbon);
      ring(.869,.948,-.008,.067,hot,4);
      ring(.56,.839,-.047,.101,steel,7);
      ring(.0,.64,-.119,0,hot,4);
      ring(.0,.493,-.124,0,white,4);
    }
    return m;
  }
  Object.assign(R,{Mesh,faceNormal,tone,plus,mul,cross,norm,turn,transform,steel,carbon,silver,white,ice,red,gold,engines,buildShip,buildMotor});
})(Rush);
