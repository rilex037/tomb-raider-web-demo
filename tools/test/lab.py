import sys, json, subprocess, time, urllib.request, os, signal
from playwright.sync_api import sync_playwright
from PIL import Image, ImageDraw
poses=json.loads(sys.argv[1]); out=sys.argv[2]; views=sys.argv[3] if len(sys.argv)>3 else 'FS'
srv=subprocess.Popen(["npx","vite","--port","4200","--host"],cwd=".",stdout=open("/tmp/vite.log","w"),stderr=subprocess.STDOUT,stdin=subprocess.DEVNULL,start_new_session=True)
try:
    for i in range(40):
        try: urllib.request.urlopen("http://localhost:4200/",timeout=1); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b=p.chromium.launch(args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
        pg=b.new_page(viewport={'width':640,'height':520}); logs=[]; pg.on('pageerror',lambda e:logs.append(str(e))); pg.on('console',lambda m:logs.append(m.text) if m.type=='error' else None)
        pg.goto("http://localhost:4200/?course"); pg.wait_for_timeout(5500)
        pg.evaluate("""()=>{const a=window.app; a.flags.hud=false; document.getElementById('keys').style.display='none'; document.getElementById('lr-status').style.display='none';
          a.lara.tick=()=>{}; a.lara.renderFrame=()=>{}; a.editorMode=true; a.triggerEditor.setMode(false); a.editor.setMode(false); a.editor.panel.style.display='none';
          a.lara.warp(new a.lara.pos.constructor(20,0,-30),0); a.lara.rig.root.visible=false; a.wadRig.root.visible=true; a.wadRig.root.position.set(20,0,-30);
          a.triggerEditor.root.visible=false; a.ambient=1.0; a.lights=[]; window.buf=new Float32Array(63);
          a.camera.getCamera().fov=40; a.camera.getCamera().updateProjectionMatrix();}""")
        tiles=[]
        for ai,fr in poses:
            row=[]
            for v in views:
                pg.evaluate("""([ai,fr,v])=>{const a=window.app; if(ai<0){window.buf.fill(0); for(let j=0;j<15;j++) window.buf[3+j*4+3]=1; window.buf[1]=0.9;} else {const an=a.wad.anims[ai]; a.wad.sample(ai, an.fs+fr, window.buf);} a.wadRig.apply(window.buf);
                  const c=a.editorCam; const T=new a.lara.pos.constructor(20,0.85,-30);
                  if(v==='F'){c.pos.set(20+2.6,1.15,-30+4.4);} else if(v==='S'){c.pos.set(20+5,1.0,-30);} else if(v==='B'){c.pos.set(20,1.2,-30-5);} else {c.pos.set(20,1.0,-30+5);}
                  const d=T.clone().sub(c.pos); c.yaw=Math.atan2(d.x,d.z); c.pitch=-Math.atan2(d.y,Math.hypot(d.x,d.z));
                  c.update(0); a.renderer.render(a.sceneManager.getScene(),a.camera.getCamera());}""",[ai,fr,v])
                pg.wait_for_timeout(120)
                pg.screenshot(path='/tmp/_t.png',clip={'x':120,'y':60,'width':400,'height':420})
                im=Image.open('/tmp/_t.png').convert('RGB').resize((260,273)); d=ImageDraw.Draw(im); d.text((6,4),f'anim {ai} +{fr}',fill=(255,255,0)); row.append(im)
            tiles.append(row)
        W=260*len(views); H=273; cols=3; rows=(len(tiles)+cols-1)//cols
        sheet=Image.new('RGB',(W*cols,H*rows))
        for i,row in enumerate(tiles):
            for j,im in enumerate(row): sheet.paste(im,((i%cols)*W+j*260,(i//cols)*H))
        sheet.save(out); print('errors:',logs[:5]); b.close()
finally: os.killpg(os.getpgid(srv.pid), signal.SIGKILL)
