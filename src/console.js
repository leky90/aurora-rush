'use strict';
(function(R){
  const {PI,cos,sin}=Math;
  const {clamp,mix}=R;
  const tau=2*PI;
  const cyan='#61f7ff',white='#e2ffff',gold='#ffdc67',orange='#ff9858',violet='#dcb6ff';

  // One independent display per wrist. These are articulated status glyphs:
  // palm position and grip come from the sensor, joint positions are illustrative.
  class Display {
    constructor(left,right){
      this.contexts=[left,right].map(canvas=>canvas.getContext('2d'));
      this.curls=[0,0];
      this.glyphs=this.contexts.map(()=>{
        const layer=document.createElement('canvas');
        layer.width=336;layer.height=368;
        return {layer,key:''};
      });
      this.last=0;
      this.lastPose=null;
    }
    paint(t,x,y,hands,burn,rest=false,brake=0,edge=0,lean=false){
      // Cache only the glyph positions, never a camera frame. A new grip,
      // a lost palm or a single-pixel motion always invalidates the cache.
      if(!rest||hands){
        let pose=(burn?1:0)+(edge+1)*2;
        let still=true;
        for(let i=0;i<2;i++){
          const d=hands?.offsets[i];
          const closed=hands?hands.closed[i]:burn||brake===(i?1:-1);
          const lost=hands&&(!hands.points[i]||hands.points[i].reach===null);
          still=still&&Math.abs(this.curls[i]-Number(!!closed))<.007;
          const u=Math.round(d?clamp(d.x*1.2,-21,21):x*10);
          const v=Math.round(d?clamp(d.y*1.25,-29,29):y*11);
          pose=((pose*64+u+24)*64+v+32)*4+(lost?2:0)+(closed?1:0);
        }
        if(still&&pose===this.lastPose&&t-this.last<(lean?.10:.05))return;
        this.lastPose=pose;
      }else this.lastPose=null;
      const dt=clamp(t-this.last,0,.1);
      this.last=t;
      for(let i=0;i<2;i++){
        const s=i?1:-1;
        const closed=hands?hands.closed[i]:burn||brake===s;
        const missing=hands&&(!hands.points[i]||hands.points[i].reach===null);
        const offset=hands?.offsets[i];
        const dx=offset?clamp(offset.x*1.2,-21,21):x*10;
        const dy=offset?clamp(offset.y*1.25,-29,29):s*(edge?edge*23:x*14)-y*11;
        const color=missing?orange:closed?(burn?gold:orange):edge?violet:cyan;
        this.curls[i]=t?R.follow(this.curls[i],+closed,31,dt):+closed;
        this.draw(this.contexts[i],s,t,dx,dy,color,missing,this.curls[i],rest&&!hands);
      }
    }
    draw(c,s,t,dx,dy,ink,missing,curl,idle){
      const k=c.canvas.width/224;
      c.setTransform(k,0,0,k,112*k,0);
      c.clearRect(-112,0,224,224);
      c.lineJoin=c.lineCap='round';
      function line(points,col=ink,width=1,opacity=1,fill=false){
        c.beginPath();
        for(const [x,y] of points)c.lineTo(x,y);
        c.globalAlpha=opacity;c.strokeStyle=c.fillStyle=col;c.lineWidth=width;
        fill?c.fill():c.stroke();
      }
      function arc(x,y,r,h,start=0,end=tau,width=1,a=.75,color=ink){
        c.beginPath();c.ellipse(x,y,r,h,0,start,end);
        c.strokeStyle=color;c.globalAlpha=a;c.lineWidth=width;c.stroke();
      }
      const field=c.createRadialGradient(dx,113+dy,12,dx,113+dy,104);
      field.addColorStop(0,'#00192ada');field.addColorStop(.58,'#001d318e');field.addColorStop(1,'#00152c00');
      c.fillStyle=field;c.globalAlpha=1;c.fillRect(-112,0,224,224);
      // Backlit gimbal and height ladder behind the hand.
      const ringY=105+dy*.6;
      arc(dx,ringY,76,76,0,tau,1,.24);
      for(let j=0;j<4;j++){
        const a=t*.23+j*PI/2;
        arc(dx,ringY,77,77,a,a+.64,1.6,.66);
        arc(dx,ringY,72,72,a+.85,a+1.28,1,.43);
      }
      for(let j=-6;j<=6;j++){
        const z=s*(99-Math.abs(j)*1.25);
        line([[z,108+10*j],[z-s*(j%3?4:10),108+10*j]],ink,j%3?1:1.6,j%3?.5:.86);
      }
      line([[s*89,108+dy*1.68],[s*104,102+dy*1.68],[s*104,114+dy*1.68]],white,1,1,true);
      for(let j=0;j<3;j++)arc(0,193,51+j*12,10+j*3,0,tau,1.25,.56);
      for(let j=0;j<40;j++){
        const a=tau*j/40;
        line([[cos(a)*70,193+sin(a)*15],[cos(a)*77,193+sin(a)*18]],ink,1,.68);
      }
      const py=113+dy+(idle?sin(t*1.45+s)*2.1:0);
      for(const d of [-1,1]){
        line([[d*37,192],[dx+d*27,py+30],[dx+d*20,py+38],[d*26,199]],ink,1,.18,true);
        line([[d*37,192],[dx+d*27,py+30]],ink,1,.72);
      }
      c.save();c.translate(dx,py);c.rotate(s*.094+dy*.0035);
      const fit=clamp((py-8)/98,.74,1);
      c.scale(s*fit,fit);
      // A wrist can move every frame without repainting the 100+ strokes
      // and their shadows. Cache only a synthetic hand, never camera pixels.
      const target=c,slot=this.glyphs[s<0?0:1];
      const key=ink+':'+(missing?'lost':Math.round(curl*64));
      if(slot.key!==key){
        slot.key=key;
        c=slot.layer.getContext('2d');
        c.setTransform(2,0,0,2,168,224);
        c.clearRect(-84,-112,168,184);
        c.lineJoin=c.lineCap='round';
        if(missing){
          arc(0,-6,32,32,0,tau,2,.98);
          line([[-13,-19],[13,7]],ink,4);line([[13,-19],[-13,7]],ink,4);
        }else drawPalm();
        c=target;
      }
      c.globalAlpha=1;
      c.shadowColor=ink;c.shadowBlur=8;
      c.drawImage(slot.layer,-84,-112,168,184);
      if(!missing)arc(0,4,11,11,t*2,t*2+4.7,2,.98,white);
      c.restore();
      c.globalAlpha=1;

      function drawPalm(){
        const palm=[[-27,46],[-36,19],[-39,-15],[-32,-29],[-9,-34],[17,-30],[34,-17],[36,8],[28,40],[22,48],[-27,46]];
        line(palm,'#031c30',1,.9,true);line(palm,ink,1,.22,true);line(palm,white,1.6,.9);
        line([[-25,36],[-31,12],[-23,-13],[1,-24],[24,-10],[28,12],[18,36]],ink,1.2,.77);
        line([[-25,37],[-11,19],[10,19],[21,35]],ink,1.3,.8);
        for(let j=-2;j<=2;j++)line([[j*8,24],[j*9,37]],ink,1,.39);
        function segment(a,b,w1,w2){
          const theta=Math.atan2(b[1]-a[1],b[0]-a[0]);
          const nx=-sin(theta),ny=cos(theta);
          const p=(q,w)=>[q[0]+nx*w,q[1]+ny*w];
          const polygon=[p(a,w1),p(b,w2),p(b,-w2),p(a,-w1),p(a,w1)];
          line(polygon,'#062437',1,.91,true);
          line(polygon,ink,1,.30,true);
          line(polygon,ink,1.65,.98);
          line([p(a,w1*.48),p(b,w2*.48)],white,.89,.87);
        }
        function joint(x,y,r){
          c.beginPath();c.arc(x,y,r,0,tau);c.fillStyle='#052336';c.globalAlpha=.98;c.fill();
          arc(x,y,r,r,0,tau,1.2,.98,white);
          arc(x,y,r*.42,r*.42,0,tau,1.8,1,ink);
        }
        // Fold each finger over its knuckle in three phalanges.
        for(const [j,x,y,length,fan] of [[0,-27,-25,54,-.22],[1,-8,-30,62,-.06],[2,11,-27,56,.115],[3,27,-18,44,.30]]){
          const points=[[x,y]];
          for(let n=0;n<3;n++){
            const d=[.45,.30,.25][n]*length;
            const angle=fan*(1-curl)+.045*curl;
            const len=d*mix(1,[.54,-.56,-.88][n],curl);
            const prev=points[n];
            points.push([prev[0]+d*sin(angle),prev[1]-len*cos(angle)]);
          }
          const w=j===3?6.3:7.35;
          for(let n=0;n<3;n++)segment(points[n],points[n+1],w-.44*n,w-.44*(n+1));
          for(const [n,p] of points.entries())joint(p[0],p[1],n===3?4.1:3);
        }
        const thumb=[[-26,24],[mix(-47,-35,curl),mix(10,3,curl)],
          [mix(-56,-17,curl),mix(-9,-12,curl)],[mix(-66,9,curl),mix(-18,-12,curl)]];
        for(let j=0;j<3;j++)segment(thumb[j],thumb[j+1],9-j,8-j);
        for(const p of thumb)joint(...p,3.4);
        arc(0,4,15,15,0,tau,1.8,.96);
        joint(0,4,5.2);
        line([[-29,38],[24,38],[27,49],[16,55],[-22,55],[-29,49],[-29,38]],ink,1.9);
        for(let j=-3;j<=3;j++)line([[j*6-2,46],[j*6+1,42]],white,1.8,.91);
      }
    }
  }
  R.Display=Display;
})(Rush);
