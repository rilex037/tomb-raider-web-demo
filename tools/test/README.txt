Headless movement tests (Playwright). From the project root:
  python3 tools/test/t_climb.py tools/test/s_climb.js   # ledges 0.5-4.0 m on the ?course level
  python3 tools/test/t_climb.py tools/test/s_gaps.js    # standing/running jumps, with and without Action
  python3 tools/test/t_climb.py tools/test/s_all.js     # ramps, slide, gaps, shimmy, falls, roll
  python3 tools/test/t_climb.py tools/test/s_smoke.js
  python3 tools/test/lab.py '[[103,0],[0,11],[97,20]]' sheet.png FS    # contact sheet: [anim index, frame offset]
Needs: pip install playwright pillow && playwright install chromium. Scenarios drive window.app.lara through H.run / H.put (harness.js).
