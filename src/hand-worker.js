'use strict';
// On-device only. The background remains local to this camera session.
importScripts('flight.js'+self.location.search,'hand.js'+self.location.search);
const pair=new Rush.HandPair();
let context;
self.onmessage=({data})=>{
  if(data.background){
    pair.background(data.background);
    // Finish allocating the canvas before accepting a time-sensitive frame.
    if(typeof OffscreenCanvas!=='undefined'){
      context=new OffscreenCanvas(160,120).getContext('2d',{willReadFrequently:true});
      context?.setTransform(-1,0,0,1,160,0);
    }
    self.postMessage({ready:true,native:!!context});
    return;
  }
  const {frame,home}=data;
  let pixels=data.pixels;
  if(frame){
    try{
      const width=frame.displayWidth,height=frame.displayHeight;
      const w=Math.min(width,height*4/3),h=w*.75;
      context.drawImage(frame,(width-w)*.5,(height-h)*.5,w,h,0,0,160,120);
      pixels=context.getImageData(0,0,160,120).data;
    }finally{frame.close();}
  }
  pair.active=!!home;
  if(home)for(let i=0;i<2;i++)pair.palms[i].home=home[i];
  const points=pair.locate(pixels);
  self.postMessage({points,colors:home?null:pair.palms.map(p=>p.color)});
};
