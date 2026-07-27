import * as THREE from 'three'

// ============================================================================
// The Engraving pipeline.
//
// Scene is rendered to an oversampled target (SSAA) with a depth texture.
// A single post pass then:
//   - draws ink outlines from depth + depth-reconstructed-normal discontinuities
//   - fades lines with distance (matched exp2 fog), heavier near the camera
//   - lays the whole image onto "paper": grain, warm tint, vignette
//   - engraves the sky with faint horizontal burin lines near the horizon
// Surface hatching itself lives in the materials (world-space, stable).
// ============================================================================

const POST_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

function buildPostFragment(): string {
  return /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform vec2 uResolution;
uniform float uCameraNear;
uniform float uCameraFar;
uniform mat4 uInvProjection;
uniform mat4 uCameraWorld;
uniform vec3 uSunDir;
uniform float uFogDensity;
uniform vec3 uPaper;
uniform vec3 uInk;
uniform float uDusk;
uniform float uVignette;
uniform float uGrain;
uniform float uLineWeight;

float readDepth(vec2 uv) { return texture2D(tDepth, uv).x; }

vec3 viewPos(vec2 uv, float depth) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 v = uInvProjection * ndc;
  return v.xyz / v.w;
}

float linDepth(float d) {
  float z = d * 2.0 - 1.0;
  return (2.0 * uCameraNear * uCameraFar) / (uCameraFar + uCameraNear - z * (uCameraFar - uCameraNear));
}

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

void main() {
  vec2 px = 1.0 / uResolution;
  float depthC = readDepth(vUv);
  vec3 color = texture2D(tDiffuse, vUv).rgb;

  bool skyC = depthC >= 0.999999;
  float distC = linDepth(depthC);

  vec4 ndcDir = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 vDir = uInvProjection * ndcDir;
  vec3 worldDir = normalize((uCameraWorld * vec4(vDir.xyz / vDir.w, 0.0)).xyz);

  // ============ SKY ============
  if (skyC) {
    vec3 sky = uPaper;
    float elev = worldDir.y;
    // faint horizontal burin lines, denser toward horizon, broken by cloudy noise
    float band = 1.0 - smoothstep(0.02, 0.38, elev);
    float cloud = vnoise(worldDir.xz / max(0.12, abs(worldDir.y)) * 0.35 + vec2(3.7, 9.1));
    cloud = smoothstep(0.35, 0.75, cloud);
    float sunAmt = pow(max(dot(worldDir, uSunDir), 0.0), 18.0);
    float lineY = sin(vUv.y * uResolution.y * 0.9);
    float lines = smoothstep(0.55, 1.0, lineY * lineY);
    float skyInk = band * cloud * lines * 0.075 * (1.0 - sunAmt * 0.9);
    // dusk warms and darkens the paper sky a touch near the sun's side
    vec3 duskTint = mix(vec3(1.0), vec3(1.0, 0.93, 0.82), uDusk * (0.35 + 0.65 * sunAmt));
    sky = sky * duskTint * (1.0 - skyInk);
    sky *= 1.0 - uDusk * 0.16 * (1.0 - sunAmt);
    color = sky;
  } else {
    // ============ INK OUTLINES ============
    float r = uLineWeight;                       // kernel radius in pixels
    vec2 o1 = vec2(px.x, 0.0) * r;
    vec2 o2 = vec2(0.0, px.y) * r;

    float dR = linDepth(readDepth(vUv + o1));
    float dL = linDepth(readDepth(vUv - o1));
    float dU = linDepth(readDepth(vUv + o2));
    float dD = linDepth(readDepth(vUv - o2));

    // depth edge, scaled by distance so far geometry doesn't light up everywhere
    float dEdge = abs(dR - dL) + abs(dU - dD);
    float depthThresh = 0.02 * distC + 0.045;
    float depthEdge = smoothstep(depthThresh, depthThresh * 2.0, dEdge);

    // normal edge from reconstructed positions (creases, arch intrados)
    vec3 pC = viewPos(vUv, depthC);
    float ddRc = readDepth(vUv + o1); float ddLc = readDepth(vUv - o1);
    float ddUc = readDepth(vUv + o2); float ddDc = readDepth(vUv - o2);
    vec3 pR = viewPos(vUv + o1, ddRc);
    vec3 pL = viewPos(vUv - o1, ddLc);
    vec3 pU = viewPos(vUv + o2, ddUc);
    vec3 pD = viewPos(vUv - o2, ddDc);
    vec3 dx = (abs(linDepth(ddRc) - distC) < abs(distC - linDepth(ddLc))) ? (pR - pC) : (pC - pL);
    vec3 dy = (abs(linDepth(ddUc) - distC) < abs(distC - linDepth(ddDc))) ? (pU - pC) : (pC - pD);
    vec3 nC = normalize(cross(dx, dy));

    vec3 nR = normalize(cross(pR - pC, dy));
    vec3 nU = normalize(cross(dx, pU - pC));
    float nEdge = max(1.0 - abs(dot(nC, nR)), 1.0 - abs(dot(nC, nU)));
    float normalEdge = smoothstep(0.16, 0.45, nEdge) * 0.9;

    float edge = max(depthEdge, normalEdge);

    // distance fade (matched exp2 fog) — lines dissolve into haze
    float fogF = 1.0 - exp(-uFogDensity * uFogDensity * distC * distC);
    edge *= (1.0 - fogF * 0.9);
    // near boost: foreground strokes read heavier
    edge *= mix(1.5, 0.8, smoothstep(8.0, 220.0, distC));

    color = mix(color, uInk, clamp(edge, 0.0, 1.0) * 0.92);
  }

  // ============ PAPER ============
  // grain: two frequencies of static screen-space tooth
  float g1 = vnoise(vUv * uResolution * 0.5);
  float g2 = vnoise(vUv * uResolution * 0.11 + 57.0);
  float grain = (g1 - 0.5) * 0.055 + (g2 - 0.5) * 0.035;
  color *= 1.0 + grain * uGrain;

  // slight warm paper tint multiply + dusk warmth
  vec3 tint = mix(vec3(1.0, 0.985, 0.94), vec3(1.0, 0.94, 0.85), uDusk);
  color *= tint;

  // vignette
  vec2 vc = vUv - 0.5;
  float vig = 1.0 - dot(vc, vc) * uVignette;
  color *= vig;

  gl_FragColor = vec4(color, 1.0);
}
`
}

export interface EngravingOpts {
  supersample?: number
}

export class Engraving {
  renderer: THREE.WebGLRenderer
  target: THREE.WebGLRenderTarget
  postMat: THREE.ShaderMaterial
  postScene: THREE.Scene
  postCam: THREE.OrthographicCamera
  ss: number
  paper = new THREE.Color('#efe8d8')
  ink = new THREE.Color('#231d13')
  fogDensity = 0.0021
  private w = 4
  private h = 4

  constructor(container: HTMLElement, opts: EngravingOpts = {}) {
    this.ss = opts.supersample ?? 1.4
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    })
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.NoToneMapping
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.setClearColor(this.paper, 1)
    this.renderer.localClippingEnabled = true
    container.appendChild(this.renderer.domElement)

    const depthTexture = new THREE.DepthTexture(4, 4)
    depthTexture.type = THREE.UnsignedIntType
    this.target = new THREE.WebGLRenderTarget(4, 4, {
      depthTexture,
      depthBuffer: true,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      colorSpace: THREE.SRGBColorSpace,
    })

    this.postMat = new THREE.ShaderMaterial({
      vertexShader: POST_VERT,
      fragmentShader: buildPostFragment(),
      uniforms: {
        tDiffuse: { value: this.target.texture },
        tDepth: { value: depthTexture },
        uResolution: { value: new THREE.Vector2(4, 4) },
        uCameraNear: { value: 0.1 },
        uCameraFar: { value: 1000 },
        uInvProjection: { value: new THREE.Matrix4() },
        uCameraWorld: { value: new THREE.Matrix4() },
        uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.3).normalize() },
        uFogDensity: { value: this.fogDensity },
        uPaper: { value: new THREE.Color(this.paper) },
        uInk: { value: new THREE.Color(this.ink) },
        uDusk: { value: 0 },
        uVignette: { value: 0.42 },
        uGrain: { value: 1.0 },
        uLineWeight: { value: 1.0 },
      },
      depthTest: false,
      depthWrite: false,
    })
    this.postScene = new THREE.Scene()
    this.postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMat)
    quad.frustumCulled = false
    this.postScene.add(quad)

    this.resize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight)
  }

  resize(w: number, h: number) {
    this.w = w; this.h = h
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75)
    this.renderer.setPixelRatio(1)
    this.renderer.setSize(w, h, true)
    const rw = Math.round(w * dpr * this.ss)
    const rh = Math.round(h * dpr * this.ss)
    this.target.setSize(rw, rh)
    this.postMat.uniforms.uResolution.value.set(rw, rh)
    // outline kernel tracks supersample so final weight stays ~constant
    this.postMat.uniforms.uLineWeight.value = Math.max(1.0, dpr * this.ss * 0.78)
  }

  setDusk(d: number) { this.postMat.uniforms.uDusk.value = d }
  setSunDir(v: THREE.Vector3) { this.postMat.uniforms.uSunDir.value.copy(v) }
  setPaper(c: THREE.Color) {
    this.postMat.uniforms.uPaper.value.copy(c)
    this.renderer.setClearColor(c, 1)
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const u = this.postMat.uniforms
    u.uCameraNear.value = camera.near
    u.uCameraFar.value = camera.far
    u.uInvProjection.value.copy(camera.projectionMatrixInverse)
    u.uCameraWorld.value.copy(camera.matrixWorld)
    u.uFogDensity.value = this.fogDensity

    this.renderer.setRenderTarget(this.target)
    this.renderer.render(scene, camera)
    this.lastDraws = this.renderer.info.render.calls
    this.lastTris = this.renderer.info.render.triangles
    this.renderer.setRenderTarget(null)
    this.renderer.render(this.postScene, this.postCam)
  }

  lastDraws = 0
  lastTris = 0

  // Renders at an arbitrary resolution and returns a PNG data URL (for Plates
  // and for headless playtesting — works even when the tab is hidden).
  snap(scene: THREE.Scene, camera: THREE.PerspectiveCamera, outW: number, outH: number): string {
    const prevW = this.w, prevH = this.h
    const prevAspect = camera.aspect
    camera.aspect = outW / outH
    camera.updateProjectionMatrix()

    const rw = Math.round(outW * this.ss)
    const rh = Math.round(outH * this.ss)
    this.target.setSize(rw, rh)
    this.postMat.uniforms.uResolution.value.set(rw, rh)

    const out = new THREE.WebGLRenderTarget(outW, outH, {
      colorSpace: THREE.SRGBColorSpace,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    })
    const u = this.postMat.uniforms
    u.uCameraNear.value = camera.near
    u.uCameraFar.value = camera.far
    u.uInvProjection.value.copy(camera.projectionMatrixInverse)
    u.uCameraWorld.value.copy(camera.matrixWorld)

    this.renderer.setRenderTarget(this.target)
    this.renderer.render(scene, camera)
    this.renderer.setRenderTarget(out)
    this.renderer.render(this.postScene, this.postCam)

    const buf = new Uint8Array(outW * outH * 4)
    this.renderer.readRenderTargetPixels(out, 0, 0, outW, outH, buf)
    this.renderer.setRenderTarget(null)
    out.dispose()

    const cnv = document.createElement('canvas')
    cnv.width = outW; cnv.height = outH
    const ctx = cnv.getContext('2d')!
    const img = ctx.createImageData(outW, outH)
    // flip Y
    for (let y = 0; y < outH; y++) {
      const src = (outH - 1 - y) * outW * 4
      img.data.set(buf.subarray(src, src + outW * 4), y * outW * 4)
    }
    ctx.putImageData(img, 0, 0)

    // restore
    camera.aspect = prevAspect
    camera.updateProjectionMatrix()
    this.resize(prevW, prevH)
    return cnv.toDataURL('image/png')
  }
}
