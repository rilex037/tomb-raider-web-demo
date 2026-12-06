(()=>{ const out=[]; const L=window.app.lara;
H.put(-8,0,15,0); let s=H.run(0.5,{}); out.push('idle: '+JSON.stringify(H.info())+' '+s.join(' '));
let x0=L.pos.z; s=H.run(2.0,(t)=>({up:t<1.5})); out.push('run 1.5s then release: '+JSON.stringify(H.info())+' dz='+(L.pos.z-x0).toFixed(2)+' '+s.join(' '));
H.put(-8,0,15,0); H.run(0.3,{}); x0=L.pos.z; s=H.run(2.0,(t)=>({up:true,walk:true})); out.push('walk 2s: dz='+(L.pos.z-x0).toFixed(2)+' '+s.slice(0,6).join(' '));
H.put(-8,0,15,0); H.run(0.3,{}); let air=0; const p0=L.pos.clone(); let maxY=0; s=H.run(3,(t)=>({up:t>0.2&&t<0.8,jump:t>0.2&&t<0.8}),(l)=>{ if(l.airborne){air++;maxY=Math.max(maxY,l.pos.y)} }); out.push('standing jump: dist='+Math.hypot(L.pos.x-p0.x,L.pos.z-p0.z).toFixed(2)+' airTicks='+(air/2)+' apex='+maxY.toFixed(2)+' '+s.join(' '));
H.put(-8,0,10,0); H.run(0.3,{}); s=H.run(3.5,(t)=>({up:t<2.4,jump:t>1.0&&t<1.3}),(l)=>{ if(l.airborne){air++;} }); out.push('running jump: '+JSON.stringify(H.info())+' '+s.join(' '));
return out;})()
