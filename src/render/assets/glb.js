// Safe .glb inspection and parsing on top of the vendored GLTFLoader.
// The loader is imported dynamically so Version 1 pages never request it.
const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const ALLOWED_EXTENSIONS = new Set([
  'EXT_texture_webp',
  'KHR_materials_emissive_strength',
  'KHR_texture_transform',
]);

/** Kinds of parts in the order they build on each other: [loader name, JSON list]. */
const PART_KINDS = Object.freeze([
  ['bufferView', 'bufferViews'], ['accessor', 'accessors'], ['texture', 'textures'],
  ['material', 'materials'], ['mesh', 'meshes'], ['camera', 'cameras'],
]);

/**
 * Loader plugin that loads one kind of part after the other before the scene. On its own GLTFLoader starts them
 * together, and in a damaged file one part can then fail with nobody listening. The page shows its error box for
 * such an unhandled rejection. The loader keeps what is loaded here, so nothing is done twice.
 * @param {object} parser the GLTFParser
 * @returns {{ name: string, beforeRoot: () => Promise<void> }}
 */
function loadPartsInOrder(parser) {
  return {
    name: 'FR_parts_in_order',
    async beforeRoot() {
      for (const [kind, list] of PART_KINDS) {
        const parts = parser.json[list] ?? [];
        // The inner async function turns a synchronous throw into a rejection that Promise.all handles.
        await Promise.all(parts.map(async (_part, index) => parser.getDependency(kind, index)));
      }
    },
  };
}

/**
 * Returns a byte view over an ArrayBuffer or ArrayBufferView, or null.
 * @param {unknown} buffer
 * @returns {Uint8Array|null}
 */
function bytesOf(buffer) {
  if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer);
  if (ArrayBuffer.isView(buffer)) {
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }
  return null;
}

/**
 * Copies a view into an ArrayBuffer, leaving a real ArrayBuffer untouched.
 * @param {unknown} buffer
 * @returns {ArrayBuffer}
 */
function toArrayBuffer(buffer) {
  if (buffer instanceof ArrayBuffer) return buffer;
  if (ArrayBuffer.isView(buffer)) {
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  }
  return new ArrayBuffer(0);
}

/**
 * Checks an extension name list and appends problems for every unsupported one.
 * @param {unknown} list
 * @param {string} label
 * @param {string[]} problems
 */
function checkExtensions(list, label, problems) {
  if (list === undefined) return;
  if (!Array.isArray(list)) {
    problems.push(`glb: ${label} must be an array`);
    return;
  }
  for (const name of list) {
    if (typeof name !== 'string') {
      problems.push(`glb: ${label} contains a non-string extension`);
    } else if (!ALLOWED_EXTENSIONS.has(name)) {
      problems.push(`glb: ${label} uses refused extension "${name}"`);
    }
  }
}

/**
 * Checks that no buffer or image asks the loader to fetch an external URI.
 * @param {unknown} list
 * @param {string} kind
 * @param {string[]} problems
 */
function checkUris(list, kind, problems) {
  if (list === undefined) return;
  if (!Array.isArray(list)) {
    problems.push(`glb: ${kind} must be an array`);
    return;
  }
  list.forEach((definition, index) => {
    if (definition && typeof definition === 'object'
      && Object.prototype.hasOwnProperty.call(definition, 'uri')) {
      problems.push(`glb: ${kind} ${index} must not have a uri`);
    }
  });
}

/**
 * Inspects a glTF binary without Three.js. Never throws; returns the parsed
 * JSON when it could be read and a list of every problem found.
 * @param {unknown} buffer an ArrayBuffer or view holding a .glb
 * @returns {{ json: object|null, problems: string[] }}
 */
export function inspectGlb(buffer) {
  const problems = [];
  let json = null;
  try {
    const bytes = bytesOf(buffer);
    if (!bytes) {
      return { json: null, problems: ['glb: buffer must be an ArrayBuffer'] };
    }
    const length = bytes.byteLength;
    if (length < 12) {
      return { json: null, problems: ['glb: header is cut short'] };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = view.getUint32(0, true);
    const version = view.getUint32(4, true);
    const declaredLength = view.getUint32(8, true);
    if (magic !== GLB_MAGIC) problems.push('glb: wrong magic');
    if (version !== 2) problems.push(`glb: unsupported version ${version}`);
    if (declaredLength !== length) {
      problems.push(`glb: header length ${declaredLength} does not match buffer length ${length}`);
    }
    if (length < 20) {
      problems.push('glb: JSON chunk is missing');
    } else {
      const chunkLength = view.getUint32(12, true);
      const chunkType = view.getUint32(16, true);
      if (chunkType !== CHUNK_JSON) {
        problems.push('glb: first chunk is not JSON');
      } else if (chunkLength === 0) {
        problems.push('glb: JSON chunk is empty');
      } else if (20 + chunkLength > length) {
        problems.push('glb: JSON chunk is cut short');
      } else {
        try {
          const text = new TextDecoder().decode(bytes.subarray(20, 20 + chunkLength));
          const parsed = JSON.parse(text);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            json = parsed;
          } else {
            problems.push('glb: JSON chunk is not an object');
          }
        } catch (error) {
          const message = error && error.message ? error.message : 'unreadable';
          problems.push(`glb: JSON chunk is not valid JSON (${message})`);
        }
      }
    }
    if (json) {
      checkUris(json.buffers, 'buffer', problems);
      // Only buffer 0 is inside the file. For any other one GLTFLoader would fetch the page itself.
      if (Array.isArray(json.buffers) && json.buffers.length > 1) {
        problems.push('glb: only one buffer is allowed');
      }
      checkUris(json.images, 'image', problems);
      checkExtensions(json.extensionsUsed, 'extensionsUsed', problems);
      checkExtensions(json.extensionsRequired, 'extensionsRequired', problems);
    }
  } catch (error) {
    const message = error && error.message ? error.message : 'unreadable buffer';
    problems.push(`glb: ${message}`);
  }
  return { json, problems };
}

/**
 * Inspects and parses a .glb with the vendored GLTFLoader.
 * Rejects when inspection finds problems or the loader fails.
 * @param {ArrayBuffer|ArrayBufferView} buffer
 * @param {{ plugins?: Function[] }} [options]
 * @returns {Promise<{ scene: object, animations: object[] }>}
 */
export async function parseGlb(buffer, { plugins = [] } = {}) {
  const { problems } = inspectGlb(buffer);
  if (problems.length > 0) {
    throw new Error(`invalid glb: ${problems.join('; ')}`);
  }
  const source = toArrayBuffer(buffer);
  const { GLTFLoader } = await import('../../../vendor/three/examples/jsm/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  loader.register(loadPartsInOrder);
  if (Array.isArray(plugins)) {
    for (const plugin of plugins) loader.register(plugin);
  }
  const gltf = await new Promise((resolve, reject) => {
    loader.parse(source, '', resolve, reject);
  });
  const scene = gltf.scene ?? null;
  // GLTFLoader loads meshes before nodes, so three can rename a mesh node
  // ("SM_Crate_Wood" becomes "SM_Crate_Wood_1"). Restore the authored names.
  if (scene && typeof scene.traverse === 'function') {
    scene.traverse((node) => {
      if (node && node.userData && typeof node.userData.name === 'string') {
        node.name = node.userData.name;
      }
    });
  }
  return {
    scene,
    animations: Array.isArray(gltf.animations) ? gltf.animations : [],
  };
}
