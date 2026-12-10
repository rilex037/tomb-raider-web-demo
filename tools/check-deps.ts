import * as fs from 'node:fs';
import * as path from 'node:path';

// Enforces the module rules (npm run check:deps):
//   1. a module imports only the modules listed below, and only through their index (`@/modules/<name>`)
//   2. inside its own folder a module may use any of its own files
//   3. `lara` imports nothing but `three`, so the folder can be lifted into another project
const ALLOWED: Record<string, string[]> = {
  lara: [], look: [], level: ['look'], hud: [], triggers: ['lara'], input: ['lara'], render: ['lara', 'level', 'look'],
  debug: ['lara', 'input'], editor: ['lara', 'level', 'triggers', 'input', 'look'],
};
const EXTERNAL_OK = new Set(['three']);

const problems: string[] = [];
const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));

for (const mod of Object.keys(ALLOWED)) {
  for (const file of walk(`src/modules/${mod}`)) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)) {
      const spec = m[1];
      if (spec.startsWith('@/modules/')) {
        const [other, ...rest] = spec.slice('@/modules/'.length).split('/');
        if (other === mod) continue;
        if (!ALLOWED[mod].includes(other)) problems.push(`${file}: ${mod} must not depend on ${other} (${spec})`);
        else if (rest.length) problems.push(`${file}: import ${other} through its index, not ${spec}`);
      } else if (spec.startsWith('@/')) problems.push(`${file}: modules must not import app code (${spec})`);
      else if (spec.startsWith('.')) problems.push(`${file}: use the @/ alias, not ${spec}`);
      else if (!EXTERNAL_OK.has(spec.split('/')[0]) && mod === 'lara') problems.push(`${file}: lara may only import three (${spec})`);
    }
  }
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('module dependencies ok');
