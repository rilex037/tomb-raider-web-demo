(()=>{ const out=[]; const a=window.app, L=a.lara;
// ramps
for(let i=0;i<4;i++){ H.put(-1.5,0,3.5+4*i,Math.PI/2); H.run(0.2,{}); let maxY=0; const seq=H.run(5,{up:true},(l)=>{maxY=Math.max(maxY,l.pos.y)}); out.push(['14°','27°','37°','45°'][i]+' ramp: '+JSON.stringify(H.info())+' maxY='+maxY.toFixed(2)+' '+seq.slice(0,7).join(' ')); }
H.put(2.0,1.6,11.5,Math.PI/2); let s=H.run(3,{}); out.push('dropped on 37°: '+JSON.stringify(H.info())+' '+s.join(' '));
// gaps (running jump from edge) : plat edges
const plat=[[18,22],[23,27],[29,33],[36,40],[44,48],[53,57],[63,67]];
for(const [i,grab] of [[3,false],[4,false],[5,false],[5,true]]){ const edge=plat[i][1], gap=plat[i+1][0]-edge; let jumped=false,tj=0;
  H.put(edge-5,0,10,Math.PI/2); H.run(0.2,{});
  s=H.run(5,(t,l)=>{ if(!jumped&&l.pos.x>=edge-0.1){jumped=true;tj=t;} return {up:!jumped||t<tj+0.6, jump:jumped&&t<tj+0.3, action:grab&&jumped}; });
  out.push('run jump gap '+gap+(grab?' +grab':'')+': '+JSON.stringify(H.info())+' '+s.slice(-6).join(' ')); }
// standing jump from rest at edge
for(const [i,grab] of [[1,false],[2,false],[3,false],[3,true]]){ const edge=plat[i][1], gap=plat[i+1][0]-edge; H.put(edge-0.15,0,10,Math.PI/2); H.run(0.3,{});
  s=H.run(4,(t)=>({up:t<0.6,jump:t<0.6,action:grab&&t>0.4})); out.push('standing jump gap '+gap+(grab?' +grab':'')+': '+JSON.stringify(H.info())+' '+s.slice(0,8).join(' ')); }
// shimmy + release (3.5 m box at x=9, hangs)
H.put(9,0,-5.5,Math.PI); H.run(0.2,{}); const climbing=(t,l)=>({action:true,up:(l.state==='STOP'||l.state==='RUN_FORWARD'||l.state==='JUMP_UP'||l.state==='GRABBING')&&l.state!=='GRABBING'});
s=H.run(2.2,(t,l)=>({action:true,up:l.state!=='HANG'&&l.anim!==97&&l.state!=='GRABBING'})); out.push('hang: '+JSON.stringify(H.info()));
let x0=L.pos.x; s=H.run(0.8,{action:true,left:true}); out.push('shimmy left: dx='+(L.pos.x-x0).toFixed(2)+' '+s.join(' '));
x0=L.pos.x; s=H.run(0.8,{action:true,right:true}); out.push('shimmy right: dx='+(L.pos.x-x0).toFixed(2)+' '+s.join(' '));
s=H.run(2,{}); out.push('release: '+JSON.stringify(H.info())+' '+s.join(' ')+' land='+JSON.stringify(L.lastLand));
// falls
for(const h of [3,4.5,6,8,10]){ H.put(-2,h,24,0); H.run(0.1,{}); L.animSet?0:0; H.run(3,{}); out.push('fall '+h+' m (placed in air): hp='+L.health+' '+JSON.stringify(L.lastLand)+' '+L.state); }
// roll
H.put(-2,0,24,0); H.run(0.3,{}); s=H.run(2,(t)=>({roll:t<0.1})); out.push('roll: '+JSON.stringify(H.info())+' yaw='+L.yaw.toFixed(2)+' '+s.join(' '));
return out;})()
