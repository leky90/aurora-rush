'use strict';
(function(R) {
  const {sin,cos,PI}=Math;
  const {clamp}=R;
  const tau=2*PI;
  const cyan='#60fbff', pale='#dbffff', gold='#ffe17a';
  // The outlines indicate measured palm positions and open or closed poses.
  const joints=[[0,38],[-17,23],[-25,11],[-32,4],[-39,-2],
    [-16,-2],[-20,-16],[-22,-27],[-24,-37],
    [-4,-5],[-6,-22],[-6,-35],[-6,-45],
    [8,-3],[9,-20],[10,-31],[11,-40],
    [18,2],[23,-11],[26,-19],[29,-26]];
  const links=[[0,1,2,3,4],[1,5,6,7,8],[0,9,10,11,12],[0,13,14,15,16],[0,17,18,19,20],[5,9,13,17]];
  const edge=[[-12,42],[-19,27],[-25,17],[-41,1],[-43,-3],[-40,-6],[-35,-5],[-22,4],[-28,-35],[-26,-40],[-22,-41],[-19,-38],[-11,-10],[-10,-44],[-8,-49],[-4,-49],[-2,-46],[2,-10],[6,-40],[10,-44],[14,-42],[15,-38],[13,-6],[25,-28],[29,-30],[33,-27],[32,-23],[24,5],[22,17],[13,34],[13,42]];
  class Display {
    constructor(canvas){this.c=canvas.getContext('2d');}
    paint(t,x,y,hands,burn,rest=false,brake=0){
      const c=this.c,col=burn?gold:cyan;
      c.setTransform(2,0,0,2,270,0);c.clearRect(-135,0,270,160);
      c.lineJoin='round';c.lineCap='round';
      function path(points,color=col,width=1,alpha=1,fill=false){
        c.beginPath();for(const p of points)c.lineTo(p[0],p[1]);
        c.globalAlpha=alpha;c.lineWidth=width;c.strokeStyle=color;c.fillStyle=color;fill?c.fill():c.stroke();
      }
      function arc(x,y,r,h,start,end,alpha=1,width=1,color=col){
        c.globalAlpha=alpha;c.strokeStyle=color;c.lineWidth=width;c.beginPath();
        c.ellipse(x,y,r,h,0,start,end);c.stroke();
      }
      const field=c.createRadialGradient(0,89,3,0,89,83);
      field.addColorStop(0,'#08dcff4a');field.addColorStop(1,'#05bdf400');
      c.globalAlpha=1;c.fillStyle=field;c.fillRect(-113,0,226,158);
      // Elliptical projection base with bank ticks, altitude ladder and limits.
      c.save();c.translate(0,119);c.rotate(x*.097);
      for(let j=0;j<4;j++)arc(0,0,45+j*18,10+j*4,0,tau,.24+j*.067);
      for(let j=0;j<3;j++){
        arc(0,0,87,20,PI*j*.73+t*.29,PI*j*.73+t*.29+1.31,.83,2.15);
      }
      for(let i=0;i<58;i++){
        const a=i*tau/58,r=i%5?94:101;
        path([[cos(a)*89,sin(a)*22],[cos(a)*r,sin(a)*(r*.24)]],col,1,.52);
      }
      const direction=PI/2-x*.91;
      path([[cos(direction)*81,sin(direction)*18],[cos(direction+.073)*105,sin(direction+.073)*26],[cos(direction-.073)*105,sin(direction-.073)*26]],pale,1,1,true);
      c.restore();
      const grips=[-1,1].map((side,i)=>{
        const shift=hands?.offsets[i];
        const lateral=shift?clamp(shift.x*1.22,-22,22):side*(burn?16:0);
        const height=shift?clamp(shift.y*1.08,-28,28):side*x*16-y*18;
        const idle=rest&&!hands?2.5*sin(t*1.8+side):0;
        const closed=hands?hands.closed[i]:burn||brake===side;
        return {side,closed,px:side*53+lateral,py:64+height+idle,missing:hands&&!hands.points[i]};
      });
      const [left,right]=grips;
      const cy=(left.py+right.py)*.5+6;
      const tilt=Math.atan2(right.py-left.py,right.px-left.px);
      const both=!hands||hands.tracking;
      path([[left.px,left.py+6],[right.px,right.py+6]],col,2,both?.74:.16);
      const hub=(left.px+right.px)*.5;
      c.save();c.translate(hub,cy);c.rotate(tilt);
      arc(0,0,14,14,0,tau,.48,1.25);
      arc(0,0,10,10,0,tau,.88,1.6);
      path([[-7,3],[0,-4],[7,3],[0,1]],pale,1,both?.97:.36,true);
      c.restore();
      for(const {side,px,py,missing,closed} of grips){
        const ink=missing?gold:closed&&!burn?'#ffab63':col;
        for(let j=-4;j<=4;j++){
          const d=112-Math.abs(j)*1.16;
          path([[side*d,64+j*9],[side*(d-(j%2?5:9)),64+j*9]],ink,1.3,j===0?.91:.55);
        }
        path([[side*115,py],[side*123,py-5],[side*123,py+5]],ink,1,1,true);
        for(let i=-1;i<=1;i++)path([[side*39+11*i,120],[px+9*i,py+25]],ink,.92,missing?.1:.39);
        c.save();c.translate(px,py);
        c.rotate(tilt*.54+side*.095);
        c.scale(side*.8,.8);
        c.shadowColor=ink;c.shadowBlur=7;
        if(closed&&!missing){
          const outline=[[-21,18],[-29,9],[-30,-4],[-24,-9],[-24,-20],[-19,-26],[-1,-28],[19,-24],[25,-17],[24,7],[14,25],[13,35],[-13,35],[-14,26],[-21,18]];
          path(outline,ink,1,.33,true);path(outline,pale,1.9);
          for(let k=-12;k<=12;k+=12)path([[k,-24],[k,-9],[k+3,-6]],ink,2.1);
          path([[-27,-4],[-7,-11],[10,-9],[12,-3],[-2,3],[-10,11]],pale,2);
          path([[-12,24],[14,24]],ink,2);
          for(let k=-18;k<=18;k+=12)arc(k,-15,2,2,0,tau,.96,2.3,pale);
          c.restore();continue;
        }
        path(edge,ink,1,missing?.035:.18,true);
        path(edge,missing?ink:pale,1.56,missing?.62:.96);
        if(!missing){
          for(let i=1;i<=13;i+=4)path([joints[i],joints[i+4],joints[0]],ink,.9,.48);
          for(const chain of links)path(chain.map(i=>joints[i]),ink,1.53,.89);
          for(let j=0;j<joints.length;j++){
            const [u,v]=joints[j],r=j%4===0?2.87:1.74;
            c.globalAlpha=1;c.fillStyle=j%4===0?pale:ink;
            c.beginPath();c.arc(u,v,r,0,tau);c.fill();
          }
          arc(0,15,8,8,0,tau,.89,1.16);
          arc(0,15,3,3,0,tau,1,2.31,pale);
        }else{
          path([[-8,1],[8,17]],gold,3);
          path([[8,1],[-8,17]],gold,3);
        }
        c.restore();
      }
      c.globalAlpha=1;
    }
  }
  R.Display=Display;
})(Rush);
