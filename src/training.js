'use strict';
(function(R) {
  // All exercises use the race's world coordinates. Each course carries only
  // the fixtures being practised, for both rendering and collision checks.
  const nameOf=z=>R.stages[R.stageAt(z)];
  const drills={
    slalom:{
      title:'Zíc zắc',
      tip:'Bay qua 4 vòng xanh ở phía trong cua. Nghiêng nhẹ hai tay hoặc dùng A / D để chuyển bên.',
      segments:R.zigzags.map((segment,i)=>{
        const turns=R.hairpins.slice(i*4,i*4+4);
        const gates=turns.map(t=>({z:t.z,x:t.side*13,y:10,radius:10}));
        return {name:nameOf(segment.z),start:turns[0].z-520,end:turns[3].z+140,gates,obstacles:[],hairpins:[]};
      })
    },
    brake:{
      title:'Phanh từng bên',
      tip:'Đến vạch vàng, nắm tay phía trong cua, xòe tay còn lại. Giữ ít nhất 0,13 giây rồi nhả khi qua đỉnh. Dùng Q để phanh trái, E để phanh phải.',
      segments:R.hairpins.map((t,i)=>({
        name:nameOf(t.z)+' · Cua '+(i%4+1)+' · '+(t.side<0?'Trái':'Phải'),
        start:t.z-540,end:t.z+120,gates:[],obstacles:[],hairpins:[t]
      }))
    },
    slot:{
      title:'Lách khe 90°',
      tip:'Đưa một tay cao, một tay thấp hoặc giữ Shift để dựng cánh. Dịch cả hai tay để căn giữa khe tím, giữ góc 85–90° khi qua khe.',
      segments:R.slots.map((p,i)=>({
        name:nameOf(p.z)+' · Khe '+(i+1),start:p.z-620,end:p.z+135,gates:[],obstacles:[p],hairpins:[]
      }))
    }
  };
  for(const [kind,lesson] of Object.entries(drills)){
    lesson.segments.forEach((s,i)=>{
      const target=s.gates[0]||s.hairpins[0]||s.obstacles[0];
      Object.assign(s,{kind,index:i,title:lesson.title,stage:R.stageAt(target.z)});
    });
  }
  function nextDrill(course){
    const options=drills[course.kind].segments;
    return options[(course.index+1)%options.length];
  }
  const sideName=side=>side<0?'trái':'phải';
  const number=(x,places=1)=>x.toFixed(places).replace('.',',');
  const seconds=t=>number(t,2)+' s';
  const metres=v=>number(Math.abs(v))+' m';
  const offsetText=(dx,dy=0)=>{
    const axes=[];
    if(Math.abs(dx)>=.05)axes.push('lệch '+sideName(dx)+' '+metres(dx));
    if(Math.abs(dy)>=.05)axes.push((dy<0?'thấp':'cao')+' hơn tâm '+metres(dy));
    return axes.join(', ')||'đúng tâm';
  };

  // Distance to the action line, not to the obstacle. The target stays active
  // once the line has been crossed even if the pilot then slows down.
  const leadDistance=(kind,speed)=>kind==='brake'?165:speed/3.6*(kind==='slot'?1.15:1.05);
  const tiltHint=side=>side>0?'Nâng nhẹ tay trái, hạ nhẹ tay phải.':'Hạ nhẹ tay trái, nâng nhẹ tay phải.';
  const brakeHint=side=>side>0?'Xòe tay trái, nắm tay phải.':'Nắm tay trái, xòe tay phải.';

  // Outcomes use the same physics samples that decide each checkpoint. Keep
  // only a few measurements per target and no frames or continuous hand trace.
  class DrillReview {
    constructor(course){
      this.course=course;
      this.targets=course.kind==='slalom'?course.gates:course.kind==='brake'?course.hairpins:course.obstacles;
      this.index=0;this.entries=[];this.hits=0;this.crashes=0;this.waitingFor=null;
      this.resetApproach();
    }
    resetApproach(){
      this.entered=false;this.wrongTilt=0;this.correctTilt=0;this.firstTilt=null;
      this.firstBrake=null;this.lastBrake=null;this.boostTime=0;
      this.wrongPose=null;this.boostPose=null;this.earlyPose=null;this.firstTiltAt=null;
      this.peak=0;this.edgeStart=null;this.releaseDistance=null;
    }
    get target(){return this.targets[this.index];}
    snapshot(r,input){
      return input.pose?{hands:input.pose,time:r.time}:null;
    }
    note(r,z,name,ok,observation,correction,sample){
      const item={name,ok,metres:Math.round(z-this.course.start),time:r.time,observation,correction,
        pose:sample?.hands,poseTime:sample?.time};
      this.entries.push(item);
      return item;
    }
    observe(r,input,dt){
      const {target,course:c}=this;
      if(this.crashes<r.crashes&&r.wall){
        this.note(r,r.z,'Chạm bờ '+sideName(r.x),false,'Tàu ra sát mép '+sideName(r.x)+'.',
          'Dịch hai tay sang '+sideName(-r.x)+' để trở lại giữa đường bay.',this.snapshot(r,input));
      }
      this.crashes=r.crashes;
      if(!target){
        // A command after the crossing cannot retroactively count as a hit.
        const late=this.waitingFor;
        if(late&&(late.side===0?!!r.edge:r.brake===late.side)){
          const {verb,z}=late,item=this.entries[late.index];
          item.observation=verb+' muộn '+metres(r.z-z)+' sau mốc.';
          item.pose=input.pose;item.poseTime=r.time;
          this.waitingFor=null;
        }
        return;
      }
      const d=target.z-r.z;
      if(d<=leadDistance(c.kind,r.speed))this.entered=true;
      if(c.kind==='brake'){
        if(r.brake===target.side&&d>0){
          this.firstBrake??=d;this.lastBrake=d;
          if(d>165)this.earlyPose=this.snapshot(r,input);
        }
        if(d>0&&this.entered){
          if(r.boosting){
            this.boostTime+=dt;
            this.boostPose=this.snapshot(r,input);
          }
          if(r.brake===-target.side)this.wrongPose=this.snapshot(r,input);
        }
      }else if(c.kind==='slalom'&&this.entered){
        const intent=input.aim?.x??input.dx??0;
        if(Math.abs(intent)>.14){
          if(intent*target.x>0){
            this.correctTilt+=dt;
            this.firstTilt??=Math.max(0,d);
            this.firstTiltAt??=r.time;
          }else{
            this.wrongTilt+=dt;
            this.wrongPose=this.snapshot(r,input);
          }
        }
      }else if(c.kind==='slot'){
        this.peak=Math.max(this.peak,Math.abs(r.bank)*180/Math.PI);
        if(r.edge){this.edgeStart??=d;this.releaseDistance=null;}
        else if(this.edgeStart!==null&&this.releaseDistance===null){
          this.releaseDistance=Math.max(0,d);this.earlyPose=this.snapshot(r,input);
        }
      }
      if(d>0)return;
      if(c.kind==='slalom')this.gate(r,target,input);
      if(c.kind==='brake')this.turn(r,target,input);
      if(c.kind==='slot')this.slot(r,target,input);
      this.index++;
      this.resetApproach();
    }
    gate(r,g,input){
      const side=Math.sign(g.x),dx=r.x-g.x,dy=r.y-g.y,ok=r.hits>this.hits;
      this.hits=r.hits;
      const where='Vòng '+(this.index+1)+' · '+sideName(side);
      let reason='Tàu '+offsetText(dx,dy)+'.',fix='',sample=this.snapshot(r,input);
      if(!ok){
        if(Math.abs(dy)>Math.abs(dx))fix=(dy<0?'Nâng':'Hạ')+' cả hai tay để về độ cao 10 m.';
        else if(this.wrongTilt>this.correctTilt&&this.wrongTilt>.12&&dx*side<0){
          reason='Lái ngược bên. '+reason;
          sample=this.wrongPose;
          fix=tiltHint(side);
        }else if(dx*side>0)fix='Dịch cả hai tay sang '+sideName(-dx)+' để căn lại.';
        else if(this.firstTiltAt!==null&&r.time-this.firstTiltAt<.30){
          reason='Chỉ bắt đầu chuyển bên khi còn '+metres(this.firstTilt)+'. '+reason;
          fix='Nghiêng sớm hơn ngay khi có tín hiệu.';
        }else fix=tiltHint(side);
      }
      this.note(r,g.z,where,ok,reason,fix,sample);
    }
    turn(r,t,input){
      const ok=r.goodTurns>0,side=sideName(t.side);
      const where='Cua '+(this.course.index%4+1)+' · '+side;
      let reason='Đã phanh đúng '+seconds(r.timedBrake)+'.',fix='',pose=this.snapshot(r,input);
      if(!ok){
        fix=brakeHint(t.side)+' Giữ ít nhất 0,13 s trong vùng vàng.';
        if(r.timedBrake>=.13){
          reason='Đúng thời lượng phanh nhưng tàu quá sát bờ hoặc vừa va chạm.';
          fix='Dịch về giữa đường trước khi vào cua.';
        }else if(r.wrongBrake>r.timedBrake){
          reason='Phanh ngược bên '+seconds(r.wrongBrake)+' trong vùng vàng.';
          pose=this.wrongPose;
        }else if(this.boostTime>.08){
          reason='Tăng tốc trong vùng phanh '+seconds(this.boostTime)+'.';
          pose=this.boostPose;
        }else if(this.firstBrake!==null&&this.lastBrake>165){
          reason='Nhả phanh sớm, trước vạch vàng '+metres(this.lastBrake-165)+'.';
          pose=this.earlyPose;
        }else if(r.timedBrake>0){
          reason=(this.lastBrake<4?'Phanh muộn. ':'Nhả quá sớm. ')+'Chỉ giữ đúng '+seconds(r.timedBrake)+' / 0,13 s.';
        }else reason='Không ghi nhận phanh '+side+' trong 165 m cuối.';
      }
      this.note(r,t.z,where,ok,reason,fix,pose);
      if(!ok&&this.firstBrake===null&&!r.wrongBrake&&!this.boostTime){
        this.waitingFor={index:this.entries.length-1,verb:'Bắt đầu phanh '+side,z:t.z,side:t.side};
      }
    }
    slot(r,p,input){
      const pass=r.slotPass,dx=r.x-p.x;
      const ok=pass.result==='thread'&&pass.angle>=85;
      const name='Khe '+(this.course.index+1);
      let reason='Góc '+number(pass.angle)+'°, '+offsetText(dx)+'.',fix='',sample=this.snapshot(r,input);
      if(!ok){
        if(pass.result==='bypass'){
          reason='Tàu vòng ngoài, '+offsetText(dx)+'.';
          fix='Dịch cả hai tay sang '+sideName(-dx)+' để trở về giữa hai trụ.';
        }else if(pass.angle<85){
          if(this.peak>=85&&this.releaseDistance!==null){
            reason='Trả cánh sớm khi còn '+metres(this.releaseDistance)+'. '+reason;
            sample=this.earlyPose;
          }else if(this.edgeStart!==null&&r.edge)reason='Bắt đầu xoay quá muộn. '+reason;
          else reason='Chưa đủ 85°. '+reason;
          fix='Một tay nâng cao, tay kia hạ thấp. Giữ góc 85–90° đến khi qua khe.';
        }else fix='Góc đã đủ. Dịch cả hai tay sang '+sideName(-dx)+' để căn giữa khe.';
      }
      this.note(r,p.z,name,ok,reason,fix,sample);
      if(!ok&&this.edgeStart===null&&pass.result!=='bypass'){
        this.waitingFor={index:this.entries.length-1,verb:'Bắt đầu dựng cánh',z:p.z,side:0};
      }
    }
  }

  function evaluateDrill(race){
    const {course,crashes}=race;
    const entries=race.review.entries;
    const errors=entries.filter(entry=>!entry.ok);
    let success,metric,advice;
    if(course.kind==='slalom'){
      success=race.hits===course.gates.length;
      metric=race.hits+' / '+course.gates.length+' vòng';
      advice=race.pace<1200?'Bạn đã qua đủ các vòng. Thử tăng tốc độ cơ bản ở lượt sau.':'Bạn đã qua đủ bốn vòng ở tốc độ tập cao nhất.';
    }else if(course.kind==='brake'){
      success=race.goodTurns===1;
      metric='Phanh '+sideName(course.hairpins[0].side)+' đúng vùng '+seconds(race.timedBrake);
      advice='Bạn đã phanh đúng phía trong 165 m cuối. Thử luyện chiều cua ngược lại.';
    }else{
      const pass=race.slotPass;
      success=pass?.result==='thread'&&pass.angle>=85;
      metric=pass?'Góc '+number(pass.angle)+'° · Lệch tâm '+metres(pass.offset):'Chưa đến khe';
      advice='Tàu đã qua giữa hai trụ với cánh dựng thẳng.';
    }
    if(errors.length)advice=errors[0].observation+' '+errors[0].correction;
    return {success:!!success&&!crashes,metric,advice,errors,entries};
  }
  Object.assign(R,{drills,nextDrill,evaluateDrill,DrillReview,leadDistance});
})(Rush);
