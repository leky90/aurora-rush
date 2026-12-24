'use strict';
(function(R){
  const chunk=z=>Math.floor(z/R.CHUNK);
  const id=c=>c.kind?c.kind+'-'+c.index:'race';
  const keyFor=(course,index)=>id(course)+'/'+index;

  // A small GPU cache covers the current window, a replay, and the next
  // exercise. Each call submits at most one strip, even after a long jump.
  class TerrainCache {
    constructor(upload,release,worker=null){
      this.upload=upload;this.release=release;
      this.cached=new Map();this.prepared=new Map();this.inFlight=new Map();
      this.visible=new Map();this.worker=worker;
      this.wanted=new Map();this.limit=26;
      if(worker){
        worker.onmessage=({data:{key,data}})=>{
          this.inFlight.delete(key);
          if(this.wanted.has(key))this.prepared.set(key,data);
        };
        worker.onerror=()=>this.fallback();
        worker.onmessageerror=()=>this.fallback();
      }
    }
    fallback(){
      this.worker?.terminate();
      this.worker=null;
      this.inFlight.clear();
    }
    plan(start,end,course,preview){
      this.start=start;this.end=end;this.course=course;this.preview=preview;
      const wanted=this.wanted;
      wanted.clear();
      const add=(c,a,b)=>{
        for(let i=a;i<=b;i++){
          const key=keyFor(c,i);
          if(!wanted.has(key))wanted.set(key,{key,index:i,course:c.kind?c:undefined});
          if(this.cached.has(key)){
            const obj=this.cached.get(key);
            this.cached.delete(key);this.cached.set(key,obj);
          }
        }
      };
      const intro=c=>add(c,chunk(c.start-55),chunk(c.start+1100));
      add(course,start,end);
      if(preview)intro(preview);
      add(course,end+1,end+2);
      if(course.kind){
        intro(course);
        if(!preview)intro(R.nextDrill(course));
      }
      for(const key of this.prepared.keys())if(!wanted.has(key))this.prepared.delete(key);
      this.dirty=true;
    }
    update(z,course,preview=null,now=performance.now()){
      const start=chunk(z-55),end=chunk(z+1100);
      if(start!==this.start||end!==this.end||course!==this.course||preview!==this.preview)
        this.plan(start,end,course,preview);
      for(const since of this.inFlight.values()){
        if(now-since>3000){this.fallback();break;}
      }
      let uploaded=false;
      for(const [key,job] of this.wanted){
        if(this.cached.has(key)||this.inFlight.has(key))continue;
        const payload=this.prepared.get(key);
        if(payload||!this.worker){
          if(uploaded)continue;
          const obj=this.upload(payload||R.buildChunk(job.index,job.course));
          this.cached.set(key,obj);this.prepared.delete(key);
          uploaded=this.dirty=true;
        }else if(this.inFlight.size<2&&this.prepared.size+this.inFlight.size<4){
          this.inFlight.set(key,now);
          try{this.worker.postMessage(job);}
          catch{this.fallback();break;}
        }
      }
      if(this.cached.size>this.limit){
        for(const [key,obj] of this.cached){
          if(this.wanted.has(key))continue;
          this.release(obj);this.cached.delete(key);
          if(this.cached.size<=this.limit)break;
        }
      }
      if(this.dirty){
        this.visible.clear();
        for(let k=start;k<=end;k++){
          const obj=this.cached.get(keyFor(course,k));
          if(obj)this.visible.set(k,obj);
        }
        this.dirty=false;
      }
      return this.visible.size===end-start+1;
    }
  }

  // Reduce quality on sustained missed deadlines. To recover, require a much
  // longer period of stable delivery. A single long task cannot trigger a resize.
  const profiles={auto:0,high:0,balanced:2,low:3};
  const levels=[1,.95,.84,.70];
  class FrameBudget {
    constructor(mode='auto'){this.select(mode);}
    select(mode){
      this.mode=Object.hasOwn(profiles,mode)?mode:'auto';
      this.index=profiles[this.mode];this.reset();
    }
    reset(){this.elapsed=0;this.frames=0;this.slow=0;this.stable=0;}
    sample(seconds,gpuMs=0){
      if(this.mode!=='auto'||seconds<=0||seconds>.25)return;
      this.elapsed+=seconds;this.frames++;
      if(seconds>.020)this.slow++;
      if(this.elapsed<1||this.frames<8)return;
      const avg=this.elapsed/this.frames,late=this.slow/this.frames;
      if((this.slow>=3&&(avg>.0182||late>.14))||(gpuMs>17.5&&avg>.017)){
        this.index=Math.min(levels.length-1,this.index+1);
        this.stable=0;
      }else if(avg<.017&&late<.035&&gpuMs<14.5){
        this.stable+=this.elapsed;
        if(this.stable>=8&&this.index>0){this.index--;this.stable=0;}
      }else this.stable=0;
      this.elapsed=this.frames=this.slow=0;
    }
    get level(){return levels[this.index];}
    // Let a delayed detector catch up after about two missed 30 Hz images.
    // Skip only extra draws on high-refresh displays (120 Hz becomes 60).
    // The camera deadline and simulation advance on every tick.
    drawDue(sampleAge,elapsedMs){
      return this.mode!=='auto'||sampleAge<75||elapsedMs>=9;
    }
  }
  Object.assign(R,{TerrainCache,FrameBudget});
})(Rush);
