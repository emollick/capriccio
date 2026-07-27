import * as THREE from 'three'

// ============================================================================
// Engraved surface materials.
//
// The hatching lives HERE, in world space, anchored to the stone itself —
// that's what keeps it rock-stable while the camera moves. The post pass only
// adds outlines and paper. Brightness (sun × shadow × baked tone) is banded
// into: clean paper → single hatch → crosshatch → dense near-black.
//
// Every merged geometry that uses these materials MUST carry an `aTone`
// attribute: vec2(ao, age). Builders in kit.ts always write it.
// ============================================================================

export const shared = {
  uHatchFreq: { value: 3.1 },           // line pairs per meter
  uInkCol: { value: new THREE.Color('#241d12') },
  uCutting: { value: 0 },               // 1 while the section plane is active
  uHatchGain: { value: 1.0 },
  // analytic light model mirror — lets the shader recover "how much SUN does
  // this fragment actually see" from lambert's summed lighting, which is what
  // engraving ink density really follows
  uSunDirW: { value: new THREE.Vector3(0.5, 0.7, 0.3) },
  uSunLum: { value: 1.0 },              // luminance sun adds at NdotL=1 (post-BRDF)
  uAmbSky: { value: 0.3 },              // luminance of hemi sky term
  uAmbGround: { value: 0.15 },
  uDebugView: { value: 0 },             // 1=bb 2=sunVis 3=directLum 4=b
}

// Call whenever sun/hemisphere change.
export function syncLightModel(sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight) {
  const lum = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
  shared.uSunDirW.value.copy(sun.position).sub(sun.target.position).normalize()
  const RP = 1 / Math.PI
  shared.uSunLum.value = sun.intensity * lum(sun.color) * RP
  shared.uAmbSky.value = hemi.intensity * lum(hemi.color) * RP
  shared.uAmbGround.value = hemi.intensity * lum(hemi.groundColor) * RP
}

const VERT_CHUNK = /* glsl */ `
#include <fog_vertex>
{
  vec4 cwp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    cwp = instanceMatrix * cwp;
  #endif
  cwp = modelMatrix * cwp;
  vWorldPosE = cwp.xyz;
  vec3 cwn = objectNormal;
  #ifdef USE_INSTANCING
    cwn = mat3(instanceMatrix) * cwn;
  #endif
  vWorldNormalE = normalize(mat3(modelMatrix) * cwn);
  vToneE = aTone;
}
`

const FRAG_PARS = /* glsl */ `
varying vec3 vWorldPosE;
varying vec3 vWorldNormalE;
varying vec2 vToneE;
uniform float uHatchFreq;
uniform vec3 uInkCol;
uniform float uCutting;
uniform float uHatchGain;
uniform vec3 uSunDirW;
uniform float uSunLum;
uniform float uAmbSky;
uniform float uAmbGround;
uniform vec3 uStoneCol;
uniform float uJointAlpha;
uniform float uCourseH;
uniform float uDebugView;
uniform float uLocalGain;

float eHash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float eNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = eHash21(i), b = eHash21(i + vec2(1,0));
  float c = eHash21(i + vec2(0,1)), d = eHash21(i + vec2(1,1));
  return mix(mix(a,b,u.x), mix(c,d,u.x), u.y);
}

float lineAA(float s, float duty) {
  float w = fwidth(s);
  if (w > 0.62) return duty * 0.85;        // too dense on screen → flat tone, no moiré
  float f = fract(s);
  float d = abs(f - 0.5);
  float hw = duty * 0.5;
  float v = 1.0 - smoothstep(hw - w, hw + w, d);
  return v;
}

float hatchLine(vec2 co, vec2 dir, float freq, float duty, float wob) {
  float s = dot(co, dir) * freq;
  s += (eNoise(co * 0.31) - 0.5) * wob;    // hand-cut waviness
  return lineAA(s, duty);
}

float hatchTri(vec3 wp, vec3 aw, vec2 dir, float freq, float duty, float wob) {
  return aw.z * hatchLine(wp.xy, dir, freq, duty, wob)
       + aw.x * hatchLine(wp.zy, dir, freq, duty, wob)
       + aw.y * hatchLine(wp.xz, dir, freq, duty, wob);
}

// distance-adaptive hatching: line spacing tracks viewing distance in powers
// of two (crossfaded like mip levels) so strokes stay engraving-fine up close
// and remain visible far away — while staying anchored to the stone
float hatchAdaptive(vec3 wp, vec3 aw, vec2 dir, float freq, float duty, float wob, float lvA, float lvB, float lf) {
  float a = hatchTri(wp, aw, dir, freq * lvA, duty, wob);
  float b = hatchTri(wp, aw, dir, freq * lvB, duty, wob * 0.5);
  return mix(a, b, lf);
}

// masonry joints + per-block tonal patchwork
vec2 masonry(vec3 wp, vec3 n, float b) {
  vec3 an = abs(n);
  float ink = 0.0;
  float blockTone = 0.0;
  float ch = uCourseH;
  if (an.y > 0.72 && ch > 1.8) {
    // natural ground: sparse engraved flecks + contour lines on any tilt
    vec2 co = wp.xz;
    float s = dot(co, normalize(vec2(1.0, 0.42))) * 1.6;
    float dash = lineAA(s, 0.2);
    float mask = smoothstep(0.58, 0.78, eNoise(co * 0.16));
    ink = dash * mask * 0.5;
    // contour lines where the ground genuinely tilts (strata edges only)
    float tilt = 1.0 - n.y;
    float cw = fwidth(wp.y) + 0.02;
    float cf = abs(fract(wp.y / 2.3) - 0.5) * 2.3;
    float contour = 1.0 - smoothstep(0.03, 0.03 + cw, cf);
    float cfade = 1.0 - smoothstep(0.25, 0.75, cw);   // dissolve in the distance
    ink = max(ink, contour * smoothstep(0.16, 0.42, tilt) * 0.5 * cfade);
    blockTone = (eNoise(co * 0.05) - 0.5) * 1.4;
  } else if (an.y > 0.72) {
    // pavement grid
    float g = 2.35;
    vec2 co = wp.xz;
    vec2 f = abs(fract(co / g) - 0.5) * g;
    float d = min(f.x, f.y);
    float w = fwidth(wp.x + wp.z) + 0.012;
    ink = 1.0 - smoothstep(0.015, 0.015 + w, d);
    blockTone = eHash21(floor(co / g)) - 0.5;
  } else {
    // wall courses
    float along = an.x > an.z ? wp.z : wp.x;
    float course = floor(wp.y / ch);
    float fy = abs(fract(wp.y / ch) - 0.5) * ch;
    float wy = fwidth(wp.y) + 0.012;
    float hJoint = 1.0 - smoothstep(0.014, 0.014 + wy, ch * 0.5 - fy);
    float stag = mod(course, 2.0) * 1.05;
    float vx = abs(fract((along + stag) / 2.1) - 0.5) * 2.1;
    float wx = fwidth(along) + 0.012;
    float vJoint = 1.0 - smoothstep(0.012, 0.012 + wx, vx);
    ink = max(hJoint, vJoint * 0.8);
    blockTone = eHash21(vec2(course, floor((along + stag) / 2.1))) - 0.5;
  }
  return vec2(ink, blockTone);
}
`

// Replaces <opaque_fragment>. `outgoingLight` holds lambert lighting by now.
// We recover the fragment's true SUN EXPOSURE (NdotL × shadow visibility) by
// subtracting the analytic hemisphere term — ink density follows sun, the way
// an engraver actually works: light = bare paper, shadow = dense burin work.
const FRAG_ENGRAVE = /* glsl */ `
{
  float b = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));

  vec3 wn = normalize(vWorldNormalE);
  float ndl = dot(wn, normalize(uSunDirW));
  float ambHere = mix(uAmbGround, uAmbSky, wn.y * 0.5 + 0.5);
  float directLum = max(b - ambHere, 0.0);
  float sunVis = ndl > 0.03 ? clamp(directLum / max(uSunLum * ndl, 1e-4), 0.0, 1.0) : 0.0;

  // exposure: how much sun this surface sees (0 = full shade / cast shadow)
  float bb = sunVis * pow(clamp(ndl, 0.0, 1.0), 0.68);
  bb *= vToneE.x;                        // baked AO pulls pockets into shade
  // ambient rescue: open upward faces in shadow stay a touch lighter than
  // enclosed undersides
  float openness = clamp(ambHere / max(uAmbSky, 1e-4), 0.0, 1.0);

  vec3 aw = pow(abs(wn), vec3(5.0));
  aw /= (aw.x + aw.y + aw.z);

  float freq = uHatchFreq;
  float gain = uHatchGain * uLocalGain;
  float c1 = (1.0 - smoothstep(0.38, 0.58, bb)) * gain;
  float c2 = (1.0 - smoothstep(0.18, 0.38, bb)) * gain;
  float c3 = (1.0 - smoothstep(0.05, 0.18, bb)) * gain;
  c3 *= mix(1.0, 0.82, openness * 0.7);

  // stroke density tracks viewing distance (see hatchAdaptive)
  float distE = distance(cameraPosition, vWorldPosE);
  float llog = log2(88.0 / max(distE, 0.4));
  float lvf = clamp(llog, -1.6, 5.2);
  float lvA = exp2(floor(lvf));
  float lvB = lvA * 2.0;
  float lf = fract(lvf);

  float l0 = hatchTri(vWorldPosE, aw, normalize(vec2(1.0, 0.52)), freq * 0.55, 0.16, 0.6);
  float l1 = hatchAdaptive(vWorldPosE, aw, normalize(vec2(1.0, 0.62)), freq, 0.28, 0.5, lvA, lvB, lf);
  float l2 = hatchAdaptive(vWorldPosE, aw, normalize(vec2(-0.66, 1.0)), freq * 1.07, 0.32, 0.5, lvA, lvB, lf);
  float l3 = hatchAdaptive(vWorldPosE, aw, normalize(vec2(1.0, -0.13)), freq * 1.55, 0.44, 0.35, lvA, lvB, lf);

  // faint tooth on mid-lit stone so nothing reads as smooth plastic
  float ink = l0 * 0.12 * (1.0 - smoothstep(0.55, 0.85, bb)) * uHatchGain;
  ink = max(ink, l1 * min(c1, 1.0) * 0.85);
  ink = 1.0 - (1.0 - ink) * (1.0 - l2 * min(c2, 1.0) * 0.9);
  ink = 1.0 - (1.0 - ink) * (1.0 - l3 * min(c3, 1.0) * 0.93);
  ink = max(ink, min(c3, 1.0) * (0.72 - openness * 0.18));  // deep-shade floor

  vec2 mas = masonry(vWorldPosE, wn, bb);
  float jointFade = 0.35 + 0.65 * smoothstep(0.2, 0.5, bb);
  ink = max(ink, mas.x * uJointAlpha * jointFade);

  float age = vToneE.y;
  vec3 stone = uStoneCol * (0.90 + 0.10 * smoothstep(0.2, 0.9, bb));
  stone *= 1.0 + mas.y * 0.085;
  stone *= mix(vec3(1.0), vec3(0.88, 0.83, 0.72), age * 0.85);

  vec3 engraved = mix(stone, uInkCol, clamp(ink, 0.0, 1.0));

  // section poché: interior of cut solids reads as dark diagonal-lined mass
  if (uCutting > 0.5 && !gl_FrontFacing) {
    float s = (vWorldPosE.x + vWorldPosE.y * 1.3 + vWorldPosE.z) * 5.0;
    float pl = lineAA(s, 0.32);
    engraved = mix(vec3(0.16, 0.13, 0.10), vec3(0.32, 0.28, 0.22), pl);
  }

  if (uDebugView > 0.5) {
    if (uDebugView < 1.5) engraved = vec3(bb);
    else if (uDebugView < 2.5) engraved = vec3(sunVis);
    else if (uDebugView < 3.5) engraved = vec3(directLum);
    else engraved = vec3(b);
  }

  gl_FragColor = vec4(engraved, diffuseColor.a);
}
`

export interface StoneOpts {
  stone?: string           // base color
  jointAlpha?: number      // masonry joint darkness 0..1
  courseH?: number         // masonry course height (m)
  side?: THREE.Side
  gain?: number            // band-ink multiplier (distant silhouettes go low)
}

export function makeEngravedMaterial(opts: StoneOpts = {}): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    side: opts.side ?? THREE.DoubleSide,   // doubles as section-cut poché
    fog: true,
  })
  const stoneCol = new THREE.Color(opts.stone ?? '#e8e0cb')
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHatchFreq = shared.uHatchFreq
    shader.uniforms.uInkCol = { value: shared.uInkCol.value }
    shader.uniforms.uCutting = shared.uCutting
    shader.uniforms.uHatchGain = shared.uHatchGain
    shader.uniforms.uSunDirW = shared.uSunDirW
    shader.uniforms.uSunLum = shared.uSunLum
    shader.uniforms.uAmbSky = shared.uAmbSky
    shader.uniforms.uAmbGround = shared.uAmbGround
    shader.uniforms.uStoneCol = { value: stoneCol }
    shader.uniforms.uJointAlpha = { value: opts.jointAlpha ?? 0.34 }
    shader.uniforms.uCourseH = { value: opts.courseH ?? 1.02 }
    shader.uniforms.uDebugView = shared.uDebugView
    shader.uniforms.uLocalGain = { value: opts.gain ?? 1 }

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aTone;\nvarying vec3 vWorldPosE;\nvarying vec3 vWorldNormalE;\nvarying vec2 vToneE;')
      .replace('#include <fog_vertex>', VERT_CHUNK)

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
      .replace('#include <opaque_fragment>', FRAG_ENGRAVE)
  }
  // ensure distinct program per option set
  mat.customProgramCacheKey = () =>
    `engraved|${opts.stone ?? ''}|${opts.jointAlpha ?? 0.34}|${opts.courseH ?? 1.02}|${opts.gain ?? 1}`
  return mat
}

// ---------------------------------------------------------------------------

export function makeMaterials() {
  const stone = makeEngravedMaterial({ stone: '#e8e0cb', jointAlpha: 0.34, courseH: 1.02 })
  const stoneOld = makeEngravedMaterial({ stone: '#e2d9c0', jointAlpha: 0.42, courseH: 0.88 })
  const rock = makeEngravedMaterial({ stone: '#ded6c2', jointAlpha: 0.4, courseH: 2.3 })
  const timber = makeEngravedMaterial({ stone: '#d3bf9c', jointAlpha: 0.16, courseH: 0.42 })
  const plaster = makeEngravedMaterial({ stone: '#eee6d2', jointAlpha: 0.07 })
  const green = makeEngravedMaterial({ stone: '#6b7a5e', jointAlpha: 0 })
  const fabric = makeEngravedMaterial({ stone: '#a2604f', jointAlpha: 0 })
  const distant = makeEngravedMaterial({ stone: '#e7e0cf', jointAlpha: 0.1, courseH: 1.5, gain: 0.34 })

  const gold = new THREE.MeshPhongMaterial({
    color: '#d1a63c', emissive: '#7a5a12', specular: '#fff3c0',
    shininess: 70, fog: true,
  })

  const window = new THREE.MeshBasicMaterial({ color: '#231d12', fog: true })

  const figure = new THREE.MeshLambertMaterial({ color: '#332c22', fog: true })

  const ghost = new THREE.MeshBasicMaterial({
    color: '#5d6c7b', transparent: true, opacity: 0.42,
    depthWrite: false, fog: false,
  })
  const ghostBad = new THREE.MeshBasicMaterial({
    color: '#8a4a3a', transparent: true, opacity: 0.4,
    depthWrite: false, fog: false,
  })

  // Water: near-still. A whisper of drift, no shadow reception (the moving
  // sun makes shadow acne strobe on thin horizontal discs), and polygon
  // offset so basins never z-fight their stone.
  const water = new THREE.MeshLambertMaterial({
    color: '#9fb6b4', fog: true,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  water.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedTime
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWpW;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvWpW = (modelMatrix * vec4(transformed,1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
varying vec3 vWpW;
float wHash(vec2 p){ p=fract(p*vec2(234.34,435.345)); p+=dot(p,p+34.23); return fract(p.x*p.y); }
float wNoise(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*(3.0-2.0*f);
  float a=wHash(i),b=wHash(i+vec2(1,0)),c=wHash(i+vec2(0,1)),d=wHash(i+vec2(1,1));
  return mix(mix(a,b,u.x),mix(c,d,u.x),u.y); }`)
      .replace('#include <opaque_fragment>', `{
  float flow = wNoise(vWpW.xz * 0.5 + vec2(uTime * 0.05, uTime * 0.02));
  float streak = sin((vWpW.x + vWpW.z) * 1.2 + flow * 2.2 + uTime * 0.11);
  float lines = smoothstep(0.86, 0.99, streak) * 0.05;
  vec3 col = outgoingLight * (1.0 - lines);
  gl_FragColor = vec4(col, diffuseColor.a);
}`)
  }

  return { stone, stoneOld, rock, timber, plaster, green, fabric, distant, gold, window, figure, ghost, ghostBad, water }
}

export const sharedTime = { value: 0 }

export type Mats = ReturnType<typeof makeMaterials>

// Warm emissive window/lantern material — brightness driven by dusk.
export function makeGlowMaterial(): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: '#ffcf7a', fog: false })
  m.toneMapped = false
  return m
}

