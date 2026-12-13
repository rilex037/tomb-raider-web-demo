import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export async function load(url, context, nextLoad) {
  if (/\.glsl(\?raw)?$/.test(url)) {
    const src = await readFile(fileURLToPath(url.replace(/\?raw$/, '')), 'utf8');
    return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(src) + ';' };
  }
  return nextLoad(url, context);
}
