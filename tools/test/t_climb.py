import sys, json, subprocess, time, urllib.request, os, signal
from playwright.sync_api import sync_playwright
srv=subprocess.Popen(["npx","vite","--port","4200","--host"],cwd=".",stdout=open("/tmp/vite.log","w"),stderr=subprocess.STDOUT,stdin=subprocess.DEVNULL,start_new_session=True)
try:
    for i in range(40):
        try: urllib.request.urlopen("http://localhost:4200/",timeout=1); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b=p.chromium.launch(args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
        pg=b.new_page(viewport={'width':960,'height':540})
        logs=[]; pg.on('console', lambda m: logs.append(m.type+': '+m.text)); pg.on('pageerror', lambda e: logs.append('PAGEERR: '+str(e)))
        pg.goto("http://localhost:4200/?course"); pg.wait_for_timeout(5000)
        pg.evaluate(open('tools/test/harness.js').read())
        scen=open(sys.argv[1]).read()
        r=pg.evaluate(scen)
        for row in (r if isinstance(r,list) else [r]): print(row)
        if len(sys.argv)>2: pg.screenshot(path=sys.argv[2])
        for l in logs:
            if 'error' in l.lower() or 'PAGEERR' in l: print(l)
        b.close()
finally:
    os.killpg(os.getpgid(srv.pid), signal.SIGKILL)
