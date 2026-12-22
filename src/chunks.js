'use strict';
(function(R){
  // XYZ stays float32 even at the finish line. Normal + paint + material use
  // eight bytes. Shared corners keep quads at four vertices instead of six.
  class ChunkMesh extends R.Mesh {
    constructor(){
      super();
      this.bytes=new Uint8Array(8192*20);
      this.pos=new Float32Array(this.bytes.buffer);
      this.count=0;
      this.banks=[];this.front=[];
      this.sides=[];
      this.low=[Infinity,Infinity,Infinity];
      this.high=[-Infinity,-Infinity,-Infinity];
    }
    vertex(p,n,c,mat){
      const v=this.count++;
      if(v>=65536)throw Error('Terrain index overflow');
      if(v*20===this.bytes.length){
        const buffer=new Uint8Array(this.bytes.length*2);
        buffer.set(this.bytes);
        this.bytes=buffer;this.pos=new Float32Array(buffer.buffer);
      }
      for(let i=0;i<3;i++){
        this.low[i]=Math.min(this.low[i],p[i]);
        this.high[i]=Math.max(this.high[i],p[i]);
        this.pos[v*5+i]=p[i];
        this.bytes[v*20+12+i]=Math.round(n[i]*127);
        this.bytes[v*20+16+i]=Math.round(R.clamp(c[i])*255);
      }
      this.bytes[v*20+19]=mat;
    }
    tri(a,b,c,color,mat=0,n=R.faceNormal(a,b,c)){
      const v=this.count;
      this.vertex(a,n,color,mat);this.vertex(b,n,color,mat);this.vertex(c,n,color,mat);
      this.front.push(v,v+1,v+2);
    }
    quad(a,b,c,d,color,mat=0){
      const n=R.faceNormal(a,b,c),v=this.count;
      this.vertex(a,n,color,mat);this.vertex(b,n,color,mat);
      this.vertex(c,n,color,mat);this.vertex(d,n,color,mat);
      // At long range only the narrow side walls of extruded arcs disappear.
      (this.rim?this.sides:this.front).push(v,v+1,v+2,v,v+2,v+3);
    }
    pack(){
      const indices=new Uint16Array(this.front.length+this.sides.length);
      indices.set(this.front);indices.set(this.sides,this.front.length);
      const props=[];
      for(const [kind,source] of Object.entries(this.props)){
        if(!source.length)continue;
        const values=new Float32Array(source);
        // Conservative boxes include the maximum radius at every LOD.
        const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
        for(let k=0;k<values.length;k+=12){
          const radius=Math.max(values[k+4],values[k+6])*(kind==='pine'?5:1.75);
          const h=values[k+5]*(kind==='pine'?10.1:1.1);
          lo[0]=Math.min(lo[0],values[k]-radius);hi[0]=Math.max(hi[0],values[k]+radius);
          lo[1]=Math.min(lo[1],values[k+1]-h*.12);hi[1]=Math.max(hi[1],values[k+1]+h);
          lo[2]=Math.min(lo[2],values[k+2]-radius);hi[2]=Math.max(hi[2],values[k+2]+radius);
        }
        props.push({kind,values,box:[...lo,...hi]});
      }
      return {vertices:this.bytes.slice(0,this.count*20),indices,banks:new Float32Array(this.banks),farCount:this.front.length,
              box:[...this.low,...this.high],props};
    }
  }
  function buildChunk(index,course){
    return R.buildWorld(index,course,new ChunkMesh()).pack();
  }

  // Plane tests use the same eye, basis, vertical reflection and projection
  // as clipPos(). A box that crosses a plane is always retained.
  function viewPlanes({eye,ahead,right,up,aspect},mirror){
    const [x,y,z]=ahead;
    const offset=x*eye[0]+y*eye[1]+z*eye[2];
    // Near and far follow -w <= 1.00052 * w - .62 <= w.
    const planes=[[x,y*mirror,z,-offset-.62/2.00052],
                  [-x,-y*mirror,-z,offset+.62/.00052]];
    for(let i=0;i<4;i++){
      const axis=i<2?right:up,k=aspect[i>>1]*(i%2?1:-1);
      const a=ahead[0]+k*axis[0], b=ahead[1]+k*axis[1], c=ahead[2]+k*axis[2];
      planes.push([a,b*mirror,c,-a*eye[0]-b*eye[1]-c*eye[2]]);
    }
    return planes;
  }
  function visible(box,planes){
    for(let i=0;i<planes.length;i++){
      const p=planes[i];
      if(p[0]*box[p[0]>=0?3:0]+p[1]*box[p[1]>=0?4:1]+p[2]*box[p[2]>=0?5:2]+p[3]<-.05)return false;
    }
    return true;
  }
  function detailAt(gap,mirror,level){
    const reach=(mirror<0?.56:1)*level;
    return gap<300*reach?0:gap<640*reach?1:2;
  }
  Object.assign(R,{buildChunk,viewPlanes,visible,detailAt});
})(Rush);
