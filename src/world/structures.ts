import * as THREE from 'three'
import { Mason, archWall, arcadeWall, pier, stairRun, parapet, barrelVault, cypress, fragment, ensureTone, toneByY, crownTufts, ArchSpec } from './kit'
import { height } from './terrain'
import { mulberry32, RNG, clamp, lerp } from '../core/math'

// ============================================================================
// The architectural solver. Each player (or scenario) action becomes a
// StructResult: merged geometry per material, walk routes, habitable pockets,
// water lines, cost. Deterministic per action id.
// ============================================================================

export type MatKey = 'stone' | 'stoneOld' | 'rock' | 'timber' | 'plaster' | 'green' | 'fabric' | 'gold' | 'window' | 'water' | 'glow'

export type Action =
  | { t: 'anchor', id: number, x: number, z: number, topY: number, style: 'pier' | 'giant' | 'column', age?: number, carveAxis?: 'x' | 'z' }
  | { t: 'span', id: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, kind: 'bridge' | 'aqueduct' | 'arcade', width: number, age?: number, ruin?: number }
  | { t: 'rise', id: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, style: 'direct' | 'ceremonial' | 'switchback', age?: number }
  | { t: 'vault', id: number, x: number, z: number, w: number, l: number, h: number, rotY: number, age?: number, ruin?: number }
  | { t: 'wall', id: number, ax: number, az: number, bx: number, bz: number, h: number, th: number, age?: number, openings?: { s: number, w: number, h: number }[] }
  | { t: 'carve', id: number, target: number, s: number, w: number, h: number }
  | { t: 'emb', id: number, kind: 'statue' | 'fountain' | 'lantern' | 'cypress' | 'obelisk', x: number, y: number, z: number, rotY: number }
  | { t: 'designate', id: number, kind: 'dwelling' | 'trade' | 'garden' | 'gathering', x: number, z: number, r: number }

export interface NavPt {
  pos: [number, number, number]
  links: number[]          // indices into this structure's navPts
  splice: boolean          // also connect to nearby ground/other-structure nodes
}

export type PocketKind = 'under_arch' | 'landing' | 'deck' | 'interior' | 'undercroft' | 'terrace_p' | 'niche'

export interface PocketSpec {
  kind: PocketKind
  pos: [number, number, number]
  rotY: number
  area: number
  height: number
  shelter: number          // 0..1
  light: number            // 0..1 daylight reaching it
  scenic: number           // 0..1
}

export interface WaterLine { a: [number, number, number], b: [number, number, number] }

export interface StructResult {
  pieces: Partial<Record<MatKey, THREE.BufferGeometry[]>>
  navPts: NavPt[]
  pockets: PocketSpec[]
  water: WaterLine[]
  waterSources: [number, number, number][]
  cost: { stone: number, timber: number }
  anchorTop?: [number, number, number]   // for anchors: where spans connect
}

function res(): StructResult {
  return { pieces: {}, navPts: [], pockets: [], water: [], waterSources: [], cost: { stone: 0, timber: 0 } }
}

function push(r: StructResult, mat: MatKey, g: THREE.BufferGeometry) {
  ensureTone(g)
  ;(r.pieces[mat] ||= []).push(g)
}

// age-worn structures grow vegetation on their crowns
function maybeTufts(r: StructResult, geo: THREE.BufferGeometry, rng: RNG, aged: boolean, count: number) {
  if (!aged) return
  const t = crownTufts(geo, rng, count)
  if (t) push(r, 'green', t)
}

// place a base-origin geometry: rotate around Y then translate
function put(g: THREE.BufferGeometry, x: number, y: number, z: number, rotY = 0): THREE.BufferGeometry {
  if (rotY) g.rotateY(rotY)
  g.translate(x, y, z)
  return g
}

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

// ============================================================================
// ANCHOR
// ============================================================================
export function buildAnchor(a: Extract<Action, { t: 'anchor' }>): StructResult {
  const r = res()
  const rng = mulberry32(a.id * 7919 + 11)
  const ty = height(a.x, a.z)
  const h = a.topY - ty
  const age = a.age ?? 0.15

  if (a.style === 'column') {
    const m = new Mason(age)
    const rad = clamp(h * 0.075, 1.1, 2.0)
    m.box(rad * 3.2, 1.2, rad * 3.2, [0, 0, 0])
    m.box(rad * 2.7, 1.0, rad * 2.7, [0, 1.2, 0])
    m.cylinder(rad, h - 4.4, [0, 2.2, 0], 18, 1, rad * 0.88)
    m.box(rad * 2.6, 0.7, rad * 2.6, [0, h - 2.2, 0])
    m.box(rad * 3.0, 1.5, rad * 3.0, [0, h - 1.5, 0])
    const g = m.merge()
    toneByY(g, 0, 4, 0.85, 1, age)
    push(r, 'stone', put(g, a.x, ty, a.z))
    r.cost.stone = Math.round(h * 3)
  } else {
    const w = a.style === 'giant' ? 9 : 4.6
    if (a.style === 'giant' && a.carveAxis) {
      // a carved giant pier: the whole base becomes one thick arch — a tunnel
      const axRot = a.carveAxis === 'x' ? Math.PI / 2 : 0
      const m = new Mason(age)
      m.box(w * 1.18, 1.2, w * 1.18, [0, -0.5, 0])
      push(r, 'stone', put(m.merge(), a.x, ty, a.z, 0))
      const tunnel = archWall(w, h + 1.0, w, [{ cx: 0, r: 2.1, springY: 3.1 }], { rng })
      put(tunnel, a.x, ty + 0.4, a.z, axRot)
      push(r, 'stone', tunnel)
      const cap = new Mason(age)
      cap.box(w * 1.14, 0.9, w * 1.14, [0, 0, 0])
      push(r, 'stone', put(cap.merge(), a.x, a.topY - 0.9, a.z, 0))
      // blind arches only on the uncut faces
      for (const f of a.carveAxis === 'x' ? [0, 2] : [1, 3]) {
        const aw = archWall(w * 0.94, h * 0.55, 0.7, [{ cx: 0, r: w * 0.26, springY: h * 0.3 }], { rng })
        const ang = (f * Math.PI) / 2
        put(aw, a.x + Math.sin(ang) * (w / 2 + 0.1), ty, a.z + Math.cos(ang) * (w / 2 + 0.1), ang)
        push(r, 'stone', aw)
      }
      // nav through the tunnel
      const dx = a.carveAxis === 'x' ? 1 : 0, dz = a.carveAxis === 'x' ? 0 : 1
      const e1: [number, number, number] = [a.x + dx * (w / 2 + 2.5), height(a.x + dx * (w / 2 + 2.5), a.z + dz * (w / 2 + 2.5)), a.z + dz * (w / 2 + 2.5)]
      const e2: [number, number, number] = [a.x - dx * (w / 2 + 2.5), height(a.x - dx * (w / 2 + 2.5), a.z - dz * (w / 2 + 2.5)), a.z - dz * (w / 2 + 2.5)]
      r.navPts.push({ pos: e1, links: [], splice: true })
      r.navPts.push({ pos: e2, links: [0], splice: true })
      // the tunnel itself is a coveted sheltered pocket
      r.pockets.push({
        kind: 'undercroft', pos: [a.x, ty, a.z], rotY: axRot,
        area: w * 4, height: 5, shelter: 1, light: 0.35, scenic: 0.5,
      })
    } else {
      const g = pier(w, w, h + 1.5)
      put(g, a.x, ty - 0.5, a.z)
      push(r, 'stone', g)
      if (a.style === 'giant') {
        // blind arches on each face
        for (let f = 0; f < 4; f++) {
          const aw = archWall(w * 0.94, h * 0.55, 0.7, [{ cx: 0, r: w * 0.26, springY: h * 0.3 }], { rng })
          const ang = (f * Math.PI) / 2
          put(aw, a.x + Math.sin(ang) * (w / 2 + 0.1), ty, a.z + Math.cos(ang) * (w / 2 + 0.1), ang)
          push(r, 'stone', aw)
        }
        r.pockets.push({
          kind: 'niche', pos: [a.x + w / 2 + 1.5, ty, a.z], rotY: Math.PI / 2,
          area: 6, height: 3, shelter: 0.6, light: 0.6, scenic: 0.4,
        })
      }
    }
    r.cost.stone = Math.round(h * (a.style === 'giant' ? 6 : 3))
  }

  r.anchorTop = [a.x, a.topY, a.z]
  r.navPts.push({ pos: [a.x, a.topY, a.z], links: [], splice: true })
  return r
}

// ============================================================================
// SPAN — bridge / aqueduct / inhabited arcade bridge
// ============================================================================
export function buildSpan(a: Extract<Action, { t: 'span' }>): StructResult {
  const r = res()
  const rng = mulberry32(a.id * 7919 + 23)
  const age = a.age ?? 0.07   // fresh stone still carries a whisper of patina
  const A = v3(a.ax, a.ay, a.az), B = v3(a.bx, a.by, a.bz)
  const d = v3(B.x - A.x, 0, B.z - A.z)
  const L = Math.hypot(d.x, d.z)
  if (L < 4) return r
  const dir = d.clone().multiplyScalar(1 / L)
  const rotY = Math.atan2(dir.x, dir.z) // arcadeWall runs +x before rot; we rotate so wall length aligns with dir
  const W = a.width

  // deck line (linear slope)
  const deckY = (s: number) => lerp(A.y, B.y, s / L)

  // ground profile under span
  const groundAt = (s: number) => {
    const x = A.x + dir.x * s, z = A.z + dir.z * s
    return height(x, z)
  }
  let minG = Infinity
  for (let s = 0; s <= L; s += 3) minG = Math.min(minG, groundAt(s))

  const lowDeck = Math.min(A.y, B.y)
  const clearance = lowDeck - minG

  // bay sizing: taller crossings get bigger arches
  const idealBay = clamp(clearance * 0.62, 7, 15)
  const nBays = Math.max(1, Math.round(L / idealBay))
  const bay = L / nBays
  const pw = clamp(bay * 0.24, 1.5, 4.5)

  // the great arched wall under the deck — built PER BAY so its top follows
  // the deck line even on sloped spans (no floating decks)
  const springR = (bay - pw) / 2
  for (let i = 0; i < nBays; i++) {
    const s0 = bay * i, s1 = bay * (i + 1)
    const sm = (s0 + s1) / 2
    const topHere = deckY(sm) - 1.12
    // ground under this bay
    let g0 = Infinity
    for (let s = s0; s <= s1; s += 2) g0 = Math.min(g0, groundAt(s))
    const wallH = topHere - g0 + 2
    if (wallH < 3.2) continue
    const springY = wallH - springR - 0.55
    const bayGeo = archWall(bay + 0.08, wallH, W * 0.86,
      springY > 1.2 ? [{ cx: 0, r: springR, springY }] : [], { rng, ruin: a.ruin ?? 0 })
    bayGeo.rotateY(rotY - Math.PI / 2)
    const bx = A.x + dir.x * sm, bz = A.z + dir.z * sm
    bayGeo.translate(bx, g0 - 2, bz)
    toneByY(bayGeo, g0 - 2, g0 + 4, 0.85, 1, age)
    push(r, 'stone', bayGeo)
    maybeTufts(r, bayGeo, rng, age > 0.25, 2)

    // second order for very tall bays: an upper tier of two smaller arches
    if (topHere - g0 > 34) {
      const tier = arcadeWall(bay + 0.06, 9, W * 0.78, 2, { rng, springFrac: 0.5 })
      tier.rotateY(rotY - Math.PI / 2)
      tier.translate(bx, g0 - 2 + wallH - 9 - 0.01, bz)
      push(r, 'stone', tier)
    }
  }

  // deck slabs — segmented so the slope reads as gentle steps; a proud string
  // course under the deck edge throws the long shadow line engravings love
  const segN = Math.max(2, Math.round(L / 7))
  const m = new Mason(age)
  for (let i = 0; i < segN; i++) {
    const s0 = (L * i) / segN, s1 = (L * (i + 1)) / segN
    const y = deckY((s0 + s1) / 2)
    m.box(s1 - s0 + 0.05, 1.15, W, [(s0 + s1) / 2 - L / 2, y - 1.15, 0])
    m.box(s1 - s0 + 0.05, 0.3, W + 0.55, [(s0 + s1) / 2 - L / 2, y - 1.45, 0])
  }
  // parapets / channel walls
  const isAq = a.kind === 'aqueduct'
  const phS = isAq ? 1.45 : 1.0
  for (const side of [-1, 1]) {
    for (let i = 0; i < segN; i++) {
      const s0 = (L * i) / segN, s1 = (L * (i + 1)) / segN
      const y = deckY((s0 + s1) / 2)
      m.box(s1 - s0 + 0.05, phS, isAq ? 0.6 : 0.35, [(s0 + s1) / 2 - L / 2, y, side * (W / 2 - 0.3)])
    }
  }
  const deckG = m.merge()
  deckG.rotateY(rotY - Math.PI / 2)
  deckG.translate((A.x + B.x) / 2, 0, (A.z + B.z) / 2)
  push(r, 'stone', deckG)

  // arcade kind: a colonnaded gallery standing on the deck
  if (a.kind === 'arcade') {
    const g = arcadeWall(L, 6.5, 0.9, Math.max(2, Math.round(L / 4.5)), { rng, springFrac: 0.6 })
    const g2 = g.clone()
    const off = W / 2 - 1.1
    g.rotateY(rotY - Math.PI / 2)
    g2.rotateY(rotY - Math.PI / 2)
    const px = Math.cos(rotY) // perpendicular in world
    const pz = -Math.sin(rotY)
    g.translate((A.x + B.x) / 2 + px * off, lowDeck, (A.z + B.z) / 2 + pz * off)
    g2.translate((A.x + B.x) / 2 - px * off, lowDeck, (A.z + B.z) / 2 - pz * off)
    push(r, 'stone', g)
    push(r, 'stone', g2)
    const roof = new Mason(age)
    roof.box(L, 0.7, W, [0, 6.5, 0])
    const rg = roof.merge()
    rg.rotateY(rotY - Math.PI / 2)
    rg.translate((A.x + B.x) / 2, lowDeck, (A.z + B.z) / 2)
    push(r, 'stone', rg)
  }

  // aqueduct water + terminal basin at the lower end
  if (isAq) {
    r.water.push({ a: [A.x, A.y + 0.55, A.z], b: [B.x, B.y + 0.55, B.z] })
    r.waterSources.push([B.x, B.y, B.z])
    r.waterSources.push([A.x, A.y, A.z])
    const lo = A.y <= B.y ? A : B
    const gy = height(lo.x, lo.z)
    if (lo.y - gy < 4) {   // ends near ground → a cistern head people can use
      const bm = new Mason(age)
      bm.box(5.4, 1.1, 5.4, [0, 0, 0])
      const bg = bm.merge()
      put(bg, lo.x, gy, lo.z, 0)
      push(r, 'stone', bg)
      const pool = new THREE.CylinderGeometry(1.9, 1.9, 0.16, 14)
      pool.translate(lo.x, gy + 1.02, lo.z)
      push(r, 'water', pool)
      r.pockets.push({
        kind: 'terrace_p', pos: [lo.x + 5, gy, lo.z + 2], rotY: 0,
        area: 26, height: 99, shelter: 0.15, light: 0.9, scenic: 0.6,
      })
    }
  }

  // nav along deck
  const nPts = Math.max(2, Math.round(L / 11))
  for (let i = 0; i <= nPts; i++) {
    const s = (L * i) / nPts
    r.navPts.push({
      pos: [A.x + dir.x * s, deckY(s), A.z + dir.z * s],
      links: i > 0 ? [i - 1] : [],
      splice: i === 0 || i === nPts,
    })
  }

  // pockets under each arch
  for (let i = 0; i < nBays; i++) {
    const s = bay * (i + 0.5)
    const x = A.x + dir.x * s, z = A.z + dir.z * s
    const gy = height(x, z)
    const head = deckY(s) - 1.15 - gy
    if (head > 3.2 && head < 60) {
      r.pockets.push({
        kind: 'under_arch', pos: [x, gy, z], rotY,
        area: Math.min(bay, 12) * Math.min(W, 9),
        height: Math.min(head, 12),
        shelter: 0.95, light: 0.45, scenic: 0.5,
      })
    }
  }
  // deck-edge pockets (bridges wide enough grow houses; aqueducts grow gardens)
  if (W >= 6) {
    for (let i = 1; i < nPts; i++) {
      const s = (L * i) / nPts
      if (i % 2 === 0) continue
      r.pockets.push({
        kind: 'deck', pos: [A.x + dir.x * s, deckY(s), A.z + dir.z * s], rotY,
        area: 5 * (W - 4), height: 99, shelter: 0.15, light: 0.95, scenic: 0.85,
      })
    }
  }

  r.cost.stone = Math.round(L * Math.max(4, clearance) * 0.09)
  return r
}

// ============================================================================
// RISE — stairs between elevations
// ============================================================================
export function buildRise(a: Extract<Action, { t: 'rise' }>): StructResult {
  const r = res()
  const rng = mulberry32(a.id * 7919 + 37)
  const age = a.age ?? 0.07   // fresh stone still carries a whisper of patina
  let A = v3(a.ax, a.ay, a.az), B = v3(a.bx, a.by, a.bz)
  if (B.y < A.y) { const t = A; A = B; B = t }
  const rise = B.y - A.y
  const d = v3(B.x - A.x, 0, B.z - A.z)
  const D = Math.hypot(d.x, d.z)
  if (rise < 1.2) return r
  const dir = D > 0.5 ? d.clone().multiplyScalar(1 / D) : v3(1, 0, 0)
  const rotY = Math.atan2(dir.x, dir.z)
  const W = a.style === 'ceremonial' ? 11 : 6
  const slopeRun = a.style === 'ceremonial' ? 1.9 : 1.5

  const wantRun = rise * slopeRun
  const switchback = a.style === 'switchback' || D < wantRun * 0.72

  const m = new Mason(age)
  const nav: NavPt[] = []
  const pockets: PocketSpec[] = []

  if (!switchback) {
    // straight monumental flight(s) from A toward B
    const nF = Math.max(1, Math.ceil(rise / 6))
    const fRise = rise / nF
    const fRun = Math.min((D - (nF - 1) * 4) / nF, fRise * 2.4)
    let s = 0, y = 0
    nav.push({ pos: [0, 0, 0], links: [], splice: true })
    for (let f = 0; f < nF; f++) {
      const g = stairRun(W, fRise, fRun)
      g.translate(s, y, 0)
      m.addRaw(g)
      // stringer side walls
      s += fRun; y += fRise
      if (f < nF - 1) {
        m.box(4, 1.0, W, [s + 2, y - 1.0, 0]) // landing slab (solid below comes from next flight mass)
        m.box(4, y, W, [s + 2, -0.2, 0])
        nav.push({ pos: [s + 2, y, 0], links: [nav.length - 1], splice: false })
        if (W >= 8) {
          pockets.push({ kind: 'landing', pos: [s + 2, y, 0], rotY: 0, area: 4 * W - 20, height: 99, shelter: 0.2, light: 0.9, scenic: 0.7 })
        }
        s += 4
      }
    }
    // under-stair arch pocket if the mass is tall
    if (rise > 7 && D > 12) {
      const aw = archWall(Math.min(D * 0.5, 14), rise * 0.52, W * 0.9,
        [{ cx: 0, r: Math.min(D * 0.5, 14) * 0.22, springY: rise * 0.2 }], { rng })
      aw.rotateY(-Math.PI / 2)
      // face the tall end (near B)
      aw.rotateY(Math.PI)
      // position under upper flights — approximated at 2/3 along
      const px = s * 0.72
      aw.rotateY(Math.PI / 2)
      aw.translate(px, 0, 0)
      // (kept simple: decorative blind arch in the stringer mass)
      m.addRaw(aw)
      pockets.push({ kind: 'undercroft', pos: [px, 0, W / 2 + 1.2], rotY: 0, area: 20, height: 4, shelter: 0.85, light: 0.35, scenic: 0.4 })
    }
    // ceremonial: balustrades + plinths
    if (a.style === 'ceremonial') {
      for (const side of [-1, 1]) {
        const p = parapet(s, 1.0)
        p.translate(0, 0.0, side * (W / 2 - 0.2))
        // parapet follows ground line only at base — acceptable stylization
        m.addRaw(p)
        m.box(1.8, 2.2, 1.8, [-1.2, 0, side * (W / 2 + 0.4)])
      }
    }
    nav.push({ pos: [s, y, 0], links: [nav.length - 1], splice: true })
    const g = m.merge()
    toneByY(g, 0, 3, 0.88, 1, age)
    g.rotateY(rotY - Math.PI / 2)
    g.translate(A.x, A.y, A.z)
    push(r, 'stone', g)
    // transform nav/pockets into world space (θ = rotY − π/2, three's rotateY)
    const tx = (p: [number, number, number]): [number, number, number] => {
      const wx = p[0] * Math.sin(rotY) - p[2] * Math.cos(rotY)
      const wz = p[0] * Math.cos(rotY) + p[2] * Math.sin(rotY)
      return [A.x + wx, A.y + p[1], A.z + wz]
    }
    r.navPts = nav.map(n => ({ ...n, pos: tx(n.pos) }))
    r.pockets = pockets.map(p => ({ ...p, pos: tx(p.pos), rotY: p.rotY + rotY }))
  } else {
    // switchback flights climbing the line A→B: flights run perpendicular
    const perp = v3(dir.z, 0, -dir.x)
    const flightRise = 5
    const nF = Math.max(2, Math.ceil(rise / flightRise))
    const fRise = rise / nF
    const fLen = clamp(fRise * 1.55, 6, 14)
    const stepAdvance = D / nF
    let y = A.y
    let base = v3(A.x, 0, A.z)
    let sideSign = 1
    r.navPts.push({ pos: [A.x, A.y, A.z], links: [], splice: true })
    for (let f = 0; f < nF; f++) {
      const fdir = perp.clone().multiplyScalar(sideSign)
      const frot = Math.atan2(fdir.x, fdir.z)
      const start = base.clone().add(fdir.clone().multiplyScalar(-fLen / 2))
      const g = stairRun(5.2, fRise, fLen)
      g.rotateY(frot - Math.PI / 2)
      g.translate(start.x, y, start.z)
      ensureTone(g, 1, age)
      push(r, 'stone', g)
      // supporting mass beneath the flight, arched when it grows tall
      const midG = Math.min(height(start.x, start.z), height(base.x, base.z)) - 1
      const under = y - midG
      if (under > 0.4) {
        let ug: THREE.BufferGeometry
        if (under > 6.5) {
          ug = archWall(fLen, under + 0.2, 4.6,
            [{ cx: 0, r: Math.min(fLen * 0.3, under * 0.32), springY: under * 0.42 }], { rng })
        } else {
          const um = new Mason(age)
          um.box(fLen, under + 0.2, 4.6, [0, 0, 0])
          ug = um.merge()
        }
        ug.rotateY(frot - Math.PI / 2)
        ug.translate(base.x, midG, base.z)
        ensureTone(ug, 1, age)
        push(r, 'stone', ug)
        if (under > 6.5) {
          r.pockets.push({
            kind: 'undercroft', pos: [base.x + fdir.x * 1, midG + 1, base.z + fdir.z * 1], rotY: frot,
            area: fLen * 3, height: under * 0.5, shelter: 0.85, light: 0.4, scenic: 0.45,
          })
        }
      }
      // landing pillar at flight end
      const end = base.clone().add(fdir.clone().multiplyScalar(fLen / 2))
      const land = new Mason(age)
      land.box(4.4, y + fRise - height(end.x, end.z) + 1, 4.6, [0, 0, 0])
      const lg = land.merge()
      lg.translate(end.x, height(end.x, end.z) - 1, end.z)
      push(r, 'stone', lg)
      y += fRise
      r.navPts.push({ pos: [end.x, y, end.z], links: [r.navPts.length - 1], splice: false })
      if (f % 2 === 1) {
        r.pockets.push({ kind: 'landing', pos: [end.x, y, end.z], rotY: frot, area: 12, height: 99, shelter: 0.25, light: 0.85, scenic: 0.75 })
      }
      base = end.clone().add(dir.clone().multiplyScalar(stepAdvance))
      base.add(fdir.clone().multiplyScalar(-fLen / 2)) // next flight starts back across
      sideSign *= -1
    }
    r.navPts.push({ pos: [B.x, B.y, B.z], links: [r.navPts.length - 1], splice: true })
  }

  r.cost.stone = Math.round(rise * W * 0.9)
  return r
}

// ============================================================================
// VAULT — a basilica hall the city can inhabit
// ============================================================================
export function buildVault(a: Extract<Action, { t: 'vault' }>): StructResult {
  const r = res()
  const rng = mulberry32(a.id * 7919 + 53)
  const age = a.age ?? 0.07   // fresh stone still carries a whisper of patina
  const ruin = a.ruin ?? 0
  const gy = height(a.x, a.z)
  const { w, l, h } = a

  const sideBays = Math.max(2, Math.round(l / 6.2))

  // hall length axis = (sin rotY, 0, cos rotY); geometry built along +x needs
  // a rotateY of (rotY − π/2) to align with it
  const axisRot = a.rotY - Math.PI / 2
  const vlenPre = ruin > 0.15 ? l * clamp(0.72 - ruin * 0.35, 0.3, 0.8) : l + 1

  // side arcade walls — intact under the surviving vault, broken beyond it
  for (const side of [-1, 1]) {
    const ox = Math.sin(a.rotY + Math.PI / 2) * (w / 2) * side
    const oz = Math.cos(a.rotY + Math.PI / 2) * (w / 2) * side
    if (ruin > 0.15 && vlenPre < l - 4) {
      const keep = Math.min(vlenPre + 2, l)
      const bays1 = Math.max(1, Math.round(sideBays * keep / l))
      const g1 = arcadeWall(keep, h, 1.5, bays1, { rng, ruin: 0.06, springFrac: 0.52 })
      // covered run occupies the −axis end
      const c1 = -(l - keep) / 2
      put(g1, a.x + Math.sin(a.rotY) * c1 + ox, gy, a.z + Math.cos(a.rotY) * c1 + oz, axisRot)
      push(r, 'stone', g1)
      const rest = l - keep
      const bays2 = Math.max(1, sideBays - bays1)
      const g2 = arcadeWall(rest, h, 1.5, bays2, { rng, ruin: clamp(ruin * 1.35, 0, 0.95), springFrac: 0.52 })
      const c2 = keep / 2
      put(g2, a.x + Math.sin(a.rotY) * c2 + ox, gy, a.z + Math.cos(a.rotY) * c2 + oz, axisRot)
      push(r, 'stone', g2)
      maybeTufts(r, g2, rng, true, Math.ceil(rest / 7))
    } else {
      const g = arcadeWall(l, h, 1.5, sideBays, { rng, ruin: ruin * (side > 0 ? 1 : 0.5), springFrac: 0.52 })
      put(g, a.x + ox, gy, a.z + oz, axisRot)
      push(r, 'stone', g)
      maybeTufts(r, g, rng, ruin > 0.2 || age > 0.3, Math.ceil(l / 8))
    }
  }
  // end walls with one grand arch each (they run perpendicular → rotY itself)
  for (const end of [-1, 1]) {
    const g = archWall(w + 1.5, h + (ruin > 0.3 && end > 0 ? -h * 0.3 : 2.5), 1.6,
      [{ cx: 0, r: w * 0.27, springY: h * 0.42 }], { rng, ruin: ruin * 0.7 })
    put(g, a.x + Math.sin(a.rotY) * (l / 2) * end, gy, a.z + Math.cos(a.rotY) * (l / 2) * end, a.rotY)
    push(r, 'stone', g)
  }
  // barrel vault roof — partial if ruined
  const vlen = ruin > 0.15 ? l * clamp(0.72 - ruin * 0.35, 0.3, 0.8) : l + 1
  const bv = barrelVault(w / 2 + 0.9, 1.0, vlen)
  bv.translate(-vlen / 2, 0, 0)   // center the vault run before rotating
  put(bv, a.x - Math.sin(a.rotY) * ((l - vlen) * 0.5), gy + h, a.z - Math.cos(a.rotY) * ((l - vlen) * 0.5), axisRot)
  push(r, 'stone', bv)

  // floor plinth
  const m = new Mason(age)
  m.box(l + 3, 0.9, w + 3, [0, -0.9, 0])
  const fg = m.merge()
  put(fg, a.x, gy, a.z, axisRot)
  // (plinth top at gy+0 → floor flush with ground, steps skipped for MVP)
  push(r, 'stone', fg)

  // fragments inside if ruined
  if (ruin > 0.2) {
    for (let i = 0; i < Math.round(ruin * 8); i++) {
      const fx = (rng() - 0.5) * (l * 0.7), fz = (rng() - 0.5) * (w * 0.6)
      const g = fragment(rng)
      const wx = a.x + Math.sin(a.rotY) * fx + Math.sin(a.rotY + Math.PI / 2) * fz
      const wz = a.z + Math.cos(a.rotY) * fx + Math.cos(a.rotY + Math.PI / 2) * fz
      put(g, wx, gy, wz, rng() * 3)
      push(r, 'stoneOld', g)
    }
  }

  // nav: centerline through both doors
  const ex = Math.sin(a.rotY), ez = Math.cos(a.rotY)
  const pts: [number, number, number][] = []
  for (let s = -l / 2 - 4; s <= l / 2 + 4.01; s += (l + 8) / 4) {
    pts.push([a.x + ex * s, gy, a.z + ez * s])
  }
  pts.forEach((p, i) => r.navPts.push({ pos: p, links: i > 0 ? [i - 1] : [], splice: i === 0 || i === pts.length - 1 }))

  // interior pockets: two aisles of cells along the walls
  const cells = Math.max(2, Math.floor(l / 7))
  for (let i = 0; i < cells; i++) {
    const s = -l / 2 + (l / cells) * (i + 0.5)
    for (const side of [-1, 1]) {
      const off = (w / 2 - 2.4) * side
      const px = a.x + ex * s + Math.sin(a.rotY + Math.PI / 2) * off
      const pz = a.z + ez * s + Math.cos(a.rotY + Math.PI / 2) * off
      const roofed = (s + l / 2) < vlen
      r.pockets.push({
        kind: 'interior', pos: [px, gy, pz], rotY: a.rotY + (side > 0 ? Math.PI / 2 : -Math.PI / 2),
        area: (l / cells) * 4, height: h,
        shelter: roofed ? 1 : 0.4,
        light: roofed ? 0.3 : 0.8,
        scenic: 0.55,
      })
    }
  }

  r.cost.stone = Math.round(w * l * 0.32 + h * (w + l) * 0.22)
  return r
}

// ============================================================================
// WALL — retaining / boundary wall; carvable
// ============================================================================
export function buildWallStruct(a: Extract<Action, { t: 'wall' }>): StructResult {
  const r = res()
  const rng = mulberry32(a.id * 7919 + 71)
  const age = a.age ?? 0.3
  const A = v3(a.ax, 0, a.az), B = v3(a.bx, 0, a.bz)
  const d = v3(B.x - A.x, 0, B.z - A.z)
  const L = Math.hypot(d.x, d.z)
  const dir = d.multiplyScalar(1 / L)
  const rotY = Math.atan2(dir.x, dir.z)
  const baseY = Math.min(height(A.x, A.z), height(B.x, B.z)) - 1.5

  const arches: ArchSpec[] = []
  for (const o of a.openings ?? []) {
    arches.push({ cx: o.s - L / 2, r: o.w / 2, springY: o.h - o.w / 2 })
  }
  const g = archWall(L, a.h, a.th, arches, { rng, ruin: age > 0.4 ? 0.12 : 0 })
  g.rotateY(rotY - Math.PI / 2)
  g.translate((A.x + B.x) / 2, baseY, (A.z + B.z) / 2)
  toneByY(g, baseY, baseY + 4, 0.86, 1, age)
  push(r, 'stone', g)
  maybeTufts(r, g, rng, age > 0.3, Math.ceil(L / 9))

  // buttresses every ~9m
  const nb = Math.floor(L / 9)
  for (let i = 1; i < nb; i++) {
    const s = (L * i) / nb
    const inOpening = (a.openings ?? []).some(o => Math.abs(o.s - s) < o.w / 2 + 1.5)
    if (inOpening) continue
    const bx = A.x + dir.x * s, bz = A.z + dir.z * s
    const m = new Mason(age)
    m.box(2.2, a.h * 0.75, 1.9, [0, 0, 0])
    m.box(1.8, a.h * 0.22, 1.4, [0, a.h * 0.75, 0.2])
    const bg = m.merge()
    const px = Math.cos(rotY), pz = -Math.sin(rotY)
    put(bg, bx + px * (a.th / 2 + 0.8), height(bx, bz) - 0.5, bz + pz * (a.th / 2 + 0.8), rotY)
    push(r, 'stone', bg)
  }

  // openings create through-nav + a sheltered pocket
  for (const o of a.openings ?? []) {
    const s = o.s
    const px = A.x + dir.x * s, pz = A.z + dir.z * s
    const nx = Math.cos(rotY), nz = -Math.sin(rotY)
    const gy1 = height(px + nx * (a.th / 2 + 2), pz + nz * (a.th / 2 + 2))
    const gy2 = height(px - nx * (a.th / 2 + 2), pz - nz * (a.th / 2 + 2))
    const i0 = r.navPts.length
    r.navPts.push({ pos: [px + nx * (a.th / 2 + 2), gy1, pz + nz * (a.th / 2 + 2)], links: [], splice: true })
    r.navPts.push({ pos: [px - nx * (a.th / 2 + 2), gy2, pz - nz * (a.th / 2 + 2)], links: [i0], splice: true })
    r.pockets.push({
      kind: 'undercroft', pos: [px, Math.min(gy1, gy2), pz], rotY,
      area: o.w * a.th, height: o.h, shelter: 0.9, light: 0.4, scenic: 0.35,
    })
  }

  r.cost.stone = Math.round(L * a.h * 0.11)
  return r
}

// ============================================================================
// EMBELLISH — statues, fountains, lanterns, trees, obelisks
// ============================================================================
export function buildEmb(a: Extract<Action, { t: 'emb' }>): StructResult {
  const r = res()
  const rng = mulberry32(a.id * 7919 + 87)
  const y = a.y

  if (a.kind === 'cypress') {
    const g = cypress(5.5 + rng() * 4, rng)
    put(g, a.x, y, a.z, a.rotY)
    push(r, 'green', g)
  } else if (a.kind === 'statue') {
    const m = new Mason(0.1)
    m.box(1.6, 1.9, 1.6, [0, 0, 0])
    m.box(1.25, 0.32, 1.25, [0, 1.9, 0])
    const plinth = m.merge()
    put(plinth, a.x, y, a.z, a.rotY)
    push(r, 'stone', plinth)
    // gilded figure — abstract: torso + head
    const fm = new Mason(0)
    fm.box(0.55, 1.5, 0.42, [0, 0, 0])
    fm.cylinder(0.2, 0.34, [0, 1.55, 0], 8)
    fm.box(0.85, 0.2, 0.3, [0, 1.1, 0])
    const fg = fm.merge()
    put(fg, a.x, y + 2.22, a.z, a.rotY + rng())
    push(r, 'gold', fg)
    r.pockets.push({ kind: 'niche', pos: [a.x + 2, y, a.z], rotY: a.rotY, area: 4, height: 3, shelter: 0.1, light: 0.9, scenic: 0.9 })
  } else if (a.kind === 'fountain') {
    const m = new Mason(0.05)
    m.cylinder(2.3, 0.9, [0, 0, 0], 14)
    m.cylinder(0.4, 1.7, [0, 0.4, 0], 8)
    m.cylinder(1.1, 0.25, [0, 1.7, 0], 10)
    const g = m.merge()
    put(g, a.x, y, a.z, 0)
    push(r, 'stone', g)
    const wg = new THREE.CylinderGeometry(2.05, 2.05, 0.12, 16)
    wg.translate(a.x, y + 0.82, a.z)
    push(r, 'water', wg)
    r.waterSources.push([a.x, y, a.z])
  } else if (a.kind === 'lantern') {
    const m = new Mason(0)
    m.cylinder(0.09, 3.4, [0, 0, 0], 6)
    m.box(0.5, 0.08, 0.5, [0, 3.4, 0])
    const g = m.merge()
    put(g, a.x, y, a.z, 0)
    push(r, 'timber', g)
    const lg = new THREE.BoxGeometry(0.34, 0.4, 0.34)
    lg.translate(a.x, y + 3.15, a.z)
    push(r, 'glow', lg)
  } else if (a.kind === 'obelisk') {
    const m = new Mason(0.1)
    m.box(2.4, 1.1, 2.4, [0, 0, 0])
    m.cylinder(0.85, 9, [0, 1.1, 0], 4, 1, 0.5)
    const g = m.merge()
    put(g, a.x, y, a.z, Math.PI / 4)
    push(r, 'stone', g)
    const tip = new THREE.ConeGeometry(0.52, 1.0, 4)
    tip.translate(a.x, y + 10.4, a.z)
    push(r, 'gold', tip)
  }
  r.cost.stone = 4
  return r
}

// ============================================================================
export function buildStructure(a: Action): StructResult {
  switch (a.t) {
    case 'anchor': return buildAnchor(a)
    case 'span': return buildSpan(a)
    case 'rise': return buildRise(a)
    case 'vault': return buildVault(a)
    case 'wall': return buildWallStruct(a)
    case 'emb': return buildEmb(a)
    default: return res()
  }
}
