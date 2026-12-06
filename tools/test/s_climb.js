(()=>{ const out=[]; const xs=[-9,-6,-3,0,3,6,9,12], hs=[0.5,1,1.5,2,2.5,3,3.5,4];
for(let i=0;i<8;i++){ H.put(xs[i],0.0,-5.5,Math.PI); H.run(0.3,{});
  const seq=H.run(7,(t,l)=>({up:t<5,action:t<5}));
  out.push('h='+hs[i]+' '+JSON.stringify(H.info())+' '+seq.slice(0,12).join(' ')); }
return out;})()
