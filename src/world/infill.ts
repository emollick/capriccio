import * as THREE from 'three'
import { World, Pocket } from './world'
import { Mason, gableRoof, cypress, ensureTone } from './kit'
import { mulberry32, hashStr, clamp } from '../core/math'

// ============================================================================
// Infill: the citizens' own lightweight building, grown slowly into the
// pockets the monumental armature creates. Timber-warm, fragile, cozy —
// deliberately smaller-boned than the player's stone.
// ============================================================================

export type InfillKind = 'house' | 'stall' | 'garden' | 'shrine' | 'workshop'

export interface InfillItem {
  key: string             // structId:kind:ordinal — stable across rebuilds
  pocketIdx: number
  kind: InfillKind
  stage: number           // 0..1 construction progress
  group: THREE.Group
  building: THREE.Group   // rises out of the scaffold as stage advances
  scaffold: THREE.Group | null
  windows: THREE.Mesh[]
}

const BUILD_HOURS = 7

export class Infill {
  world: World
  items: InfillItem[] = []
  counters = new Map<string, number>()
  capacity = 0            // population the infill supports

  constructor(world: World) { this.world = world }

  // Called on a slow cadence (every few game-minutes).
  grow(hour: number, pressure: number) {
    // advance construction — buildings rise inside their scaffolds
    for (const it of this.items) {
      if (it.stage < 1) {
        it.stage = Math.min(1, it.stage + (1 / BUILD_HOURS) * 0.12)
        it.building.scale.y = 0.18 + it.stage * 0.82
        if (it.stage >= 1) this.finish(it)
      }
    }
    // spawn something new?
    const building = this.items.filter(i => i.stage < 1).length
    if (building >= 2) return
    if (pressure <= this.items.length * 0.9) return

    const pocket = this.pickPocket()
    if (!pocket) return
    const kind = this.chooseKind(pocket)
    this.spawn(pocket, kind)
  }

  private pickPocket(): Pocket | null {
    let best: Pocket | null = null
    let bs = -1
    for (const p of this.world.pockets) {
      if (p.occupiedBy >= 0) continue
      if (p.navNode < 0) continue
      // settlement clusters: prefer near existing infill or the plaza
      let near = 0
      for (const it of this.items) {
        const q = this.world.pockets[it.pocketIdx]
        if (!q) continue
        const d = Math.hypot(q.pos[0] - p.pos[0], q.pos[2] - p.pos[2])
        if (d < 40) near += clamp(1 - d / 40, 0, 1)
      }
      const plazaD = Math.hypot(p.pos[0] + 18, p.pos[2] - 28)
      const s =
        p.shelter * 1.2 + p.light * 0.5 + p.scenic * 0.4 +
        clamp(near, 0, 3) * 0.8 +
        clamp(1 - plazaD / 130, 0, 1) * 1.4 +
        (p.waterDist < 45 ? 0.9 : p.waterDist < 90 ? 0.3 : 0) +
        (p.designation ? 2.4 : 0) +          // an invitation is nearly a summons
        (p.kind === 'under_arch' ? 0.5 : 0)
      if (s > bs) { bs = s; best = p }
    }
    return bs > 1.6 ? best : null
  }

  private chooseKind(p: Pocket): InfillKind {
    if (p.designation === 'garden') return 'garden'
    if (p.designation === 'trade') return 'stall'
    if (p.designation === 'dwelling') return 'house'
    if (p.designation === 'gathering') return 'shrine'
    const rng = mulberry32(hashStr(p.structId + ':' + p.idx))
    if (p.kind === 'niche') return 'shrine'
    if (p.kind === 'deck') return rng() < 0.5 && p.waterDist < 60 ? 'garden' : 'house'
    if (p.kind === 'under_arch') return rng() < 0.45 ? 'stall' : (rng() < 0.5 ? 'workshop' : 'house')
    if (p.kind === 'interior') return rng() < 0.55 ? 'stall' : 'shrine'
    if (p.light > 0.7 && p.waterDist < 50 && rng() < 0.3) return 'garden'
    return rng() < 0.75 ? 'house' : 'workshop'
  }

  spawn(p: Pocket, kind: InfillKind, instant = false) {
    const ordKey = `${p.structId}:${kind}`
    const ord = (this.counters.get(ordKey) ?? 0) + 1
    this.counters.set(ordKey, ord)
    const key = `${ordKey}:${ord}`
    const rng = mulberry32(hashStr(key))
    const group = new THREE.Group()
    const building = new THREE.Group()
    group.add(building)
    const windows: THREE.Mesh[] = []
    buildInfillGeometry(this.world, building, windows, p, kind, rng)
    group.position.set(p.pos[0], p.pos[1], p.pos[2])
    group.rotation.y = p.rotY + (rng() - 0.5) * 0.4
    this.world.infillGroup.add(group)
    let scaffold: THREE.Group | null = null
    if (!instant) {
      scaffold = makeScaffold(this.world, kind, rng)
      group.add(scaffold)
      building.scale.y = 0.18
    }
    const item: InfillItem = { key, pocketIdx: p.idx, kind, stage: instant ? 1 : 0.02, group, building, scaffold, windows }
    p.occupiedBy = this.items.length
    this.items.push(item)
    if (instant) this.finish(item)
    return item
  }

  private finish(it: InfillItem) {
    it.building.scale.y = 1
    if (it.scaffold) {
      it.scaffold.parent?.remove(it.scaffold)
      it.scaffold.traverse(o => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose() })
      it.scaffold = null
    }
    const p = this.world.pockets[it.pocketIdx]
    this.capacity = this.items.filter(i => i.stage >= 1 && (i.kind === 'house')).length * 4 + 8
    if (p && it.kind === 'garden') {
      // gardens near water register as tiny sources (wells/basins)
      this.world.waterSources.push(new THREE.Vector3(...p.pos))
    }
  }

  // save/load helpers
  serialize() {
    return this.items.map(i => ({ key: i.key, kind: i.kind, stage: i.stage, pocketIdx: i.pocketIdx }))
  }

  restore(saved: { key: string, kind: string, stage: number }[], resolve: (key: string) => Pocket | null) {
    for (const s of saved) {
      const p = resolve(s.key)
      if (!p || p.occupiedBy >= 0) continue
      const it = this.spawn(p, s.kind as InfillKind, s.stage >= 1)
      it.stage = s.stage
      if (s.stage < 1) it.building.scale.y = 0.18 + s.stage * 0.82
    }
  }

  clear() {
    for (const it of this.items) {
      it.group.parent?.remove(it.group)
      it.group.traverse(o => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose() })
    }
    this.items = []
    this.counters.clear()
    this.capacity = 0
  }
}

// ----------------------------------------------------------------------------
// Timber scaffold that stands around a building while it rises.
function makeScaffold(world: World, kind: InfillKind, rng: () => number): THREE.Group {
  const g = new THREE.Group()
  const w = kind === 'house' || kind === 'workshop' ? 5.4 : 3.6
  const d = kind === 'house' || kind === 'workshop' ? 4.6 : 3.0
  const h = kind === 'garden' ? 1.6 : 3.6 + rng() * 1.2
  const m = new Mason(0)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    m.box(0.11, h, 0.11, [sx * w / 2, 0, sz * d / 2])
  }
  // ledgers + one diagonal brace + working platform
  m.box(w, 0.09, 0.09, [0, h * 0.55, -d / 2])
  m.box(w, 0.09, 0.09, [0, h * 0.55, d / 2])
  m.box(0.09, 0.09, d, [-w / 2, h * 0.55, 0])
  const brace = new THREE.BoxGeometry(Math.hypot(w, h * 0.55) * 0.96, 0.08, 0.08)
  brace.rotateZ(Math.atan2(h * 0.55, w))
  brace.translate(0, h * 0.28, d / 2 + 0.02)
  m.addRaw(brace)
  m.box(w * 0.9, 0.07, 0.8, [0, h * 0.56, d / 2 - 0.5])
  const mesh = new THREE.Mesh(m.merge(), world.mats.timber)
  mesh.castShadow = true
  g.add(mesh)
  return g
}

function buildInfillGeometry(world: World, group: THREE.Group, windows: THREE.Mesh[], p: Pocket, kind: InfillKind, rng: () => number) {
  const mats = world.mats
  const add = (g: THREE.BufferGeometry, mat: THREE.Material, shadow = true) => {
    ensureTone(g)
    const m = new THREE.Mesh(g, mat)
    m.castShadow = shadow
    m.receiveShadow = true
    group.add(m)
    return m
  }
  const winMat = world.glowMat

  if (kind === 'house') {
    const w = 3.6 + rng() * 1.6
    const d = 3.0 + rng() * 1.2
    const h = 2.7 + rng() * 1.1
    const two = p.height > 7 && rng() < 0.45
    const m = new Mason(0.05)
    m.box(w, h, d, [0, 0, 0])
    if (two) m.box(w * 0.86, h * 0.85, d * 0.86, [0.1, h, -0.05])
    add(m.merge(), rng() < 0.4 ? mats.plaster : mats.timber)
    const roof = gableRoof(w * (two ? 0.9 : 1), d * (two ? 0.9 : 1), 1.1 + rng() * 0.4)
    roof.translate(0.05, two ? h * 1.85 : h, 0)
    add(roof, mats.timber)
    // door
    const door = new THREE.BoxGeometry(0.9, 1.8, 0.12)
    door.translate(w * 0.15, 0.9, d / 2 + 0.03)
    add(door, mats.fabric, false)
    // windows (glow at dusk)
    const nw = two ? 3 : 2
    for (let i = 0; i < nw; i++) {
      const wg = new THREE.BoxGeometry(0.55, 0.7, 0.1)
      wg.translate(-w / 2 + 0.8 + i * (w - 1.4) / Math.max(1, nw - 1), (i < 2 ? 1.6 : h + 1.4), d / 2 + 0.04)
      windows.push(add(wg, winMat, false))
    }
    // laundry line to nowhere ~ cozy
    if (rng() < 0.4) {
      const lg = new THREE.BoxGeometry(2.4, 0.03, 0.03)
      lg.translate(w / 2 + 1.1, h * 0.8, 0)
      add(lg, mats.timber, false)
      for (let i = 0; i < 3; i++) {
        const cg = new THREE.BoxGeometry(0.3, 0.4, 0.02)
        cg.translate(w / 2 + 0.5 + i * 0.7, h * 0.8 - 0.22, 0)
        add(cg, i === 1 ? mats.fabric : mats.plaster, false)
      }
    }
  } else if (kind === 'stall') {
    const w = 2.6 + rng() * 1.2
    const m = new Mason(0)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      m.box(0.14, 2.3, 0.14, [sx * w * 0.45, 0, sz * 0.9])
    }
    m.box(w, 0.75, 1.7, [0, 0.05, 0])
    add(m.merge(), mats.timber)
    // awning
    const aw = new THREE.BoxGeometry(w + 0.5, 0.08, 2.3)
    aw.rotateZ((rng() - 0.5) * 0.06)
    aw.rotateX(-0.18)
    aw.translate(0, 2.35, 0.25)
    add(aw, mats.fabric, true)
    // goods
    for (let i = 0; i < 3; i++) {
      const gg = new THREE.BoxGeometry(0.4 + rng() * 0.3, 0.3 + rng() * 0.25, 0.35)
      gg.translate(-w * 0.3 + i * w * 0.3, 0.95, 0.2 - rng() * 0.4)
      add(gg, i === 1 ? mats.green : mats.plaster, false)
    }
    const lg = new THREE.BoxGeometry(0.24, 0.3, 0.24)
    lg.translate(w * 0.4, 2.1, 0.8)
    windows.push(add(lg, winMat, false))
  } else if (kind === 'garden') {
    const m = new Mason(0.1)
    m.box(3.4, 0.35, 2.4, [0, 0, 0])
    m.box(2.8, 0.3, 2.0, [0.4, 0, 2.9])
    add(m.merge(), mats.stoneOld)
    const b1 = new THREE.BoxGeometry(3.0, 0.5, 2.0)
    b1.translate(0, 0.4, 0)
    add(b1, mats.green, false)
    const b2 = new THREE.BoxGeometry(2.4, 0.45, 1.6)
    b2.translate(0.4, 0.35, 2.9)
    add(b2, mats.green, false)
    const c = cypress(2.8 + rng() * 1.8, rng)
    c.translate(-1.8, 0, 1.4)
    add(c, mats.green)
    // trellis
    const t = new Mason(0)
    t.box(0.1, 2.2, 0.1, [1.8, 0, -0.9])
    t.box(0.1, 2.2, 0.1, [1.8, 0, 0.9])
    t.box(0.12, 0.12, 2.0, [1.8, 2.2, 0])
    add(t.merge(), mats.timber)
  } else if (kind === 'shrine') {
    const m = new Mason(0.15)
    m.box(1.7, 0.5, 1.4, [0, 0, 0])
    m.box(0.24, 2.0, 0.24, [-0.6, 0.5, -0.45])
    m.box(0.24, 2.0, 0.24, [0.6, 0.5, -0.45])
    m.box(0.24, 2.0, 0.24, [-0.6, 0.5, 0.45])
    m.box(0.24, 2.0, 0.24, [0.6, 0.5, 0.45])
    m.box(1.8, 0.4, 1.5, [0, 2.5, 0])
    add(m.merge(), mats.stone)
    const fig = new THREE.CylinderGeometry(0.16, 0.22, 1.1, 7)
    fig.translate(0, 1.1, 0)
    add(fig, mats.gold, false)
    const lg = new THREE.BoxGeometry(0.2, 0.26, 0.2)
    lg.translate(0.55, 0.65, 0.3)
    windows.push(add(lg, winMat, false))
  } else { // workshop
    const w = 3.8 + rng() * 1.4
    const m = new Mason(0.08)
    m.box(w, 3.0, 3.4, [0, 0, 0])
    add(m.merge(), mats.stoneOld)
    const roof = gableRoof(w, 3.4, 0.9)
    roof.translate(0, 3.0, 0)
    add(roof, mats.timber)
    // chimney + awning workspace
    const ch = new THREE.BoxGeometry(0.5, 1.8, 0.5)
    ch.translate(w * 0.3, 3.4, -0.8)
    add(ch, mats.stoneOld)
    const aw = new THREE.BoxGeometry(2.2, 0.08, 1.8)
    aw.rotateX(-0.15)
    aw.translate(-w / 2 - 1.0, 2.3, 0.4)
    add(aw, mats.fabric)
    const wg = new THREE.BoxGeometry(0.7, 0.6, 0.1)
    wg.translate(0, 1.7, 1.75)
    windows.push(add(wg, winMat, false))
  }
}
