(()=>{
const a=window.app, L=a.lara;
const E=()=>({up:false,down:false,left:false,right:false,walk:false,jump:false,action:false,roll:false,crouch:false});
window.H={
  put(x,y,z,yaw){L.warp(new (L.pos.constructor)(x,y,z),yaw); a.triggers.active=false;},
  run(secs,inp,watch){ const seq=[]; let last=''; const n=Math.round(secs*60);
    for(let i=0;i<n;i++){ L.input=Object.assign(E(),typeof inp==='function'?inp(i/60,L):inp); L.enabled=true; const an=L.anim; L.tick(1/60);
      const key=L.state+'/'+L.anim; if(key!==last){seq.push(L.state+'#'+L.anim+'@'+(i/60).toFixed(2)); last=key;} if(watch) watch(L,i/60); }
    return seq; },
  info(){return {state:L.state,anim:L.anim,x:+L.pos.x.toFixed(2),y:+L.pos.y.toFixed(2),z:+L.pos.z.toFixed(2),hp:L.health}},
};
return 'ok';})()
