// Rim light: a bright edge that keeps bombs and characters readable against busy floors.
//
// It is added to three's own lit materials, so shadows, textures, vertex colours and instancing keep working:
//   const rim = createRim();                      // one per view
//   const body = rim.apply(new THREE.MeshStandardMaterial({ color: '#1C2338' }));
//   rim.setArena(arena.id);                       // in load()
//   rim.setZoom(frame.zoom);                      // every frame, in update()
//
// Every material shares one set of uniforms, so a frame costs three number writes and never recompiles a shader.
import * as THREE from 'three';

/** Rim colour per arena. Spec 08 section 2.2, plus plain white for graybox and a dusk tone for wickwell. */
export const RIM_COLORS = Object.freeze({
  graybox: '#FFFFFF', mossgear: '#FFF4C4', tidelock: '#FFFFFF', cinderkettle: '#FFE3B8',
  nullspire: '#DCEBFF', wickwell: '#FFE0C2', clockloft: '#FFF6DC',
});

export const RIM = Object.freeze({
  strength: Object.freeze([0.35, 0.65]), // at the closest zoom, and with a whole 36 m arena in view
  power: Object.freeze([3.2, 2.3]), // a lower power is a wider rim, so it still covers a pixel on a 14 px Mini
});

const MARK = '#include <opaque_fragment>'; // three writes the lit colour here, before tone mapping and fog
const DECLARE = '#include <common>';

const DECLARE_GLSL = /* glsl */`${DECLARE}
uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uRimPower;
uniform float uRimScale;`;

// `normal` and `vViewPosition` exist in every material listed below. The rim is stronger on top, as if the
// light came from behind and above, which is the side the fixed camera sees against the floor.
const APPLY_GLSL = /* glsl */`{
  vec3 rimView = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);
  float rimEdge = 1.0 - clamp(dot(normal, rimView), 0.0, 1.0);
  float rimSky = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)) * 0.5 + 0.5;
  outgoingLight += uRimColor * (pow(rimEdge, uRimPower) * uRimStrength * uRimScale * mix(0.35, 1.0, rimSky));
}
${MARK}`;

const supported = (m) => m.isMeshStandardMaterial || m.isMeshPhongMaterial || m.isMeshLambertMaterial || m.isMeshToonMaterial;

/** Puts the rim into a three fragment shader. Throws if the shader has no place for it. */
export function injectRim(fragmentShader) {
  for (const mark of [DECLARE, MARK]) {
    if (fragmentShader.split(mark).length !== 2) throw new Error(`rim: expected exactly one "${mark}" in the shader`);
  }
  return fragmentShader.replace(DECLARE, () => DECLARE_GLSL).replace(MARK, () => APPLY_GLSL);
}

/** One rim light shared by any number of materials. */
export function createRim() {
  const uniforms = {
    uRimColor: { value: new THREE.Color(RIM_COLORS.graybox) },
    uRimStrength: { value: RIM.strength[0] },
    uRimPower: { value: RIM.power[0] },
  };
  const lit = new WeakSet();

  return {
    uniforms,

    /**
     * Adds the rim to a lit material and returns it. Call it once, before the first frame.
     * `material.clone()` does not carry the rim over, so clone first and apply after.
     * @template {THREE.Material} M
     * @param {M} material   Standard, Physical, Phong, Lambert or Toon
     * @param {{scale?: number}} [options]   above 1 for a stronger rim, such as 1.4 on a Mini
     * @returns {M}
     */
    apply(material, { scale = 1 } = {}) {
      if (!supported(material)) throw new TypeError(`rim: ${material?.type ?? material} has no lighting to add a rim to`);
      if (lit.has(material)) return material;
      lit.add(material);
      const before = material.onBeforeCompile;
      const keyBefore = material.customProgramCacheKey();
      const uRimScale = { value: scale };
      material.onBeforeCompile = function onBeforeCompile(shader, renderer) {
        before.call(this, shader, renderer);
        Object.assign(shader.uniforms, uniforms, { uRimScale });
        shader.fragmentShader = injectRim(shader.fragmentShader);
      };
      // Without its own key, three could hand this material a program compiled without the rim.
      material.customProgramCacheKey = () => `rim|${keyBefore}`;
      return material;
    },

    /** @param {string} arenaId */
    setArena(arenaId) {
      uniforms.uRimColor.value.set(RIM_COLORS[arenaId] ?? RIM_COLORS.graybox);
    },

    /** @param {number} zoom   `frame.zoom` from the renderer: 0 close, 1 with the whole arena in view */
    setZoom(zoom) {
      const t = Number.isFinite(zoom) ? Math.min(1, Math.max(0, zoom)) : 0;
      uniforms.uRimStrength.value = RIM.strength[0] + (RIM.strength[1] - RIM.strength[0]) * t;
      uniforms.uRimPower.value = RIM.power[0] + (RIM.power[1] - RIM.power[0]) * t;
    },
  };
}
