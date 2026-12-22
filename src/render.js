'use strict';
(function(R) {
  const {sin,cos,abs,max,min,tan,atan,PI,floor}=Math;
  const {turn, transform, norm, cross, plus, mul, CHUNK, buildShip, center, slope,
    forest, underground, clamp, smooth, random, engines}=R;
  const ident=transform(0,0,0);
  const workerURL=new URL('terrain-worker.js',document.currentScript.src);
  workerURL.search=new URL(document.currentScript.src).search;

  class Renderer {
    constructor(canvas) {
      const gl=this.gl=canvas.getContext('webgl2',{alpha:false,depth:true,antialias:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});
      if(!gl) throw new Error('WebGL 2');
      this.canvas=canvas;
      this.programs={};
      this.budget=new R.FrameBudget();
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
      this.sunTarget=this.createShadowTarget();
      this.shadowAt=-Infinity;this.shadowOrigin=[0,0,0];
      this.fleet=[-1,0,1,2].map(id=>this.upload(buildShip(id)));
      this.particles=Array.from({length:136},()=>[rng(),rng(),rng(),rng()]);
      this.fx=this.upload({data:[]},true);
      this.effectData=new Float32Array(32768);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.fx.vbo);
      gl.bufferData(gl.ARRAY_BUFFER,this.effectData.byteLength,gl.STREAM_DRAW);
      this.resize();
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
    upload(mesh,dynamic=false) {
      const gl=this.gl,vao=gl.createVertexArray(),vbo=gl.createBuffer();
      gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,vbo);
      const sizes=dynamic?[3,3,2]:[3,3,3,1], stride=dynamic?8:10;
      if(!dynamic)gl.bufferData(gl.ARRAY_BUFFER,mesh.data instanceof Float32Array?mesh.data:new Float32Array(mesh.data),gl.STATIC_DRAW);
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
    uploadChunk({vertices,indices,farCount,box,props}){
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
        return {vao,vbo,box,lods:model.lods,count:values.length/12};
      });
      gl.bindVertexArray(null);
      return {vao,vbo,ebo,box,count:indices.length,farCount,groups};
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
        this.course=course;this.shadowAt=-Infinity;this.chase=null;
      }
      this.lastZ=z;
      this.terrainReady=this.cache.update(z,course,preview);
      return this.terrainReady;
    }
    drawChunk(obj,lod,planes){
      const gl=this.gl;
      if(!planes||R.visible(obj.box,planes)){
        gl.bindVertexArray(obj.vao);
        gl.drawElements(gl.TRIANGLES,lod===2?obj.farCount:obj.count,gl.UNSIGNED_SHORT,0);
      }
      for(const group of obj.groups){
        if(planes&&!R.visible(group.box,planes))continue;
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
    createShadowTarget(){
      const gl=this.gl,w=1536,h=1024;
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
    shadowPass(z){
      const gl=this.gl;
      const anchor=floor(z/70)*70;
      if(anchor!==this.shadowAt && !(z>R.START_TUNNEL+390 && z<R.EXIT-520)){
        this.shadowAt=anchor;
        this.shadowOrigin=[center(anchor+120),26,anchor+120];
        this.target(this.sunTarget);
        gl.enable(gl.DEPTH_TEST);gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(1.3,2.5);
        this.use('shadow',{shadowOrigin:this.shadowOrigin});
        for(const [i,obj] of this.terrain)if(i*CHUNK<anchor+505)this.drawChunk(obj,i*CHUNK>anchor+250?1:0,null);
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }
      this.vars.shadowMap=this.sunTarget.tex;
      this.vars.shadowOrigin=this.shadowOrigin;
    }
    framebuffer(w,h,depth=false,samples=0){
      const gl=this.gl,fbo=gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
      let tex,rb,db;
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
      if(depth){
        db=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,db);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,gl.DEPTH_COMPONENT24,w,h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,db);
      }
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Framebuffer');
      const target={w,h,tex,fbo,rb,db};
      this.frames.push(target);
      return target;
    }
    resize() {
      const gl=this.gl,c=this.canvas;
      const cw=c.clientWidth||innerWidth,ch=c.clientHeight||innerHeight;
      const ratio=min(devicePixelRatio||1,1.65,1792/cw,1180/ch);
      const w=max(2,Math.round(cw*ratio)),h=max(2,Math.round(ch*ratio));
      if(c.width===w&&c.height===h&&this.frames.length)return;
      c.width=w;c.height=h;
      for(const {tex,fbo,rb,db} of this.frames){
        if(tex)gl.deleteTexture(tex);
        if(rb)gl.deleteRenderbuffer(rb);
        if(db)gl.deleteRenderbuffer(db);
        gl.deleteFramebuffer(fbo);
      }
      this.frames.length=0;
      const msaa=min(4,gl.getParameter(gl.MAX_SAMPLES));
      this.reflect=this.framebuffer(max(1,w>>1),max(1,h>>1),true);
      this.frame=this.framebuffer(w,h,true);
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
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      if(this.deep){
        gl.clearColor(.045,.104,.18,1);gl.clear(gl.COLOR_BUFFER_BIT);
      }else this.quad('sky');
      gl.enable(gl.DEPTH_TEST);
      this.use('mesh',{origin:[0,0,0],model:ident});
      const planes=R.viewPlanes(this.vars,mirror);
      const limit=mirror<0?(this.deep?360:620):1100+CHUNK;
      for(const [i,mesh] of this.terrain) {
        const gap=i*CHUNK-this.vars.eye[2];
        if(gap>limit)continue;
        this.drawChunk(mesh,R.detailAt(gap,mirror,this.level),planes);
      }
      const {locations}=this.programs.mesh;
      for(const {origin,model,id} of this.craft) {
        gl.uniform3fv(locations.origin,origin);
        gl.uniformMatrix3fv(locations.model,false,model);
        this.draw(this.fleet[id+1]);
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
      this.setViewport(this.deep);
      const speed=demo?race.boost*.55:clamp(race.speed/1080), turbo=max(race.boost,.7*smooth(0,.6,race.surge));
      const motion=calm?.15:1;
      const aspect=this.canvas.width/this.canvas.height;
      const yaw=atan(slope(z)), pan=(demo?sin(time*.23)*.012:0)*motion;
      const distance=21.2+min(18,max(0,1.24/aspect-1)*9.6)+turbo*1.6;
      // Bring the dorsal side into view in a knife-edge pass. Keep the ship
      // near the centre and bank the horizon by only a fraction of the roll.
      const edgeView=sin(bank)**3;
      const offset=-4.15*edgeView*(.7+.3*motion);
      let heading=(demo?yaw:atan(slope(z+24)))+.0011*vx-.0014*x+pan-atan(offset/distance)*.81;
      let pitch=-.14+.091*clamp((1.05-aspect)*1.6)-.031*clamp((y-9)/9,-1,1)+vy*.0024+(demo?.004*cos(time*.75):0);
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
      this.vars={antialias:this.main===this.frame?1:0,aspect:[vf/aspect,vf],time,eye,right,up,ahead,ship,speed,turbo,
        pulse,damage,tunnel:underground(z),grove:forest(z),noiseMap:this.noise,center:[.5,.5+pitch*vf*.5]};
      this.craft=pov?[]:[{origin:ship,model:transform(yaw+vx*.0023+race.brake*.041,vy*.006+.018+sin(time*3)*.009,bank+sin(time*1.89)*.015*cos(bank)),id:-1}];
      for(const r of race.rivals) {
        if(r.z<z+(pov?3:-8)||r.z>z+460||abs(r.z-z)<10&&abs(r.x-x)<9&&abs(r.y-y)<3)continue;
        this.craft.push({origin:[center(r.z)+r.x,r.y+sin(time*1.94+r.id)*.24,r.z],model:transform(atan(slope(r.z)),0,r.bank,.78),id:r.id});
      }
      this.shadowPass(z);
      this.target(this.reflect);this.drawScene(-1);
      gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]);
      this.target(this.main);this.drawScene(1);
      this.quad('water',{reflectionMap:this.reflect.tex,reflectionRegion:this.reflect.region});
      this.effects(race,time,speed*motion,demo);
      if(pov)this.cabin(race,aspect);
      gl.disable(gl.DEPTH_TEST);
      gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]);
      if(this.main!==this.frame){
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER,this.main.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,this.frame.fbo);
        const {vw:w,vh:h}=this.frame;
        gl.blitFramebuffer(0,0,w,h,0,0,w,h,gl.COLOR_BUFFER_BIT,gl.NEAREST);
        gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER,[gl.COLOR_ATTACHMENT0]);
      }
      this.target(this.blurX);this.quad('bloom',{frame:this.frame.tex,region:this.frame.region,px:[1/this.blurX.vw,0],extract:1});
      this.target(this.blurY);this.quad('bloom',{frame:this.blurX.tex,region:this.blurX.region,px:[0,1/this.blurY.vh],extract:0});
      this.target(null);this.quad('post',{frame:this.frame.tex,bloomMap:this.blurY.tex,region:this.frame.region,bloomRegion:this.blurY.region,speed:speed*motion});
    }
    effects(race,t,speed,demo){
      const {gates,obstacles}=race.course;
      const gl=this.gl,{eye,up,right,ahead,ship,turbo}=this.vars;
      let data=this.effectData,used=0;
      const vertex=(p,c,u,v)=>{
        if(used+8>data.length){
          const bigger=new Float32Array(data.length*2);bigger.set(data);data=bigger;
        }
        data[used++]=p[0];data[used++]=p[1];data[used++]=p[2];
        data[used++]=c[0];data[used++]=c[1];data[used++]=c[2];
        data[used++]=u;data[used++]=v;
      };
      function ribbon(a,b,dx,dy,c,d=c,va=0,vb=0) {
        const p=plus(a,dx),q=plus(a,mul(dx,-1)),u=plus(b,dy),v=plus(b,mul(dy,-1));
        vertex(p,c,1,va);vertex(q,c,-1,va);vertex(v,d,-1,vb);
        vertex(p,c,1,va);vertex(v,d,-1,vb);vertex(u,d,1,vb);
      }
      function glow(p,w,h,c){
        const u=mul(up,h),r=mul(right,w);
        ribbon(plus(p,u),plus(p,mul(u,-1)),r,r,c,c,1,-1);
      }
      function streak(a,b,w,color) {
        const line=mul(norm(cross(plus(a,mul(b,-1)),plus(a,mul(eye,-1)))),w);
        ribbon(a,b,line,mul(line,.14),color,[0,0,0]);
      }
      for(const {origin,model,id} of this.craft){
        const point=p=>plus(origin,turn(model,p)),isPlayer=id<0;
        const base=isPlayer?[.025,.476,1.]:[1,.26,.012],core=isPlayer?[.72,.98,1.]:[1,.82,.36];
        for(const [x,y,z] of engines){
          const p=point([x,y,z-.27]);
          const braking=isPlayer&&race.brake!==0&&Math.sign(x)===race.brake;
          const jet=braking?[1,.21,.018]:base;
          const heat=braking?[1,.53,.07]:core;
          const stacked=isPlayer?smooth(.87,1.52,abs(race.bank)):0;
          const f=(x?.78:.91)*(.955+.045*sin(t*57+x*17))*(1-stacked*.32);
          const length=braking?2.65:isPlayer?(5.6+9*speed+turbo*5)*(1-stacked*.17):7.9;
          const lead=point([x,y,z-1.35]);
          const tail=point([x*1.035,y+.06,z-length]);
          // A camera-facing plume keeps a finite width at a 90 degree roll.
          const axis=plus(tail,mul(p,-1));
          const across=norm(cross(axis,plus(eye,mul(p,-1))));
          glow(p,f*2.38,f*2.19,mul(jet,.94));
          glow(p,f*.92,f*.92,heat);
          glow(p,4.44,.119,mul(jet,.54-stacked*.24));
          ribbon(p,lead,mul(across,.72*f),mul(across,1.01*f),heat,heat);
          ribbon(lead,tail,mul(across,1.02*f),mul(across,.25*f),mul(heat,1.09),mul(jet,.17));
          ribbon(p,tail,mul(across,1.71*f),mul(across,1.02*f),mul(jet,.87),[0,0,0]);
          ribbon(p,tail,mul(across,2.19*f),mul(across,1.69*f),mul(jet,.275),[0,0,0]);
        }
        if(isPlayer)for(const s of [-1,1]){
          const p=point([s*5.54,.27,-3.76]);
          const braking=race.brake===s;
          const color=braking?[1,.21,.01]:race.edge?[.78,.38,1]:[.07,.84,1];
          glow(p,braking?1.72:.92,braking?1.42:.71,color);
          streak(p,point([s*5.66,.27,-10-4*turbo]),braking?.24:.103,color);
          if(braking)for(let j=0;j<5;j++){
            const k=(t*6+j*.21)%1;
            streak(point([s*(5.61+k),.4,-3.9-k*3]),point([s*(6.1+k),.6,-6-k*4]),.063,[1,.41,.03]);
          }
        }
      }
      for(const g of gates) {
        const dist=g.z-ship[2];
        if(dist<0||dist>475)continue;
        const k=(1-smooth(200,475,dist));
        for(let j=0;j<46;j++){
          const a=j*PI/23;
          glow([center(g.z)+g.x+cos(a)*g.radius,g.y+sin(a)*g.radius,g.z-1.29],4.21,4.21,[0,.143*k,.195*k]);
        }
      }
      for(const p of obstacles)if(p.z>ship[2]&&p.z<420+ship[2]){
        if(p.slot){
          for(const s of [-1,1])for(let j=0;j<9;j++){
            glow([center(p.z)+s*(p.halfGap+.36),1+j*3.5,p.z-3.3],3.5,6,[.23,.06,.42]);
          }
        }else glow([center(p.z)+p.x,p.top,p.z-3.5],9,4,[.96,.207,.025]);
      }
      const tr=demo?t*127:race.z;
      for(let i=0;i<this.particles.length;i++){
        const [u,v,w,l]=this.particles[i];
        const depth=1+((u*83-tr*.56)%83+83)%83;
        const off=mul(right,(l<.5?-1:1)*(6+v*21));
        const p=plus(plus(plus(eye,mul(ahead,depth)),off),mul(up,(w-.53)*21));
        const a=(.08+.17*l+turbo*.34)*speed*(1-depth/84);
        streak(p,plus(p,mul(ahead,4+8*speed)),.023+.026*v,[a*.79,a*.90,a]);
        if(race.damage>0.035 && i<52){
          const t1=1-race.damage;
          const hot=plus(ship,[(u-.5)*t1*17,(w-.5)*t1*9,-2-l*11*t1]);
          streak(hot,plus(hot,[0,-.33,2]),.082,mul([1.9,.68,.12],race.damage));
        }
      }
      gl.depthMask(false);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);
      this.use('glow');
      gl.bindBuffer(gl.ARRAY_BUFFER,this.fx.vbo);
      if(data!==this.effectData){
        this.effectData=data;
        gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.STREAM_DRAW);
      }
      if(used)gl.bufferSubData(gl.ARRAY_BUFFER,0,data,0,used);
      this.fx.count=used/8;this.draw(this.fx);
      gl.depthMask(true);gl.disable(gl.BLEND);
    }
  }
  R.Renderer=Renderer;
})(Rush);
