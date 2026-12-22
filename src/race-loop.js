'use strict';
(function(R){
  // The course and methods live on each side of the worker boundary.
  // Transfer drill evidence, including the pair of *labels* used for feedback,
  // but never include frames, landmarks, the detector or callbacks.
  const {HAND_TTL}=R;
  function courseKey(course){return course.kind?course.kind+'/'+course.index:'race';}
  function courseFor(key){
    if(!key||key==='race')return R.raceCourse;
    const [kind,index]=key.split('/');
    const course=R.drills[kind]?.segments[index];
    if(!course||courseKey(course)!==key)throw Error('Unknown training segment');
    return course;
  }
  function raceState(race){
    const state={rivals:race.rivals};
    for(const key of Object.keys(race)){
      const value=race[key];
      if(typeof value==='number'||typeof value==='boolean')state[key]=value;
    }
    if(race.training){
      const {course,targets,...review}=race.review;
      state.review=review;
      state.slotPass=race.slotPass;
    }
    return state;
  }
  function applyRaceState(race,state){
    // Preserve the existing review instance: the HUD uses its identity to
    // avoid repeating cues, and the getter resolves the next drill target.
    const {review,...values}=state;
    Object.assign(race,values);
    if(review)Object.assign(race.review,review);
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
      const course=courseFor(message.course);
      if(course.kind)this.race.reset(course,message.pace);
      applyRaceState(this.race,message.state);
      this.tracked=!!message.tracked;
      this.blocked=false;
      this.simulation=new R.FlightClock(this.race);
      renderer.budget.select(message.quality);
      renderer.budget.index=message.level;
      this.control(message);
      this.beginSample(message.captured);
    }
    beginSample(captured){
      // Only a real in-flight image can defer the *loss verdict*. It can
      // never authorize the simulation to move past an expired sample.
      if(this.tracked&&!this.blocked&&Number.isFinite(captured)&&captured>this.sample&&
          this.pendingSample==null)this.pendingSample=captured;
    }
    block(){
      if(!this.tracked||this.blocked)return;
      this.blocked=true;
      this.previous=null;
      this.input=null;
      this.send({lost:this.id});
    }
    control({input,stamp,calm,pov,size,sample,pace}){
      if(this.blocked||stamp<this.stamp)return;
      if(this.tracked){
        if(!Number.isFinite(sample)){this.block();return;}
        if(sample<this.sample)return;
        if(sample>this.sample&&stamp-this.sample>HAND_TTL)this.previous=null;
        this.sample=sample;
        if(sample>=this.pendingSample)this.pendingSample=null;
      }
      if(this.race.training&&Number.isFinite(pace)){
        this.race.pace=R.trainingPace(pace);
        if(this.race.time===0)this.race.speed=this.race.pace;
      }
      this.input=input;
      this.stamp=stamp;
      this.calm=calm;this.pov=pov;
      if(size)this.renderer.resize(...size);
    }
    tick(now,wallNow=now){
      const {renderer,race,simulation}=this;
      if(race.done||this.blocked)return false;
      // Ordinary UI heartbeats must never extend the life of a hand sample.
      // A missed sensor deadline is latched; only an explicit resume starts a new session.
      if(this.tracked&&(!Number.isFinite(this.sample)||wallNow-this.sample>HAND_TTL)){
        this.previous=null;
        if(this.pendingSample>this.sample&&wallNow-this.pendingSample<=HAND_TTL)return true;
        this.block();return false;
      }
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
      const feedback=race.review?.entries.length;
      simulation.advance(raw,this.input);
      renderer.render(simulation.view,this.clock,false,this.calm,this.pov);
      // Rendering never waits for the UI. Limit HUD traffic separately,
      // but flush audio cues and finish events on the tick that caused them.
      if(race.done||this.events.length||feedback!==race.review?.entries.length||now-this.lastReply>=30){
        this.lastReply=now;
        this.send({flight:this.id,state:raceState(race),clock:this.clock,events:this.events,
          intervals:this.intervals,level:renderer.budget.index,gpu:renderer.timer.ms.total});
        this.intervals.length=0;this.events.length=0;
      }
      return !race.done;
    }
  }
  Object.assign(R,{courseKey,courseFor,raceState,applyRaceState,RaceLoop});
})(Rush);
