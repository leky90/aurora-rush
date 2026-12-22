'use strict';
(function(R){
  const side=s=>s<0?'trái':'phải';
  const handName=i=>i===0?'tay trái':'tay phải';
  const oneDecimal=v=>Math.abs(v).toFixed(1).replace('.',',');
  const cueTime=t=>oneDecimal(Math.max(.1,t))+' s';
  function reading(hand,i){
    const pose=hand.gesture(i);
    const known=pose==='Xòe'||pose==='Nắm';
    const {x,y}=hand.offsets[i];
    const level=known?Math.sign(y)*(Math.abs(y)>=18?2:Math.abs(y)>=3?1:0):0;
    const arrow=level<0?'↑':level>0?'↓':'';
    const mark=arrow?arrow.repeat(Math.abs(level)):known&&Math.abs(x)>5?(x>0?'→':'←'):'';
    const label=pose+(mark?' '+mark:'');
    return {pose,known,level,label};
  }
  function poseSnapshot(hand){
    if(!hand.active)return null;
    return [reading(hand,0).label,reading(hand,1).label];
  }
  function expectation(kind,direction,i){
    const inside=i===(direction<0?0:1);
    if(kind==='brake'||kind==='release'){
      const pose=kind==='brake'&&inside?'Nắm':'Xòe';
      return {label:pose,pose};
    }
    const edge=kind==='slot';
    const label=inside?(edge?'Hạ thấp ↓↓':'Hạ nhẹ ↓'):(edge?'Nâng cao ↑↑':'Nâng nhẹ ↑');
    return {label,level:(inside?1:-1)*(edge?2:1)};
  }
  function compare(expected,actual,active){
    if(!actual.known)return 'unknown';
    const matched=expected.pose?expected.pose===actual.pose:expected.level===actual.level;
    return matched?'match':active?'adjust':'wait';
  }
  function tiltCorrection(pair,hands){
    if(!hands.tracking)return '';
    const backwards=pair.every(p=>p.expected.level*p.actual.level<0);
    if(backwards)return 'Nghiêng ngược bên · Đổi độ cao hai tay';
    const i=pair.findIndex(p=>p.state==='adjust');
    if(i<0)return '';
    const {expected,actual}=pair[i];
    if(Math.abs(expected.level)===1&&Math.abs(actual.level)===2&&expected.level*actual.level>0){
      return 'Bớt nghiêng · Đưa '+handName(i)+' gần mức ngang';
    }
    return (expected.level<0?'Nâng ':'Hạ ')+handName(i)+(Math.abs(expected.level)===2?' thêm':' nhẹ');
  }

  // Estimate using the actual ground speed. The action latch is stored by the
  // physics step so a speed change never moves the pilot back to "prepare".
  function trainingCue(r,hand,touch=false,countdown=0){
    const {course:c,review}=r;
    const target=review.target;
    const kind=target?c.kind:'release';
    const distance=(target?.z??c.end)-r.z;
    const v=Math.max(1,r.speed/3.6);
    const eta=distance/v;
    const lead=R.leadDistance(kind,r.speed);
    const active=kind==='release'||(countdown<=0&&(review.entered||distance<=lead));
    const wait=countdown+Math.max(0,(distance-lead)/v);
    const direction=kind==='slalom'?Math.sign(target.x):kind==='brake'?target.side:
      Math.abs(hand.roll)>.15?Math.sign(hand.roll):r.edge||1;
    const pair=[0,1].map(i=>{
      const expected=expectation(kind,direction,i),actual=reading(hand,i);
      return {expected,actual,state:compare(expected,actual,active)};
    });
    const key=k=>hand.active||touch?'':' · '+k;
    const which=side(direction);
    let text,detail,ready=false,error=false;
    let when=active?'Ngay':'Sau '+cueTime(wait);
    const isR=direction>0;
    if(kind==='release'){
      text=r.brake?'Nhả phanh':r.edge?'Trả cánh ngang':'Về đích';
      detail='Xòe tay và giữ thăng bằng';
      when='';ready=!r.brake&&!r.edge&&!r.boosting;
    }else if(kind==='brake'){
      const opposite=r.brake===-direction;
      ready=active&&r.brake===direction;
      text=(ready?'Giữ phanh ':'Phanh ')+which+key(isR?'E':'Q');
      detail='Nắm tay '+which+', xòe tay '+side(-direction);
      if(!active&&r.brake){
        detail='Phanh sớm · Nhả và chờ vạch vàng';
        error=true;
      }else if(active&&(opposite||r.boosting)){
        detail=(opposite?'Nhầm bên':'Đang tăng tốc')+' · Xòe tay '+side(-direction)+', nắm tay '+which;
        error=true;
      }else if(ready){
        detail=r.brakeTime>=.13?'Đủ thời gian · Nhả khi qua đỉnh':'Giữ thêm '+(.13-r.brakeTime).toFixed(2).replace('.',',')+' s';
      }else if(active&&hand.tracking){
        const missed=pair.findIndex(p=>p.state==='adjust');
        if(missed!==-1)detail=pair[missed].expected.pose+' '+handName(missed);
      }
    }else if(kind==='slalom'){
      const dx=r.x-target.x,dy=r.y-target.y;
      const next=c.gates[review.index+1];
      ready=Math.hypot(dx,dy)<target.radius;
      text=(ready?'Giữ hướng':'Nghiêng '+which+key(isR?'D':'A'));
      detail='Vòng '+(review.index+1)+' / '+c.gates.length+(next?' · Kế tiếp '+side(Math.sign(next.x)):' · Vòng cuối');
      if(active&&!ready){
        const correction=tiltCorrection(pair,hand);
        if(Math.abs(dy)>Math.abs(dx))detail=(dy>0?'Hạ':'Nâng')+' cả hai tay về độ cao 10 m';
        else if(dx*direction>0)detail='Quá '+which+' · Dịch sang '+side(-dx)+' một chút';
        else if(correction)detail=correction;
        else detail='Lệch '+side(dx)+' '+oneDecimal(dx)+' m · Dịch sang '+side(-dx);
        error=!!correction||dx*direction>0||eta<.52;
      }
    }else{
      const angle=Math.abs(r.bank)*180/Math.PI;
      const dx=r.x-target.x;
      ready=angle>=85&&R.clearance(target,r.x,r.y,r.bank)==='thread';
      text=ready?'Giữ góc 90°':angle>=85?'Căn giữa khe':'Xoay 90°'+key('Shift');
      detail='Một tay cao, một tay thấp · Đổi bên được';
      if(angle>=85){
        detail=ready?'Đã căn giữa · Giữ đến khi qua khe':
          'Lệch '+side(dx)+' '+oneDecimal(dx)+' m · Dịch cả hai sang '+side(-dx);
        error=!ready&&active;
      }else if(active){
        const correction=tiltCorrection(pair,hand);
        detail=correction||'Góc '+Math.floor(angle)+'° · Cần 85–90°';
        error=!!correction||eta<.52;
      }
    }
    if(target&&ready)when=active?'Đúng':'Đã căn';
    if(kind==='slalom'&&active&&eta<.65&&c.gates[review.index+1]&&!detail.includes('Kế tiếp')){
      detail+=' · Tiếp '+side(c.gates[review.index+1].x);
    }
    if(hand.delayedAt!=null){
      detail='Chờ hình mới từ camera';
      error=false;
    }else if(hand.active&&!hand.tracking){
      detail=hand.points[0]?'Đưa tay phải vào khung':hand.points[1]?'Đưa tay trái vào khung':'Đưa cả hai tay vào khung';
      error=true;
    }else if(hand.active&&pair.some(p=>!p.actual.known)){
      detail='Giữ trọn các ngón trong khung camera';
      error=true;
    }
    return {kind,direction,active,wait,when,text,detail,distance,pair,ready,error,
      fraction:active?1:R.clamp(1-wait/2.5),index:review.index};
  }
  Object.assign(R,{trainingCue,poseSnapshot});
})(Rush);
