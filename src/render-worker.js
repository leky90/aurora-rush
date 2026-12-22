'use strict';
const revision=self.location.search;
importScripts(...['flight','training','shaders','geometry','world','cockpit','chunks','stream','visibility','timing','race-loop','render']
  .map(name=>name+'.js'+revision));
let renderer,frames=0,flight=null,ticket=null,guard=null;
const canDrive=typeof self.requestAnimationFrame==='function';
function halt(){
  if(ticket!==null)self.cancelAnimationFrame(ticket);
  guard?.close();guard=null;
  ticket=null;flight=null;
}
function animate(ts){
  ticket=null;
  try{
    if(flight?.tick(performance.timeOrigin+ts,performance.timeOrigin+performance.now()))ticket=self.requestAnimationFrame(animate);
  }catch(e){
    halt();console.error(e);self.postMessage({failure:true});
  }
}
self.onmessage=({data})=>{
  try{
    if(data.surface){
      renderer=new Rush.Renderer(data.surface,data.size);
      data.surface.addEventListener('webglcontextlost',()=>self.postMessage({failure:true}));
      return;
    }
    if(data.action==='stop'){if(!flight||data.id===flight.id)halt();return;}
    if(data.action==='start'){
      halt();
      flight=new Rush.RaceLoop(renderer,data,reply=>self.postMessage(reply));
      if(data.guard){
        // A loss-only channel bypasses the page event loop. Never advance
        // another physics step after this detector signals loss.
        const owner=flight;
        guard=data.guard;
        guard.onmessage=()=>{if(owner===flight)owner.block();};
        guard.onmessageerror=guard.onmessage;
      }
      ticket=self.requestAnimationFrame(animate);
      return;
    }
    if(data.action==='sample'){
      if(data.id===flight?.id)flight.beginSample(data.captured);
      return;
    }
    if(data.action==='control'){
      if(data.id===flight?.id)flight.control(data);
      return;
    }
    const {pose,course,preview,generation,size,level}=data;
    if(size)renderer.resize(...size);
    renderer.budget.index=level;
    const track=Rush.courseFor(course);
    const ready=renderer.prepare(data.z,track,preview?Rush.courseFor(preview):null);
    if(ready&&pose){
      pose.ship.course=track;
      renderer.render(pose.ship,pose.time,pose.demo,pose.calm,pose.pov);
    }
    const cache=renderer.cache;
    let warming=cache.inFlight.size>0||cache.prepared.size>0;
    if(!warming)for(const key of cache.wanted.keys())if(!cache.cached.has(key)){warming=true;break;}
    const reply={generation,preview,canDrive,ready,warming,drawn:!!(ready&&pose)};
    if(frames++%24===0)reply.gpu=renderer.timer.report();
    self.postMessage(reply);
  }catch(e){
    console.error(e);
    self.postMessage({failure:true});
  }
};
