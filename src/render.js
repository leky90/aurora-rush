'use strict';
(function(R) {
  const {sin,cos,abs,max,min,tan,atan,PI,floor}=Math;
  const {transform, CHUNK, buildShip, center, slope,
    forest, underground, clamp, smooth, random, engines}=R;
  const ident=transform(0,0,0);
  // Per-renderer scratch storage. References never outlive effects().
  function vectorPool(){
    let cursor=0;
    const pool=[];
    const vec=(x,y,z)=>{
      const p=pool[cursor]??(pool[cursor]=[0,0,0]);cursor++;
      p[0]=x;p[1]=y;p[2]=z;return p;
    };
    const mul=(a,f)=>vec(a[0]*f,a[1]*f,a[2]*f);
    return {
      reset(){cursor=0;},vec,mul,
      plus:(a,b)=>vec(a[0]+b[0],a[1]+b[1],a[2]+b[2]),
      cross:(a,b)=>vec(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]),
      norm:a=>mul(a,1/(Math.hypot(a[0],a[1],a[2])||1)),
      turn:(m,v)=>vec(m[0]*v[0]+m[3]*v[1]+m[6]*v[2],m[1]*v[0]+m[4]*v[1]+m[7]*v[2],m[2]*v[0]+m[5]*v[1]+m[8]*v[2])
    };
  }
  const source=new URL(typeof document==='undefined'?self.location.href:document.currentScript.src);
  const workerURL=new URL('terrain-worker.js',source);
  workerURL.search=source.search;

  class Renderer {
    constructor(canvas,size=[]) {
      const gl=this.gl=canvas.getContext('webgl2',{alpha:false,depth:true,antialias:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});
      if(!gl) throw new Error('WebGL 2');
      this.canvas=canvas;
      this.programs={};
      this.budget=new R.FrameBudget();
      this.timer=new R.GpuTimer(gl);
      let worker=null;
      if(typeof Worker!=='undefined'&&location.protocol!=='file:'){
        try{worker=new Worker(workerURL);}catch{ /* One strip per frame on the fallback path. */ }
      }
      this.cache=new R.TerrainCache(data=>this.uploadChunk(data),obj=>this.releaseChunk(obj),worker);
      this.terrain=this.cache.visible;
      this.terrainReady=false;
      this.models={};
      for(const kind of ['pine','rock','cliff']){
        const data=[],lods=[];
        for(let i=0;i<3;i++){
          const model=R.propModel(kind,i).data;
          lods.push({start:data.length/10,count:model.length/10});
          data.push(...model);
        }
        this.models[kind]={vbo:this.buffer(gl.ARRAY_BUFFER,new Float32Array(data)),lods};
      }
      this.batches=[this.createBatches(),this.createBatches()];
      this.box=new Float64Array(6);
      this.horizon=new R.Horizon();
      this.frames=[];
      this.vars={};
      for(const [name,[vs,fs]] of Object.entries(R.shaders))this.programs[name]=this.program(vs,fs);
      const rng=random(1);
      this.noise=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,this.noise);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,256,256,0,gl.RED,gl.UNSIGNED_BYTE,Uint8Array.from({length:65536},()=>rng()*256));
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      const anisotropy=gl.getExtension('EXT_texture_filter_anisotropic');
      if(anisotropy)gl.texParameterf(gl.TEXTURE_2D,anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(2,gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      this.sunTarget=this.createShadowTarget(1536,1024);
      this.nearTarget=this.createShadowTarget(768,512);
      this.nearOrigin=[0,0,0];this.nearAt=-Infinity;
      this.shadowAt=-Infinity;this.shadowOrigin=[0,0,0];
      this.fleet=[-1,0,1,2].map(id=>this.upload(buildShip(id)));
      this.motorMesh=this.upload(R.buildMotor());
      this.vectors=vectorPool();
      const seeds=new Float32Array(188*4);
      for(let i=0;i<136*4;i++)seeds[i]=rng();
      seeds.copyWithin(136*4,0,52*4);
      const corners=this.buffer(gl.ARRAY_BUFFER,new Float32Array([-1,0,1,0,-1,1,1,1]));
      const bindCorners=()=>{
        gl.bindBuffer(gl.ARRAY_BUFFER,corners);
        gl.enableVertexAttribArray(7);gl.vertexAttribPointer(7,2,gl.FLOAT,false,8,0);
      };
      this.dust=gl.createVertexArray();
      gl.bindVertexArray(this.dust);bindCorners();
      this.buffer(gl.ARRAY_BUFFER,seeds);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0,4,gl.FLOAT,false,16,0);
      gl.vertexAttribDivisor(0,1);
      this.effectData=new Float32Array(320*20);
      this.fxIndex=0;
      this.effectsPool=Array.from({length:3},()=>{
        const vao=gl.createVertexArray(),vbo=gl.createBuffer();
        gl.bindVertexArray(vao);bindCorners();gl.bindBuffer(gl.ARRAY_BUFFER,vbo);
        gl.bufferData(gl.ARRAY_BUFFER,this.effectData.byteLength,gl.STREAM_DRAW);
        for(let i=0;i<7;i++){
          gl.enableVertexAttribArray(i);
          gl.vertexAttribPointer(i,i===6?2:3,gl.FLOAT,false,80,i*12);
          gl.vertexAttribDivisor(i,1);
        }
        return {vao,vbo,bytes:this.effectData.byteLength};
      });
      gl.bindVertexArray(null);
      this.resize(...size);
    }
    program(vs,fs) {
      const gl=this.gl,pr=gl.createProgram();
      for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
        const sh=gl.createShader(type);
        gl.shaderSource(sh,src); gl.compileShader(sh);
        if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
        gl.attachShader(pr,sh);gl.deleteShader(sh);
      }
      gl.linkProgram(pr);
      if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(pr));
      const uniforms=[];
      for(let i=0;i<gl.getProgramParameter(pr,gl.ACTIVE_UNIFORMS);i++){
        const {name,type}=gl.getActiveUniform(pr,i);
        uniforms.push({name,type,loc:gl.getUniformLocation(pr,name)});
      }
      return {pr,uniforms,locations:Object.fromEntries(uniforms.map(v=>[v.name,v.loc]))};
    }
    use(name,local={}) {
      const gl=this.gl,info=this.programs[name];
      gl.useProgram(info.pr);
      let unit=0;
      for(const {name,type,loc} of info.uniforms){
        const value=local[name]??this.vars[name];
        if(value===undefined) continue;
        if(type===gl.SAMPLER_2D||type===gl.SAMPLER_2D_SHADOW){
          gl.activeTexture(gl.TEXTURE0+unit);
          gl.bindTexture(gl.TEXTURE_2D,value);
          gl.uniform1i(loc,unit++);
        } else if(type===gl.FLOAT) gl.uniform1f(loc,value);
        else if(type===gl.FLOAT_VEC2) gl.uniform2fv(loc,value);
        else if(type===gl.FLOAT_VEC3) gl.uniform3fv(loc,value);
        else if(type===gl.FLOAT_MAT3) gl.uniformMatrix3fv(loc,false,value);
      }
    }
    upload(mesh) {
      const gl=this.gl,vao=gl.createVertexArray(),vbo=gl.createBuffer();
      gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,vbo);
      const sizes=[3,3,3,1],stride=10;
      gl.bufferData(gl.ARRAY_BUFFER,mesh.data instanceof Float32Array?mesh.data:new Float32Array(mesh.data),gl.STATIC_DRAW);
      let offset=0;
      sizes.forEach((size,i)=>{
        gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,size,gl.FLOAT,false,stride*4,offset*4);offset+=size;
      });
      gl.bindVertexArray(null);
      return {vao,vbo,count:mesh.data.length/stride};
    }
    get level(){return this.budget.level;}
    buffer(target,data){
      const gl=this.gl,vbo=gl.createBuffer();
      gl.bindBuffer(target,vbo);gl.bufferData(target,data,gl.STATIC_DRAW);
      return vbo;
    }
    createBatches(){
      const gl=this.gl;
      return [0,1,2].map(lod=>{
        const sets={};
        for(const [kind,model] of Object.entries(this.models)){
          const batch=sets[kind]=new R.InstanceBatch(7*({cliff:24,rock:82,pine:184}[kind]));
          batch.vao=gl.createVertexArray();
          batch.vbo=gl.createBuffer();
          batch.model=model.lods[lod];
          gl.bindVertexArray(batch.vao);
          gl.bindBuffer(gl.ARRAY_BUFFER,model.vbo);
          for(let i=0;i<4;i++){
            gl.enableVertexAttribArray(i);
            gl.vertexAttribPointer(i,i===3?1:3,gl.FLOAT,false,40,i*12);
          }
          gl.bindBuffer(gl.ARRAY_BUFFER,batch.vbo);
          gl.bufferData(gl.ARRAY_BUFFER,batch.data.byteLength,gl.DYNAMIC_DRAW);
          for(let i=0;i<3;i++){
            gl.enableVertexAttribArray(4+i);
            gl.vertexAttribPointer(4+i,4,gl.FLOAT,false,48,i*16);
            gl.vertexAttribDivisor(4+i,1);
          }
          gl.bindVertexArray(null);
        }
        return sets;
      });
    }
    flushBatches(batches,mirror){
      const gl=this.gl;
      gl.cullFace(mirror<0?gl.FRONT:gl.BACK);
      for(const sets of batches){
        // Rocks have consistent winding, pine branches are two-sided.
        gl.enable(gl.CULL_FACE);
        for(const kind of ['cliff','rock','pine']){
          if(kind==='pine')gl.disable(gl.CULL_FACE);
          const b=sets[kind];
          if(!b.count)continue;
          gl.bindVertexArray(b.vao);
          if(b.dirty){
            gl.bindBuffer(gl.ARRAY_BUFFER,b.vbo);
            gl.bufferSubData(gl.ARRAY_BUFFER,0,b.data,0,b.count*12);
          }
          gl.drawArraysInstanced(gl.TRIANGLES,b.model.start,b.model.count,b.count);
          b.commit();
        }
      }
      gl.cullFace(gl.BACK);
    }
    uploadChunk({vertices,indices,farCount,box,props,banks}){
      const gl=this.gl,vao=gl.createVertexArray();
      const attr=(index,size,type,normalized,stride,offset)=>{
        gl.enableVertexAttribArray(index);
        gl.vertexAttribPointer(index,size,type,normalized,stride,offset);
      };
      gl.bindVertexArray(vao);
      const vbo=this.buffer(gl.ARRAY_BUFFER,vertices);
      const ebo=this.buffer(gl.ELEMENT_ARRAY_BUFFER,indices);
      attr(0,3,gl.FLOAT,false,20,0);attr(1,3,gl.BYTE,true,20,12);
      attr(2,3,gl.UNSIGNED_BYTE,true,20,16);attr(3,1,gl.UNSIGNED_BYTE,false,20,19);
      const groups=props.map(({kind,values,box})=>{
        const vao=gl.createVertexArray(),model=this.models[kind];
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER,model.vbo);
        for(let i=0;i<4;i++)attr(i,i===3?1:3,gl.FLOAT,false,40,i*12);
        const vbo=this.buffer(gl.ARRAY_BUFFER,values);
        for(let i=0;i<3;i++){
          attr(4+i,4,gl.FLOAT,false,48,i*16);
          gl.vertexAttribDivisor(4+i,1);
        }
        return {vao,vbo,box,lods:model.lods,kind,values,count:values.length/12};
      });
      gl.bindVertexArray(null);
      return {vao,vbo,ebo,box,count:indices.length,farCount,groups,banks};
    }
    releaseChunk(obj){
      const gl=this.gl;
      for(const part of [obj,...obj.groups]){
        gl.deleteVertexArray(part.vao);gl.deleteBuffer(part.vbo);
      }
      gl.deleteBuffer(obj.ebo);
    }
    prepare(z,course,preview=null){
      if(this.course!==course||Math.abs(this.lastZ-z)>CHUNK){
        this.course=course;this.shadowAt=this.nearAt=-Infinity;this.chase=null;this.history=null;
      }
      this.lastZ=z;
      this.terrainReady=this.cache.update(z,course,preview);
      return this.terrainReady;
    }
    drawChunk(obj,lod,planes,batches,horizon){
      const gl=this.gl;
      if(!planes||R.visible(obj.box,planes)){
        gl.bindVertexArray(obj.vao);
        gl.drawElements(gl.TRIANGLES,lod===2?obj.farCount:obj.count,gl.UNSIGNED_SHORT,0);
      }
      for(const group of obj.groups){
        if(planes&&!R.visible(group.box,planes))continue;
        if(batches){
          R.collect(group,planes,horizon,batches[lod][group.kind],this.box);
          continue;
        }
        const {start,count}=group.lods[lod];
        gl.bindVertexArray(group.vao);
        gl.drawArraysInstanced(gl.TRIANGLES,start,count,group.count);
      }
    }
    draw(obj) {
      const gl=this.gl;
      gl.bindVertexArray(obj.vao);
      gl.drawArrays(gl.TRIANGLES,0,obj.count);
    }
    createShadowTarget(w,h){
      const gl=this.gl;
      const fbo=gl.createFramebuffer(),tex=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.DEPTH_COMPONENT24,w,h,0,gl.DEPTH_COMPONENT,gl.UNSIGNED_INT,null);
      for(const param of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,param,gl.LINEAR);
      for(const param of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,param,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_FUNC,gl.LEQUAL);
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,tex,0);
      gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Sun depth');
      return {fbo,tex,w,h};
    }
    cascade(map,origin,zoom,end){
      const gl=this.gl;
      this.target(map);
      gl.enable(gl.DEPTH_TEST);gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(1.3,2.5);
      this.use('shadow',{shadowOrigin:origin,shadowZoom:zoom});
      for(const [i,obj] of this.terrain){
        if(i*CHUNK>=end)break;
        this.drawChunk(obj,zoom===1?1:0,null);
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    shadowPass(z){
      const far=floor(z/90)*90,near=floor(z/38)*38;
      const lit=z<R.START_TUNNEL+390||z>R.EXIT-520;
      const close=lit&&this.level>=.95;
      // The track is static. Stagger the cached cascades on boundary frames.
      const refresh=lit&&far!==this.shadowAt;
      if(refresh){
        this.shadowAt=far;this.shadowOrigin=[center(far+140),26,far+140];
        this.cascade(this.sunTarget,this.shadowOrigin,1,far+520);
      }
      if(close&&near!==this.nearAt&&(!refresh||!Number.isFinite(this.nearAt))){
        this.nearAt=near;this.nearOrigin=[center(near+48),16,near+48];
        this.cascade(this.nearTarget,this.nearOrigin,3,near+240);
      }
      this.vars.shadowMap=this.sunTarget.tex;
      this.vars.shadowOrigin=this.shadowOrigin;
      this.vars.nearMap=this.nearTarget.tex;
      this.vars.nearOrigin=this.nearOrigin;
      this.vars.nearZoom=close?3:0;
    }
    framebuffer(w,h,depth=false,samples=0){
      const gl=this.gl,fbo=gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
      let tex,rb,db,depthTex;
      if(samples) {
        rb=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,rb);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,gl.RGBA8,w,h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,rb);
      } else {
        tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
        for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);
        for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
      }
      if(depth==='sample'){
        depthTex=gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D,depthTex);
        gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH_COMPONENT24,w,h);
        for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.NEAREST);
        for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,depthTex,0);
      }else if(depth){
        db=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,db);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,gl.DEPTH_COMPONENT24,w,h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,db);
      }
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Framebuffer');
      const target={w,h,tex,fbo,rb,db,depthTex};
      this.frames.push(target);
      return target;
    }
    resize(width,height,dpr) {
      const gl=this.gl,c=this.canvas;
      const cw=width||c.clientWidth||innerWidth,ch=height||c.clientHeight||innerHeight;
      const ratio=min(dpr||devicePixelRatio||1,1.65,1792/cw,1180/ch);
      const w=max(2,Math.round(cw*ratio)),h=max(2,Math.round(ch*ratio));
      if(c.width===w&&c.height===h&&this.frames.length)return;
      c.width=w;c.height=h;
      for(const {tex,fbo,rb,db,depthTex} of this.frames){
        if(depthTex)gl.deleteTexture(depthTex);
        if(tex)gl.deleteTexture(tex);
        if(rb)gl.deleteRenderbuffer(rb);
        if(db)gl.deleteRenderbuffer(db);
        gl.deleteFramebuffer(fbo);
      }
      this.frames.length=0;
      const msaa=min(4,gl.getParameter(gl.MAX_SAMPLES));
      this.reflect=this.framebuffer(max(1,w>>1),max(1,h>>1),true);
      this.frame=this.framebuffer(w,h,'sample');
      this.past=this.framebuffer(w,h,'sample');
      this.history=null;this.parity=1;
      this.msaa=msaa?this.framebuffer(w,h,true,msaa):null;
      this.blurX=this.framebuffer(max(1,w>>2),max(1,h>>2));
      this.blurY=this.framebuffer(max(1,w>>2),max(1,h>>2));
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    }
    // Reuse the full-size allocations. Sampling clamps to this frame's
    // viewport, including the blur taps along the top and right edges.
    setViewport(deep){
      const set=(f,scale)=>{
        f.vw=max(1,Math.round(f.w*scale));f.vh=max(1,Math.round(f.h*scale));
        f.region=[f.vw/f.w,f.vh/f.h];
      };
      const level=this.level;
      this.main=level===1&&this.msaa?this.msaa:this.frame;
      set(this.frame,level);
      if(this.main!==this.frame)set(this.main,level);
      set(this.reflect,level*(deep?.72:level===1?1:.84));
      set(this.blurX,level);set(this.blurY,level);
    }
    target(f) {
      const gl=this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER,f?f.fbo:null);
      gl.viewport(0,0,f?(f.vw||f.w):this.canvas.width,f?(f.vh||f.h):this.canvas.height);
    }
    quad(name,vars) {
      this.use(name,vars);
      const gl=this.gl;
      gl.bindVertexArray(null);gl.drawArrays(gl.TRIANGLES,0,3);
    }
    drawScene(mirror) {
      const gl=this.gl;
      this.vars.mirror=mirror;
      gl.clearColor(.045,.104,.18,1);
      gl.clear(gl.DEPTH_BUFFER_BIT|gl.COLOR_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      this.use('mesh',{origin:[0,0,0],model:ident});
      const planes=R.viewPlanes(this.vars,mirror);
      const limit=mirror<0?(this.deep?360:620):1100+CHUNK;
      const batches=this.batches[mirror<0?0:1];
      const horizon=mirror<0?null:this.horizon;
      const until=mirror<0?Infinity:R.tunnelLimit(this.vars.eye);
      if(horizon){horizon.reset(this.vars.eye);horizon.through=-Infinity;}
      for(const [i,mesh] of this.terrain) {
        const gap=i*CHUNK-this.vars.eye[2];
        if(gap>limit||i*CHUNK>until)break;
        this.drawChunk(mesh,R.detailAt(gap,mirror,this.level),planes,batches,horizon);
        if(horizon&&mesh.banks.length){
          horizon.add(mesh.banks);
          horizon.through=(i+1)*CHUNK;
        }
      }
      this.flushBatches(batches,mirror);
      const {locations}=this.programs.mesh;
      for(const {origin,model,id} of this.craft) {
        gl.uniform3fv(locations.origin,origin);
        gl.uniformMatrix3fv(locations.model,false,model);
        this.draw(this.fleet[id+1]);
      }
      if(!this.pov||mirror>0)for(const {origin,model,motor} of this.motors){
        gl.uniform3fv(locations.origin,origin);
        gl.uniformMatrix3fv(locations.model,false,model);
        gl.uniform3fv(locations.motor,motor);
        this.draw(this.motorMesh);
      }
      if(mirror>0)this.quad('water',{reflectionMap:this.reflect.tex,
        reflectionRegion:this.reflect.region,viewport:[this.main.vw,this.main.vh]});
      if(!this.deep){
        // Only shade clouds and the satellite where geometry left depth 1.
        gl.depthFunc(gl.LEQUAL);gl.depthMask(false);
        this.quad('sky');
        gl.depthFunc(gl.LESS);gl.depthMask(true);
      }
    }
    cabin(race,aspect){
      const gl=this.gl;
      if(this.cabinAspect!==aspect){
        if(this.deck){
          gl.deleteVertexArray(this.deck.vao);
          gl.deleteBuffer(this.deck.vbo);
        }
        this.cabinAspect=aspect;
        this.deck=this.upload(R.buildCockpit(aspect));
      }
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      this.use('mesh',{eye:[0,0,0],origin:[0,0,0],model:ident,aspect:[1/aspect,1],
        right:[1,0,0],up:[0,1,0],ahead:[0,0,1],brakeSide:race.brake,rollAngle:race.bank});
      this.draw(this.deck);
    }
    render(race,time,demo=false,calm=false,pov=false) {
      const gl=this.gl;
      const {z,x,y,bank,vx,vy,damage,pulse}=race;
      this.deep=z>R.START_TUNNEL+180&&z<R.EXIT-1220;
      // Reconstruct sub-pixel detail at reduced resolutions. Cockpit glass
      // uses its own projection, so retain spatial AA there. Lowest quality
      // keeps a cheaper path for GPUs that cannot afford a second sample.
      const temporal=!demo&&!pov&&this.level<1&&this.level>.7;
      if(temporal){
        const old=this.frame;this.frame=this.past;this.past=old;
        this.parity*=-1;
      }
      this.setViewport(this.deep);
      const jitter=temporal?[this.parity*.25/this.frame.vw,-this.parity*.25/this.frame.vh]:[0,0];
      const speed=demo?race.boost*.55:clamp(race.speed/1080), turbo=max(race.boost,.7*smooth(0,.6,race.surge));
      const motion=calm?.15:1;
      const aspect=this.canvas.width/this.canvas.height;
      const yaw=atan(slope(z)), pan=(demo?sin(time*.23)*.012:0)*motion;
      const distance=18.4+min(18,max(0,1.24/aspect-1)*9.6)+turbo*1.6;
      // Bring the dorsal side into view in a knife-edge pass. Keep the ship
      // near the centre and bank the horizon by only a fraction of the roll.
      const edgeView=sin(bank)**3;
      const offset=-4.15*edgeView*(.7+.3*motion);
      let heading=(demo?yaw:atan(slope(z+24)))+.0011*vx-.0014*x+pan-atan(offset/distance)*.81;
      let pitch=-.166+.091*clamp((1.05-aspect)*1.6)-.031*clamp((y-9)/9,-1,1)+vy*.0024+(demo?.004*cos(time*.75):0);
      let roll=(.159*edgeView-.06*sin(2*bank))*motion+sin(time*43)*damage*.027*motion;
      const shake=(.019*speed+.043*turbo+damage*.46)*motion;
      const bob=(sin(3.35*time)*.097+sin(time*1.26)*.119)*motion;
      const ship=[center(z)+x,y+bob,z];
      let eye=[ship[0]-sin(yaw)*distance+cos(yaw)*offset-.084*vx-.065*x+shake*sin(time*79),
                 y+7.42+clamp(1.11-aspect)*2.1+shake*cos(time*55)+.22*bob-.025*vy, z-cos(yaw)*distance-sin(yaw)*offset];
      let fov=61+speed*4+turbo*9*motion+max(0,1.1-aspect)*13;
      // Filter only the camera response. The ship and hit boxes keep their
      // exact pose. Never blend absolute world positions across a turn.
      let axes;
      if(pov){
        this.chase=null;
        const pilot=R.pilotCamera(race,ship,time,aspect,calm);
        eye=pilot.eye;axes=pilot.axes;pitch=pilot.pitch;fov=pilot.fov;
      }else{
        const last=this.chase,dt=last?time-last.time:0;
        if(last&&last.demo===demo&&dt>0&&dt<.15){
          heading=R.follow(last.heading,heading,28,dt);
          pitch=R.follow(last.pitch,pitch,23,dt);
          roll=R.follow(last.roll,roll,20,dt);
          fov=R.follow(last.fov,fov,14,dt);
        }
        this.chase={time,demo,heading,pitch,roll,fov};
        axes=transform(heading,pitch,roll);
      }
      const right=axes.slice(0,3),up=axes.slice(3,6),ahead=axes.slice(6,9);
      const vf=1/tan(fov*PI/360);
      this.vars={jitter,antialias:this.main===this.frame?1:0,aspect:[vf/aspect,vf],time,eye,right,up,ahead,ship,speed,turbo,
        pulse,damage,tunnel:underground(z),grove:forest(z),noiseMap:this.noise,center:[.5,.5+pitch*vf*.5]};
      this.pov=pov;
      const basis=pov?axes:transform(yaw+vx*.0023+race.brake*.041,vy*.006+.018+sin(time*3)*.009,bank+sin(time*1.89)*.015*cos(bank));
      this.craft=pov?[]:[{origin:ship,model:basis,id:-1}];
      this.motors=[-1,1].map(side=>R.motorMount(race,side,time,calm,pov?eye:ship,basis,pov?this.vars.aspect:null));
      this.vars.portDrive=this.motors[0].origin;
      this.vars.starboardDrive=this.motors[1].origin;
      for(const r of race.rivals) {
        if(r.z<z+(pov?3:-8)||r.z>z+460||abs(r.z-z)<10&&abs(r.x-x)<9&&abs(r.y-y)<3)continue;
        this.craft.push({origin:[center(r.z)+r.x,r.y+sin(time*1.94+r.id)*.24,r.z],model:transform(atan(slope(r.z)),0,r.bank,.78),id:r.id});
      }
      this.timer.frame();
      this.shadowPass(z);
      this.timer.begin('reflection');
      this.target(this.reflect);this.drawScene(-1);
      gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]);
      this.timer.end('reflection');
      this.timer.begin('scene');
      this.target(this.main);this.drawScene(1);
      this.timer.end('scene');
      this.timer.begin('effects');
      this.effects(race,time,speed*motion,demo);
      this.timer.end('effects');
      if(pov)this.cabin(race,aspect);
      gl.disable(gl.DEPTH_TEST);
      if(!temporal)gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]);
      if(this.main!==this.frame){
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER,this.main.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,this.frame.fbo);
        const {vw:w,vh:h}=this.frame;
        gl.blitFramebuffer(0,0,w,h,0,0,w,h,gl.COLOR_BUFFER_BIT,gl.NEAREST);
        gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER,[gl.COLOR_ATTACHMENT0]);
      }
      this.timer.begin('post');
      this.target(this.blurX);this.quad('bloom',{frame:this.frame.tex,region:this.frame.region,px:[1/this.blurX.vw,0],extract:1});
      this.target(this.blurY);this.quad('bloom',{frame:this.blurX.tex,region:this.blurX.region,px:[0,1/this.blurY.vh],extract:0});
      const old=this.history,valid=temporal&&old&&old.level===this.level&&time>old.time&&time-old.time<.07&&
        abs(eye[2]-old.eye[2])<18&&damage<.35;
      this.target(null);
      this.quad('post',{frame:this.frame.tex,bloomMap:this.blurY.tex,region:this.frame.region,
        bloomRegion:this.blurY.region,speed:speed*motion,temporal:valid?1:0,
        currentDepth:this.frame.depthTex,previousDepth:this.past.depthTex,historyMap:this.past.tex,
        priorEye:old?.eye,priorUp:old?.up,priorRight:old?.right,priorAhead:old?.ahead,
        priorAspect:old?.aspect,priorJitter:old?.jitter});
      this.history=temporal?{eye,up,right,ahead,aspect:this.vars.aspect,jitter,time,level:this.level}:null;
      this.timer.end('post');
      this.timer.end('total');
    }
    effects(race,t,speed,demo){
      const {gates,obstacles}=race.course;
      const gl=this.gl,{eye,up,right,ahead,ship,turbo}=this.vars;
      let data=this.effectData,used=0;
      const {plus,mul,norm,cross,turn,vec}=this.vectors;
      this.vectors.reset();
      function put(v){
        data[used++]=v[0];data[used++]=v[1];data[used++]=v[2];
      }
      function ribbon(a,b,dx,dy,c,d=c,va=0,vb=0){
        if(used+20>data.length){
          const bigger=new Float32Array(data.length*2);bigger.set(data);data=bigger;
        }
        put(a);put(b);put(dx);put(dy);put(c);put(d);
        data[used++]=va;data[used++]=vb;
      }
      function glow(p,w,h,c){
        const u=mul(up,h),r=mul(right,w);
        ribbon(plus(p,u),plus(p,mul(u,-1)),r,r,c,c,1,-1);
      }
      function streak(a,b,w,color) {
        const line=mul(norm(cross(plus(a,mul(b,-1)),plus(a,mul(eye,-1)))),w);
        ribbon(a,b,line,mul(line,.14),color,[0,0,0]);
      }
      function plume(p,tail,width,jet,hot,intensity){
        const axis=plus(tail,mul(p,-1));
        const across=norm(cross(axis,plus(eye,mul(p,-1))));
        const nozzle=mul(across,width),end=mul(across,width*.23);
        glow(p,width*2.26,width*2.26,mul(jet,.68*intensity));
        glow(p,width*.96,width*.96,mul(hot,intensity));
        glow(p,width*4.6,.11,mul(jet,.46*intensity));
        ribbon(p,tail,nozzle,end,mul(hot,intensity*1.14),mul(jet,.2));
        ribbon(p,tail,mul(nozzle,1.63),mul(end,2.7),mul(jet,.82*intensity),vec(0,0,0));
        ribbon(p,tail,mul(nozzle,2.21),mul(end,4.8),mul(jet,.27*intensity),vec(0,0,0));
      }
      for(const {origin,model,id} of this.craft){
        if(id<0)continue;
        const point=(x,y,z)=>plus(origin,turn(model,vec(x,y,z)));
        for(const [x,y,z] of engines){
          plume(point(x,y,z-.27),point(x,y,z-7.9),x?.74:.91,vec(1,.26,.012),vec(1,.82,.36),1);
        }
      }
      const visor=this.pov,ax=this.vars.aspect;
      for(const {side,model,origin,power,brake,boost,motor} of this.motors){
        const point=(x,y,z)=>plus(origin,turn(model,vec(x,y,z)));
        const warm=max(brake,smooth(.70,1,motor[1]));
        const tint=vec(.019+.981*warm+.21*boost,.68-.46*warm,1-.964*warm);
        const hot=vec(.64+warm*.36,1-.49*warm,1-.84*warm);
        const intensity=(.72+.39*power)*(.97+.03*sin(t*47+side*2));
        if(visor){
          glow(point(0,0,-.65),1.29,1.29,mul(tint,.225*intensity));
          glow(point(0,0,-.66),1.76,.032,mul(hot,.48*intensity));
        }else{
          const tip=point(0,0,-.68),len=3.3+power*(6.2+speed*10)+4*boost;
          plume(tip,point(.26,0,-len),.89+.2*power,tint,hot,intensity);
          const aft=(u,v,w)=>plus(ship,turn(this.craft[0].model,vec(side*u,v,w)));
          glow(aft(5.37,.42,-3.98),1.02,.58,tint);
          streak(aft(5.37,.42,-3.98),aft(5.47,.44,-10-6*boost),.14,tint);
        }
        // Two curved magnetic returns terminate at separate hull sockets.
        // Keep them in the same instanced batch as gates, flares and exhaust.
        const start=point(-1.27,-.16,-.42);
        const end=visor?plus(eye,plus(mul(ahead,1.66),plus(mul(right,side*.81/ax[0]),mul(up,-1.26/ax[1])))):
          plus(ship,turn(this.craft[0].model,vec(side*2.37,.42,.78)));
        const delta=plus(end,mul(start,-1)),width=norm(cross(delta,plus(start,mul(eye,-1))));
        glow(start,.43,.4,tint);
        let prev=start,prevWidth=mul(width,.049),prevColor=hot;
        for(let i=1;i<=12;i++){
          const f=i/12,sag=sin(f*PI),phase=t*9-f*7+side;
          const p=plus(start,plus(mul(delta,f),turn(model,vec(-.26*sag,sag*(.083*sin(phase)-.38),0))));
          const w=mul(width,(.044+boost*.012)*(visor?1-f*.68:1));
          const c=mul(hot,(.76+.24*cos(phase*2))*intensity);
          ribbon(prev,p,prevWidth,w,prevColor,c);
          ribbon(prev,p,mul(prevWidth,4.35),mul(w,4.35),mul(tint,.29),mul(tint,.29));
          prev=p;prevWidth=w;prevColor=c;
        }
        if(brake>.14||motor[1]>.85){
          for(let j=0;j<6;j++){
            const drift=(t*3.4+j/6)%1,k=sin(7*j);
            const start=point(1.23+drift*.68,k*.39,-drift*1.6);
            streak(start,point(1.42+drift*.85,k*.53,-.57-drift*1.6),.031,vec(1,.46,.045));
          }
        }
      }
      for(const g of gates) {
        const dist=g.z-ship[2];
        if(dist<0||dist>475)continue;
        const k=1-smooth(200,475,dist),gx=center(g.z)+g.x,tint=vec(0,.143*k,.195*k);
        for(let j=0;j<46;j++){
          const a=j*PI/23;
          glow(vec(gx+cos(a)*g.radius,g.y+sin(a)*g.radius,g.z-1.29),4.21,4.21,tint);
        }
      }
      for(const p of obstacles)if(p.z>ship[2]&&p.z<420+ship[2]){
        if(p.slot){
          for(const s of [-1,1])for(let j=0;j<9;j++){
            glow([center(p.z)+s*(p.halfGap+.36),1+j*3.5,p.z-3.3],3.5,6,[.23,.06,.42]);
          }
        }else glow([center(p.z)+p.x,p.top,p.z-3.5],9,4,[.96,.207,.025]);
      }
      gl.depthMask(false);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);
      if(used){
        const fx=this.effectsPool[this.fxIndex++%this.effectsPool.length];
        this.use('glow');gl.bindVertexArray(fx.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER,fx.vbo);
        if(data.byteLength>fx.bytes){
          this.effectData=data;fx.bytes=data.byteLength;
          gl.bufferData(gl.ARRAY_BUFFER,fx.bytes,gl.STREAM_DRAW);
        }
        gl.bufferSubData(gl.ARRAY_BUFFER,0,data,0,used);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,used/20);
      }
      this.use('streak',{travel:demo?t*127:race.z,speed});
      gl.bindVertexArray(this.dust);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,race.damage>.035?188:136);
      gl.depthMask(true);gl.disable(gl.BLEND);
    }
  }
  R.Renderer=Renderer;
})(Rush);
