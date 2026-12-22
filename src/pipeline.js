'use strict';
(function(R){
  const source=new URL(document.currentScript.src);
  const url=new URL('render-worker.js'+source.search,source);
  const key=c=>!c?null:c.kind?c.kind+'/'+c.index:'race';
  const fields=['x','y','z','vx','vy','bank','damage','pulse','speed','boost','surge','brake','edge'];
  function copyShip(r,pose){
    for(const f of fields)pose[f]=r[f];
    pose.rivals.length=r.rivals.length;
    for(let i=0;i<r.rivals.length;i++){
      const src=r.rivals[i],dst=pose.rivals[i]??={};
      dst.x=src.x;dst.y=src.y;dst.z=src.z;dst.id=src.id;dst.bank=src.bank;
    }
    return pose;
  }

  // Transfer a render-only snapshot. The camera stream, hand data and scoring
  // state stay out of this channel. Never queue a chain of obsolete frames.
  class RenderThread {
    constructor(canvas,onFailure){
      this.canvas=canvas;
      this.timer={ms:{},report:()=>this.timer.ms};
      this.budget=new R.FrameBudget();
      this.terrainReady=false;
      this.completed=0;this.counted=0;
      this.ship={rivals:[]};
      this.busy=false;
      this.generation=0;
      this.completedStats=new R.FrameStats();
      this.worker=new Worker(url);
      this.fail=()=>{
        if(!this.worker)return;
        this.worker.terminate();this.worker=null;
        onFailure();
      };
      this.worker.onmessageerror=this.worker.onerror=this.fail;
      this.worker.onmessage=({data})=>{
        if(!this.worker)return;
        this.busy=false;
        if(data.failure){this.fail();return;}
        if(data.generation!==this.generation)return;
        this.terrainReady=data.ready;
        this.warming=data.warming||this.preview!==data.preview;
        if(data.gpu)this.timer.ms=data.gpu;
        if(data.drawn)this.completed++;
        // Drain only the newest waiting pose as soon as the worker is free.
        // A hidden or paused game must not accumulate input or stale draws.
        if(this.pose&&data.ready&&!document.hidden)this.dispatch();
      };
      try{
        const surface=canvas.transferControlToOffscreen();
        this.resize();
        this.worker.postMessage({surface,size:this.size},[surface]);
        this.size=null;
      }catch(e){this.worker.terminate();throw e;}
    }
    get level(){return this.budget.level;}
    resize(){
      this.size=[this.canvas.clientWidth||innerWidth,this.canvas.clientHeight||innerHeight,devicePixelRatio||1];
    }
    resetTiming(){
      this.previous=0;this.counted=this.completed;this.pose=null;
      this.completedStats.reset();
    }
    prepare(z,course,preview=null){
      const id=key(course),warm=key(preview);
      if(this.course!==id||Math.abs(this.z-z)>R.CHUNK){
        this.course=id;this.generation++;this.terrainReady=false;
        this.pose=null;this.resetTiming();
      }
      if(this.preview!==warm)this.warming=true;
      this.preview=warm;this.z=z;
      return this.terrainReady;
    }
    render(race,time,demo,calm,pov){
      this.pose={ship:copyShip(race,this.ship),time,demo,calm,pov};
    }
    flush(racing,now){
      if(!this.worker)return;
      // Count at most one acknowledged render per presentation callback.
      if(!racing)this.previous=0;
      if(this.completed!==this.counted){
        this.counted=this.completed;
        if(racing&&this.previous&&now>this.previous){
          const dt=(now-this.previous)/1000;
          this.completedStats.push(dt);
          this.budget.sample(dt,this.timer.ms.total);
        }
        this.previous=racing?now:0;
      }
      if(this.busy){
        if(performance.now()-this.sent>4000)this.fail();
        return;
      }
      if(!this.pose&&this.terrainReady&&!this.warming&&!this.size)return;
      this.dispatch();
    }
    dispatch(){
      this.busy=true;
      this.sent=performance.now();
      this.worker.postMessage({pose:this.pose,z:this.z,course:this.course,preview:this.preview,
        generation:this.generation,size:this.size,level:this.budget.index});
      this.pose=null;this.size=null;
    }
  }
  R.RenderThread=RenderThread;
})(Rush);
