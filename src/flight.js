'use strict';
globalThis.Rush = {};
(function (R) {
  const { sin, cos, abs, min, max, exp, atan, PI, sign } = Math;
  const clamp = (x, lo = 0, hi = 1) => min(hi, max(lo, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => {
    const u = clamp((x - a) / (b - a));
    return u * u * (3 - 2 * u);
  };
  const follow = (a, b, rate, dt) => mix(a, b, 1 - exp(-rate * dt));
  function random(seed) {
    let state = (seed | 0) ^ 0x35b372a1;
    return () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }
  const HAND_TTL=200; // maximum age of a paired input sample in milliseconds
  // Normalized shaft power. A closed brake shutter reduces one side only.
  const CRUISE=.68, BRAKED=.18, COOL_AT=.38;
  const motorFields=['powerL','powerR','liftL','liftR','heatL','heatR','phaseL','phaseR'];
  const LENGTH = 18600, START_FOREST = 6400, START_TUNNEL = 12800, EXIT = 17400;
  const stages = ['Hẻm Đá Đỏ', 'Rừng Ngọc Bích', 'Đường hầm Ion', 'Cổng bình minh'];
  const stageAt = z => z < START_FOREST ? 0 : z < START_TUNNEL ? 1 : z < EXIT ? 2 : 3;
  const forest = z => smooth(5400, 6740, z) * (1 - smooth(12400, 13500, z));
  const underground = z => smooth(START_TUNNEL - 20, START_TUNNEL + 70, z) * (1 - smooth(EXIT - 180, EXIT + 20, z));

  // Ease into three S sections. Mesh generation, physics and camera all sample
  // the same continuous path, with no tangent jumps at entry or exit.
  const zigzags=[{z:2220,period:810},{z:8030,period:750},{z:13710,period:710}];
  function center(z){
    const base=80*sin(z*.0032)-38*sin(z*.0066)+16*(1-cos(z*.0091));
    for(const section of zigzags){
      const t=(z-section.z)/section.period;
      if(t<=0||t>=3)continue;
      const k=smooth(0,.52,t)*smooth(0,.52,3-t);
      return mix(base,base*.52+section.period*.078*sin(2*PI*t),k);
    }
    return base;
  }
  const slope=z=>(center(z+1)-center(z-1))*.5;
  const bend=z=>clamp((atan(slope(z+55))-atan(slope(z-55)))/.44,-1,1);
  const hairpins=zigzags.flatMap(({z,period})=>Array.from({length:4},(_,j)=>{
    const apex=z+period*(.75+.5*j);
    return {z:apex,side:sign(bend(apex))};
  }));
  const gates = Array.from({ length: 31 }, (_, i) => ({
    z: 114 + i * 600, x: i ? 18 * sin(i * 2.05) : 0, y: i ? 11.5 + 3.9 * cos(i * 1.75) : 10.5, radius: i ? 11 : 13
  }));
  const obstacles = [];
  for (let i = 1; i <= 29; i++) {
    const z=gates[i].z+295;
    if([2,8,11,18,21,27].includes(i)){
      obstacles.push({z,x:0,slot:true,halfGap:4.25,outer:15.25,top:30});
    }else{
      const apex=hairpins.find(t=>abs(t.z-z)<170);
      const x=apex?-apex.side*14:Math.round(13*sin(i*3.8));
      obstacles.push({z,x,width:4,top:i%3?13:23});
    }
  }
  const slots=obstacles.filter(o=>o.slot);
  const raceCourse={start:0,end:LENGTH,gates,obstacles,hairpins};
  const trainingPace=value=>clamp(Math.round((Number(value)||500)/100)*100,200,1200);
  // Conservative swept cross section. Include the tips of both fins and wings.
  function hull(bank){
    const c=abs(cos(bank)),s=abs(sin(bank));
    return {halfWidth:5.91*c+2.24*s,halfHeight:5.91*s+2.24*c};
  }
  function clearance(post,x,y,bank){
    const {halfWidth,halfHeight}=hull(bank);
    const offset=abs(post.x-x);
    if(post.slot){
      if(offset+halfWidth<=post.halfGap)return 'thread';
      return offset-halfWidth>=post.outer?'bypass':'hit';
    }
    if(offset<post.width+halfWidth&&y-halfHeight<post.top)return 'hit';
    return offset<post.width+halfWidth+4?'skim':'bypass';
  }
  const formatTime = t => {
    const n = Math.max(0, Math.floor(t * 100));
    return [Math.floor(n / 6000), Math.floor(n / 100) % 60, n % 100].map(v => String(v).padStart(2, '0')).join(':').replace(/:(\d\d)$/, '.$1');
  };
  class Race {
    constructor(onEvent = () => {}) {
      this.emit = onEvent;
      this.reset();
    }
    reset(course=raceCourse,pace=500) {
      const training=!!course.kind;
      Object.assign(this, {
        review:training?new R.DrillReview(course):null,
        course,training,pace:training?trainingPace(pace):0,timedBrake:0,wrongBrake:0,slotPass:null,
        z: course.start, x: 0, y:training?10:9, vx: 0, vy: 0, speed:training?trainingPace(pace):0, charge: 100, boost: 0, boosting: false, locked: false,
        time: 0, rank: 4, hits: 0, next: 0, streak: 0, obstacle: 0, stage: course.stage??stageAt(course.start), done: false,
        bank: 0, damage: 0, invuln: 0, pulse: 0, peak: 0, wall: false, crashes: 0,
        brake:0,slip:0,corner:0,edge:0,threads:0,surge:0,turnIndex:0,goodTurns:0,brakeTime:0,
        powerL:CRUISE,powerR:CRUISE,liftL:0,liftR:0,heatL:0,heatR:0,phaseL:0,phaseR:0,cooling:false,
        rivals: training?[]:[943, 984, 1026].map((pace, i) => ({
          z: [31, 54, 78][i], x: [-14, 16, -5][i], y: [7, 10, 7][i], pace, bank: 0, speed: 0, id: i
        }))
      });
    }
    collision(side) {
      if (this.invuln > 0) return;
      this.speed *= .57;
      this.charge = max(0, this.charge - 12);
      this.streak = 0;
      this.surge=0;
      this.invuln = 1.15;
      this.damage = 1;
      this.crashes++;
      this.emit('hit', side);
    }
    updateEngines(dt,input,preview=false){
      const side=sign(input.brake||0);
      if(!preview&&side!==this.brake&&side)this.emit('brake',side);
      this.brake=side;
      if(!input.thrust||this.charge>18)this.locked=false;
      else if(this.charge<=0)this.locked=true;
      const request=!side&&!!input.thrust&&!this.locked&&this.charge>0;
      let burn=request&&!this.cooling;
      const trim=input.roll||0,vertical=input.dy||input.aim?.y||0;
      // Articulated nozzles follow their own palm. Keys use the same range.
      this.liftL=follow(this.liftL,clamp(input.liftL??vertical+trim,-1,1),18,dt);
      this.liftR=follow(this.liftR,clamp(input.liftR??vertical-trim,-1,1),18,dt);
      if(!preview){
        // Deflection under high thrust creates a little extra heat. Cutting
        // a turbine cools its own jacket faster. The pair shares one trip.
        this.heatL=clamp(this.heatL+dt*(burn?.28+.04*abs(this.liftL):side<0?-.68:-.40));
        this.heatR=clamp(this.heatR+dt*(burn?.28+.04*abs(this.liftR):side>0?-.68:-.40));
        const hottest=max(this.heatL,this.heatR);
        if(!this.cooling&&hottest>=1){
          this.cooling=true;burn=false;this.emit('overheat');
        }else if(this.cooling&&hottest<=COOL_AT){
          this.cooling=false;this.emit('cooled');
        }
        if(burn!==this.boosting)this.emit(burn?'burn':'coast');
        this.charge=clamp(this.charge+(burn?-24:2.2)*dt,0,100);
        if(!this.charge)this.locked=true;
      }
      this.boosting=burn;
      const target=burn?1:CRUISE;
      this.powerL=follow(this.powerL,side<0?BRAKED:target,side<0?22:10,dt);
      this.powerR=follow(this.powerR,side>0?BRAKED:target,side>0?22:10,dt);
      this.phaseL+=dt*(.38+this.powerL*2.82);
      this.phaseR+=dt*(.38+this.powerR*2.82);
      const mean=(this.powerL+this.powerR)*.5;
      this.boost=clamp((mean-CRUISE)/(1-CRUISE));
    }
    step(dt, input) {
      if (this.done || dt <= 0) return;
      const {dx=0,dy=0,aim,roll=0}=input;
      const {obstacles,hairpins,gates,end}=this.course;
      const p=obstacles[this.obstacle],turn=hairpins[this.turnIndex];
      this.invuln=max(0,this.invuln-dt);
      this.damage*=exp(-4*dt);
      this.pulse*=exp(-3.5*dt);
      this.surge=max(0,this.surge-dt);
      this.updateEngines(dt,input);
      const side=this.brake;
      const yaw=clamp((this.powerL-this.powerR)/(CRUISE-BRAKED),-1,1);
      const drag=clamp((2*CRUISE-this.powerL-this.powerR)/(CRUISE-BRAKED));
      const cruise = this.training?this.pace:969 + min(3, this.streak) * 16 + 10 * sin(this.time * 1.4);
      const target=(cruise*(1-.16*drag)+this.boost*227+(side?0:102*smooth(0,.72,this.surge)))*(this.wall?.68:1);
      this.speed=follow(this.speed,target,this.damage>.22?.9:side?4.1:this.surge>0?2.8:1.55,dt);
      this.peak=max(this.peak,this.speed);
      const dz=min(end-this.z,this.speed*dt/3.6);
      const elapsed=this.speed>0?dz*3.6/this.speed:dt;
      this.time+=elapsed;
      // Positive command means right wing down. The chase camera keeps its
      // own horizon. A full roll can therefore be held while steering laterally.
      const edge=abs(roll)>=.97?sign(roll):0;
      if(edge&&edge!==this.edge)this.emit('edge',edge);
      this.edge=edge;
      this.corner=bend(this.z+20);
      const articulated=input.liftL!=null&&input.liftR!=null;
      const trim=(this.liftL-this.liftR)*.58;
      const manual=clamp(articulated?mix(roll,trim,.28):roll,-1,1);
      const assisted=clamp(-this.vx*.0105-this.corner*.46-yaw*.41,-.98,.98);
      const angle=edge?-edge*PI/2:clamp(assisted*(1-abs(manual)) - manual*PI/2,-1.37,1.37);
      this.bank=follow(this.bank,angle,edge?12:8,dt);
      if(abs(angle-this.bank)<.003)this.bank=angle;
      // Slip pushes a fast ship to the outside. An inside airbrake trades
      // speed for yaw response. The opposite brake works against the turn.
      const grip=side*this.corner>0?.23:1;
      const outward=-this.corner*(this.speed/1000)**2*17*grip;
      this.slip=follow(this.slip,outward,side?11:5.8,dt);
      const steering=aim?clamp((aim.x*31-this.x)*.14,-1,1):dx;
      const lift=(this.liftL+this.liftR)*.5;
      const height=articulated?mix(aim?.y??lift,lift,.24):aim?.y;
      const climb=aim?clamp((10+height*8-this.y)*.24,-1,1):dy||(articulated?lift:0);
      // At low practice speeds the same 165 m braking window lasts longer.
      // Scale the asymmetric impulse per metre so a full hold stays controllable.
      const yawScale=this.training?min(1,this.pace/970):1;
      let lateral=steering*(side?51:45)+this.slip+yaw*11*yawScale;
      // Stabilise only an already aligned pilot in the final approach.
      if(p?.slot&&p.z-this.z<195&&abs(this.x-p.x)<7&&abs(this.bank)>1.15){
        const assist=smooth(1.15,1.45,abs(this.bank))*(1-smooth(4,7,abs(this.x-p.x)));
        lateral=mix(lateral,(p.x-this.x)*7.6+.1*lateral,assist);
      }
      this.vx=follow(this.vx,lateral,side?16:11,dt);
      this.vy=follow(this.vy,climb*21,11,dt);
      this.x+=this.vx*dt;
      this.y+=this.vy*dt;
      this.wall=abs(this.x)>32;
      if(this.wall){
        this.collision(sign(this.x));this.x=sign(this.x)*31.98;this.vx*=-.45;
      }
      const floor=hull(this.bank).halfHeight+.56;
      this.y=clamp(this.y,floor,19.5);
      if(this.y===floor&&this.vy<0)this.vy=0;
      this.z+=dz;
      const g=gates[this.next];
      if(g&&this.z>=g.z){
        this.next++;
        if(Math.hypot(g.x-this.x,g.y-this.y)<g.radius){
          this.charge=min(100,this.charge+21);
          this.streak++;this.hits++;this.pulse=1;
          this.emit('gate',(g.x-this.x)/14);
        }else{
          this.streak=0;this.emit('miss');
        }
      }
      if(p&&this.z>=p.z){
        this.obstacle++;
        const result=clearance(p,this.x,this.y,this.bank);
        if(this.training&&p.slot)this.slotPass={result,angle:abs(this.bank)*180/PI,offset:abs(this.x-p.x)};
        if(result==='hit')this.collision(sign(p.x-this.x));
        if(result==='skim')this.emit('skim',sign(p.x-this.x));
        if(result==='thread'){
          this.threads++;this.charge=min(100,this.charge+28);
          this.surge=1.25;this.pulse=1;this.emit('thread',this.threads);
        }
      }
      if(turn){
        const distance=turn.z-this.z;
        if(distance<=165&&distance>0&&side===turn.side)this.brakeTime+=elapsed;
        if(this.training&&distance<=165&&distance>0&&side===-turn.side)this.wrongBrake+=elapsed;
        if(distance<=0){
          if(this.training)this.timedBrake=this.brakeTime;
          if(this.brakeTime>=.13&&abs(this.x)<29&&!this.invuln){
            this.goodTurns++;this.charge=min(100,this.charge+14);
            this.pulse=.65;this.emit('apex',turn.side);
          }
          this.turnIndex++;this.brakeTime=0;
        }
      }
      const stage=this.course.stage??stageAt(this.z);
      if(stage!==this.stage){this.stage=stage;this.emit('zone',stage);}
      if(this.training)this.review.observe(this,input,elapsed);
      else this.updateRivals(dt,dz,elapsed);
      if(this.z>=end){
        this.done=true;
        if(!this.training)this.emit('finish',this.rank);
      }
    }
    updateRivals(dt,dz,elapsed){
      let rank = 1;
      for (const r of this.rivals) {
        const lead = r.z - (this.z - dz);
        const phase = this.time * 1.35 + r.id * 2;
        r.speed = follow(r.speed, r.pace + 43 * sin(phase) + 18 * cos(phase * .53), 1.5, dt);
        r.z += r.speed / 3.6 * elapsed;
        const gate = gates[clamp(Math.round((r.z - gates[0].z) / 600), 0, gates.length - 1)];
        let line = mix(19 * sin(phase * .74 + 3), gate.x + (r.id - 1) * 6, .84 * (1 - smooth(0, 280, abs(r.z - gate.z))));
        const post = obstacles[clamp(Math.round((r.z - obstacles[0].z) / 600), 0, obstacles.length - 1)];
        const separation = post.z - r.z;
        const window=smooth(-100,-24,separation)*(1-smooth(142,280,separation));
        const dir=post.x>0?-1:1;
        const pass=post.slot?(r.id===2?0:r.id===1?24:-24):post.x+dir*(13+3*r.id);
        line=mix(line,pass,window);
        const vx=clamp((line-r.x)*5,-62,62);
        r.x+=vx*dt;
        const roll=post.slot&&r.id===2?window:0;
        r.bank=follow(r.bank,mix(-.01*vx-bend(r.z)*.45,PI/2,roll),9,dt);
        r.y=follow(r.y,12+5*sin(phase*.57),3,dt);
        if (r.z > this.z) rank++;
        if ((lead > 0) !== (r.z > this.z)) this.emit('pass', clamp((r.x - this.x) / 16, -1, 1));
      }
      this.rank = rank;
    }
  }
  Object.assign(R, { HAND_TTL, motorFields, CRUISE, BRAKED, COOL_AT, clamp, mix, smooth, follow, random, LENGTH, raceCourse, trainingPace, gates, obstacles, slots, zigzags, hairpins,
    hull, clearance, bend, center, slope, stages, stageAt, forest, underground, START_FOREST, START_TUNNEL, EXIT, Race, formatTime });
})(Rush);
