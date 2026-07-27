import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { mulberry32, RNG } from '../core/math'

// ============================================================================
// Mason: accumulates transformed masonry pieces and merges them into one
// BufferGeometry carrying the aTone attribute (x = baked AO, y = age/dirt).
// All engraved materials require aTone. Transforms are baked — meshes built
// from these geometries should sit at the origin, unscaled.
// ============================================================================

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _s = new THREE.Vector3(1, 1, 1)

export class Mason {
  geoms: THREE.BufferGeometry[] = []
  age: number

  constructor(age = 0) { this.age = age }

  add(g: THREE.BufferGeometry, pos?: THREE.Vector3 | [number, number, number], rotY = 0, tone = 1, age = this.age) {
    if (pos) {
      const p = Array.isArray(pos) ? new THREE.Vector3(...pos) : pos
      _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY)
      _m.compose(p, _q, _s)
      g.applyMatrix4(_m)
    }
    ensureTone(g, tone, age)
    this.geoms.push(g)
    return this
  }

  addRaw(g: THREE.BufferGeometry, tone = 1, age = this.age) {
    ensureTone(g, tone, age)
    this.geoms.push(g)
    return this
  }

  box(w: number, h: number, d: number, pos: [number, number, number], rotY = 0, tone = 1) {
    const g = new THREE.BoxGeometry(w, h, d)
    g.translate(0, h / 2, 0)                    // origin at base center
    return this.add(g, pos, rotY, tone)
  }

  cylinder(r: number, h: number, pos: [number, number, number], seg = 14, tone = 1, rTop = r) {
    const g = new THREE.CylinderGeometry(rTop, r, h, seg)
    g.translate(0, h / 2, 0)
    return this.add(g, pos, 0, tone)
  }

  merge(): THREE.BufferGeometry {
    if (this.geoms.length === 0) return new THREE.BufferGeometry()
    const nonIndexed = this.geoms.map(g => (g.index ? g.toNonIndexed() : g))
    const merged = mergeGeometries(nonIndexed, false)!
    nonIndexed.forEach(g => g.dispose())
    return merged
  }
}

export function ensureTone(g: THREE.BufferGeometry, tone = 1, age = 0) {
  const n = g.attributes.position.count
  if (!g.attributes.aTone || g.attributes.aTone.count !== n) {
    const arr = new Float32Array(n * 2)
    for (let i = 0; i < n; i++) { arr[i * 2] = tone; arr[i * 2 + 1] = age }
    g.setAttribute('aTone', new THREE.BufferAttribute(arr, 2))
  }
  return g
}

// Darken tone toward the ground / under overhangs by a vertex callback.
export function toneByY(g: THREE.BufferGeometry, yLo: number, yHi: number, toneLo: number, toneHi: number, age = 0) {
  const pos = g.attributes.position
  const n = pos.count
  const arr = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) {
    const y = pos.getY(i)
    const t = Math.max(0, Math.min(1, (y - yLo) / (yHi - yLo)))
    arr[i * 2] = toneLo + (toneHi - toneLo) * t
    arr[i * 2 + 1] = age
  }
  g.setAttribute('aTone', new THREE.BufferAttribute(arr, 2))
  return g
}

// ============================================================================
// Pieces. All are returned with origin at BASE CENTER (y = 0 at bottom),
// extending +y up, width along x, thickness along z, unless noted.
// ============================================================================

export interface ArchSpec { cx: number, r: number, springY: number }

// A wall (width × height × thickness) pierced by round-headed arches.
// Optionally ruined: the top edge breaks into a jagged silhouette.
export function archWall(
  width: number, height: number, thickness: number,
  arches: ArchSpec[], opts: { ruin?: number, rng?: RNG, curveSeg?: number, rings?: boolean } = {},
): THREE.BufferGeometry {
  const ruin = opts.ruin ?? 0
  const rng = opts.rng ?? mulberry32(1234)
  const rings = opts.rings !== false
  const shape = new THREE.Shape()
  const hw = width / 2

  // breakage may never dip into an arch crown — clamp the jagged top so a
  // ring of masonry (and its voussoirs) always survives above each opening
  const minTop = (x: number) => {
    let m = height * 0.1
    for (const a of arches) {
      if (Math.abs(x - a.cx) < a.r + 3.0) m = Math.max(m, a.springY + a.r + (rings ? 1.05 : 0.55))
    }
    return m
  }

  shape.moveTo(-hw, 0)
  shape.lineTo(hw, 0)

  if (ruin > 0.01) {
    // jagged top: walk from right to left with random drops
    const segs = Math.max(3, Math.round(width / 2.2))
    let x = hw
    shape.lineTo(hw, Math.max(minTop(hw), height * (1 - ruin * rng() * 0.9)))
    for (let i = 1; i <= segs; i++) {
      const nx = hw - (width * i) / segs
      const drop = ruin * (0.15 + rng() * 0.85)
      const mx = x - (x - nx) * 0.4
      const y1 = Math.max(minTop(mx), height * Math.max(0.12, 1 - drop))
      shape.lineTo(mx, y1)
      const y2 = Math.max(minTop(nx), y1 - ruin * rng() * height * 0.1)
      shape.lineTo(nx, y2)
      x = nx
    }
    shape.lineTo(-hw, Math.max(minTop(-hw), height * (1 - ruin * rng() * 0.9)))
  } else {
    shape.lineTo(hw, height)
    shape.lineTo(-hw, height)
  }
  shape.closePath()

  for (const a of arches) {
    const hole = new THREE.Path()
    const { cx, r, springY } = a
    hole.moveTo(cx - r, 0.001)
    hole.lineTo(cx - r, springY)
    hole.absarc(cx, springY, r, Math.PI, 0, true)
    hole.lineTo(cx + r, 0.001)
    hole.closePath()
    shape.holes.push(hole)
  }

  const g = new THREE.ExtrudeGeometry(shape, {
    depth: thickness, bevelEnabled: false, curveSegments: opts.curveSeg ?? 20,
  })
  g.translate(0, 0, -thickness / 2)
  if (!rings || !arches.length) return g

  // voussoir rings + impost blocks + keystones — arches read as BUILT, not cut
  const parts: THREE.BufferGeometry[] = [g]
  for (const a of arches) {
    const ringW = Math.min(0.5, Math.max(0.24, a.r * 0.16))
    const ringT = thickness + 0.34
    const rs = new THREE.Shape()
    rs.moveTo(a.r + ringW, 0)
    rs.absarc(0, 0, a.r + ringW, 0, Math.PI, false)
    rs.lineTo(-a.r, 0)
    rs.absarc(0, 0, a.r, Math.PI, 0, true)
    rs.closePath()
    const ring = new THREE.ExtrudeGeometry(rs, { depth: ringT, bevelEnabled: false, curveSegments: 20 })
    ring.translate(a.cx, a.springY, -ringT / 2)
    parts.push(ring)
    // impost blocks at the spring line
    for (const s of [-1, 1]) {
      const imp = new THREE.BoxGeometry(ringW * 2.6, 0.55, thickness + 0.5)
      imp.translate(a.cx + s * (a.r + ringW * 0.5), a.springY - 0.28, 0)
      parts.push(imp)
    }
    // keystone
    const key = new THREE.BoxGeometry(Math.min(0.85, a.r * 0.3), ringW * 2.1, thickness + 0.46)
    key.translate(a.cx, a.springY + a.r + ringW * 0.35, 0)
    parts.push(key)
  }
  return mergeGeometries(parts.map(p => (p.index ? p.toNonIndexed() : p)), false)!
}

// Row of N equal arches filling a width — the arcade workhorse.
export function arcadeWall(
  width: number, height: number, thickness: number, nArches: number,
  opts: { ruin?: number, rng?: RNG, springFrac?: number, archFrac?: number } = {},
): THREE.BufferGeometry {
  const bay = width / nArches
  const r = (bay * (opts.archFrac ?? 0.72)) / 2
  const springY = Math.min(height - r - 0.4, height * (opts.springFrac ?? 0.55))
  const arches: ArchSpec[] = []
  for (let i = 0; i < nArches; i++) {
    arches.push({ cx: -width / 2 + bay * (i + 0.5), r, springY })
  }
  return archWall(width, height, thickness, arches, opts)
}

// Solid pier with base plinth and cap cornice.
export function pier(w: number, d: number, h: number, opts: { cap?: boolean, base?: boolean } = {}): THREE.BufferGeometry {
  const m = new Mason()
  const baseH = Math.min(1.2, h * 0.08)
  const capH = Math.min(0.9, h * 0.06)
  if (opts.base !== false) m.box(w * 1.18, baseH, d * 1.18, [0, 0, 0])
  m.box(w, h - (opts.cap !== false ? capH : 0), d, [0, opts.base !== false ? baseH : 0, 0])
  if (opts.cap !== false) m.box(w * 1.14, capH, d * 1.14, [0, h - capH, 0])
  const g = m.merge()
  toneByY(g, 0, Math.min(3, h * 0.4), 0.82, 1.0)
  return g
}

// Straight stair: origin at base center of first step, running toward +x, rising +y.
export function stairRun(width: number, rise: number, run: number, opts: { solid?: boolean } = {}): THREE.BufferGeometry {
  const stepH = 0.32
  const steps = Math.max(2, Math.round(rise / stepH))
  const sh = rise / steps
  const sd = run / steps
  const m = new Mason()
  for (let i = 0; i < steps; i++) {
    // full-height block under each tread → reads as solid monumental mass
    const h = opts.solid === false ? sh : sh * (i + 1)
    m.box(sd + 0.02, h, width, [sd * (i + 0.5), opts.solid === false ? sh * i : 0, 0])
  }
  return m.merge()
}

// Low parapet/balustrade along +x from origin.
export function parapet(length: number, h = 1.05, t = 0.28): THREE.BufferGeometry {
  const m = new Mason()
  m.box(length, h - 0.12, t * 0.82, [length / 2, 0, 0])
  m.box(length, 0.12, t, [length / 2, h - 0.12, 0])
  return m.merge()
}

// Barrel vault shell: half-annulus extruded along length (axis = +x).
// Origin at the spring line center; outer radius R, thickness t.
export function barrelVault(R: number, t: number, length: number, opts: { curveSeg?: number, ribs?: boolean } = {}): THREE.BufferGeometry {
  const seg = opts.curveSeg ?? 22
  // single outline: outer arc out, inner arc back
  const s2 = new THREE.Shape()
  s2.moveTo(R, 0)
  s2.absarc(0, 0, R, 0, Math.PI, false)
  s2.lineTo(-(R - t), 0)
  s2.absarc(0, 0, R - t, Math.PI, 0, true)
  s2.closePath()
  const g = new THREE.ExtrudeGeometry(s2, { depth: length, bevelEnabled: false, curveSegments: seg })
  g.rotateY(Math.PI / 2)   // extrude z → x

  if (opts.ribs !== false && length > 7) {
    // transverse rib bands — the engraver's friend
    const parts: THREE.BufferGeometry[] = [g]
    const n = Math.max(2, Math.round(length / 5.5))
    for (let i = 0; i <= n; i++) {
      const x = (length * i) / n
      const rib = new THREE.Shape()
      rib.moveTo(R + 0.22, 0)
      rib.absarc(0, 0, R + 0.22, 0, Math.PI, false)
      rib.lineTo(-R + 0.1, 0)
      rib.absarc(0, 0, R - 0.1, Math.PI, 0, true)
      rib.closePath()
      const rg = new THREE.ExtrudeGeometry(rib, { depth: 0.55, bevelEnabled: false, curveSegments: 18 })
      rg.rotateY(Math.PI / 2)
      rg.translate(Math.min(x, length - 0.55), 0, 0)
      parts.push(rg)
    }
    const merged = mergeGeometries(parts.map(p => (p.index ? p.toNonIndexed() : p)), false)!
    return merged
  }
  return g
}

// Gabled roof prism, origin base center, ridge along x.
export function gableRoof(w: number, d: number, h: number, overhang = 0.25): THREE.BufferGeometry {
  const W = w + overhang * 2, D = d + overhang * 2
  const shape = new THREE.Shape()
  shape.moveTo(-D / 2, 0); shape.lineTo(D / 2, 0); shape.lineTo(0, h); shape.closePath()
  const g = new THREE.ExtrudeGeometry(shape, { depth: W, bevelEnabled: false })
  g.rotateY(Math.PI / 2)
  g.translate(-W / 2, 0, 0)
  return g
}

// Simple cypress: stacked cones.
export function cypress(h: number, rng: RNG): THREE.BufferGeometry {
  const m = new Mason()
  const r = h * 0.14 * (0.85 + rng() * 0.3)
  m.cylinder(r * 0.24, h * 0.1, [0, 0, 0], 6)
  const g1 = new THREE.ConeGeometry(r, h * 0.92, 7)
  g1.translate(0, h * 0.1 + h * 0.46, 0)
  m.addRaw(g1)
  return m.merge()
}

// Vegetation tufts colonizing the top edges of a built (world-space) geometry —
// Piranesi's signature shaggy growth on cornices and broken crowns.
export function crownTufts(worldGeo: THREE.BufferGeometry, rng: RNG, count: number): THREE.BufferGeometry | null {
  const pos = worldGeo.attributes.position
  if (!pos || pos.count < 12) return null
  const cell = 2.6
  const tops = new Map<string, [number, number, number]>()
  let maxY = -Infinity, minY = Infinity
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    maxY = Math.max(maxY, y); minY = Math.min(minY, y)
    const k = `${Math.round(x / cell)},${Math.round(z / cell)}`
    const cur = tops.get(k)
    if (!cur || y > cur[1]) tops.set(k, [x, y, z])
  }
  if (maxY - minY < 3) return null
  const cands = [...tops.values()].filter(p => p[1] > minY + (maxY - minY) * 0.45)
  if (!cands.length) return null
  const m = new Mason()
  const n = Math.min(count, cands.length)
  for (let i = 0; i < n; i++) {
    const p = cands[Math.floor(rng() * cands.length)]
    const s = 0.5 + rng() * 0.9
    for (let k = 0; k < 2 + Math.floor(rng() * 2); k++) {
      const c = new THREE.ConeGeometry(0.26 * s * (0.7 + rng() * 0.6), (0.7 + rng() * 0.9) * s, 5)
      c.rotateZ((rng() - 0.5) * 0.9)
      c.rotateX((rng() - 0.5) * 0.5)
      c.translate(p[0] + (rng() - 0.5) * 1.1, p[1] + 0.25 * s, p[2] + (rng() - 0.5) * 1.1)
      m.addRaw(c)
    }
    // trailing strand down the face
    if (rng() < 0.55) {
      const strand = new THREE.BoxGeometry(0.1, 0.9 + rng() * 1.6, 0.1)
      strand.translate(p[0] + (rng() - 0.5) * 0.8, p[1] - 0.5, p[2] + (rng() - 0.5) * 0.8)
      m.addRaw(strand)
    }
  }
  return m.merge()
}

// Broken column stump / fragment for scatter.
export function fragment(rng: RNG): THREE.BufferGeometry {
  const m = new Mason()
  const kind = rng()
  if (kind < 0.45) {
    const r = 0.35 + rng() * 0.5
    const h = 0.5 + rng() * 2.2
    m.cylinder(r, h, [0, 0, 0], 10, 1, r * (0.86 + rng() * 0.1))
  } else if (kind < 0.75) {
    m.box(0.7 + rng() * 1.4, 0.4 + rng() * 0.8, 0.6 + rng() * 1.0, [0, 0, 0], rng() * Math.PI)
  } else {
    // fallen capital: two stacked boxes
    m.box(0.9, 0.3, 0.9, [0, 0, 0], rng())
    m.box(0.7, 0.35, 0.7, [0.05, 0.3, 0.05], rng())
  }
  const g = m.merge()
  toneByY(g, 0, 1.2, 0.86, 1)
  return g
}
