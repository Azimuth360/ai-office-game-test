// Minimal fake WebGL renderer used by every render-core test. It records draw
// and dispose calls, pixel ratios and sizes without touching a real GPU.

/**
 * Creates a fake renderer object.
 * @param {object} [options]
 */
export function createFakeGl(options = {}) {
  const calls = {
    render: 0,
    dispose: 0,
    setPixelRatio: 0,
    setSize: 0,
    pixelRatios: [],
    sizes: [],
  };
  const gl = {
    options,
    calls,
    info: { render: { calls: 0 } },
    shadowMap: { enabled: false },
    outputColorSpace: null,
    lastScene: null,
    lastCamera: null,
    setPixelRatio(value) {
      calls.setPixelRatio += 1;
      calls.pixelRatios.push(value);
    },
    setSize(width, height, updateStyle) {
      calls.setSize += 1;
      calls.sizes.push([width, height, updateStyle]);
    },
    render(scene, camera) {
      calls.render += 1;
      gl.info.render.calls += 1;
      gl.lastScene = scene;
      gl.lastCamera = camera;
    },
    dispose() {
      calls.dispose += 1;
      gl.disposed = true;
    },
  };
  return gl;
}

/**
 * Creates a glFactory that records its options and returns one fake renderer.
 * @param {{ canvas?: object|null }} [options]
 */
export function createFakeGlFactory(options = {}) {
  const factoryCalls = [];
  const gl = createFakeGl(options);
  function factory(received) {
    factoryCalls.push(received);
    gl.options = received;
    return gl;
  }
  return { gl, factory, factoryCalls };
}
