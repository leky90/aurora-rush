'use strict';
(function(R){
  const $=id=>document.getElementById(id);
  const sideName=side=>side<0?'trái':'phải';
  const write=(id,value)=>{
    const el=$(id);
    if(el.textContent!==value)el.textContent=value;
  };

  // Exercise selection is a draft until Start. Closing it never changes the
  // segment in progress. Replays preserve pace, camera and calibration.
  class Coach {
    constructor(race,show,start,home,disconnect){
      this.race=race;
      this.show=show;this.start=start;
      this.kind='slalom';this.index={slalom:0,brake:0,slot:0};
      this.pace=500;this.loop=false;this.left=3;
      this.types=Array.from($('drillTypes').querySelectorAll('button'));
      for(const button of this.types)button.onclick=()=>this.select(button.dataset.kind);
      $('segmentList').onchange=()=>this.describe();
      $('trainingSpeed').oninput=()=>this.readPace();
      $('trainingBtn').onclick=$('chooseSegment').onclick=$('pauseChoose').onclick=$('resultChoose').onclick=()=>this.menu();
      $('beginDrill').onclick=()=>{
        this.pace=R.trainingPace($('trainingSpeed').value);
        this.loop=$('autoRepeat').checked;
        this.index[this.kind]=Number($('segmentList').value);
        this.run(R.drills[this.kind].segments[this.index[this.kind]]);
      };
      $('trainingHome').onclick=$('summaryHome').onclick=home;
      $('summaryCam').onclick=()=>{disconnect();$('summaryCam').hidden=true;};
      $('restartSegment').onclick=$('repeatSegment').onclick=()=>this.repeat();
      $('nextSegment').onclick=()=>this.next();
      $('paceDown').onclick=()=>this.adjust(-100);
      $('paceUp').onclick=()=>this.adjust(100);
      $('loopAfter').onchange=()=>{
        this.loop=$('loopAfter').checked;
        this.left=3;
        this.tick(0);
      };
    }
    menu(){
      if(this.race.training){
        this.kind=this.race.course.kind;
        this.index[this.kind]=this.race.course.index;
      }
      $('trainingHome').hidden=!this.race.training;
      $('trainingSpeed').value=this.pace;
      $('autoRepeat').checked=this.loop;
      this.select(this.kind);this.readPace();
      this.show('training','Luyện tập');
    }
    select(kind){
      this.kind=kind;
      for(const btn of this.types)btn.setAttribute('aria-pressed',String(btn.dataset.kind===kind));
      const list=$('segmentList');
      list.replaceChildren(...R.drills[kind].segments.map((s,i)=>new Option((i+1)+'. '+s.name,i)));
      list.value=this.index[kind];
      this.describe();
    }
    describe(){
      const lesson=R.drills[this.kind],s=lesson.segments[Number($('segmentList').value)];
      this.selection=s;
      write('segmentLength',Math.round(s.end-s.start)+' m');
      write('trainingTip',lesson.tip);
    }
    readPace(){
      write('speedChoice',$('trainingSpeed').value+' km/h');
    }
    run(course){
      this.kind=course.kind;
      this.index[course.kind]=course.index;
      this.start(course,this.pace);
      this.adjust(0);
    }
    repeat(){this.run(this.race.course);}
    next(){this.run(R.nextDrill(this.race.course));}
    adjust(delta){
      if(!this.race.training)return;
      this.pace=R.trainingPace(this.pace+delta);
      this.race.pace=this.pace;
      if(this.race.time===0)this.race.speed=this.pace;
      if(delta)this.onPace?.();
      write('paceValue',String(this.pace));
      $('paceDown').disabled=this.pace<=200;
      $('paceUp').disabled=this.pace>=1200;
    }
    summary(cameraOn){
      const r=this.race,result=R.evaluateDrill(r);
      this.left=3;
      $('loopAfter').checked=this.loop;
      $('summaryCam').hidden=!cameraOn;
      write('resultSegment',r.course.title+' · '+r.course.name+' · '+r.pace+'\u00a0km/h');
      write('resultMetric',result.metric);
      $('resultAdvice').hidden=!!result.errors.length;
      write('resultAdvice',result.errors.length?'':result.advice);
      this.showErrors(result.errors);
      write('resultTime',R.formatTime(r.time));
      write('resultCrashes',String(r.crashes));
      this.tick(0);
      this.show('summary',result.success?'Đạt mục tiêu':'Kết quả luyện tập');
      return result.success;
    }
    tick(dt){
      if(this.loop){
        this.left-=dt;
        if(this.left<=0){this.repeat();return;}
      }
      write('repeatSegment',this.loop?'Tập lại sau '+Math.ceil(this.left)+' giây':'Tập lại đoạn này');
    }
    showErrors(errors){
      const log=$('errorLog');
      $('errorPanel').hidden=!errors.length;
      write('errorHeading','Điểm cần sửa · '+errors.length);
      log.replaceChildren(...errors.map(item=>{
        const li=document.createElement('li');
        const add=(tag,text)=>{
          const el=document.createElement(tag);el.textContent=text;li.appendChild(el);
        };
        add('b',item.name+' · '+item.metres+' m');
        add('time',R.formatTime(item.time));
        add('p',item.observation);
        if(item.pose){
          const moment=Math.abs(item.poseTime-item.time)>.05?R.formatTime(item.poseTime)+' · ':'';
          add('small',moment+'Trái '+item.pose[0].toLowerCase()+' · Phải '+item.pose[1].toLowerCase());
        }
        add('strong',item.correction);
        return li;
      }));
      log.scrollTop=0;
    }
    guidance(hand,touch,countdown,playing,synth){
      const r=this.race,c=r.course;
      const title=c.kind==='brake'?'Phanh '+sideName(c.hairpins[0].side):c.title;
      write('segmentTitle',title);
      write('segmentScore',c.kind==='slalom'?r.hits+' / 4 vòng':(c.index+1)+' / '+R.drills[c.kind].segments.length);
      const guide=R.trainingCue(r,hand,touch,countdown);
      const cue=$('cue');
      cue.dataset.phase=guide.error?'adjust':guide.ready?'matched':guide.active?'now':'soon';
      write('cueWhen',guide.when);
      write('cueDetail',guide.detail);
      $('cueRail').style.transform='scaleX('+guide.fraction+')';
      guide.pair.forEach((p,i)=>{
        const side=i?'Right':'Left';
        const row=$('compare'+side);
        row.dataset.state=p.state;
        write('expected'+side,guide.active?'Cần làm':'Sắp làm');
        write('need'+side,p.expected.label);
        write('seen'+side,p.actual.label);
        write('match'+side,({match:'✓',adjust:'!',wait:'…',unknown:'—'})[p.state]);
      });
      if(this.review!==r.review){
        this.review=r.review;
        this.signalIndex=-1;
        this.reported=0;
      }
      if(playing&&guide.kind!=='release'){
        if(this.signalIndex!==guide.index){
          this.signalIndex=guide.index;
          this.alerted=false;this.prompted=false;
        }
        if(guide.active&&!this.prompted){
          synth.event('act',guide.direction);
          this.prompted=true;
        }else if(!guide.active&&guide.wait<=1.5&&!this.alerted){
          synth.event('prepare',guide.direction);
          this.alerted=true;
        }
      }
      return guide;
    }
    latestFeedback(){
      if(this.reported===this.review.entries.length)return null;
      this.reported=this.review.entries.length;
      const item=this.review.entries.at(-1);
      return {ok:item.ok,text:item.ok?item.name+' ✓':item.name+' · '+item.observation};
    }
  }
  R.Coach=Coach;
})(Rush);
