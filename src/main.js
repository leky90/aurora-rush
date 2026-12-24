'use strict';
(function(R) {
  const $=id=>document.getElementById(id);
  const {clamp,formatTime,stages,LENGTH}=R;
  const body=document.body, panel=$('panel');
  const synth=new R.Synth(),display=new R.Display($('holoLeft'),$('holoRight'));
  const hold=new R.HandHold();
  let requiresHands=false,cameraFromPause=false;
  const initialView=new URLSearchParams(location.search).get('view');
  let cockpit=initialView!=='chase';
  const race=new R.Race(event);
  const simulation=new R.FlightClock(race),stats=new R.FrameStats();
  // A separate presentation pose lets the pilot check gestures before the
  // countdown without moving the race clock, charge, rivals or checkpoint state.
  const previewShip=new R.Race();
  const hand=new R.HandController($('cameraFeed'),cameraEnded);
  const coach=new R.Coach(race,show,start,home,disconnect);
  const keys=new Set();
  const touchInput=matchMedia('(pointer:coarse)');
  let brakeTouch=0;
  const cells=Array.from({length:24},()=>$('cells').appendChild(document.createElement('i')));
  const motorHUD=['Left','Right'].map(side=>({
    panel:$('compare'+side),power:$('power'+side),bar:$('bar'+side),
    heat:$('heat'+side),temp:$('temp'+side)
  }));
  function showMotor(index,pose){
    const hud=motorHUD[index],power=index?pose.powerR:pose.powerL,heat=index?pose.heatR:pose.heatL;
    const force=hold.frozen?null:Math.round(100*power),temp=Math.floor(heat*100);
    if(force!==hud.force){
      hud.force=force;
      hud.power.textContent=force===null?'—':force+'%';
      hud.bar.style.transform='scaleX('+(force/100)+')';
      hud.panel.classList.toggle('cut',force!==null&&power<.55);
    }
    if(temp!==hud.degrees||pose.cooling!==hud.cooling){
      hud.degrees=temp;hud.cooling=pose.cooling;
      hud.heat.textContent=temp+'%';
      hud.temp.style.transform='scaleX('+(temp/100)+')';
      hud.panel.classList.toggle('warm',temp>=72);
      hud.panel.classList.toggle('hot',pose.cooling||temp>=92);
    }
  }
  let lastRender=0,spreadSince=null,openingCamera=false,cameraFromTraining=false;
  let renderer,mode='home',page='',camStep=0,drag=null,boostPointer=null,rollPointer=null;
  let clock=0,bannerTime=0,count=0,lastCount=0,previous=0,lastPaint=-100,previousStage=-1;
  let lastHUD=-100,waitingForStart=false,calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const setText=(id,value)=>{const e=$(id);if(e.textContent!==String(value))e.textContent=value;};
  function inform(message,seconds=1.4){
    setText('announcer',message);bannerTime=clock+seconds;
  }
  function event(name,side){
    synth.event(name,side);
    if(name==='overheat')inform('Quá nhiệt · Đang làm mát',1.45);
    if(name==='cooled')inform('Động cơ đã nguội',.75);
    if(race.training)return;
    if(name==='gate')inform(race.streak>1?'Chuỗi ×'+race.streak+'  ·  Nạp năng lượng':'Nạp năng lượng',.78);
    if(name==='zone')inform(stages[race.stage],1.55);
    if(name==='thread')inform('Lách khe chuẩn  ·  '+side+' / '+R.slots.length,.96);
    if(name==='apex')inform('Phanh đúng cua  ·  Nạp năng lượng',.76);
    if(name==='hit')inform('Va chạm',.66);
    if(name==='go')inform('Xuất phát!',.54);
  }
  function clearControls(){
    keys.clear();drag=null;boostPointer=null;rollPointer=null;brakeTouch=0;
  }
  function change(next){
    renderer?.stopFlight?.();
    if(mode!=='count'||next!=='race')clearControls();
    mode=next;body.dataset.mode=mode;
    body.classList.toggle('training',race.training);
    resetHold();
    if(next==='home'||next==='finish')requiresHands=false;
    if(next==='home')coach.review=null;
    $('announcer').classList.remove('error');
    $('segmentActions').hidden=$('paceBar').hidden=$('pauseChoose').hidden=!race.training;
    $('touchBrakes').hidden=race.course.kind!=='brake';
    setText('restartBtn',race.training?'Tập lại':'Đua lại');
    setText('count','');inform('',0);
    previous=0;lastHUD=lastText=-100;renderer?.budget.reset();renderer?.resetTiming?.();
    waitingForStart=next==='count';
    if(waitingForStart){simulation.reset(race);stats.reset();}
    if(next==='home')previousDrawNeeded=true;
    synth.update(race,mode);
  }
  function close(){
    if(page==='camera'&&!hand.active)disconnect();
    if(page==='camera'&&cameraFromPause){
      cameraFromPause=false;
      setText('pauseMessage',hand.active?'Đã nhận đủ hai tay. Chọn tiếp tục khi sẵn sàng.':'Camera đã tắt. Chọn cách tiếp tục.');
      show('pause','Tạm dừng');
      return;
    }
    if(page==='camera'&&cameraFromTraining){
      cameraFromTraining=false;
      show('training','Luyện tập');
      return;
    }
    page='';panel.close();
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur();
    previous=0;
    if(renderer?.completedStats)renderer.previous=0;
    clearControls();
  }
  function show(next,title){
    if(renderer?.flight){
      renderer.stopFlight();
      simulation.reset(race);
    }
    spreadSince=null;clearControls();page=next;setText('panelTitle',title);
    for(const section of panel.querySelectorAll('[data-page]'))section.hidden=section.dataset.page!==next;
    $('closeBtn').hidden=next==='finish'||next==='summary';
    $('trainHands').hidden=next!=='training';
    $('pauseCam').hidden=!hand.stream;
    if(!panel.open)panel.showModal();
    panel.scrollTop=0;
    $('graphicsRow').hidden=next!=='help'&&next!=='pause';
    const target=({pause:'resumeBtn',help:'gotIt',finish:'retry',camera:'closeBtn',training:'segmentList',summary:'repeatSegment'})[next];
    $(target).focus({preventScroll:true});
    if(mode==='race'||mode==='count')synth.update(race,'pause');
  }
  function start(course=R.raceCourse,pace){
    synth.unlock();
    if(panel.open)close();
    requiresHands=hand.active;
    race.reset(course,pace);
    previousStage=-1;
    change('count');
    count=race.training?2:3;
    lastCount=count;
    previousDrawNeeded=true;
  }
  function home(){
    disconnect();close();race.reset();previewShip.reset();change('home');
  }
  function pause(message=''){
    if(!['race','count'].includes(mode)||panel.open)return;
    const progress=race.training?race.course.title+' · '+race.course.name+' · '+race.pace+' km/h':
      'Đã bay '+(race.z/1000).toFixed(2).replace('.',',')+' km · '+stages[race.stage];
    const timing=(renderer.completedStats||stats).summary(renderer);
    $('frameStats').hidden=!timing;
    setText('frameStats',timing);
    setText('pauseMessage',message||progress);
    show('pause','Tạm dừng');
  }
  function finish(){
    if(race.training){
      previousDrawNeeded=true;
      change('summary');
      const success=coach.summary(!!hand.stream);
      synth.event(success?'zone':'miss');
      return;
    }
    disconnect();
    previousDrawNeeded=true;
    change('finish');
    let best=0,recorded=false;
    const recordKey='aurora-rush.best.slalom.'+LENGTH+'.'+R.START_TUNNEL;
    try{
      best=Number(localStorage.getItem(recordKey))||0;
      if(!best||best>race.time){
        localStorage.setItem(recordKey,String(race.time));
        best=race.time;recorded=true;
      }
    }catch{} // Storage may be disabled in private browsing.
    setText('record',recorded?'Kỷ lục cá nhân mới!':'Hoàn thành đường đua 18,6 km');
    setText('finalTime',formatTime(race.time));setText('best',best?formatTime(best):'Không lưu');
    setText('finalGates',race.hits+' / '+R.gates.length);setText('hits',race.crashes);
    setText('finalThreads',race.threads+' / '+R.slots.length);
    setText('finalTurns',race.goodTurns+' / '+R.hairpins.length);
    setText('peak',Math.round(race.peak)+' km/h');
    show('finish',race.rank===1?'Về nhất!':'Về đích hạng '+race.rank+' / 4');
  }
  function cameraEnded(message){
    if(requiresHands&&mode==='summary'){
      coach.loop=false;$('loopAfter').checked=false;
    }
    openingCamera=false;resetHold();refreshCamera();
    $('pauseCam').hidden=true;
    if(page==='camera'){showCameraFailure(message);return;}
    if(mode==='home')inform(message,3);else pause(message);
  }
  function showCameraFailure(message){
    $('camError').hidden=false;setText('camError',message);
    $('preview').hidden=true;$('alignmentStatus').hidden=true;$('gestureGuide').hidden=true;
    setText('camGuide','Chưa thể dùng camera');
    setText('sampleBtn','Thử lại');$('sampleBtn').disabled=false;camStep=-1;
  }
  const dock=$('camDock'),cornerVideo=$('cornerVideo');
  let previewStream=null,lastMarkers=null;
  function hidePicture(hidden){
    $('camView').hidden=hidden;
    $('camShow').hidden=!hidden;
  }
  function movePicture(){
    const right=dock.classList.toggle('right');
    const label='Chuyển camera sang '+(right?'trái':'phải');
    $('camSide').title=label;$('camSide').setAttribute('aria-label',label);
  }
  function refreshCamera(){
    const stream=hand.stream;
    const on=!!stream;
    const toggle=$('camSwitch');
    const label=openingCamera?'Hủy bật camera':on?'Tắt camera':'Bật camera';
    if(toggle.getAttribute('aria-label')!==label){
      toggle.setAttribute('aria-label',label);toggle.title=label+' (C)';
      toggle.setAttribute('aria-pressed',String(on));
      toggle.classList.toggle('pending',openingCamera);
      toggle.querySelector('use').setAttribute('href',on?'#camera':'#camOff');
    }
    $('pauseCam').hidden=$('summaryCam').hidden=!on;
    if(page==='pause'){
      const needPilot=requiresHands&&!hand.active;
      $('reconnectHands').hidden=!needPilot;
      $('closeBtn').hidden=needPilot;
      setText('resumeLabel',needPilot?'Tiếp tục bằng phím / chạm':'Tiếp tục');
    }
    if(page==='training')setText('trainHandsText',hand.active?'Tắt camera':'Lái bằng hai tay');
    dock.hidden=!on||panel.open;
    if(previewStream!==stream){
      previewStream=stream;lastMarkers=null;
      if(stream)hidePicture(false);
    }
    // Calibration and a hidden preview need only the original camera feed.
    const visible=dock.hidden||$('camView').hidden?null:stream;
    if(cornerVideo.srcObject!==visible)cornerVideo.srcObject=visible;
    if(!visible||lastMarkers===hand.points)return;
    lastMarkers=hand.points;
    const [left,right]=hand.points;
    setText('pairCount',hand.delayedAt!==null?'Chờ hình':hand.active?Number(!!left)+Number(!!right)+'/2':'Chỉ xem · H để lái');
    $('pairCount').classList.toggle('warn',hand.active&&!hand.tracking);
    $('pairMarkers').toggleAttribute('hidden',!hand.active);
    if(!hand.active)return;
    for(const [id,p] of [['palmLeft',left],['palmRight',right]]){
      const marker=$(id);
      marker.toggleAttribute('hidden',!p);
      marker.classList.toggle('closed',hand.closed[id==='palmLeft'?0:1]);
      if(p){marker.setAttribute('cx',p.x);marker.setAttribute('cy',p.y);}
    }
    const line=$('palmLine');
    line.toggleAttribute('hidden',!hand.tracking);
    if(hand.tracking){
      line.setAttribute('x1',left.x);line.setAttribute('y1',left.y);
      line.setAttribute('x2',right.x);line.setAttribute('y2',right.y);
      line.setAttribute('stroke',hand.thrust?'#ffda4e':'#6ef7ff');
    }
  }
  function resetHold(){
    hold.reset();
    $('handHold').hidden=true;
    body.classList.remove('holding','waiting-image');
  }
  function disconnect(){
    if(requiresHands&&mode==='summary'){
      coach.loop=false;
      $('loopAfter').checked=false;
    }
    resetHold();
    openingCamera=false;
    hand.stop();refreshCamera();
  }
  async function connect(){
    if(hand.stream)return true;
    if(openingCamera)return false;
    openingCamera=true;
    const key=hand.session+1;
    try{
      const ready=await hand.open();
      return ready&&key===hand.session;
    }catch(e){
      if(hand.session!==key)return false;
      const message=e.name==='NotAllowedError'?'Camera chưa được cấp quyền. Hãy kiểm tra quyền của trang hoặc chơi bằng phím.':
        e.name==='NotFoundError'?'Không tìm thấy camera trên thiết bị.':'Kiểm tra camera và mở game qua HTTPS hoặc localhost.';
      disconnect();
      if(page==='camera')showCameraFailure(message);else inform(message,3);
      return false;
    }finally{
      if(hand.session===key)openingCamera=false;
    }
  }
  function stopCamera(){
    disconnect();
    if(requiresHands&&(mode==='race'||mode==='count')&&!panel.open){
      pause('Đã tắt camera. Hiệu chỉnh lại hai tay hoặc chọn chơi bằng phím và cảm ứng.');
    }else inform('Đã tắt camera');
  }
  async function toggleCamera(){
    if(hand.stream||openingCamera){stopCamera();return;}
    if(await connect()&&mode==='home')inform('Chọn “Lái bằng hai tay” để hiệu chỉnh',2.6);
    refreshCamera();
  }
  async function camera(){
    if(hand.active){stopCamera();return;}
    if(openingCamera)return;
    if(page!=='camera'){
      cameraFromTraining=page==='training';
      cameraFromPause=page==='pause';
    }
    show('camera','Lái bằng hai tay');
    $('preview').hidden=false;$('camError').hidden=true;$('sampleTargets').hidden=true;
    $('alignmentStatus').hidden=true;$('gestureGuide').hidden=false;
    setText('sampleBtn','Lấy mẫu nền');$('sampleBtn').disabled=true;
    setText('camGuide','Cho phép camera để bắt đầu hiệu chỉnh.');
    camStep=0;
    if(await connect()&&page==='camera')prepareBackground();
  }
  function prepareBackground(){
    camStep=0;
    hand.reset();
    $('sampleTargets').hidden=$('alignmentStatus').hidden=true;
    setText('camGuide','Bước 1 / 2 · Giữ camera cố định, đưa cả hai tay ra ngoài khung rồi lấy mẫu nền.');
    setText('sampleBtn','Lấy mẫu nền');
    $('sampleBtn').disabled=false;
    $('sampleBtn').focus({preventScroll:true});
  }
  function sample(){
    if(camStep===-1){camera();return;}
    $('camError').hidden=true;
    if(camStep===1){prepareBackground();return;}
    if(!hand.takeBackground()){
      $('camError').hidden=false;setText('camError','Camera chưa sẵn sàng. Thử lại sau vài giây.');
      return;
    }
    // The next action may come entirely from the camera.
    synth.unlock();
    hand.watchVideo();
    camStep=1;
    $('sampleTargets').hidden=$('alignmentStatus').hidden=false;
    setText('camGuide','Bước 2 / 2 · Xòe các ngón hướng lên, đặt hai lòng bàn tay vào hai vòng tròn và giữ yên khoảng 1 giây.');
    setText('sampleBtn','Lấy lại mẫu nền');
    $('sampleBtn').blur();
  }
  function alignHands(now){
    hand.update(now);
    if(hand.starting!==null){
      setText('alignmentStatus','Đang chuẩn bị nhận diện hai tay…');
      return;
    }
    const [left,right]=hand.points;
    $('targetLeft').classList.toggle('locked',!!left);
    $('targetRight').classList.toggle('locked',!!right);
    $('alignment').firstElementChild.style.transform='scaleX('+hand.progress+')';
    setText('alignmentStatus',hand.openRequired?'Xòe rõ các ngón tay, giữ cổ tay thẳng':left&&right?'Giữ yên cả hai tay…':left?'Đưa tay phải vào vòng':right?'Đưa tay trái vào vòng':'Chờ hai lòng bàn tay');
    if(hand.active){
      if(mode==='race'||mode==='count')requiresHands=true;
      close();
      synth.event('button');
      inform(mode==='home'?'Dang hai tay để xuất phát':'Đã nhận cả hai tay',2.2);
    }
  }
  function gestureStart(now){
    if(mode!=='home'||!hand.usable||!hand.launch){spreadSince=null;return;}
    if(spreadSince===null)spreadSince=now;
    if(now-spreadSince>=450){spreadSince=null;start();}
  }
  function toggleSound(){
    if(!synth.enabled)synth.unlock();
    synth.setEnabled(!synth.enabled);
    const label=synth.enabled?'Tắt âm thanh':'Bật âm thanh';
    $('soundBtn').setAttribute('aria-label',label);$('soundBtn').title=label+' (M)';
    $('soundBtn').querySelector('use').setAttribute('href',synth.enabled?'#sound':'#quiet');
    if(synth.enabled)synth.event('button');
  }
  async function fullscreen(){
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    }catch{inform('Trình duyệt chưa cho phép toàn màn hình',2);}
  }
  function dismiss(){
    if(page==='finish'||(page==='pause'&&requiresHands&&!hand.active))return;
    if(page==='summary'){coach.menu();return;}
    if(page==='training'&&mode==='summary'){coach.summary(!!hand.stream);return;}
    close();
  }
  panel.addEventListener('cancel',e=>{e.preventDefault();dismiss();});
  $('closeBtn').onclick=$('gotIt').onclick=$('cancelCam').onclick=dismiss;
  $('reconnectHands').onclick=camera;
  $('resumeBtn').onclick=()=>{
    requiresHands=hand.active;
    resetHold();
    close();
  };
  $('startBtn').onclick=$('retry').onclick=()=>start();
  $('restartBtn').onclick=()=>race.training?coach.repeat():start();
  $('menuBtn').onclick=$('home').onclick=home;
  $('pauseCam').onclick=()=>{
    disconnect();$('pauseCam').hidden=true;
    setText('pauseMessage','Đã tắt camera. Dùng bàn phím hoặc kéo để tiếp tục lái.');
  };
  function setView(pov){
    cockpit=pov;
    body.classList.toggle('cockpit',pov);
    $('viewBtn').setAttribute('aria-pressed',String(pov));
    $('viewBtn').title=(pov?'Góc bám sau':'Góc buồng lái')+' (V)';
    setText('viewLabel',pov?'Góc bám sau':'Buồng lái');
    $('sight').toggleAttribute('hidden',!pov);
    previousDrawNeeded=true;
  }
  $('viewBtn').onclick=()=>setView(!cockpit);
  $('camSwitch').onclick=toggleCamera;
  $('camHide').onclick=()=>hidePicture(true);
  $('camShow').onclick=()=>hidePicture(false);
  $('camSide').onclick=movePicture;
  $('sampleBtn').onclick=sample;$('handBtn').onclick=$('trainHands').onclick=camera;
  $('soundBtn').onclick=toggleSound;$('pauseBtn').onclick=()=>pause();
  $('helpBtn').onclick=()=>show('help','Cách chơi');
  $('graphics').onchange=()=>{
    renderer.budget.select($('graphics').value);
    try{localStorage.setItem('aurora.graphics',renderer.budget.mode);}catch{}
    previousDrawNeeded=true;
  };
  $('music').onchange=e=>synth.music=e.target.checked;
  $('calm').checked=calm;$('calm').onchange=e=>calm=e.target.checked;
  $('fullBtn').hidden=!document.fullscreenEnabled;
  $('fullBtn').onclick=fullscreen;
  document.addEventListener('fullscreenchange',()=>{
    const open=!!document.fullscreenElement;
    $('fullBtn').querySelector('use').setAttribute('href',open?'#shrink':'#expand');
    const label=open?'Thoát toàn màn hình':'Toàn màn hình';
    $('fullBtn').setAttribute('aria-label',label);$('fullBtn').title=label+' (F)';
  });
  window.addEventListener('keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    if(race.training&&(!panel.open||page==='pause'||page==='summary')){
      if(e.code==='KeyR'||e.code==='KeyN'){
        e.preventDefault();
        if(!e.repeat)e.code==='KeyR'?coach.repeat():coach.next();
        return;
      }
      if(e.code==='KeyT'&&!e.repeat){coach.menu();return;}
      if(!panel.open){
        const delta=['Equal','NumpadAdd'].includes(e.code)?100:['Minus','NumpadSubtract'].includes(e.code)?-100:0;
        if(delta){e.preventDefault();coach.adjust(delta);return;}
      }
    }
    if((page==='training'||(page==='pause'&&requiresHands&&!hand.active))&&e.code==='KeyH'&&!e.repeat)camera();
    if(panel.open)return;
    if((e.code==='Enter'||(e.code==='Space'&&mode==='home'))&&e.target instanceof HTMLButtonElement)return;
    if(['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Space','Enter','Escape'].includes(e.code))e.preventDefault();
    if(e.repeat)return;
    keys.add(e.code);
    if(e.code==='Enter'&&mode==='home')start();
    if(e.code==='KeyT'&&mode==='home')coach.menu();
    if(e.code==='KeyV')setView(!cockpit);
    if(e.code==='KeyM')toggleSound();
    if(e.code==='KeyF'&&!$('fullBtn').hidden)fullscreen();
    if(e.code==='KeyC')toggleCamera();
    if(e.code==='KeyH')camera();
    if(e.code==='Escape'||e.code==='KeyP')pause();
    forwardKeys();
  });
  function sendFlight(input){
    return renderer.drive?.(race,input,clock,calm,cockpit,receiveFlight,
      requiresHands?hand:null,handLost);
  }
  function forwardKeys(){
    if(renderer?.flight&&!panel.open&&!hold.frozen&&!document.hidden)
      sendFlight(controls());
  }
  window.addEventListener('keyup',e=>{keys.delete(e.code);forwardKeys();});
  window.addEventListener('blur',()=>{clearControls();if(!document.hidden)pause();});
  function privacyStop(){
    if(page==='camera')close();
    const wasOn=!!hand.stream;
    disconnect();clearControls();$('pauseCam').hidden=true;
    pause(wasOn?'Camera đã tắt khi bạn rời thẻ. Chọn cách tiếp tục.':'');
    synth.update(race,'pause');
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)privacyStop();previous=0;});
  window.addEventListener('pagehide',privacyStop);
  $('touchField').onpointerdown=e=>{
    if(drag||e.button!==0)return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,x0:race.x/31,y0:(race.y-10)/8,aim:{x:race.x/31,y:(race.y-10)/8}};
  };
  $('touchField').onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    drag.aim={x:clamp(drag.x0+(e.clientX-drag.x)/Math.min(innerWidth*.33,210),-1,1),
              y:clamp(drag.y0+(drag.y-e.clientY)/Math.min(innerHeight*.23,155),-1,1)};
  };
  $('touchField').onlostpointercapture=e=>{if(e.pointerId===drag?.id)drag=null;};
  $('touchBoost').onpointerdown=e=>{e.currentTarget.setPointerCapture(e.pointerId);boostPointer=e.pointerId;};
  $('touchBoost').onlostpointercapture=()=>boostPointer=null;
  $('touchRoll').onpointerdown=e=>{e.currentTarget.setPointerCapture(e.pointerId);rollPointer=e.pointerId;};
  $('touchRoll').onlostpointercapture=()=>rollPointer=null;
  for(const [id,side] of [['brakeLeft',-1],['brakeRight',1]]){
    $(id).onpointerdown=e=>{e.currentTarget.setPointerCapture(e.pointerId);brakeTouch=side;};
    $(id).onlostpointercapture=()=>{if(brakeTouch===side)brakeTouch=0;};
  }
  function controls(){
    const down=(a,b)=>+(keys.has(a)||keys.has(b));
    const dx=down('KeyD','ArrowRight')-down('KeyA','ArrowLeft');
    const dy=down('KeyW','ArrowUp')-down('KeyS','ArrowDown');
    const aim=dx||dy?null:drag?.aim||(hand.tracking?hand.aim:null);
    const thrust=keys.has('Space')||boostPointer!==null||hand.thrust;
    const brake=Number(keys.has('KeyE'))-Number(keys.has('KeyQ'))||brakeTouch||hand.brake;
    const roll=keys.has('ShiftLeft')||keys.has('ShiftRight')||rollPointer!==null
      ?race.edge||dx||brake||1:hand.roll;
    const pose=race.training?R.poseSnapshot(hand):null;
    const palms=hand.usable&&rollPointer===null&&!keys.has('ShiftLeft')&&!keys.has('ShiftRight')&&!dy;
    return {dx,dy,aim,thrust,brake,roll,pose,liftL:palms?hand.liftL:undefined,liftR:palms?hand.liftR:undefined};
  }
  function rehearse(dt){
    const input=controls(),{brake,roll,aim,dx}=input;
    const s=previewShip;
    s.edge=Math.abs(roll)>=.97?Math.sign(roll):0;
    s.updateEngines(dt,input,true);
    const target=s.edge?-s.edge*Math.PI/2:clamp(-roll*1.26-.36*brake-.42*(aim?.x??dx),-1.35,1.35);
    s.bank=R.follow(s.bank,target,10,dt);
    const angle=Math.round(Math.abs(s.bank)*180/Math.PI);
    const action=brake?(brake<0?'Phanh trái':'Phanh phải'):s.boosting?'Tăng tốc':s.edge?'Dựng cánh':'';
    const active=!!action||angle>5;
    $('practice').hidden=!active;
    if(active){
      setText('practice',(action?action+'  ·  ':'')+angle+'°');
      $('practice').classList.toggle('braking',!!brake);
    }
  }
  function instruments(hazard){
    const {bank,brake,z,edge,boosting,surge}=race;
    const degrees=Math.round(bank*1800/Math.PI)/10;
    $('wings').setAttribute('transform','rotate('+(-degrees)+' 22 22)');
    if(cockpit)$('horizon').setAttribute('transform','rotate('+(degrees*(calm?.20:1))+')');
    setText('degrees',Math.round(Math.abs(degrees))+'°');
    const title=hold.frozen?'Tạm dừng':brake?(brake<0?'Phanh trái':'Phanh phải'):race.cooling?'Làm mát':race.locked?'Đang nạp':surge>0?'Bứt tốc':edge?'Dựng cánh':boosting?'Tăng tốc':'';
    setText('maneuver',title);
    $('attitude').classList.toggle('tilted',Math.abs(degrees)>70);
    $('attitude').classList.toggle('braking',!hold.frozen&&!!brake);
    const turn=race.course.hairpins[race.turnIndex];
    const slot=hazard?.slot&&(race.training||hazard.z-z<=535);
    const cue=$('cue');
    if(race.training){
      const playing=mode==='race'&&!panel.open&&!hold.frozen;
      const guide=coach.guidance(hand,touchInput.matches,mode==='count'?count:0,playing,synth);
      const feedback=coach.latestFeedback();
      if(feedback&&playing){
        $('announcer').classList.toggle('error',!feedback.ok);
        inform(feedback.text,feedback.ok?.74:1.45);
      }
      cue.hidden=mode!=='race'&&mode!=='count';
      cue.classList.toggle('slot',!!slot);
      cue.classList.toggle('ready',guide.ready);
      setText('cueText',guide.text);
      setText('cueDistance',Math.ceil(guide.distance)+' m');
      return slot;
    }
    cue.hidden=mode!=='race'||(!slot&&(!turn||turn.z-z>320));
    if(!cue.hidden){
      const target=slot?hazard:turn,remaining=Math.ceil(target.z-z);
      const touch=touchInput.matches;
      const key=slot?'Shift':turn.side<0?'Q':'E';
      const text=slot?'Khe dọc 90°':(turn.side<0?'↰  Cua trái':'Cua phải  ↱');
      const aligned=slot&&R.clearance(hazard,race.x,race.y,bank)==='thread';
      cue.classList.toggle('slot',!!slot);
      cue.classList.toggle('ready',slot?aligned:turn.side===brake&&remaining<=165);
      setText('cueText',text+(hand.tracking||touch?'':'  ·  '+key));
      setText('cueDistance',remaining+' m');
    }
    return slot;
  }
  let lastText=-100,litCells=-1,lean=false;
  function updateHUD(now){
    refreshCamera();
    const demo=mode==='home';
    const {stage,rank,hits,z,y,x,charge}=race;
    const pose=demo?previewShip:race;
    const boosting=!hold.frozen&&pose.boosting;
    if(stage!==previousStage){
      setText('zone',stages[stage]);previousStage=stage;
      $('biome').setAttribute('href',['#mountain','#forest','#tunnel','#flag'][stage]);
    }
    const {start,end,gates,obstacles}=race.course;
    const progress=(z-start)/(end-start);
    $('travel').style.transform='scaleX('+progress+')';
    $('marker').style.transform='translateX('+(100*progress)+'%)';
    if(now-lastText>=31||!previous||mode!=='race'){
      lastText=now;
      setText('distance',race.training?Math.ceil(end-z)+' m':((end-z)/1000).toFixed(1).replace('.',',')+' km');
      setText('rank',rank);setText('gates',hits+' / '+gates.length);setText('timer',formatTime(race.time));
      setText('speed',demo||mode==='count'?0:Math.round(race.speed));
      setText('charge',Math.round(charge)+'%');
    }
    setText('powerLabel',boosting?'Tăng tốc':'Năng lượng');
    body.classList.toggle('cooling',pose.cooling);
    showMotor(0,pose);showMotor(1,pose);
    body.classList.toggle('burning',boosting);
    const lit=Math.round(charge*.24);
    if(lit!==litCells){
      cells.forEach((cell,i)=>cell.classList.toggle('full',i<lit));
      litCells=lit;
    }
    if(clock>=bannerTime)setText('announcer','');
    const g=gates[race.next];
    setText('altitude','Cao '+Math.round(y)+' m');
    setText('gateRange',race.training?formatTime(race.time):(g?'Vòng ':'Đích ')+Math.ceil((g?.z??end)-z)+' m');
    // The local corridor is independent of perspective around blind turns.
    const hazard=obstacles[race.obstacle];
    const slot=instruments(hazard);
    const opening=$('opening'),pillar=$('pillar');
    $('telemetry').classList.toggle('slot',!!slot);
    const percent=value=>(50+value*100/64)+'%';
    $('craft').style.transform='translateX('+percent(x)+')';
    opening.hidden=!g&&!slot;
    if(slot){
      opening.style.width=(hazard.halfGap*200/64)+'%';
      opening.style.left=percent(hazard.x);
    }else if(g){
      const chord=Math.sqrt(Math.max(0,g.radius*g.radius-(g.y-y)**2));
      opening.style.width=chord*200/64+'%';
      opening.style.left=percent(g.x);
    }
    pillar.hidden=!hazard||hazard.slot||hazard.z-z>420||y>hazard.top+R.hull(race.bank).halfHeight;
    if(!pillar.hidden){
      pillar.style.left=percent(hazard.x);
      pillar.style.width=(hazard.width+R.hull(race.bank).halfWidth)*200/64+'%';
    }
    for(const [i,side] of [[0,'Left'],[1,'Right']]){
      const status=hand.gesture(i);
      const {x:offsetX,y:offsetY}=hand.offsets[i];
      const grip=$('compare'+side);
      const isClosed=hand.active?status==='Nắm':boosting||pose.brake===(i?1:-1);
      grip.classList.toggle('fist',isClosed);
      grip.classList.toggle('uncertain',hand.active&&!['Xòe','Nắm'].includes(status));
      grip.classList.toggle('roll',!hold.frozen&&!!pose.edge);
      const fallback=hold.frozen?'':pose.brake===(i?1:-1)?'Phanh':boosting?'Tăng tốc':pose.edge?'90°':hand.stream?'Chỉ xem':'';
      setText('gesture'+side,hand.active?status:fallback);
      const direction=Math.round(Math.atan2(offsetY,offsetX)*4/Math.PI);
      setText('height'+side,hand.active&&hand.points[i]&&Math.hypot(offsetX,offsetY)>5?'→↘↓↙←↖↑↗'[(direction+8)%8]:'');
    }
    const missing=hand.active&&!hand.usable;
    setText('handStatus',!hand.active?'Lái bằng hai tay':'Tắt camera');
    $('handBtn').classList.toggle('tracking',hand.usable);
    $('handBtn').classList.toggle('lost',missing);
    body.classList.toggle('with-hands',hand.active);
    $('handHint').hidden=!hand.active;
    setText('handHint',hand.delayedAt!==null?'Đang chờ camera':missing?'Giữ cả hai tay trong khung':hand.launch?'Giữ rộng hai tay…':'Dang hai tay để xuất phát');
    const handLabel=hand.active?'Dừng lái hai tay và tắt camera':hand.stream?'Lái bằng hai tay':'Bật camera để lái bằng hai tay';
    if($('handBtn').getAttribute('aria-label')!==handLabel){
      $('handBtn').setAttribute('aria-label',handLabel);$('handBtn').title=handLabel+' (H)';
    }
    const pointer=$('pointer');
    pointer.hidden=slot||!g||g.z-z>380||g.z-z<25||Math.abs(g.x-x)<g.radius-.75;
    if(!pointer.hidden)pointer.className='live '+(g.x<x?'left':'right');
    const active=hand.active||pose.edge||pose.brake||boosting||Math.abs(pose.vx)+Math.abs(pose.vy)>1;
    if(!panel.open&&now-lastPaint>=(active&&!calm?(lean?30:15):(lean?48:31))){
      const u=hand.active?hand.aim.x:demo?-pose.bank/(Math.PI*.5):x/32,v=hand.active?hand.aim.y:(y-9)/10;
      display.paint(calm?0:now/1000,u,v,hand.active?hand:null,hand.active?hand.thrust:boosting,demo,pose.brake,pose.edge,lean);
      lastPaint=now;
    }
  }
  function releaseHold(){
    resetHold();previous=0;clearControls();simulation.reset(race);
    synth.event('button');
    inform('Tiếp tục',.5);
  }
  $('holdResume').onclick=()=>{
    hand.update(performance.now());
    if(hold.held&&hand.usable)releaseHold();
  };
  function freezeForHands(now){
    if(!requiresHands||(mode!=='race'&&mode!=='count'))return false;
    const wasFrozen=hold.frozen;
    const state=hold.check(hand,now);
    if(state==='fly')return false;
    previous=0;
    if(state==='recovered'){
      resetHold();clearControls();
      return true;
    }
    if(!wasFrozen||renderer?.flight){
      renderer?.stopFlight?.();
      // Countdown already shows the launch pose. While waiting there is
      // no flight snapshot to reconcile and no reason to redraw it.
      if(mode==='race'){
        simulation.reset(race);
        previousDrawNeeded=true;
      }
      freshInstruments=true;
    }
    if(state==='resume'){releaseHold();return true;}
    if(state==='stop'||state==='timeout'){
      disconnect();
      pause(state==='timeout'?'Camera trễ quá 1,6 giây. Đã tắt camera và giữ vị trí của bạn.':
        'Không nhận đủ hai tay trong 1,6 giây. Camera đã tắt, vị trí của bạn được giữ nguyên.');
      return true;
    }
    if($('handHold').hidden){
      clearControls();
      body.classList.add('holding');
      $('handHold').hidden=false;
      synth.update(race,'pause');
    }
    body.classList.toggle('waiting-image',state==='delay');
    if(state==='delay'){
      setText('holdTitle','Camera trễ hình');
      setText('holdTip',hold.held?'Chờ hình mới để xác nhận lại hai tay.':'Đã giữ vị trí. Tự tiếp tục khi thấy rõ cả hai tay.');
      $('holdResume').disabled=true;
      return true;
    }
    const ready=state==='ready';
    setText('holdTitle',ready?'Đã nhận lại hai tay':hand.missing);
    setText('holdTip',ready?'Xòe và dang hai tay để tiếp tục, hoặc nhấn nút bên dưới.':'Đã dừng. Đưa cả hai bàn tay trở lại khung camera.');
    $('holdResume').disabled=!ready;
    return true;
  }
  let freshInstruments=true;
  function handLost(){
    if(requiresHands&&hand.active&&!hold.held)hand.invalidate(performance.now(),false);
  }
  hand.onSample=()=>{
    if(!requiresHands||panel.open||document.hidden||!['race','count'].includes(mode))return;
    // Latch even a one-sample loss, without waiting for the window's next RAF.
    if(!hand.usable){
      freezeForHands(performance.now());
      return;
    }
    if(!hold.frozen&&renderer.flight)sendFlight(controls());
  };
  coach.onPace=forwardKeys;
  function receiveFlight({state,events,clock:renderTime}){
    freshInstruments=true;
    R.applyRaceState(race,state);
    // The picker may have changed while this packet was crossing threads.
    if(race.training)race.pace=coach.pace;
    clock=renderTime;
    for(const [name,side] of events)event(name,side);
  }
  function frame(now){
    if(document.hidden){previous=0;requestAnimationFrame(frame);return;}
    const raw=previous?(now-previous)/1000:0,dt=Math.min(.05,raw);previous=now;
    if(page==='camera'&&camStep===1)alignHands(now);
    if(page==='summary')coach.tick(dt);
    if(!panel.open)hand.update(now);
    const frozen=!panel.open&&freezeForHands(performance.now());
    const pose=mode==='home'?previewShip:race;
    const wasReady=renderer.terrainReady;
    const ready=renderer.prepare(pose.z,pose.course,page==='training'?coach.selection:null);
    if(!ready){
      // No simulation, countdown or audio cue can run ahead of the scene.
      previous=0;
      $('preparing').hidden=panel.open||frozen||mode==='home';
    }else if(!wasReady||waitingForStart||!$('preparing').hidden||(!sceneFailed&&!$('loading').hidden)){
      if(!sceneFailed&&(!renderer.completedStats||renderer.completed))$('loading').hidden=true;
      $('preparing').hidden=true;
      previousDrawNeeded=true;
      if(waitingForStart&&!panel.open&&!frozen){
        waitingForStart=false;setText('count',count);synth.event('count');
      }
    }
    if(ready&&!panel.open&&!frozen){
      if(!renderer.flight)clock+=dt;
      if(mode==='home')rehearse(dt);
      gestureStart(now);
      if(mode==='count'&&!panel.open){
        count-=dt;
        const digit=Math.ceil(count);
        if(digit!==lastCount&&digit>0){setText('count',digit);synth.event('count');lastCount=digit;}
        if(count<=0){change('race');event('go');}
      }else if(mode==='race'&&!panel.open){
        const input=controls();
        const independent=!race.done&&sendFlight(input);
        if(!independent){
          renderer.stopFlight?.();
          if(!race.done)simulation.advance(dt,input);
        }
        if(race.done)finish();
      }
      synth.update(race,panel.open?'pause':mode);
    }
    const drawGap=now-lastRender;
    // During a hands countdown the ship, AI and course are stationary.
    // Keep the last WebGL image. The digits, hand controls, camera and
    // watchdog stay live. A resize or POV switch still forces a new draw.
    const launchPose=mode==='count'&&requiresHands;
    const drawDue=mode==='home'?drawGap>31:
      !launchPose&&(!requiresHands||renderer.budget.drawDue(performance.now()-hand.sampleTime,drawGap));
    if(ready&&!renderer.flight&&(previousDrawNeeded||(!panel.open&&!frozen&&!hold.frozen&&drawDue))){
      // A phase change resets previous. Exclude the stationary countdown
      // from the first interval reported by the main-thread fallback.
      if(previous&&raw>0&&!previousDrawNeeded&&mode==='race'&&!frozen&&!panel.open&&!renderer.completedStats){
        stats.push(drawGap*.001);
        renderer.budget.sample(drawGap*.001,renderer.timer.ms.total);
      }
      lastRender=now;
      renderer.render(mode==='home'?previewShip:mode==='race'?simulation.view:race,clock,mode==='home',calm,cockpit);
      previousDrawNeeded=false;
    }
    if(frozen&&renderer.completedStats)renderer.previous=0;
    renderer.flush?.(mode==='race'&&!panel.open&&!frozen&&!hold.frozen,now);
    // Refresh the instruments at most once per 60 Hz tick. Input and the
    // lost-hand interlock still run on every animation callback.
    const reduce=renderer.level<=.84;
    if(reduce!==lean){
      lean=reduce;
      body.classList.toggle('economy',lean);
    }
    // Do not redraw identical instruments at the screen refresh rate during
    // a pause. The sensor, hand-loss interlock and physics remain independent.
    const interval=panel.open?80:lean||launchPose||frozen?30:15;
    if(now-lastHUD>=interval&&(!renderer.flight||freshInstruments||hand.stream)){
      updateHUD(now);lastHUD=now;freshInstruments=false;
    }
    requestAnimationFrame(frame);
  }
  let previousDrawNeeded=true,sceneFailed=false;
  function problem(message){sceneFailed=true;$('loading').hidden=false;setText('loading',message);}
  function directRenderer(canvas){
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();privacyStop();problem('Mất kết nối bộ xử lý đồ họa. Tải lại trang để chơi tiếp.');});
    return new R.Renderer(canvas);
  }
  function initRenderer(){
    const canvas=$('scene');
    const threaded=new URLSearchParams(location.search).get('render')!=='main';
    if(!threaded||!canvas.transferControlToOffscreen||typeof Worker==='undefined'||location.protocol==='file:')
      return directRenderer(canvas);
    function replace(){
      const next=canvas.cloneNode(false);
      canvas.replaceWith(next);
      previousDrawNeeded=true;
      return directRenderer(next);
    }
    try{
      return new R.RenderThread(canvas,()=>{
        const mode=renderer.budget.mode;
        try{
          simulation.reset(race);renderer=replace();renderer.budget.select(mode);
        }catch{
          privacyStop();problem('Không khởi tạo được WebGL 2. Hãy tải lại trang.');
        }
      });
    }catch{return replace();}
  }
  window.addEventListener('resize',()=>{renderer?.resize();previousDrawNeeded=true;});
  try{
    setView(cockpit);
    renderer=initRenderer();
    try{renderer.budget.select(localStorage.getItem('aurora.graphics')||'auto');}catch{}
    $('graphics').value=renderer.budget.mode;
    frame(performance.now());
    const lesson=new URLSearchParams(location.search).get('training');
    if(Object.hasOwn(R.drills,lesson)){
      coach.kind=lesson;
      coach.menu();
    }
  }catch(e){
    console.error(e);problem('Không khởi tạo được WebGL 2. Hãy bật tăng tốc đồ họa và mở lại bằng Chrome, Firefox hoặc Safari hiện đại.');
  }
})(Rush);
