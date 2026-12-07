(()=>{ const out=[]; const L=window.app.lara; let s;
H.put(9,0,-5.5,Math.PI); H.run(0.2,{}); s=H.run(2.4,(t,l)=>({action:true,up:l.state==='STOP'||l.state==='RUN_FORWARD'||l.state==='JUMP_UP'}));
out.push('hang: '+JSON.stringify(H.info()));
let x0=L.pos.x; s=H.run(0.9,{action:true,left:true}); out.push('shimmy LEFT: dx='+(L.pos.x-x0).toFixed(2)+' (facing -z, her left = -x) '+s.join(' '));
s=H.run(0.5,{action:true}); x0=L.pos.x; s=H.run(0.9,{action:true,right:true}); out.push('shimmy RIGHT: dx='+(L.pos.x-x0).toFixed(2)+' (expect +x) '+s.join(' '));
// hang then pull up with low ceiling? (tested on user map separately)
return out;})()
