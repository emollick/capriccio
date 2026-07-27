import * as THREE from 'three'
import { fbm2, smoothstep, clamp, lerp } from '../core/math'

// ============================================================================
// Terrain: one analytic height function shared by the mesh, gameplay queries,
// nav seeding and the span solver. Softly quantized into strata so cliffs
// read as stepped ledges — engraved country, not smooth hills.
//
// Geography (the prototype scenario):
//   • town plain around the origin (y≈0)
//   • upper terrace shelf to the NORTH (z < -46, y≈+20) — initially unreachable
//   • the Great Ravine running north–south at x≈+38..+86, floor y≈−26
//   • east massif beyond it (y≈+26 rim, rising to +34) with the spring
// ============================================================================

export const SEED = 20260726

const RAVINE_X = 60          // centerline
const RAVINE_HALF = 21       // half-width at rim
export const TERRACE_Y = 20
export const MASSIF_Y = 26
export const RAVINE_FLOOR = -26

function ravineCenter(z: number) {
  return RAVINE_X + Math.sin(z * 0.011) * 7
}

function rawHeight(x: number, z: number): number {
  // gentle rolling base
  let h = (fbm2(x * 0.012, z * 0.012, 4, SEED) - 0.5) * 5.5

  // town plain flattening near origin
  const townD = Math.max(Math.abs(x + 25) / 95, Math.abs(z - 20) / 85)
  const townMask = 1 - smoothstep(0.72, 1.15, townD)
  h = lerp(h, 0, townMask * 0.92)

  // north terrace shelf
  const shelf = smoothstep(-43, -56, z)
  h += TERRACE_Y * shelf
  // terrace flattens for building
  const terrD = Math.max(Math.abs(x + 30) / 85, Math.abs(z + 95) / 48)
  const terrMask = (1 - smoothstep(0.7, 1.1, terrD)) * shelf
  h = lerp(h, TERRACE_Y, terrMask * 0.85)

  // east massif
  const massif = smoothstep(84, 102, x)
  h += MASSIF_Y * massif
  h += 9 * smoothstep(128, 160, x)
  // spring shelf flat
  const sprD = Math.hypot((x - 126) / 34, (z + 6) / 30)
  h = lerp(h, MASSIF_Y + 3.5, (1 - smoothstep(0.7, 1.05, sprD)) * massif * 0.9)

  // the Great Ravine carves through everything
  const cx = ravineCenter(z)
  const dx = Math.abs(x - cx)
  const rim = RAVINE_HALF + fbm2(z * 0.03, 7.7, 3, SEED + 5) * 6
  const inRav = 1 - smoothstep(rim * 0.45, rim, dx)
  const floorY = RAVINE_FLOOR + (fbm2(z * 0.02, 3.3, 3, SEED + 9) - 0.5) * 4 + z * 0.012
  h = lerp(h, floorY, Math.pow(inRav, 1.25))

  return h
}

// soft strata quantization — steps show on slopes, flats barely move
export function height(x: number, z: number): number {
  const h = rawHeight(x, z)
  const step = 2.3
  const t = h / step
  const f = Math.floor(t)
  const r = t - f
  const rq = smoothstep(0.47, 0.53, r)
  const hq = (f + rq) * step
  return lerp(h, hq, 0.88)
}

export function normal(x: number, z: number, eps = 0.9): THREE.Vector3 {
  const hL = height(x - eps, z), hR = height(x + eps, z)
  const hD = height(x, z - eps), hU = height(x, z + eps)
  return new THREE.Vector3(hL - hR, 2 * eps, hD - hU).normalize()
}

export function slope(x: number, z: number): number {
  const n = normal(x, z)
  return 1 - n.y // 0 flat … 1 vertical-ish
}

// Is this point on the town-accessible ground network (used for nav seeding)?
export function walkable(x: number, z: number): boolean {
  return slope(x, z) < 0.22
}

export const WORLD_HALF = 300

export function buildTerrainMesh(): THREE.BufferGeometry {
  const N = 520          // ~1.15m spacing — dense enough for the strata steps
  const size = WORLD_HALF * 2
  const geo = new THREE.PlaneGeometry(size, size, N, N)
  geo.rotateX(-Math.PI / 2)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i)
    pos.setY(i, height(x, z))
  }
  geo.computeVertexNormals()

  // aTone: slight ambient darkening in the ravine depths and against cliffs
  const tone = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), y = pos.getY(i)
    let t = 1.0
    if (y < -4) t = clamp(1.0 + (y + 4) * 0.012, 0.72, 1)   // ravine depth
    tone[i * 2] = t
    tone[i * 2 + 1] = 0.35 + fbm2(x * 0.05, z * 0.05, 2, SEED + 21) * 0.3
  }
  geo.setAttribute('aTone', new THREE.BufferAttribute(tone, 2))
  return geo
}

// Useful scenario locations
export const SPOTS = {
  townPlaza: new THREE.Vector3(-18, 0, 26),
  hallSite: new THREE.Vector3(-34, 0, -16),
  terraceCenter: new THREE.Vector3(-28, TERRACE_Y, -86),
  terraceEdge: new THREE.Vector3(-6, TERRACE_Y, -62),
  springPool: new THREE.Vector3(126, MASSIF_Y + 3.5, -6),
  massifRim: new THREE.Vector3(92, MASSIF_Y, -10),
}
