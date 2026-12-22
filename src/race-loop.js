'use strict';
(function(R){
  // Only a manual race can change simulation owner. Never clone camera
  // resources, hand telemetry, callbacks or exercise reviews into this loop.
  function raceState(race){
    const state={rivals:race.rivals};
    for(const key of Object.keys(race)){
      const value=race[key];
      if(typeof value==='number'||typeof value==='boolean')state[key]=value;
    }
    return state;
  }

  class RaceLoop {
    constructor(renderer,message,send){
      this.renderer=renderer;
      this.id=message.id;
      this.send=send;
      this.events=[];this.intervals=[];
      this.clock=message.clock;
      this.previous=null;this.lastRendered=null;this.lastReply=-Infinity;
      this.race=new R.Race((name,side)=>this.events.push([name,side]));
      Object.assign(this.race,message.state);
      this.simulation=new R.FlightClock(this.race);
      renderer.budget.select(message.quality);
      renderer.budget.index=message.level;
      this.control(message);
    }
    control({input,stamp,calm,pov,size}){
      if(stamp<this.stamp)return;
      this.input=input;
      this.stamp=stamp;
      this.calm=calm;this.pov=pov;
      if(size)this.renderer.resize(...size);
    }
    tick(now){
      const {renderer,race,simulation}=this;
      if(race.done)return false;
      // Real input must stay live. Never replay a stale steering command
      // while the tab is suspended or the UI no longer supplies updates.
      if(now-this.stamp>200||!renderer.prepare(race.z,race.course)){
        this.previous=null;
        return true;
      }
      const raw=this.previous===null?0:Math.max(0,(now-this.previous)*.001);
      this.previous=now;
      // Keep real presentation gaps in diagnostics even when simulation
      // time has been frozen by the input watchdog or terrain preparation.
      if(this.lastRendered!==null&&now>this.lastRendered){
        const interval=(now-this.lastRendered)*.001;
        this.intervals.push(interval);
        renderer.budget.sample(interval,renderer.timer.ms.total);
      }
      this.lastRendered=now;
      this.clock+=Math.min(.05,raw);
      simulation.advance(raw,this.input);
      renderer.render(simulation.view,this.clock,false,this.calm,this.pov);
      // Rendering never waits for the UI. Limit HUD traffic separately,
      // but flush audio cues and finish events on the tick that caused them.
      if(race.done||this.events.length||now-this.lastReply>=30){
        this.lastReply=now;
        this.send({flight:this.id,state:raceState(race),clock:this.clock,events:this.events,
          intervals:this.intervals,level:renderer.budget.index,gpu:renderer.timer.ms.total});
        this.intervals.length=0;this.events.length=0;
      }
      return !race.done;
    }
  }
  Object.assign(R,{raceState,RaceLoop});
})(Rush);
