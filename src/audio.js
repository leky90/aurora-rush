'use strict';
(function (R) {
  const {clamp,underground,random}=R;
  const {min,max}=Math;
  class Synth {
    constructor(){
      this.enabled=true;
      this.music=true;
      this.active=false;
      this.beat=0;
      this.nextBeat=0;
      this.lastZone=false;
    }
    // Audio creation and resume always come from an explicit user action.
    unlock(context){
      if(!this.ctx){
        const Audio=window.AudioContext||window.webkitAudioContext;
        if(!Audio&&!context)return;
        const c=this.ctx=context||new Audio();
        const out=this.out=c.createGain(),comp=c.createDynamicsCompressor();
        comp.threshold.value=-11;comp.knee.value=9;comp.ratio.value=6;
        comp.attack.value=.003;comp.release.value=.21;
        out.gain.value=this.enabled?.78:0;out.connect(comp).connect(c.destination);
        const bus=this.bus=c.createGain();
        bus.connect(out);
        const echo=c.createDelay(.5),send=this.send=c.createGain(),feedback=c.createGain();
        echo.delayTime.value=.219;feedback.gain.value=.32;send.gain.value=.072;
        const low=c.createBiquadFilter();low.frequency.value=3100;
        bus.connect(send).connect(echo).connect(low).connect(out);
        low.connect(feedback).connect(echo);
        this.engine=c.createGain();this.engine.gain.value=0;
        const noise=this.noise=c.createBuffer(2,c.sampleRate*2,c.sampleRate);
        const rng=random(45);
        for(let i=0;i<2;i++){
          const v=noise.getChannelData(i);
          let drift=0;
          for(let j=0;j<v.length;j++){
            drift=drift*.81+(rng()-.5)*.63;v[j]=drift*.68+(rng()-.5)*.42;
          }
        }
        this.layers=[[1,'sine',.208],[1.013,'triangle',.103],[2.015,'sine',.082],[3.01,'triangle',.038],[7.94,'sine',.008],[8.01,'sine',.008]].map(([ratio,type,amp])=>{
          const osc=c.createOscillator(),gain=c.createGain();
          osc.type=type;osc.frequency.value=39*ratio;gain.gain.value=amp;
          osc.connect(gain).connect(this.engine);osc.start();
          return {osc,ratio};
        });
        this.air=[[145,.56,.65],[780,.79,.179],[2850,.35,.072]].map(([hz,q,amp])=>{
          const wind=c.createBufferSource(),band=c.createBiquadFilter(),gain=c.createGain();
          wind.buffer=noise;wind.loop=true;
          band.type='bandpass';band.frequency.value=hz;band.Q.value=q;gain.gain.value=amp;
          wind.connect(band).connect(gain).connect(this.engine);wind.start(0,rng()*1.9);
          return {wind,band,gain,hz,amp};
        });
        // Reuse the existing turbine and wind layers. Two fixed output
        // strips let a shutter close on one side without muting the other.
        this.drives=[-1,1].map(side=>{
          const pan=c.createStereoPanner(),trim=c.createGain(),filter=c.createBiquadFilter();
          pan.pan.value=side*.76;trim.gain.value=.43;
          filter.type='lowpass';filter.frequency.value=8000;filter.Q.value=-3;
          this.engine.connect(filter).connect(trim).connect(pan).connect(bus);
          return {side,pan,trim,filter};
        });
      }
      if(this.ctx.state==='suspended'&&this.ctx.resume)this.ctx.resume().catch(()=>{});
    }
    setEnabled(on){
      this.enabled=on;
      if(this.ctx)this.out.gain.setTargetAtTime(on?.78:0,this.ctx.currentTime,.035);
    }
    voice(type,start,end,level,length,pan=0,delay=0,attack=.008,at=this.ctx.currentTime){
      if(!this.enabled)return;
      const c=this.ctx,t=at+delay;
      const g=c.createGain(),p=c.createStereoPanner();
      p.pan.value=clamp(pan,-1,1);
      const hiss=type==='noise', source=hiss?c.createBufferSource():c.createOscillator();
      let osc=source;
      if(hiss){
        source.buffer=this.noise;source.loop=true;
        osc=c.createBiquadFilter();osc.type='bandpass';osc.Q.value=.84;source.connect(osc);
      } else source.type=type;
      osc.frequency.setValueAtTime(start,t);
      osc.frequency.exponentialRampToValueAtTime(max(10,end),t+length);
      g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(level,t+attack);
      g.gain.exponentialRampToValueAtTime(.0001,t+length);
      osc.connect(g).connect(p).connect(this.bus);
      source.start(t);source.stop(t+length+.01);
    }
    event(name,side=0){
      if(!this.ctx||!this.enabled)return;
      const v=(...args)=>this.voice(...args);
      const chord=(notes,amp,gap=.07)=>notes.forEach((note,i)=>{
        v('sine',note*1.007,note,amp,1.12,(i%2-.5)*.65,i*gap,.015);
        v('triangle',note*2,note*1.998,amp*.18,.57,0,i*gap);
      });
      switch(name){
        case 'prepare':
          v('sine',554,554,.082,.22,side*.58);break;
        case 'act':
          v('sine',831,831,.096,.15,side*.62);v('sine',1108,1108,.088,.18,side*.62,.085);break;
        case 'button':v('sine',480,870,.084,.12);v('noise',3400,800,.11,.07);break;
        case 'count':v('sine',586,580,.16,.27);v('triangle',1172,1160,.041,.18);v('sine',111,50,.11,.24);break;
        case 'go':
          chord([587.33,880,1174.66],.12,.035);v('noise',280,4100,.43,1.2,0,0,.182);
          v('sine',139,39,.41,1.14);this.beat=0;this.nextBeat=this.ctx.currentTime+.04;break;
        case 'brake':
          v('noise',3600,320,.43,.49,side*.83,0,.033);v('triangle',173,49,.079,.32,side*.68);break;
        case 'edge':
          v('noise',240,2520,.30,.38,side*.75,0,.11);v('sine',440,196,.068,.44,-side*.64);break;
        case 'thread':
          chord([587.33,880,1174.66,1760],.092,.055);
          v('noise',3100,184,.41,.73,-.32);v('sine',165,42,.236,.58);break;
        case 'apex':
          v('sine',659.26,659.26,.08,.32,side*.67);
          v('sine',987.77,987.77,.074,.47,side*.41,.067);break;
        case 'burn':
          v('sine',175,36,.33,.804);v('triangle',82,411,.077,.88,0,0,.125);
          v('noise',380,3120,.67,.84,0,0,.114);v('noise',2700,240,.47,1.08,.28,.12,.063);break;
        case 'coast':v('noise',2900,228,.26,.55);v('sine',352,86,.079,.34);break;
        case 'gate':
          chord([659.26,987.77,1318.51],.087,.052);
          v('sine',176,45,.164,.46);v('noise',1460,227,.36,.57,side);break;
        case 'miss':v('triangle',243,106,.089,.29);break;
        case 'hit':
          v('noise',2810,75,1.18,.63,side*.51);v('sine',147,26,.565,.63);
          v('sawtooth',83,28,.102,.34);v('noise',4410,1040,.36,.36,-side*.34,.12);break;
        case 'skim':case 'pass':
          v('noise',1600,248,.49,.78,side*.85,0,.083);
          v('triangle',392,72,.082,.6,side*.76,0,.12);break;
        case 'zone':chord([293.66,440,587.33,880],.082,.086);v('noise',81,976,.4,1.6,0,0,.27);break;
        case 'finish':chord([293.66,369.99,440,587.33,880,1174.66],.15,.123);v('sine',121,39,.33,1.5);break;
      }
    }
    score(at,beat) {
      const voice=(type,a,b,level,length,pan=0,attack=.004)=>this.voice(type,a,b,level,length,pan,0,attack,at);
      const root=[73.416,58.27,87.307,65.406][(beat>>4)%4];
      const i=beat%16;
      if(i%4===0){voice('sine',134,32,.207,.239);voice('noise',920,75,.087,.069);}
      if(i%8===4)voice('noise',2140,390,.115,.236,.09);
      if(i%4===2)voice('noise',6190,4120,.05,.102,i%8===2?.23:-.23);
      if([2,5,7,10,13,14].includes(i)){
        const pitch=root*(i===7?1.5:1);
        voice('triangle',pitch,pitch,.081,.215,0,.018);
      }
      if(i===0){
        for (const [ratio,pan] of [[2,-.67],[3,.64],[4,.18]]){
          voice('triangle',root*ratio,root*ratio*1.004,.024,1.94,pan,.26);
        }
      }
      if((beat>>5)%2===1&&i%2===1){
        const a=[4,6,8,6,9,8,6,4][i>>1]*root;
        voice('sine',a,a,.037,.36,.47*Math.sin(beat));
      }
    }
    update(race,mode) {
      if(!this.ctx)return;
      const c=this.ctx,now=c.currentTime;
      const flying=mode==='race',live=flying||mode==='count',v=clamp(race.speed/1050),b=race.boost;
      const smooth=(param,x,t=.06)=>param.setTargetAtTime(x,now,t);
      smooth(this.engine.gain,live?.43+.51*v+.19*b:0,.104);
      if(!live||!this.enabled)return;
      const pitch=36+v*49+21*b+race.surge*8-Math.abs(race.brake)*7+Math.sin(now*2.5)*1.05+Math.abs(race.vx)*.063;
      for(let i=0;i<this.layers.length;i++){
        const {osc,ratio}=this.layers[i],power=i%2?race.powerR:race.powerL;
        smooth(osc.frequency,pitch*ratio*(1+.32*(power-R.CRUISE)));
      }
      for(const {band,gain,hz,amp,wind} of this.air){
        smooth(band.frequency,hz*(.53+v*.65+b*.57));
        smooth(gain.gain,amp*(.4+v*.65+b*.47));
        smooth(wind.playbackRate,.66+.47*v+.32*b);
      }
      for(const {side,trim,filter,pan} of this.drives){
        const power=side<0?race.powerL:race.powerR;
        const heat=side<0?race.heatL:race.heatR;
        smooth(trim.gain,.065+power*.52,.041);
        smooth(filter.frequency,540+power*power*14800+heat*900);
        smooth(pan.pan,clamp(side*.76-race.vx/310,-1,1));
      }
      smooth(this.send.gain,.079+underground(race.z)*.36,.15);
      if(this.music&&flying){
        if(this.nextBeat<now-.08)this.nextBeat=now+.02;
        while(this.nextBeat<now+.115){
          this.score(this.nextBeat,this.beat++);
          this.nextBeat+=60/136/4;
        }
      }
    }
  }
  R.Synth=Synth;
})(Rush);
