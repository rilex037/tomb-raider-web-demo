// Lets `import x from './file.glsl?raw'` work outside Vite (headless tools and tests).
// Uses module.register (async hooks, separate thread) instead of registerHooks: the sync registerHooks API in
// Node 22.20 throws "Expected a string... got null" whenever a hook calls next() for a CommonJS module.
import { register } from 'node:module';

register('./glsl-loader.mjs', import.meta.url);
