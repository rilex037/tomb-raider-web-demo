(()=>{ const a=window.app, L=a.lara, w=a.world; const R=0.195;
const cands=[]; const seen=new Set();
for(let x=-5;x<=13;x+=0.5) for(let z=-10;z<=9;z+=0.5){
  // standable floor points (several levels): sample floor under several head heights
  for(const top of [1.2,3,5]){ const f=w.floor(x,z,top,-3); if(!f||f.ny<0.95) continue; const key=x+','+z+','+f.y.toFixed(1); if(seen.has(key)) continue; seen.add(key);
    for(const ang of [0,Math.PI/2,Math.PI,-Math.PI/2]){ const dx=Math.sin(ang), dz=Math.cos(ang);
      const hit=w.ray(x,f.y+0.9,z,dx,0,dz,0.55); if(!hit||Math.abs(hit.ny)>0.35) continue; 
      const nl=Math.hypot(hit.nx,hit.nz); const t=w.floor(hit.x-hit.nx/nl*0.15,hit.z-hit.nz/nl*0.15,f.y+3.8,f.y+0.6); if(!t||t.ny<0.8) continue; const rel=t.y-f.y; if(rel<0.75||rel>3.75) continue;
      // stand point exactly 0.2 from the wall, facing it
      const sx=hit.x+hit.nx/nl*0.2, sz=hit.z+hit.nz/nl*0.2; const ff=w.floor(sx,sz,f.y+0.4,f.y-0.4); if(!ff) continue;
      cands.push({x:sx,y:ff.y,z:sz,yaw:Math.atan2(-hit.nx/nl,-hit.nz/nl),rel,wall:[hit.nx.toFixed(2),hit.ny.toFixed(2),hit.nz.toFixed(2)]}); } } }
// de-dup by position
const uniq=[]; const k2=new Set(); for(const c of cands){ const k=c.x.toFixed(1)+','+c.z.toFixed(1)+','+c.y.toFixed(1)+','+c.yaw.toFixed(1); if(!k2.has(k)){k2.add(k);uniq.push(c);} }
const results={ok:0,fail:0}; const fails=[];
for(const c of uniq){ H.put(c.x,c.y,c.z,c.yaw); H.run(0.4,{}); const y0=L.pos.y;
  const seq=H.run(3.2,{up:true,action:true}); const started=seq.some(s=>/#(50|42|26|410|97|96)@|CLIMB|HANG|REACH|JUMP_UP/.test(s)) || Math.abs(L.pos.y-c.y)>0.4;
  if(started) results.ok++; else { results.fail++; fails.push(Object.assign({seq:seq.slice(0,4).join(' ')},c)); } }
return {total:uniq.length, results, fails:fails.slice(0,40).map(f=>`rel=${f.rel.toFixed(2)} at (${f.x.toFixed(2)},${f.y.toFixed(2)},${f.z.toFixed(2)}) yaw=${f.yaw.toFixed(2)} wall n=${f.wall} -> ${f.seq}`)};})()
