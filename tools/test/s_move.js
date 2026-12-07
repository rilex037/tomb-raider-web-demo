(()=>{ const out=[]; const L=window.app.lara;
const dirTest=(label,inp,secs=1.2)=>{ H.put(-8,0,20,0); H.run(0.3,{}); const p0=L.pos.clone(); const seq=H.run(secs,inp);
  const dx=L.pos.x-p0.x, dz=L.pos.z-p0.z; out.push(label+': d=('+dx.toFixed(2)+','+dz.toFixed(2)+') yaw='+L.yaw.toFixed(2)+' '+seq.slice(0,5).join(' ')); };
// facing +z (yaw 0): forward=+z, left=+x, back=-z
dirTest('Down (hop back)',{down:true}); dirTest('Shift+Down (walk back)',{down:true,walk:true}); dirTest('Shift+Left (step left, expect +x)',{left:true,walk:true}); dirTest('Shift+Right (step right, expect -x)',{right:true,walk:true});
for(const [k,inp] of [['jump back',{down:true,jump:true}],['jump left',{left:true,jump:true}],['jump right',{right:true,jump:true}],['jump fwd',{up:true,jump:true}],['jump up',{jump:true}]]){
  H.put(-8,0,20,0); H.run(0.3,{}); const p0=L.pos.clone(); let air=0; const seq=H.run(2.2,(t)=>({...inp, jump:t<0.5, up:inp.up&&t<0.5,down:inp.down&&t<0.5,left:inp.left&&t<0.5,right:inp.right&&t<0.5}),(l)=>{if(l.airborne)air++});
  out.push(k+': d=('+(L.pos.x-p0.x).toFixed(2)+','+(L.pos.z-p0.z).toFixed(2)+') '+seq.slice(0,4).join(' ')); }
// walk to an edge with Shift: pit east of plaza starts x=18 (platform 18..22 at z 8..12, plaza ends x=18? plaza top y=0 to x=18)
H.put(14,0,10,Math.PI/2); H.run(0.3,{}); let s=H.run(6,{up:true,walk:true}); out.push('walk toward pit edge (Shift): '+JSON.stringify(H.info())+' '+s.slice(-4).join(' '));
H.put(14,0,10,Math.PI/2); H.run(0.3,{}); s=H.run(6,{up:true}); out.push('run toward pit edge: '+JSON.stringify(H.info())+' '+s.slice(-4).join(' '));
// crouch + crawl through the 1 m tunnel (x 9..11, z 20..24), enter along +z
H.put(10,0,18.5,0); H.run(0.3,{}); H.run(0.15,{crouch:true}); H.run(0.8,{}); out.push('crouched: '+JSON.stringify(H.info()));
s=H.run(6,{up:true}); out.push('crawl through tunnel: '+JSON.stringify(H.info())+' '+s.slice(0,6).join(' '));
H.run(0.15,{crouch:true}); s=H.run(1.5,{}); out.push('toggle crouch inside tunnel (cannot stand): '+JSON.stringify(H.info()));
s=H.run(4,{up:true}); out.push('crawl out: '+JSON.stringify(H.info())+' '+s.slice(-4).join(' '));
H.run(0.15,{crouch:true}); s=H.run(1.5,{}); out.push('stand after tunnel: '+JSON.stringify(H.info()));
// vertical jump beside a 1.5m block (box i=2 at x[-4,-2], h1.5; front face z=-7): stand 0.2 from face, hold Up during rise
H.put(-3,0,-6.75,Math.PI); H.run(0.3,{}); let maxY=0; s=H.run(3,(t)=>({jump:t<0.4,up:t>0.4&&t<1.0}),(l)=>{maxY=Math.max(maxY,l.pos.y)}); out.push('vertical jump + hold Up beside 1.5 m block: '+JSON.stringify(H.info())+' apex '+maxY.toFixed(2)+' '+s.join(' '));
return out;})()
