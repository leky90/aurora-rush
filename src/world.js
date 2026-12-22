'use strict';
(function (R) {
  const {sin,cos,max,min,abs,PI,floor}=Math;
  const {Mesh, random, center, forest, mix, tone, ice, white, carbon, steel, silver, gold, red,
    START_TUNNEL, EXIT}=R;
  const tau=PI*2, cyan=[.021,.81,1], orange=[1,.33,.059];
  const stone=[.805,.379,.194], limestone=[.59,.275,.158], slate=[.296,.317,.279];
  const blend=(a,b,f)=>a.map((v,i)=>mix(v,b[i],f));
  const CHUNK=200;
  // Terrain is built in repeatable 200 m strips. Only a local window is resident.
  function terrain(m,start,rnd,side) {
    const s=side;
    const width=(z)=>44+3.7*sin(z*.041+.56*s)+2.8*sin(z*.016+s*4);
    const point=(z,w,h)=>[center(z)+s*(width(z)+w),h,z];
    const rim=(z)=>83+23*sin(z*.0085+2*s)+18*sin(z*.0233+1.85*s);
    function bank(z){
      const f=forest(z),h=rim(z);
      return [
        point(z,-5,-3),point(z,-.2,1.5+sin(z*.3)),point(z,8,4+sin(z*.079)),
        point(z,23,12+4*cos(z*.045)),point(z,37,h*(.39-.19*f)),
        point(z,49,h*(.76-.43*f)),point(z,78,h*(1.06-.49*f)),point(z,106,h*(.89-.31*f)),point(z,162,0)
      ];
    }
    let prev=bank(start);
    for(let i=1;i<=20;i++) {
      const z=start+i*10, row=bank(z), f=forest(z);
      if(m.banks&&i%3===0){
        for(const [a,b] of [[3,7],[4,7],[5,7]]){
          const y=Math.min(...row.slice(a,b+1).map(point=>point[1]));
          m.banks.push(Math.min(row[a][0],row[b][0]),Math.max(row[a][0],row[b][0]),z,y);
        }
      }
      for(let j=0;j<row.length-1;j++){
        const c=tone(blend(j<3?[.76,.476,.298]:limestone,j<4?[.217,.302,.102]:slate,f),.88+rnd()*.24);
        m.tri(prev[j],prev[j+1],row[j+1],c,f>.45?2:1);
        m.tri(prev[j],row[j],row[j+1],tone(c,.92+rnd()*.15),f>.45?2:1);
      }
      prev=row;
    }
    // One transform and tint per rock. The few shared models live on the GPU.
    function column(x,y,z,w,d,h,base,detail,mat) {
      const angle=(rnd()-.5)*(detail?.8:tau);
      place(m,detail?'cliff':'rock',x,y,z,w,h,d,angle,base,mat);
    }
    const f=forest(start+100);
    for(let i=0;i<5;i++){
      const z=start+i*42+4*rnd(), w=29+rnd()*24,h=rim(z)*(.99+rnd()*.54)*(1-.62*f);
      column(...point(z,w+24,-9),w,43+rnd()*16,h,blend(tone(stone,.82+rnd()*.32),slate,f),true,f>.55?2:1);
    }
    // Pinnacles above the skyline and columns on the lower terraces.
    for(let i=0;i<7;i++) {
      const z=start+200*rnd(), w=10+23*rnd(), distant=i<2;
      const loc=point(z,w+(distant?100:9)+rnd()*16,-5);
      const h=distant?rim(z)*(1.42+.85*rnd()):(23+rnd()*64);
      column(...loc,w*(distant?1.8:1),w*1.21,h*(1-.58*f),blend(tone(stone,.71+rnd()*.39),slate,f),true,f>.53?2:1);
    }
    for(let i=0;i<41;i++){
      const z=start+rnd()*200,w=1+rnd()**2*11;
      const loc=point(z,w-2+rnd()*6,-2.1);
      column(...loc,w,w*(.55+rnd()),1.8+w*(rnd()*1.74+.32),blend(tone(stone,.45+.63*rnd()),slate,f),false,f>.45?2:1);
    }
    // Forest is laid out in staggered groves, each crown made of overlapping whorls.
    const trees=f>.2?92:29;
    for(let i=0;i<trees;i++){
      const z=start+rnd()*200,w=rnd()**1.4*28+1;
      const size=(4+rnd()**1.8*17)*(1+f*.94);
      const tint=.70+rnd()*.53;
      const wide=(.82+rnd()*.4)*size/10;
      place(m,'pine',...point(z,w,1+.325*w),wide,size/10,wide,rnd()*tau,
        [tint*(.74+.42*rnd()),tint,tint*(.66+.5*rnd())],0);
    }
    if(start%1000===400&&s===1) {
      const z=start+82;
      const x=center(z)+s*(width(z)+14);
      for(let j=-6;j<=6;j++){
        const a=z+j*2.1,t=x+rnd()*3;
        m.quad([x,80,a],[x+.5,80,a+2.44],[t-14,0,a+2.7],[t-14,0,a],[.64,.86,.91],9);
      }
    }
  }
  function place(m,kind,x,y,z,w,h,d,angle,tint,material){
    m.props[kind].push(x,y,z,cos(angle),w,h,d,sin(angle),...tint,material);
  }
  function stoneModel(m,rnd,detail,lod) {
    const x=0,y=0,z=0,w=1,h=1,d=1,base=[1,1,1],mat=1;
    const sides=detail?9:6,outline=[];
    const skew=(rnd()-.42)*.36, tilt=(rnd()-.5)*.105;
    for(let j=0;j<sides;j++){
      const a=tau*(j+.28*rnd())/sides,l=.78+rnd()*.29;
      outline.push([cos(a)*l,sin(a)*l,.9+rnd()*.117,.69+rnd()*.34]);
    }
    let previous;
    const bands=detail?[[0,1.12],[.16,1.05],[.31,.996],[.33,.926],[.54,.905],[.59,.932],[.62,.87],[.73,.84],[.762,.727],[.93,.702],[.972,.642],[1,.507]]:[[0,1],[.59,.90],[.93,.718],[1,.478]];
    let tint=base;
    // Sample the same profile at all distances. Keep the peaks fixed.
    const keep=detail ? [[0,1,2,3,4,5,6,7,8,9,10,11],[0,2,5,7,9,11],[0,5,9,11]]
      : [[0,1,2,3],[0,2,3],[0,3]];
    for(const [i,[k,r]] of bands.entries()){
      const ring=outline.map(([a,b,t])=>[x+w*(a*r+k*skew+(rnd()-.5)*.044),y+h*k*t,z+d*(b*r+k*tilt+(rnd()-.5)*.046)]);
      if(!keep[lod].includes(i)){rnd();continue;}
      if(previous) {
        tint=tone(base,(k===.59||k===.93?.89:1)*(.88+rnd()*.209));
        for(let j=0;j<sides;j++){
          const next=(j+1)%sides, c=tone(tint,outline[j][3]);
          m.quad(previous[j],previous[next],ring[next],ring[j],c,mat);
        }
      }
      previous=ring;
    }
    for(let j=1;j<sides-1;j++)m.tri(previous[0],previous[j],previous[j+1],tint,mat);
  }
  function propModel(kind,lod){
    const m=new Mesh(),rnd=random(927);
    if(kind==='pine'&&lod===2){
      // At distance the silhouette is more important than individual needles.
      m.tri([-.16,-1,0],[.16,-1,0],[0,5,0],[.17,.13,.07],13);
      for(let i=0;i<3;i++){
        const w=2.5-.51*i,y=1.4+i*2;
        m.tri([-w,y,0],[0,y+.35,0],[.16,y+4.6,0],[.109,.25,.08],13);
        m.tri([0,y+.35,0],[w,y,0],[.16,y+4.6,0],[.176,.36,.135],13);
      }
    }else if(kind==='pine')pine(m,rnd,0,0,0,10,lod);
    else stoneModel(m,rnd,kind==='cliff',lod);
    return m;
  }
  function pine(m,rnd,x,y,z,h,lod){
    const bunches=[7,5,3][lod],branches=[9,7,5][lod];
    const tint=tone([.153+rnd()*.085,.326+rnd()*.136,.119+rnd()*.076],.63+.42*rnd());
    const topX=(rnd()-.5)*h*.097;
    m.tri([x-h*.021,y-1,z],[x+h*.021,y-1,z],[x+topX*.82,y+.84*h,z],[.194,.131,.079]);
    for(let j=0;j<bunches;j++){
      const layer=j/bunches,k=.135+layer*.739,w=(1-.68*layer)*h*(.167+.083*rnd()), base=y+h*k;
      const crown=[x+topX*(k+.23),y+h*min(1,k+.4),z];
      const ring=[];
      for(let q=0;q<branches;q++){
        const a=tau*q/branches+j*.93, r=w*(.417+.652*rnd());
        ring.push([x+cos(a)*r+topX*k,base+h*rnd()*.155,z+sin(a)*r]);
      }
      for(let q=0;q<branches;q++){
        const a=ring[q],b=ring[(q+1)%branches];
        m.tri(a,b,crown,tone(tint,(.62+layer*.57)*(.82+.26*rnd())),3);
        if(lod===0 && j<5) {
          const spur=[(a[0]+b[0])*.5+(a[0]-x)*.58,base-h*rnd()*.057,(a[2]+b[2])*.5+(b[2]-z)*.58];
          m.tri(a,spur,[x,base+h*.181,z],tone(tint,.46+layer*.68),3);
        }
      }
    }
  }
  function guide(m,z,s) {
    const x=center(z)+s*35;
    m.box(x,2,z,1.02,6.7,1.32,carbon,5);
    m.box(x,5.57,z,1.04,1.86,1.36,silver,5);
    m.box(x,6.76,z,1.08,.51,1.42,ice,4);
    m.box(x,3.91,z-.69,.436,4.93,.11,cyan,4);
    m.box(x,1.2,z,2.8,2.39,3.2,steel,5);
    if(z%200===0){
      const height=16+(s>0?3:0);
      m.box(x+s*.62,height/2,z,.248,height,.32,steel,5);
      m.quad([x+s*.6,height,z],[x+s*3.32,height-1.71,z],[x+s*3.32,5.91,z],[x+s*.6,7.72,z],[1,.25,.062],5);
      for(let i=0;i<3;i++) {
        const y=height-i*1.27-.68;
        m.quad([x+s*.62,y,z-.04],[x+s*3.3,y-1.74,z-.04],[x+s*3.3,y-2.19,z-.04],[x+s*.62,y-.5,z-.04],white,4);
      }
    }
  }
  function drawGate(m,g) {
    const {z,y,radius:r}=g, x=center(z)+g.x;
    m.arc(x,y,z,r+.045,r+1.63,1.65,0,tau,56,carbon,5);
    m.arc(x,y,z-.876,r-.142,r+.33,.3,0,tau,64,ice,4);
    m.arc(x,y,z-.856,r+.53,r+.66,.23,0,tau,64,cyan,4);
    for(let i=0;i<12;i++){
      const a=i*PI/6;
      m.arc(x,y,z,r+.76,r+1.74,2.12,a-.201,a+.201,4,silver,5);
      m.arc(x,y,z-1.1,r+.95,r+1.4,.102,a-.168,a+.168,4,steel,5);
      m.arc(x,y,z-1.19,r+1.09,r+1.33,.09,a-.118,a+.118,2,ice,4);
      m.arc(x,y,z,r+1.41,r+2.01,2.45,a+.207,a+.315,2,carbon,5);
    }
    for(const s of [-1,1]){
      m.box(x+s*(r+1.52),y+1,z,2.37,5.9,2.63,steel,5);
      m.box(x+s*(r+1.61),y+1,z-1.382,1.9,4.98,.18,cyan,4);
      for(let j=0;j<3;j++){
        const a=x+s*(r+3.59+j*2.03);
        for(const k of [-1,1]){
          m.quad([a,y,z],[a+1.21*s,y,z],[a+s*3.75,y+2.78*k,z],[a+s*2.55,y+2.78*k,z],ice,4);
        }
      }
    }
  }
  function slotGate(m,p){
    const x=center(p.z)+p.x,z=p.z,w=p.outer-p.halfGap,h=p.top;
    const violet=[.72,.39,1], light=[.99,.75,1];
    for(const s of [-1,1]){
      const inner=x+s*p.halfGap,mid=inner+s*w*.5;
      m.box(mid,h/2,z,w,h,4.8,carbon,5);
      m.box(mid,h/2,z-2.53,w*.87,h-1,.35,steel,5);
      m.box(inner+s*.38,h/2,z,.76,h,5.68,violet,4);
      m.box(inner+s*.22,h/2,z-2.91,.26,h,.17,light,4);
      m.box(inner+s*(w-.35),h/2,z-2.48,.59,h,.45,orange,4);
      for(let i=0;i<6;i++){
        const y=i*5;
        m.box(mid,y+.32,z-2.74,w-.4,.6,.56,silver,5);
        m.box(inner+s*1.27,y+2.91,z-2.8,.23,3.6,.17,violet,4);
        m.box(inner+s*(w-1.13),y+2.9,z-2.8,.36,2.69,.17,gold,4);
      }
      // Stacked chevrons converge on the opening. The outer orange edges
      // leave room to bypass either tower without having to roll.
      for(let j=0;j<3;j++){
        const y=6.3+j*8.2;
        for(const k of [-1,1]){
          const a=inner+s*2.4;
          m.quad([a,y,z-3.11],[a+1.8*s,y,z-3.11],[a+5.91*s,y+3.35*k,z-3.11],[a+4.11*s,y+3.35*k,z-3.11],light,4);
        }
      }
    }
  }
  function turnSign(m,turn){
    const s=turn.side,z=turn.z-44,x=center(z)-s*31;
    m.box(x,10,z,10,8,.78,carbon,5);
    m.box(x,5,z,.68,10,.69,steel,5);
    m.box(x,6.2,z-.46,10,.28,.18,gold,4);
    for(const j of [-1,0,1])for(const k of [-1,1]){
      const a=x+(j*3+1.77)*s;
      m.quad([a,10,z-.5],[a-1.53*s,10,z-.5],[a-3.69*s,10+k*2.86,z-.5],[a-2.16*s,10+k*2.86,z-.5],gold,4);
    }
  }
  function hazard(m,p) {
    const {z,width:w,top:h}=p, x=center(z)+p.x;
    m.box(x,h*.46,z,2*w,h*1.08,5.9,carbon,5);
    m.box(x,h-.38,z,2*w+.1,.78,6.09,orange,4);
    m.box(x,h*.47,z-3.02,w*1.48,h*.81,.28,steel,5);
    for(const s of [-1,1]){
      m.box(x+(w-.51)*s,h*.5,z-3.12,.47,h,.42,red,4);
      m.box(x+s*w,1,z,1.2,3.7,6.53,steel,5);
    }
    for(let k=0;k<3;k++){
      const a=h-.7-k*2.78;
      m.quad([x-2.68,a-1.38,z-3.19],[x+2.68,a,z-3.19],[x+2.68,a-1.34,z-3.19],[x-2.68,a-2.75,z-3.19],orange,4);
    }
  }
  function tunnel(m,z) {
    const curve=(a,d,r)=>[center(d)+cos(a)*r,-2+sin(a)*r,d];
    const lining=[.117,.18,.26],rib=[.16,.222,.31];
    for(let i=0;i<20;i++){
      const a=PI*i/20,b=PI*(i+1)/20;
      m.quad(curve(a,z,48),curve(b,z,48),curve(b,z+20,48),curve(a,z+20,48),lining,8);
      if(i%2===0) {
        const c=(i%4===0)?[.034,.563,.89]:[.31,.465,.564];
        m.quad(curve(a+.049,z,47.73),curve(a+.065,z,47.73),curve(a+.065,z+20,47.73),curve(a+.049,z+20,47.73),c,4);
      }
    }
    const x=center(z);
    m.arc(x,-2,z,44,48.3,2.15,0,PI,28,rib,8);
    const lit=z%100===0;
    m.arc(x,-2,z-1.21,43.9,44.52,.21,0,PI,28,lit?orange:cyan,4);
    for(const s of [-1,1]){
      m.box(x+s*41,7,z,6,23,4,steel,8);
      m.box(x+s*40,7,z-2.11,.7,11,.25,lit?orange:ice,4);
      m.box(x+s*40,14.5,z-2.11,3.27,.75,.28,orange,4);
      const a=x+s*37,b=center(z+20)+s*37;
      m.quad([a,2,z],[b,2,z+20],[b,3,z+20],[a,3,z],orange,4);
    }
  }
  function portal(m,z) {
    const x=center(z);
    m.arc(x,-2,z,44,159,16,0,PI,40,steel,8);
    m.arc(x,-2,z-8.2,44.01,52,1.04,0,PI,38,carbon,5);
    m.arc(x,-2,z-9,45.5,47.19,1.89,0,PI,38,ice,4);
    for(let i=0;i<28;i++)m.arc(x,-2,z-9,50,55,4,i*PI/28,(i+.67)*PI/28,1,i%2?silver:steel,5);
  }
  function brakeZone(m,turn,start,end){
    // The first pair of bright yellow posts marks the 165 m braking window.
    for(const side of [-1,1]){
      const z=turn.z-165,x=center(z)+side*29;
      if(z>=start&&z<end){
        m.box(x,6,z,1.15,13,1.4,steel,5);
        m.box(x,6,z-.76,.76,13,.2,gold,4);
      }
      for(let i=0;i<11;i++){
        const a=z+i*15,b=a+11;
        if(a<start||a>=end)continue;
        const x1=center(a)+side*28,x2=center(b)+side*28;
        m.quad([x1,2,a],[x2,2,b],[x2,2.58,b],[x1,2.58,a],side===turn.side?gold:ice,4);
      }
    }
  }
  function finish(m,z) {
    const x=center(z);
    for(const s of [-1,1]){
      m.box(x+s*36,16,z,4.1,34,7,steel,5);
      m.box(x+s*35.9,16,z-3.6,1.3,34,.27,gold,4);
    }
    m.box(x,31,z,72,7,7,carbon,5);
    for(let i=0;i<36;i++)for(let j=0;j<3;j++)if((i+j)%2)m.box(x+(i-17.5)*2,29+j*2,z-3.6,2,2,.25,white,4);
    m.box(x,27.44,z,72,.36,7.71,gold,4);
  }
  function buildWorld(index,course=R.raceCourse,m=new Mesh()){
    const {gates,obstacles,hairpins}=course;
    const start=CHUNK*index,end=start+CHUNK;
    m.props={cliff:[],rock:[],pine:[]};
    const rnd=random(54627+index*331);
    if(start<START_TUNNEL||end>EXIT) {
      terrain(m,start,rnd,-1);terrain(m,start,rnd,1);
    }
    for(let z=start;z<end;z+=20) {
      if(z>=START_TUNNEL&&z<EXIT)tunnel(m,z);
      else if(z%100===0){guide(m,z,-1);guide(m,z,1);}
      if(z===START_TUNNEL||z===EXIT)portal(m,z);
    }
    if(course.end>=start&&course.end<end)finish(m,course.end);
    if(course.kind==='brake')brakeZone(m,hairpins[0],start,end);
    for(const g of gates) if(g.z>=start&&g.z<end)drawGate(m,g);
    for(const p of obstacles)if(p.z>=start&&p.z<end){
      if(p.slot)slotGate(m,p);
      else hazard(m,p);
    }
    for(const t of hairpins)if(t.z-44>=start&&t.z-44<end)turnSign(m,t);
    if(course.kind==='slalom')for(const g of gates){
      if(g.z-44>=start&&g.z-44<end)turnSign(m,{z:g.z,side:Math.sign(g.x)});
    }
    return m;
  }
  Object.assign(R,{buildWorld,propModel,CHUNK});
})(Rush);
