'use strict';
(function(R){
  // A conservative 1-D horizon buffer for the height-field banks. Each bin
  // covers a whole horizontal wedge (dx/dz), not a sample at its centre.
  const N=128;
  class Horizon {
    constructor(){this.height=new Float32Array(N);}
    reset(eye){
      this.eye=eye;
      this.height.fill(-Infinity);
    }
    add(bank){
      const [x,y,z]=this.eye;
      for(let i=0;i<bank.length;i+=4){
        const dz=bank[i+2]-z;
        if(dz<20)continue;
        const a=Math.max(0,Math.ceil((1+(bank[i]-x)/dz)*N*.5));
        const b=Math.min(N,Math.floor((1+(bank[i+1]-x)/dz)*N*.5));
        const slope=(bank[i+3]-y-.25)/dz;
        for(let j=a;j<b;j++)if(slope>this.height[j])this.height[j]=slope;
      }
    }
    hidden(x,y,z,r){
      const eye=this.eye,dz=z-eye[2],dx=x-eye[0],dy=y-eye[1];
      if(dz<=r)return false;
      const a=Math.floor((1+(dx-r)/(dx<r?dz-r:dz+r))*N*.5);
      const b=Math.floor((1+(dx+r)/(dx>-r?dz-r:dz+r))*N*.5);
      if(a<0||b>=N)return false;
      const top=dy/(dy<0?dz+r:dz-r);
      for(let j=a;j<=b;j++)if(this.height[j]<=top)return false;
      return true;
    }
  }

  // Every ray leaving the tunnel must pass through each successive section.
  // Intersect angular intervals until even the enlarged openings are disjoint.
  function tunnelLimit(eye){
    const [x,y,z]=eye;
    if(z<R.START_TUNNEL+30||z>R.EXIT-80||y<0||Math.hypot(x-R.center(z),y+2)>46)return Infinity;
    let lo=-Infinity,hi=Infinity;
    for(let s=Math.ceil((z+20)/20)*20;s<Math.min(z+1250,R.EXIT);s+=20){
      const d=R.center(s)-x;
      lo=Math.max(lo,(d-50)/(s-z));
      hi=Math.min(hi,(d+50)/(s-z));
      if(lo>hi)return s+100;
    }
    return Infinity;
  }

  // Reuse one transform array and GPU allocation per pass, model and LOD.
  // The source is deterministic, so unchanged instance lists need no upload.
  class InstanceBatch {
    constructor(capacity){
      this.data=new Float32Array(capacity*12);this.count=0;
      this.uploaded=0;this.dirty=false;
    }
    push(values,i){
      const j=this.count++*12;
      if(j>=this.data.length)throw Error('Instance capacity');
      if(j<this.uploaded*12&&this.data[j]===values[i]&&this.data[j+2]===values[i+2])return;
      for(let k=0;k<12;k++)this.data[j+k]=values[i+k];
      this.dirty=true;
    }
    commit(){
      this.uploaded=this.count;this.dirty=false;this.count=0;
    }
  }
  function collect(group,planes,horizon,out,box){
    const {kind,values}=group;
    for(let i=0;i<values.length;i+=12){
      const x=values[i],y=values[i+1],z=values[i+2];
      const r=Math.max(values[i+4],values[i+6])*(kind==='pine'?5:1.75);
      const h=values[i+5]*(kind==='pine'?10.1:1.1);
      box[0]=x-r;box[1]=y-h*.12;box[2]=z-r;box[3]=x+r;box[4]=y+h;box[5]=z+r;
      if(!R.visible(box,planes))continue;
      // The most recent bank must be in front of the entire bounding box.
      if(horizon&&z-r>horizon.through&&horizon.hidden(x,y+h,z,r))continue;
      out.push(values,i);
    }
  }
  Object.assign(R,{Horizon,tunnelLimit,InstanceBatch,collect});
})(Rush);
