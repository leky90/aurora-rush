'use strict';
(function(R){
  const H=1/120;
  const shipFields=['x','y','z','vx','vy','bank','boost','speed',...R.motorFields];
  const rivalFields=['x','y','z','bank'];
  function snapshot(target,source,fields){
    for(const name of fields)target[name]=source[name];
  }
  function interpolate(target,from,to,fields,t){
    for(const name of fields)target[name]=R.mix(from[name],to[name],t);
  }

  // Physics and scoring only see fixed ticks. Render one tick behind the
  // leading state, retaining fractional time even on 90 and 144 Hz displays.
  class FlightClock {
    constructor(race){this.reset(race);}
    reset(race){
      this.race=race;this.rivals=race.rivals;
      this.rest=this.error=0;
      this.from={rivals:race.rivals.map(()=>({}))};
      this.view=Object.create(race);
      this.view.rivals=race.rivals.map(r=>Object.create(r));
      this.save();
      this.lastZ=race.z;
      this.blend(0);
    }
    save(){
      snapshot(this.from,this.race,shipFields);
      for(let i=0;i<this.rivals.length;i++)snapshot(this.from.rivals[i],this.rivals[i],rivalFields);
    }
    blend(t){
      interpolate(this.view,this.from,this.race,shipFields,t);
      for(let i=0;i<this.rivals.length;i++)interpolate(this.view.rivals[i],this.from.rivals[i],this.rivals[i],rivalFields,t);
    }
    advance(seconds,input){
      const r=this.race;
      if(r.rivals!==this.rivals||r.z!==this.lastZ)this.reset(r);
      if(seconds<=0||r.done)return;
      // Absorb sub-millisecond presentation jitter and carry any phase error
      // into the next frame. A pause must never create catch-up commands.
      const raw=Math.min(seconds,.05)+this.error;
      const nearest=Math.round(raw/H)*H;
      const paced=nearest>0&&Math.abs(nearest-raw)<.0011?nearest:raw;
      this.error=raw-paced;
      this.rest+=paced;
      while(this.rest+1e-10>=H&&!r.done){
        this.save();
        r.step(H,input);
        this.rest-=H;
      }
      this.lastZ=r.z;
      this.blend(r.done?1:R.clamp(this.rest/H));
    }
  }

  // Nonblocking, sparse measurements. Only poll old queries and never read
  // an unavailable or disjoint result. No extension is needed for rendering.
  const stages=['total','scene','total','reflection','total','effects','total','post'];
  class GpuTimer {
    static interval=18;
    constructor(gl){
      this.gl=gl;
      this.ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
      this.id=0;this.index=0;this.pending=[];this.free=[];this.ms={};
    }
    frame(){
      if(!this.ext)return;
      const gl=this.gl;
      this.stage=null;
      if(this.id++%GpuTimer.interval!==0)return;
      if(this.pending.length&&gl.getParameter(this.ext.GPU_DISJOINT_EXT)){
        for(const {query} of this.pending)gl.deleteQuery(query);
        this.pending.length=0;this.ms={};return;
      }
      while(this.pending.length){
        const {query,name}=this.pending[0];
        if(!gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE))break;
        const ms=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;
        if(ms>0&&ms<500)this.ms[name]=R.mix(this.ms[name]??ms,ms,.25);
        this.pending.shift();this.free.push(query);
      }
      if(this.pending.length>=4)return;
      this.stage=stages[this.index++%stages.length];
      this.begin('total');
    }
    begin(name){
      if(this.stage!==name)return;
      const query=this.free.pop()||this.gl.createQuery();
      if(!query)return;
      this.current={name,query};
      this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT,query);
    }
    end(name){
      if(this.current?.name!==name)return;
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.pending.push(this.current);this.current=null;
    }
    report(){
      if(!this.ext)return null;
      return Object.fromEntries(Object.entries(this.ms).map(([k,v])=>[k,Math.round(v*100)/100]));
    }
  }

  class FrameStats {
    constructor(){this.times=new Float32Array(240);this.reset();}
    reset(){this.cursor=this.count=0;}
    push(seconds){
      if(seconds<=0)return;
      this.times[this.cursor]=seconds*1000;
      this.cursor=(this.cursor+1)%this.times.length;
      this.count=Math.min(this.count+1,this.times.length);
    }
    summary(renderer){
      if(this.count<2)return '';
      const samples=this.times.slice(0,this.count).sort();
      const rate=Math.round(1000*this.count/samples.reduce((n,x)=>n+x,0));
      const p95=samples[Math.floor((this.count-1)*.95)];
      const gpu=renderer.timer.ms.total;
      return rate+' FPS · P95 '+p95.toFixed(1).replace('.',',')+' ms · '+Math.round(renderer.level*100)+'%'+
        (gpu?' · GPU '+gpu.toFixed(1).replace('.',',')+' ms':'');
    }
  }
  Object.assign(R,{FlightClock,GpuTimer,FrameStats});
})(Rush);
