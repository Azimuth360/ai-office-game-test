// Node has no importmap, so map the bare specifier "three" to the vendored build.
import { registerHooks } from 'node:module';

const url = new URL('../vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    return specifier === 'three' ? { url, format: 'module', shortCircuit: true } : nextResolve(specifier, context);
  },
});
