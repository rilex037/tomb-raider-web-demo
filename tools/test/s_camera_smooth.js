(()=>{ const a=window.app, L=a.lara, cam=a.camera.getCamera(); const out={};
for(const mode of ['interpolated (new)','sim position (old)']){
  H.put(-11,0,27,Math.PI/2); a.triggers.active=false; a.chase.snap(); a.chase.yaw=Math.PI/2; a.inputHandler.keys.clear(); a.inputHandler.keys.add('KeyW');
  const dt=1/60; const mv=[], cv=[]; let lp=null, lc=null;
  for(let i=0;i<420;i++){ a.stepSim(dt); L.renderFrame();
    const rp=a.wadRig.root.position;
    if(mode.startsWith('sim')){ const save=rp.clone(); rp.copy(L.pos); a.chase.update(cam,L,a.world,{dx:0,dy:0,wheel:0},dt,true); rp.copy(save); } else a.chase.update(cam,L,a.world,{dx:0,dy:0,wheel:0},dt,true);
    const p=rp.clone(), c=cam.position.clone(); if(lp&&i>150){ mv.push(p.distanceTo(lp)/dt); cv.push(c.distanceTo(lc)/dt); } lp=p; lc=c; }
  a.inputHandler.keys.clear();
  const stat=(v)=>{ const m=v.reduce((p,c)=>p+c,0)/v.length; const sd=Math.sqrt(v.reduce((p,c)=>p+(c-m)**2,0)/v.length); return `mean ${m.toFixed(2)} m/s  sd ${sd.toFixed(3)}  cv ${(sd/m).toFixed(3)}`; };
  out[mode]={model:stat(mv),camera:stat(cv)}; }
return out; })()
