(()=>{ const out=[]; const a=window.app, L=a.lara; let s;
const plat=[[18,22],[23,27],[29,33],[36,40],[44,48],[53,57],[63,67]];
for(const [i,grab] of [[3,false],[4,false],[5,false],[5,true],[6,true]].slice(0,4)){ const edge=plat[i][1], gap=plat[i+1][0]-edge; let jumped=false,tj=0;
  H.put(edge-3.6,0,10,Math.PI/2); H.run(0.2,{});
  s=H.run(5,(t,l)=>{ if(!jumped&&l.pos.x>=edge-0.15){jumped=true;tj=t;} return {up:!jumped||t<tj+0.6, jump:jumped&&t<tj+0.3, action:grab&&jumped}; });
  out.push('run jump gap '+gap+(grab?' +grab':'')+': '+JSON.stringify(H.info())+' '+s.slice(-7).join(' ')); }
for(const [i,grab] of [[1,false],[2,false],[3,false],[3,true],[4,true]]){ const edge=plat[i][1], gap=plat[i+1][0]-edge; H.put(edge-0.15,0,10,Math.PI/2); H.run(0.3,{});
  s=H.run(4,(t)=>({up:t<0.6,jump:t<0.6,action:grab&&t>0.4})); out.push('standing jump gap '+gap+(grab?' +grab':'')+': '+JSON.stringify(H.info())+' '+s.slice(0,8).join(' ')); }
H.put(-2,0,24,0); H.run(0.3,{}); s=H.run(2,(t)=>({roll:t<0.1})); out.push('roll: '+JSON.stringify(H.info())+' yaw='+L.yaw.toFixed(2)+' '+s.join(' '));
H.put(9,0,-5.5,Math.PI); H.run(0.2,{}); s=H.run(2.2,(t,l)=>({action:true,up:l.state==='STOP'||l.state==='RUN_FORWARD'||l.state==='JUMP_UP'})); out.push('hang: '+JSON.stringify(H.info()));
s=H.run(2,{}); out.push('release: '+JSON.stringify(H.info())+' '+s.join(' ')+' land='+JSON.stringify(L.lastLand));
return out;})()
