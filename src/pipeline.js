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

  // Only high-level commands and training feedback labels cross this boundary.
  // Countdown, preview and held poses still use render-only snapshots.
  class RenderThread {
    constructor(canvas,onFailure){
      this.canvas=canvas;
      this.timer={ms:{},report:()=>this.timer.ms};
      this.budget=new R.FrameBudget();
      this.terrainReady=false;
      this.completed=0;this.counted=0;
      this.ship={rivals:[]};
      this.busy=false;
      this.generation=0;this.session=0;this.flight=null;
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
        if(data.failure){this.fail();return;}
        if(data.lost!==undefined){
          if(this.flight?.tracked&&this.session===data.lost){
            const loss=this.flight.loss;
            this.stopFlight();
            loss();
          }
          return;
        }
        if(data.flight!==undefined){
          if(this.flight&&this.session===data.flight&&!document.hidden){
            this.heard=performance.now();
            this.budget.index=data.level;
            this.timer.ms.total=data.gpu;
            for(const dt of data.intervals)this.completedStats.push(dt);
            this.completed+=data.intervals.length;
            this.flight.receive(data);
          }
          return;
        }
        this.busy=false;
        if(data.generation!==this.generation)return;
        this.canDrive=data.canDrive;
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
    beginSample(tick){
      if(this.flight?.tracked)this.worker?.postMessage({action:'sample',id:this.session,captured:performance.timeOrigin+tick});
    }
    stopFlight(){
      if(!this.flight)return;
      this.worker?.postMessage({action:'stop',id:this.session});
      this.flight=null;this.previous=0;this.counted=this.completed;
    }
    drive(race,input,clock,calm,pov,receive,hand=null,loss=null){
      if(!this.canDrive||!this.worker||race.done||race.training&&!race.course?.kind)return false;
      const tracked=!!hand;
      if(hand?.awaitingFresh)return true;
      const sample=tracked?performance.timeOrigin+hand.sampleTime:null;
      if(this.flight&&this.flight.tracked!==tracked)this.stopFlight();
      if(tracked&&(!hand.usable||!Number.isFinite(sample)||performance.now()-hand.sampleTime>R.HAND_TTL)){
        this.stopFlight();
        loss();
        return true; // never fall through to local physics on an invalid sample
      }
      const now=performance.now();
      if(this.flight&&now-this.heard>4000){
        this.fail();return false;
      }
      const {dx,dy,aim,brake,thrust,roll}=input;
      const held=this.flight,prior=held?.input;
      if(held&&!this.size&&sample===held.sample&&race.pace===held.pace&&now-held.sent<48&&calm===held.calm&&pov===held.pov&&
          prior.dx===dx&&prior.dy===dy&&prior.aim?.x===aim?.x&&prior.aim?.y===aim?.y&&
          prior.brake===brake&&prior.thrust===thrust&&prior.roll===roll)return true;
      const command={dx,dy,aim:aim?{x:aim.x,y:aim.y}:null,brake,thrust,roll};
      if(tracked&&race.training&&input.pose)command.pose=input.pose.slice(0,2);
      const packet={action:held?'control':'start',input:command,sample,pace:race.pace,
        stamp:performance.timeOrigin+now,calm,pov,size:this.size};
      if(!held){
        this.session++;this.heard=now;this.pose=null;
        packet.clock=clock;packet.state=R.raceState(race);
        packet.course=key(race.course);packet.tracked=tracked;
        if(tracked){
          packet.guard=hand.lossPort?.();
          if(hand.pending)packet.captured=performance.timeOrigin+hand.pending.tick;
        }
        packet.quality=this.budget.mode;packet.level=this.budget.index;
      }
      packet.id=this.session;
      this.flight={input:packet.input,sent:now,calm,pov,receive,tracked,sample,pace:race.pace,loss};
      this.worker.postMessage(packet,packet.guard?[packet.guard]:[]);this.size=null;
      return true;
    }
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
        this.stopFlight();this.course=id;this.generation++;this.terrainReady=false;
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
      if(!this.worker||this.flight)return;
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
