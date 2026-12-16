import * as fs from "node:fs";
import { replayHeadless } from "../tools/headless/replay";

// Regression test: replay a recorded run headless and require it to be identical to the recorded run AND to the
// golden output (every frame's pose / animation / speed and every grab / climb decision).
//
//   npm test                 compare
//   npm run test:update      rewrite the golden file after an INTENTIONAL gameplay change
const FIXTURES = "test/fixtures";
const cases = [
  "crouch-fall",
  "phantom-ledge",
  "side-jump-at-wall",
  "hang-drop-catch",
  "falls-short",
  "standing-jump-too-far",
  "run-jump-grab",
  "low-platform-grab",
  "run-jump-fast-fall-grab",
  "sloped-ledge-shimmy-climb",
].map((name) => ({
  name,
  zip: `${FIXTURES}/aaa.zip`,
  rec: `${FIXTURES}/${name}.rec.json`,
  golden: `${FIXTURES}/${name}.golden.json`,
}));
const update = process.argv.includes("--update");

let failed = false;
for (const c of cases) {
  const r = await replayHeadless(c.zip, c.rec);
  if (update) {
    fs.writeFileSync(c.golden, JSON.stringify({ out: r.out, log: r.trace }));
    console.log(`updated ${c.golden}`);
    continue;
  }

  const g = JSON.parse(fs.readFileSync(c.golden, "utf8")) as {
    out: unknown[][];
    log: string[];
  };
  const problems: string[] = [];
  if (r.first >= 0)
    problems.push(`diverges from the recording at frame ${r.first}`);
  if (r.out.length !== g.out.length)
    problems.push(`frame count ${r.out.length} != golden ${g.out.length}`);
  const n = Math.min(r.out.length, g.out.length);
  for (let i = 0; i < n; i++) {
    if (JSON.stringify(r.out[i]) !== JSON.stringify(g.out[i])) {
      problems.push(
        `frame ${i}: ${JSON.stringify(r.out[i])} != golden ${JSON.stringify(g.out[i])}`,
      );
      break;
    }
  }
  if (r.trace.length !== g.log.length)
    problems.push(`trace entries ${r.trace.length} != golden ${g.log.length}`);
  else
    for (let i = 0; i < g.log.length; i++)
      if (r.trace[i] !== g.log[i]) {
        problems.push(`trace ${i} differs:\n  ${r.trace[i]}\n  ${g.log[i]}`);
        break;
      }

  if (problems.length) {
    failed = true;
    console.error(`FAIL ${c.name}\n  ` + problems.join("\n  "));
  } else
    console.log(
      `ok   ${c.name}  ${r.out.length} frames, ${r.trace.length} trace entries identical`,
    );
}
process.exit(failed ? 1 : 0);
