'use strict';
(function(R){
  const {Mesh,transform,turn,plus,clamp,slope}=R;
  const {sin,cos,atan,PI}=Math;

  // Eye point inside the canopy. The ship and the horizon roll around the
  // same longitudinal axis. The comfort setting stabilizes the horizon.
  function pilotCamera(race,ship,time,aspect,calm){
    const {z,x,vx,vy,bank,brake,damage}=race;
    const frame=transform(atan(slope(z)),vy*.006+.018,bank);
    const eye=plus(ship,turn(frame,[0,1.47,.73]));
    const roll=bank*(calm?.20:1);
    const shake=calm?0:damage*.028;
    const look=atan(slope(z+32))+vx*.0016-x*.0012+brake*.012;
    const pitch=-.065+vy*.0032+sin(time*47)*shake;
    const axes=transform(look,pitch,roll+shake*cos(time*35));
    const fov=70+clamp(race.speed/1050)*5+race.boost*(calm?1:7)+Math.max(0,1-aspect)*22;
    return {eye,axes,pitch,roll,fov};
  }

  // The pivot is the rear face of each drive. Project the same articulated
  // assembly into camera space for the visor, leaving the sight line clear.
  function motorMount(r,side,time,calm,base,basis,visor){
    const left=side<0;
    const power=left?r.powerL:r.powerR,heat=left?r.heatL:r.heatR;
    const phase=left?r.phaseL:r.phaseR,lift=left?r.liftL:r.liftR;
    const brake=clamp((R.CRUISE-power)/(R.CRUISE-R.BRAKED));
    const boost=clamp((power-R.CRUISE)/(1-R.CRUISE));
    const jitter=calm?0:sin(time*36+side*2)*(.011+.013*boost+.045*r.damage);
    const y=lift*.39+jitter+.12*brake;
    const z=boost*.23-brake*.34;
    const flex=calm?0:sin(time*3.8+side)*.021;
    let mount=[side*(4.03+flex),-.32+y,5.7+z],scale=1;
    if(visor){
      const [fx,fy]=visor;
      // Preserve lateral clearance on phones, avoid cutting off the lower
      // shrouds on ultrawide displays. FOV changes still convey acceleration.
      const depth=clamp(5.88*fx,4.8,9.6);
      scale=clamp(.84*depth/(5.88*fx),.61,1.38);
      mount=[side*((depth/fx)*.686+flex),-.238*depth/fy+y,depth+z];
    }
    const joint=transform(side*(.065-.073*brake),.055+lift*.073+brake*.044,
      side*(.093+brake*.12)+jitter*.47,scale);
    const model=[];
    for(let i=0;i<9;i+=3){
      const sign=i===0?side:1;
      for(let j=0;j<3;j++)model.push(sign*(basis[j]*joint[i]+basis[j+3]*joint[i+1]+basis[j+6]*joint[i+2]));
    }
    return {side,model,origin:plus(base,turn(basis,mount)),power,brake,boost,
      motor:[power,r.cooling?1:heat,phase]};
  }

  // Cabin space, in metres relative to the pilot. Depth varies across each
  // facet, from the near instrument binnacle to the far canopy arches.
  function buildCockpit(aspect){
    const mesh=new Mesh();
    const body=[.089,.129,.18],trim=[.28,.359,.422],gasket=[.027,.048,.077],
          steel=[.57,.66,.69],light=[.10,.89,1],amber=[1,.57,.145],deep=[.02,.086,.128];
    const portrait=aspect<1;
    for(const s of [-1,1]){
      function pt(u,v,z){
        return [s*(1-2*u)*z*aspect,(1-2*v)*z,z];
      }
      function quad(a,b,c,d,col,mat=10){mesh.quad(pt(...a),pt(...b),pt(...c),pt(...d),col,mat);}
      function strip(line,du,dv,dz,col,mat=10){
        const shift=([u,v,z])=>[u+du,v+dv,z+dz];
        const out=line.map(shift);
        for(let i=1;i<line.length;i++)quad(line[i-1],line[i],out[i],out[i-1],col,mat);
        return out;
      }
      function panel(u,v,w,h,z,col,mat=10,slant=0){
        quad([u,v,z],[u+w,v,z],[u+w+slant,v+h,z],[u+slant,v+h,z],col,mat);
      }
      // Layered canopy posts, double seals and inset power strips.
      const base=[[.225,-.04,1.73],[.107,.074,1.54],[.033,.218,1.22],[-.012,.397,1.04],
                  [-.018,.612,.92],[.016,.719,.84],[.142,.87,.77]];
      let band=base;
      for(const [w,d,c] of [[-.073,.02,gasket],[.068,-.11,trim],[.009,-.04,body],[.026,.014,gasket],
                            [.006,.03,steel],[.013,.06,body],[.005,.03,gasket]]){
        band=strip(band,w,0,d,c);
      }
      for(let i=1;i<base.length;i++){
        const a=base[i-1],b=base[i];
        const at=(t,width)=>[a[0]*(1-t)+b[0]*t+width,a[1]*(1-t)+b[1]*t,a[2]*(1-t)+b[2]*t-.19];
        strip([at(.09,.012),at(.89,.012)],.003,0,0,light,11);
        if(i===2||i===5)for(let j=0;j<4;j++){
          const t=.10+j*.124;
          quad(at(t,.021),at(t,.032),at(t+.048,.032),at(t+.048,.021),j===0?amber:trim,j===0?11:10);
        }
      }
      // Dark side consoles, raised perimeter and a separate centre display.
      const y=portrait?.80:.824;
      let fascia=[[-.04,.681,.87],[.083,.754,1.04],[.197,y-.036,1.10],[.301,y+.061,.96],
                  [.341,y+.061,.98],[.411,y,1.12],[.501,y,1.20]];
      for(const [h,d,c,mat] of [[.006,-.02,steel,10],[.016,-.09,trim,10],[.006,-.012,gasket,10],
          [.004,-.007,light,12],[.024,-.13,body,10],[.012,-.022,trim,10],[.029,-.034,gasket,10],
          [.011,-.051,body,10],[.242,-.14,gasket,10]]){
        fascia=strip(fascia,0,h,d,c,mat);
      }
      const screen=[[.339,y+.082,.632],[.411,y+.013,.78],[.501,y+.013,.813]];
      let inset=strip(screen,0,.006,-.016,body);
      inset=strip(inset,0,.006,-.012,steel);
      strip(inset,0,.219,-.14,deep);
      // Shrouded instrument bays with cooling fins and illuminated rails.
      panel(-.01,y+.043,.208,.21,.547,deep);
      panel(-.01,y+.032,.211,.01,.541,trim);
      panel(.192,y+.035,.017,.19,.532,body,10,.055);
      panel(.192,y+.035,.003,.19,.525,light,12,.055);
      for(let i=0;i<7;i++){
        panel(.259+i*.006,y+.12-i*.004,.025,.009,.48,trim,10,.004);
      }
      for(let i=0;i<6;i++){
        panel(.352+i*.009,y+.117-i*.009,.005,.016,.526,i<4?light:amber,12,.003);
        panel(.22+i*.008,y+.091+i*.005,.005,.017,.531,i<4?amber:steel,i<4?11:10,.004);
      }
      panel(.345,y+.166,.051,.006,.51,light,11);
      panel(.413,y+.046,.032,.003,.571,light,11);
      for(const [u,v] of [[.206,y+.087],[.295,y+.164],[.339,y+.16],[.077,.185]]){
        const p=pt(u,v,.466);
        mesh.arc(...p,.002,.009,.002,0,2*PI,8,trim,10);
        mesh.arc(...p,0,.003,0,0,2*PI,6,gasket,10);
      }
    }
    return mesh;
  }
  Object.assign(R,{pilotCamera,buildCockpit,motorMount});
})(Rush);
