(()=>{ const out=[]; const L=window.app.lara; let s;
H.put(10,0,18.5,0); H.run(0.3,{}); H.run(0.15,{crouch:true}); H.run(0.8,{});
s=H.run(7,{up:true}); out.push('crawl through tunnel: '+JSON.stringify(H.info())+' '+s.slice(0,4).join(' ')+' ... '+s.slice(-3).join(' '));
s=H.run(0.15,{crouch:true}); s=H.run(1.5,{}); out.push('toggle inside/after tunnel: '+JSON.stringify(H.info()));
H.put(10,0,21,0); H.run(0.3,{}); H.run(0.15,{crouch:true}); H.run(1,{}); out.push('crouched inside tunnel: '+L.state); H.run(0.15,{crouch:true}); H.run(1.5,{}); out.push('try to stand inside tunnel: '+L.state+' (must stay crouched)');
s=H.run(3,{down:true}); out.push('crawl back: '+JSON.stringify(H.info())+' '+s.slice(0,5).join(' '));
// walk off a real platform edge (platform 18..22 at z 8..12): start at x=18.6
H.put(18.6,0,10,Math.PI/2); H.run(0.3,{}); s=H.run(5,{up:true,walk:true}); out.push('Shift-walk to platform edge: '+JSON.stringify(H.info())+' '+s.slice(-3).join(' '));
H.put(18.6,0,10,Math.PI/2); H.run(0.3,{}); s=H.run(5,{up:true}); out.push('run off platform edge: '+JSON.stringify(H.info())+' '+s.slice(-4).join(' '));
return out;})()
