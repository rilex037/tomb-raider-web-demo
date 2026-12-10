// Node loader hook: lets `import x from './file.glsl?raw'` work outside Vite (headless tools and tests).
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

registerHooks({
  load(url, ctx, next) {
    if (/\.glsl(\?raw)?$/.test(url)) {
      const src = readFileSync(fileURLToPath(url.replace(/\?raw$/, '')), 'utf8');
      return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(src) + ';' };
    }
    return next(url, ctx);
  },
});
