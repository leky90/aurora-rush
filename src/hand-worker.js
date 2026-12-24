'use strict';
// On-device only. The background remains local to this camera session.
importScripts('flight.js'+self.location.search,'hand.js'+self.location.search);
const pair=new Rush.HandPair();
let context,guard;

// Avoid a synchronous drawImage -> getImageData GPU round trip on every
// camera sample. copyTo supplies one packed plane, including the visible
// rectangle. Keep the crop, pixel centres and mirror of the calibration.
const WIDTH=160,HEIGHT=120;
const pixelsOut=new Uint8ClampedArray(WIDTH*HEIGHT*4);
let plane,grid,unsupported=false;
function samplingGrid(width,height){
  const scale=Math.min(width/WIDTH,height/HEIGHT);
  const axis=(size,count)=>{
    const base=new Uint32Array(count),weight=new Float32Array(count);
    for(let i=0;i<count;i++){
      const f=Math.max(0,Math.min(size-1,(size-count*scale)*.5+(i+.5)*scale-.5));
      base[i]=Math.min(size-2,Math.floor(f));weight[i]=f-base[i];
    }
    return {base,weight};
  };
  return {width,height,x:axis(width,WIDTH),y:axis(height,HEIGHT)};
}
async function readCamera(frame){
  const width=frame.displayWidth,height=frame.displayHeight;
  const rect=frame.visibleRect;
  // Rotated, non-square-pixel and very large inputs use the browser's
  // scaler. Bound the extra buffer even if a device ignores ideal size.
  if(!unsupported&&frame.copyTo&&rect&&width===rect.width&&height===rect.height&&
      !frame.rotation&&!frame.flip&&width>=WIDTH&&height>=HEIGHT&&width*height<=1280*720){
    try{
      const packed=/^(RGBA|RGBX|BGRA|BGRX)$/.test(frame.format);
      const options=packed?{}:{format:'RGBA',colorSpace:'srgb'};
      const size=frame.allocationSize(options);
      if(size!==width*height*4)throw Error('No packed conversion');
      if(!plane||plane.length!==size)plane=new Uint8Array(size);
      const layout=await frame.copyTo(plane,options);
      if(layout.length!==1||layout[0].offset!==0||layout[0].stride!==width*4)throw Error('Unexpected pixel layout');
      // The requested 640 x 480 source maps each centre exactly between
      // four pixels. Average them directly with no floating-point grid.
      const red=packed&&frame.format[0]==='B'?2:0,blue=2-red,stride=width*4;
      if(width===4*WIDTH&&height===4*HEIGHT){
        let dst=0;
        for(let j=0;j<HEIGHT;j++){
          let k=(4*j+1)*stride+(width-3)*4;
          for(let i=0;i<WIDTH;i++,k-=16){
            const a=k+red,b=k+blue,c=k+1;
            pixelsOut[dst++]=(plane[a]+plane[a+4]+plane[a+stride]+plane[a+stride+4])*.25;
            pixelsOut[dst++]=(plane[c]+plane[c+4]+plane[c+stride]+plane[c+stride+4])*.25;
            pixelsOut[dst++]=(plane[b]+plane[b+4]+plane[b+stride]+plane[b+stride+4])*.25;
            pixelsOut[dst++]=255;
          }
        }
        return pixelsOut;
      }
      if(!grid||grid.width!==width||grid.height!==height)grid=samplingGrid(width,height);
      const {x,y}=grid;
      let out=0;
      for(let j=0;j<HEIGHT;j++){
        const row=y.base[j]*stride,v=y.weight[j];
        for(let i=WIDTH-1;i>=0;i--){
          const k=row+x.base[i]*4,u=x.weight[i];
          for(let channel=0;channel<3;channel++){
            const a=k+(red?2-channel:channel),b=a+stride;
            const top=plane[a]+u*(plane[a+4]-plane[a]);
            const bottom=plane[b]+u*(plane[b+4]-plane[b]);
            pixelsOut[out++]=top+v*(bottom-top);
          }
          pixelsOut[out++]=255;
        }
      }
      return pixelsOut;
    }catch{
      unsupported=true;plane=grid=null;
    }
  }
  const w=Math.min(width,height*4/3),h=w*.75;
  context.drawImage(frame,(width-w)*.5,(height-h)*.5,w,h,0,0,WIDTH,HEIGHT);
  return context.getImageData(0,0,WIDTH,HEIGHT).data;
}
self.onmessage=async({data})=>{
  if(data.guard){
    guard?.close();guard=data.guard;
    return;
  }
  if(data.background){
    pair.background(data.background);
    // Finish allocating the canvas before accepting a time-sensitive frame.
    if(typeof OffscreenCanvas!=='undefined'){
      context=new OffscreenCanvas(WIDTH,HEIGHT).getContext('2d',{willReadFrequently:true});
      context?.setTransform(-1,0,0,1,WIDTH,0);
    }
    self.postMessage({ready:true,native:!!context});
    return;
  }
  const {frame,home}=data;
  let pixels=data.pixels;
  if(frame){
    try{pixels=await readCamera(frame);}
    catch{pixels=null;}
    finally{frame.close();}
  }
  pair.active=!!home;
  if(home)for(let i=0;i<2;i++)pair.palms[i].home=home[i];
  const points=pair.locate(pixels);
  // Only a stop bit goes directly to the flight loop. Reacquiring both
  // hands cannot restart it: the page must authorize another session.
  if(guard&&home&&!points.every(p=>p&&p.reach!==null)){
    guard.postMessage(false);guard.close();guard=null;
  }
  self.postMessage({points,colors:home?null:pair.palms.map(p=>p.color)});
};
