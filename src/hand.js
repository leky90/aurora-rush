'use strict';
(function(R) {
  const {abs,max,min,hypot}=Math;
  const {clamp,follow,smooth}=R;
  const W=160,H=120,HALF=W/2,HOLD_MS=900;
  const SIGNAL_TIMEOUT=1600;
  const url=typeof document==='undefined'?null:new URL(document.currentScript.src);
  const anchors=[48,112];
  const dead=(value,threshold)=>abs(value)<=threshold?0:Math.sign(value)*clamp((abs(value)-threshold)/(1-threshold));

  // Each palm owns a disjoint half of the mirrored frame and its own colour
  // sample. A single blob cannot serve as both palms at the centre line.
  class Palm {
    constructor(side){
      this.offset=side*HALF;
      this.anchor={x:anchors[side],y:H/2};
      this.distance=new Uint16Array(HALF*H);
      this.mask=new Uint8Array(HALF*H);
      this.prev=this.anchor;
      this.failures=0;
    }
    sampleColor(data,bg,delta){
      const v=[],u=[],Y=[];
      const {x:cx,y:cy}=this.anchor;
      let changed=0;
      for(let y=cy-5;y<=cy+5;y++)for(let x=cx-5;x<=cx+5;x++){
        const k=4*(y*W+x),r=data[k],g=data[k+1],b=data[k+2];
        const lum=(r+g+g+b)*.25;
        v.push(128*(r-g)/(lum+42));
        u.push(128*(g-b)/(lum+42));
        Y.push(lum);
        if(abs(r-bg[k]-delta)+abs(g-bg[k+1]-delta)+abs(b-bg[k+2]-delta)>34)changed++;
      }
      if(changed<.72*v.length)return false;
      const median=a=>a.sort((x,y)=>x-y)[a.length>>1];
      this.color=[median(v),median(u),median(Y)];
      return true;
    }
    // Estimate the reach of the extended fingers relative to the palm disk.
    // The wrist below the palm is excluded. A cropped silhouette is unknown.
    fingerReach(px,py,r){
      const x=px-this.offset;
      if(py<1.52*r||min(x,HALF-1-x)<r*.94||py>H-r)return null;
      const rays=[];
      for(let i=-10;i<=10;i++){
        const dx=Math.sin(i*.095),dy=-Math.cos(i*.095);
        let reach=0,gap=0;
        for(let j=0;j<=2.7*r;j++){
          const u=Math.round(x+dx*j),v=Math.round(py+dy*j);
          if(u<0||u>=HALF||v<0)break;
          if(this.mask[v*HALF+u]){reach=j;gap=0;}
          else if(++gap>1)break;
        }
        rays.push(reach/r);
      }
      rays.sort((a,b)=>b-a);
      return (rays[1]+rays[2]+rays[3]+rays[4])/4;
    }
    find(data,bg,delta,calibrating){
      if(calibrating&&!this.sampleColor(data,bg,delta))return null;
      const mask=this.mask,D=this.distance;
      const [v,u,l]=this.color;
      for(let y=0;y<H;y++)for(let x=0;x<HALF;x++){
        const k=4*(y*W+this.offset+x),r=data[k],g=data[k+1],b=data[k+2],lum=(r+2*g+b)*.25;
        const dv=128*(r-g)/(lum+42)-v,du=128*(g-b)/(lum+42)-u;
        const change=abs(r-bg[k]-delta)+abs(g-bg[k+1]-delta)+abs(b-bg[k+2]-delta);
        mask[y*HALF+x]=change>31 && dv*dv+.8*du*du<633 && lum>l*.30 && lum<l*1.8+31?1:0;
      }
      // Two chamfer passes estimate the largest inscribed disk after a 3x3
      // majority filter. Weight its centre towards the previous observation.
      D.fill(0);
      const w=HALF;
      for(let y=1;y<H-1;y++)for(let i=y*w+1;i<(y+1)*w-1;i++){
        const count=mask[i]+mask[i-1]+mask[i+1]+mask[i-w]+mask[i+w]+mask[i-w-1]+mask[i-w+1]+mask[i+w-1]+mask[i+w+1];
        if(count>=5)D[i]=min(D[i-1]+3,D[i-w]+3,D[i-w-1]+4,D[i-w+1]+4);
      }
      let score=0,best=0;
      const last=calibrating?this.anchor:this.prev;
      for(let y=H-2;y>0;y--)for(let x=w-2;x>0;x--){
        const i=y*w+x;
        if(!D[i])continue;
        D[i]=min(D[i],D[i+1]+3,D[i+w]+3,D[i+w-1]+4,D[i+w+1]+4);
        if(D[i]<12)continue;
        const px=this.offset+x,dist=hypot(px-last.x,y-last.y);
        if(calibrating&&dist>10)continue;
        const s=D[i]/3-dist*(calibrating?.34:this.failures<6?.093:.02)-max(0,y-95)*.14;
        if(s>score){score=s;best=i;}
      }
      const r=D[best]/3,x=this.offset+best%w;
      if(!best||abs(x-HALF)<14||r<(calibrating?5:max(4,this.home.r*.52))||r>(calibrating?24:this.home.r*2.05)){
        this.failures++;
        return null;
      }
      const y=Math.floor(best/w);
      this.prev={x,y,r,reach:this.fingerReach(x,y,r)};
      this.failures=0;
      return this.prev;
    }
  }

  class HandPair {
    constructor(){this.reset();}
    reset(){
      this.palms=[new Palm(0),new Palm(1)];
      this.bg=null;
      this.active=false;
      this.points=[null,null];
      this.offsets=[{x:0,y:0},{x:0,y:0}];
      this.aim={x:0,y:0};
      this.lastTick=-Infinity;
      this.seen=-Infinity;
      this.closed=[false,false];
      this.candidate=[null,null];
      this.release();
      this.openRequired=false;
      this.progress=0;
      this.stable=null;
    }
    release(){
      this.thrust=false;this.brake=0;this.roll=0;this.spread=0;this.launch=false;
      this.liftL=this.liftR=0;
      this.commandSince=null;this.pendingSide=0;
      this.aim.x=this.aim.y=0;
    }
    gesture(index){
      if(!this.active)return this.stream?'Chưa chỉnh':'Tắt';
      if(this.delayedAt!=null)return 'Chờ hình';
      const point=this.points[index];
      if(!point)return 'Mất dấu';
      if(point.reach===null)return 'Chưa rõ';
      return this.closed[index]?'Nắm':'Xòe';
    }
    grips(now){
      for(let i=0;i<2;i++){
        const reach=this.points[i]?.reach??null;
        const reference=this.palms[i].home.reach;
        const threshold=clamp(reference*.70,1.23,1.42);
        if(reach===null){this.closed[i]=false;this.candidate[i]=null;continue;}
        const compact=reach<threshold+(this.closed[i]?.14:0);
        if(compact===this.closed[i])this.candidate[i]=null;
        else {
          this.candidate[i]??=now;
          if(now-this.candidate[i]>=(compact?76:43)){
            this.closed[i]=compact;this.candidate[i]=null;
          }
        }
      }
      const [l,r]=this.closed;
      const valid=this.tracking&&this.points.every(p=>p.reach!==null);
      this.thrust=valid&&l&&r;
      // Wait briefly for the second fist. Closing both should not yaw first.
      const single=valid&&l!==r?(l?-1:1):0;
      if(single!==this.pendingSide){this.commandSince=now;this.pendingSide=single;}
      this.brake=single&&now-this.commandSince>=76?single:0;
    }
    background(frame){
      this.reset();
      this.bg=frame.slice();
    }
    get tracking(){return this.active&&!!this.points[0]&&!!this.points[1];}
    get usable(){return this.tracking&&this.points.every(p=>p.reach!==null);}
    get missing(){
      if(this.stalled)return 'Camera không có hình mới';
      if(!this.points[0]&&!this.points[1])return 'Mất dấu hai tay';
      if(!this.points[0])return 'Mất dấu tay trái';
      if(!this.points[1])return 'Mất dấu tay phải';
      if(!this.usable)return 'Chưa thấy trọn hai bàn tay';
      return '';
    }
    align(now,gap){
      this.openRequired=this.points.some(p=>p&&(p.reach===null||p.reach<1.43));
      if(!this.points.every(Boolean)||this.openRequired){
        this.stable=null;this.progress=0;return;
      }
      const moved=this.stable&&this.points.some((p,i)=>{
        const a=this.stable.points[i];
        return hypot(a.x-p.x,a.y-p.y)>5;
      });
      if(!this.stable||moved||gap>240)this.stable={since:now,points:this.points,frames:0};
      this.stable.frames++;
      this.progress=min(1,(now-this.stable.since)/HOLD_MS,this.stable.frames/6);
      if(this.progress<1)return;
      this.palms.forEach((p,i)=>p.home=this.points[i]);
      this.homeSpan=this.points[1].x-this.points[0].x;
      this.active=true;this.seen=now;
    }
    separated([a,b]){
      if(!a||!b)return true;
      // If foreground is continuous between the centres, the image may be
      // one large object straddling both halves. Wait for a visible gap.
      let gap=0;
      for(let x=a.x;x<=b.x;x++){
        const y=Math.round(a.y+(b.y-a.y)*(x-a.x)/(b.x-a.x));
        const side=x<HALF?0:1;
        gap=this.palms[side].mask[y*HALF+x%HALF]?0:gap+1;
        if(gap>=3)return true;
      }
      return false;
    }
    locate(frame){
      if(!frame)return [null,null];
      let delta=0;
      for(let y=0;y<H;y+=5)for(const x of [2,W-3]){
        const k=4*(y*W+x);
        delta+=frame[k+1]-this.bg[k+1];
      }
      delta=clamp(delta/48,-24,24);
      const points=this.palms.map(p=>p.find(frame,this.bg,delta,!this.active));
      return this.separated(points)?points:[null,null];
    }
    process(frame,now){
      if(this.bg)this.accept(this.locate(frame),now);
    }
    accept(points,now){
      const gap=now-this.lastTick,dt=min(.12,gap/1000);
      this.lastTick=now;
      this.points=points;
      if(!this.active){this.align(now,gap);return;}
      for(let i=0;i<2;i++){
        const p=this.points[i],home=this.palms[i].home,d=this.offsets[i];
        if(!p)continue;
        d.x=follow(d.x,p.x-home.x,20,dt);
        d.y=follow(d.y,p.y-home.y,20,dt);
      }
      this.grips(now);
      if(!this.usable){
        this.release();
        return;
      }
      this.seen=now;
      const [left,right]=this.offsets;
      this.liftL=dead(-left.y/23,.10);
      this.liftR=dead(-right.y/23,.10);
      // Moderate tilt steers as before. With a steep bank, use the lateral
      // midpoint alone to place the ship precisely inside a narrow slot.
      const diff=right.y-left.y;
      const knife=Math.abs(diff)>(Math.abs(this.roll)===1?27:35);
      const tilt=dead(diff/26,.12);
      const slide=dead((left.x+right.x)/34,.11);
      this.roll=knife?Math.sign(diff):tilt*.66;
      this.aim.x=clamp(slide+(knife?0:tilt*(1-smooth(21,35,abs(diff)))),-1,1);
      this.aim.y=dead(-(right.y+left.y)/46,.10);
      this.spread=(right.x-left.x)/this.homeSpan;
      this.launch=this.points.every(p=>p.reach!==null)&&!this.closed.some(Boolean)&&this.spread>(this.launch?.21:.30);
    }
  }

  // Gate the entire simulation, including countdown and AI, before stepping.
  // The timeout only releases the camera. It never authorizes flight.
  class HandHold {
    constructor(){this.reset();}
    reset(){
      this.held=false;
      this.waiting=false;
      this.lostAt=null;
      this.spreadAt=null;
    }
    get frozen(){return this.held||this.waiting;}
    check(hand,now){
      if(hand.active&&hand.delayedAt!=null){
        this.waiting=true;
        this.spreadAt=null;
        return now-hand.delayedAt>=SIGNAL_TIMEOUT?'timeout':'delay';
      }
      const recovering=this.waiting;
      this.waiting=false;
      if(!hand.active||!hand.usable){
        this.held=true;
        this.lostAt??=now;
        this.spreadAt=null;
        return !hand.active||now-this.lostAt>=SIGNAL_TIMEOUT?'stop':'lost';
      }
      this.lostAt=null;
      if(!this.held)return recovering?'recovered':'fly';
      if(hand.launch)this.spreadAt??=now;
      else this.spreadAt=null;
      if(this.spreadAt!==null&&now-this.spreadAt>=450){
        this.reset();return 'resume';
      }
      return 'ready';
    }
  }

  class HandController extends HandPair {
    constructor(video,onLoss,source=()=>navigator.mediaDevices){
      super();
      this.source=source;
      this.video=video;
      this.onLoss=onLoss;
      this.canvas=document.createElement('canvas');
      this.canvas.width=W;this.canvas.height=H;
      this.ctx=this.canvas.getContext('2d',{willReadFrequently:true});
      this.ctx.setTransform(-1,0,0,1,W,0);
      this.stream=null;
      this.session=0;
      this.stalled=false;
    }
    async open(){
      this.stop();
      const key=this.session;
      const provider=this.source();
      if(!window.isSecureContext||!provider?.getUserMedia)throw Error('Camera cần HTTPS hoặc localhost và trình duyệt có hỗ trợ camera.');
      const stream=await provider.getUserMedia({
        video:{facingMode:'user',width:{ideal:640},height:{ideal:480},frameRate:{ideal:30}},audio:false
      });
      if(key!==this.session){stream.getTracks().forEach(t=>t.stop());return false;}
      this.stream=stream;
      this.frameStamp=null;
      this.frameAt=performance.now();
      const track=stream.getVideoTracks()[0];
      track.onmute=()=>{
        if(key===this.session&&this.active)this.invalidate(performance.now());
      };
      track.onended=()=>{
        if(key===this.session){this.stop();this.onLoss('Camera đã ngắt. Bạn có thể tiếp tục bằng phím.');}
      };
      this.video.srcObject=stream;
      try{await this.video.play();}
      catch(error){
        if(this.session!==key)return false;
        stream.getTracks().forEach(track=>track.stop());
        this.stream=null;this.video.srcObject=null;throw error;
      }
      return key===this.session;
    }
    sample(){
      const v=this.video;
      if(v.readyState<2||!v.videoWidth)return null;
      const w=min(v.videoWidth,v.videoHeight*W/H),h=w*H/W;
      this.ctx.drawImage(v,(v.videoWidth-w)*.5,(v.videoHeight-h)*.5,w,h,0,0,W,H);
      return this.ctx.getImageData(0,0,W,H).data;
    }
    reset(){
      if(this.videoRequest!=null)this.video.cancelVideoFrameCallback?.(this.videoRequest);
      this.videoRequest=null;this.watching=false;
      this.endWorker();
      super.reset();
      this.stalled=false;
      this.submitted=-Infinity;
      this.frameStamp=null;
      this.lastSent=null;
      this.sampleTime=-Infinity;
      this.delayedAt=null;
      this.confirmAt=-Infinity;
    }
    watchVideo(){
      this.watching=true;
      if(this.starting!==null||this.reader||this.videoRequest!=null)return;
      // Read the existing local video track directly when the browser
      // supports it. Hidden previews and slow compositing cannot queue frames.
      if(this.worker&&this.nativeFrames&&typeof MediaStreamTrackProcessor==='function'){
        try{
          const track=this.stream.getVideoTracks()[0];
          const source=new MediaStreamTrackProcessor({track,maxBufferSize:1});
          this.reader=source.readable.getReader();
          this.frameAt=performance.now();
          this.readFrames(this.reader);
          return;
        }catch{ /* Decoded-video callbacks and polling remain available. */ }
      }
      if(!this.video.requestVideoFrameCallback)return;
      const session=this.session;
      const frame=now=>{
        if(session!==this.session||!this.bg)return;
        // Sample the latest decoded image without waiting for a game redraw.
        // Keep the RAF watchdog active when no video callbacks arrive.
        this.videoRequest=this.video.requestVideoFrameCallback(frame);
        this.update(now,true);
      };
      this.videoRequest=this.video.requestVideoFrameCallback(frame);
    }
    async readFrames(reader){
      try{
        while(this.reader===reader){
          const {done,value}=await reader.read();
          if(done)break;
          if(this.reader!==reader||!this.connected()||this.starting!==null){value.close();continue;}
          const tick=performance.now();
          this.frameAt=tick;
          // Only one image is being classified. Retain at most the newest
          // unclassified frame and close its predecessor immediately.
          this.discardNext();
          this.nextFrame={frame:value,tick};
          this.dispatchNext();
        }
      }catch{ /* Switch back to decoded video if the stream cannot be read. */ }
      finally{
        if(this.reader===reader){
          this.endReader();this.nativeFrames=false;
          if(this.active)this.invalidate(performance.now());
          if(this.bg)this.watchVideo();
        }
      }
    }
    discardNext(){
      this.nextFrame?.frame.close();
      this.nextFrame=null;
    }
    dispatchNext(){
      if(!this.nextFrame||this.pending)return;
      const {frame,tick}=this.nextFrame;
      this.nextFrame=null;
      if(!this.reader||!this.worker||!this.connected()||performance.now()-tick>R.HAND_TTL){
        frame.close();return;
      }
      // Keep the acquisition time, even when the page or worker was busy.
      this.submitted=this.acquired=tick;this.stalled=false;
      this.pending={at:tick,tick};
      const home=this.active?this.palms.map(p=>p.home):null;
      try{this.worker.postMessage({frame,home},[frame]);}
      catch{
        frame.close();this.pending=null;
        this.endReader();this.nativeFrames=false;
        if(this.active)this.invalidate(performance.now());
        if(this.bg)this.watchVideo();
      }
    }
    endReader(){
      this.discardNext();
      if(!this.reader)return;
      const reader=this.reader;
      this.reader=null;
      reader.cancel().catch(()=>{}).finally(()=>reader.releaseLock());
    }
    // A deadline is not a detector verdict. Disarm every command until
    // two distinct, timely images have confirmed the pair again.
    delay(){
      if(!this.usable)return;
      this.delayedAt=this.sampleTime;
      this.confirmAt=-Infinity;
      this.points=[null,null];
      this.closed.fill(false);this.candidate.fill(null);
      for(const d of this.offsets)d.x=d.y=0;
      this.release();
      this.onSample?.();
    }
    lossPort(){
      if(!this.worker||typeof MessageChannel==='undefined')return null;
      const {port1,port2}=new MessageChannel();
      try{
        this.worker.postMessage({guard:port1},[port1]);
        return port2;
      }catch{
        port1.close();port2.close();
        return null;
      }
    }
    accept(points,now){
      // Even a late negative observation must latch a loss. A late positive
      // must never steer or re-arm, including after a blocked window RAF.
      if(points.every(p=>p&&p.reach!==null)){
        const tick=performance.now();
        if(this.usable&&tick-this.sampleTime>R.HAND_TTL)this.delay();
        if(!this.bg||tick-this.acquired>R.HAND_TTL)return;
        if(this.delayedAt!==null){
          if(tick-this.delayedAt>=SIGNAL_TIMEOUT){
            this.onSample?.(); // apply the timeout before a late recovery
            if(!this.active)return;
          }
          if(this.acquired<=this.confirmAt)return;
          if(this.acquired-this.confirmAt>R.HAND_TTL){
            this.confirmAt=this.acquired;
            return;
          }
        }
      }
      this.delayedAt=null;
      super.accept(points,now);
      if(!this.active)return;
      // Use acquisition time, never the last UI heartbeat.
      this.sampleTime=this.usable?this.acquired:-Infinity;
      this.onSample?.();
    }
    endWorker(){
      this.endReader();
      this.worker?.terminate();
      this.worker=null;
      this.starting=null;
      this.pending=null;
    }
    takeBackground(){
      const frame=this.sample();
      if(!frame)return false;
      this.background(frame);
      if(url&&typeof Worker!=='undefined'&&url.protocol!=='file:'){
        try{
          const worker=this.worker=new Worker(new URL('hand-worker.js'+url.search,url));
          this.starting=performance.now();
          this.nativeFrames=typeof VideoFrame!=='undefined'&&typeof OffscreenCanvas!=='undefined';
          worker.onmessage=({data})=>{
            if(this.worker!==worker)return;
            if(data.ready){
              this.nativeFrames=this.nativeFrames&&data.native;
              this.starting=null;
              if(this.watching)this.watchVideo();
              return;
            }
            if(!this.pending)return;
            const {at}=this.pending;
            this.pending=null;
            if(this.stalled||!this.connected()){
              this.invalidate(at);return;
            }
            // Retain only calibration parameters for the synchronous fallback.
            if(data.colors)for(let i=0;i<2;i++)this.palms[i].color=data.colors[i];
            for(let i=0;i<2;i++)if(data.points[i])this.palms[i].prev=data.points[i];
            this.accept(data.points,at);
            if(this.worker===worker)this.dispatchNext();
          };
          worker.onmessageerror=worker.onerror=()=>{
            if(this.worker===worker){this.endWorker();this.invalidate(performance.now());}
          };
          worker.postMessage({background:frame},[frame.buffer]);
        }catch{this.endWorker();}
      }
      return true;
    }
    connected(){
      const v=this.video,t=this.stream?.getVideoTracks()[0];
      return !!t&&t.readyState==='live'&&!t.muted&&t.enabled&&!v.paused&&!v.ended;
    }
    live(){return this.connected()&&this.video.readyState>=2;}
    invalidate(now,stalled=true){
      if(stalled)this.discardNext();
      this.stalled=stalled;
      this.accept([null,null],now);
    }
    update(now,decoded=false){
      if(!this.bg)return;
      const v=this.video,tick=performance.now();
      // Worker import time is not frame age. A delayed startup can use the
      // local fallback but does not extend the deadline for live input.
      if(this.starting!==null){
        if(tick-this.starting<3500)return;
        this.endWorker();
      }
      const pendingAge=this.pending?tick-this.pending.tick:0;
      if(!this.connected()){
        if(!this.stalled)this.invalidate(now);
        return;
      }
      if(this.usable&&tick-this.sampleTime>R.HAND_TTL)this.delay();
      // Don't discard a delayed negative verdict while a live race waits.
      if(pendingAge>SIGNAL_TIMEOUT)this.endWorker();
      // A native track supplies its own frame clock. Querying playback
      // quality on every display tick also synchronizes with the decoder.
      if(!this.bg||this.reader||this.pending||v.readyState<2)return;
      const stamp=v.getVideoPlaybackQuality?.().totalVideoFrames||v.currentTime;
      if(stamp===this.lastSent)return;
      if(stamp!==this.frameStamp){this.frameStamp=stamp;this.frameAt=tick;}
      if(tick-this.frameAt>R.HAND_TTL)return;
      // A 30 Hz track can cross the former 30 ms throttle by one display
      // tick. Never discard a newly decoded frame solely for arriving early.
      if(!decoded&&now-this.submitted<30)return;
      this.lastSent=stamp;this.submitted=now;this.stalled=false;this.acquired=tick;
      if(!this.worker){this.process(this.sample(),now);return;}
      // There can be only one frame in flight. The next update takes the
      // latest available image, never a queued backlog of past steering.
      const home=this.active?this.palms.map(p=>p.home):null;
      this.pending={at:now,tick};
      if(this.nativeFrames){
        let frame;
        try{
          frame=new VideoFrame(v);
          this.worker.postMessage({frame,home},[frame]);
          return;
        }catch{frame?.close();this.nativeFrames=false;}
      }
      const pixels=this.sample();
      if(!pixels){this.pending=null;this.invalidate(now);return;}
      try{this.worker.postMessage({pixels,home},[pixels.buffer]);}
      catch{this.endWorker();this.invalidate(now);}
    }
    stop(){
      this.session++;
      this.stalled=false;
      this.reset();
      if(this.stream)for(const track of this.stream.getTracks()){track.onended=track.onmute=null;track.stop();}
      this.stream=null;
      this.video.srcObject=null;
      this.ctx.clearRect(0,0,W,H);
    }
  }
  Object.assign(R,{HandPair,HandController,HandHold});
})(Rush);
