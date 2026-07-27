import * as THREE from 'three'
import { Mats, makeGlowMaterial } from '../render/materials'
import { buildTerrainMesh, height, walkable, SPOTS } from './terrain'
import { Nav } from './nav'
import { Action, StructResult, buildStructure, PocketSpec, MatKey } from './structures'
import { ensureTone } from './kit'
import { mulberry32, hash2 } from '../core/math'

// ============================================================================
// World: owns terrain, replays the action list into structures, assembles the
// nav graph, pocket registry and water. Deterministic; save = action list.
// ============================================================================

export interface Pocket extends PocketSpec {
  idx: number
  structId: number
  navNode: number
  occupiedBy: number      // infill id or -1
  waterDist: number
  designation: string | null
}

export interface StructRuntime {
  action: Action
  result: StructResult
  meshes: THREE.Mesh[]
  navIds: number[]
}

export class World {
  scene: THREE.Scene
  mats: Mats
  glowMat: THREE.MeshBasicMaterial
  terrainMesh!: THREE.Mesh
  structGroup = new THREE.Group()
  waterGroup = new THREE.Group()
  infillGroup = new THREE.Group()
  nav = new Nav()
  pockets: Pocket[] = []
  structures = new Map<number, StructRuntime>()
  anchors = new Map<number, { top: THREE.Vector3 }>()
  waterSources: THREE.Vector3[] = []
  designations: { kind: string, x: number, z: number, r: number }[] = []
  actions: Action[] = []
  onStructureBuilt: ((id: number) => void) | null = null

  constructor(scene: THREE.Scene, mats: Mats) {
    this.scene = scene
    this.mats = mats
    this.glowMat = makeGlowMaterial()
    scene.add(this.structGroup, this.waterGroup, this.infillGroup)
  }

  buildTerrain() {
    const geo = buildTerrainMesh()
    this.terrainMesh = new THREE.Mesh(geo, this.mats.rock)
    this.terrainMesh.receiveShadow = true
    this.terrainMesh.castShadow = true
    this.scene.add(this.terrainMesh)
  }

  seedNav() {
    this.nav.seedTerrain([
      { x0: -140, x1: 40, z0: -44, z1: 120 },     // town plain
      { x0: -120, x1: 34, z0: -150, z1: -48 },    // terrace
      { x0: 86, x1: 170, z0: -80, z1: 60 },       // massif / spring
      { x0: 40, x1: 84, z0: -140, z1: 140 },      // ravine floor (partial)
      { x0: -140, x1: 40, z0: -160, z1: -150 },
    ])
  }

  // --------------------------------------------------------------------------
  applyAction(a: Action, spliceNow = true): StructRuntime | null {
    this.actions.push(a)
    if (a.t === 'carve') {
      const target = this.structures.get(a.target)
      if (target && target.action.t === 'wall') {
        const wall = target.action
        wall.openings = [...(wall.openings ?? []), { s: a.s, w: a.w, h: a.h }]
        this.rebuildStruct(a.target)
      } else if (target && target.action.t === 'anchor' && target.action.style === 'giant') {
        // tunnel through a giant pier — s encodes the axis (0 = x, 1 = z)
        target.action.carveAxis = a.s < 0.5 ? 'x' : 'z'
        this.rebuildStruct(a.target)
      }
      return null
    }
    if (a.t === 'designate') {
      this.designations.push({ kind: a.kind, x: a.x, z: a.z, r: a.r })
      // stamp existing free pockets in the circle…
      for (const p of this.pockets) {
        if (p.occupiedBy < 0 && !p.designation &&
          Math.hypot(p.pos[0] - a.x, p.pos[2] - a.z) < a.r) p.designation = a.kind
      }
      // …and seed fresh ground pockets, so painting open ground always invites
      // something to actually appear there
      this.seedGroundPockets(a.x, a.z, 5, 3, Math.max(5, a.r - 3), 1009 + ((a as any).id % 997))
      this.addDesignationMark(a)
      return null
    }
    return this.buildStruct(a, spliceNow)
  }

  private buildStruct(a: Action, splice = true): StructRuntime {
    const r = buildStructure(a)
    const meshes: THREE.Mesh[] = []
    for (const key of Object.keys(r.pieces) as MatKey[]) {
      const geoms = r.pieces[key]!
      if (!geoms.length) continue
      const merged = mergeGeoms(geoms)
      const mat = key === 'glow' ? this.glowMat : (this.mats as any)[key] as THREE.Material
      const mesh = new THREE.Mesh(merged, mat)
      mesh.castShadow = key !== 'water' && key !== 'glow'
      // water never receives: the ever-creeping sun strobes shadow acne
      // across thin horizontal discs ("fan flicker")
      mesh.receiveShadow = key !== 'glow' && key !== 'water'
      mesh.userData.structId = (a as any).id
      mesh.userData.matKey = key
      meshes.push(mesh)
      if (key === 'water') this.waterGroup.add(mesh)
      else this.structGroup.add(mesh)
    }

    // water lines → ribbon meshes + sources
    for (const wl of r.water) {
      const g = waterRibbon(wl.a, wl.b, 1.7)
      const mesh = new THREE.Mesh(g, this.mats.water)
      mesh.userData.structId = (a as any).id
      this.waterGroup.add(mesh)
      meshes.push(mesh)
    }
    for (const ws of r.waterSources) this.waterSources.push(new THREE.Vector3(...ws))

    // nav
    const navIds: number[] = []
    for (let i = 0; i < r.navPts.length; i++) {
      const np = r.navPts[i]
      navIds.push(this.nav.add(new THREE.Vector3(...np.pos), (a as any).id, false))
    }
    for (let i = 0; i < r.navPts.length; i++) {
      for (const l of r.navPts[i].links) this.nav.link(navIds[i], navIds[l])
      if (splice && r.navPts[i].splice) {
        const p = new THREE.Vector3(...r.navPts[i].pos)
        // link to up to 2 nearby foreign nodes
        const exclude = new Set(navIds)
        for (let k = 0; k < 2; k++) {
          const near = this.nav.nearest(p, 10, (_n, id) => !exclude.has(id))
          if (near >= 0) { this.nav.link(navIds[i], near); exclude.add(near) }
          else break
        }
      }
    }

    // pockets
    for (const ps of r.pockets) {
      this.registerPocket(ps, (a as any).id)
    }
    // ground pockets ring most structures — settlement gathers around monuments
    if (a.t === 'span' || a.t === 'vault' || a.t === 'rise' || a.t === 'anchor') {
      this.emitGroundPockets(a)
    }

    if (r.anchorTop) this.anchors.set((a as any).id, { top: new THREE.Vector3(...r.anchorTop) })

    const rt: StructRuntime = { action: a, result: r, meshes, navIds }
    this.structures.set((a as any).id, rt)
    this.onStructureBuilt?.((a as any).id)
    return rt
  }

  private registerPocket(ps: PocketSpec, structId: number) {
    const pos = new THREE.Vector3(...ps.pos)
    const navNode = this.nav.nearest(pos, 14)
    let wd = 1e9
    for (const w of this.waterSources) wd = Math.min(wd, w.distanceTo(pos))
    let desig: string | null = null
    for (const d of this.designations) {
      if (Math.hypot(d.x - pos.x, d.z - pos.z) < d.r) desig = d.kind
    }
    this.pockets.push({
      ...ps, idx: this.pockets.length, structId, navNode,
      occupiedBy: -1, waterDist: wd, designation: desig,
    })
  }

  private emitGroundPockets(a: Action) {
    const rng = mulberry32(((a as any).id ?? 1) * 331 + 7)
    const cx = (a as any).x ?? ((a as any).ax + (a as any).bx) / 2
    const cz = (a as any).z ?? ((a as any).az + (a as any).bz) / 2
    const n = 4 + Math.floor(rng() * 3)
    for (let i = 0; i < n; i++) {
      const ang = rng() * Math.PI * 2
      const rad = 10 + rng() * 14
      const x = cx + Math.sin(ang) * rad, z = cz + Math.cos(ang) * rad
      if (!walkable(x, z)) continue
      const y = height(x, z)
      // don't stack ground pockets
      if (this.pockets.some(p => Math.hypot(p.pos[0] - x, p.pos[2] - z) < 7 && Math.abs(p.pos[1] - y) < 3)) continue
      this.registerPocket({
        kind: 'terrace_p', pos: [x, y, z], rotY: rng() * Math.PI * 2,
        area: 30, height: 99, shelter: 0.1, light: 0.9,
        scenic: 0.3 + rng() * 0.3,
      }, (a as any).id)
    }
  }

  private desigMarks = new Map<number, THREE.Group>()

  // a painted invitation: dashed sanguine ring + a little wooden notice post
  private addDesignationMark(a: Extract<Action, { t: 'designate' }>) {
    const id = (a as any).id ?? -1
    if (this.desigMarks.has(id)) return
    const g = new THREE.Group()
    const ringMat = new THREE.LineDashedMaterial({
      color: '#8f4a34', transparent: true, opacity: 0.32, dashSize: 0.9, gapSize: 0.7,
    })
    const pts: THREE.Vector3[] = []
    for (let i = 0; i <= 40; i++) {
      const t = (i / 40) * Math.PI * 2
      const x = a.x + Math.cos(t) * a.r * 0.85, z = a.z + Math.sin(t) * a.r * 0.85
      pts.push(new THREE.Vector3(x, height(x, z) + 0.35, z))
    }
    const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ringMat)
    ring.computeLineDistances()
    g.add(ring)
    // notice post
    const py = height(a.x + 1.5, a.z + 1.5)
    const post = new THREE.Mesh(mergeGeoms([
      (() => { const b = new THREE.BoxGeometry(0.14, 2.1, 0.14); b.translate(a.x + 1.5, py + 1.05, a.z + 1.5); return b })(),
      (() => { const b = new THREE.BoxGeometry(0.85, 0.6, 0.07); b.translate(a.x + 1.5, py + 1.75, a.z + 1.55); return b })(),
    ]), this.mats.timber)
    post.castShadow = true
    g.add(post)
    this.infillGroup.add(g)
    this.desigMarks.set(id, g)
  }

  private clearDesignationMarks() {
    for (const g of this.desigMarks.values()) {
      g.parent?.remove(g)
      g.traverse(o => { (o as THREE.Mesh).geometry?.dispose() })
    }
    this.desigMarks.clear()
  }

  // explicit ground pockets (e.g. the starting settlement ring by the plaza)
  seedGroundPockets(cx: number, cz: number, n: number, rMin: number, rMax: number, seed = 55) {
    const rng = mulberry32(seed)
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2 + rng() * 0.7
      const rad = rMin + rng() * (rMax - rMin)
      const x = cx + Math.sin(ang) * rad, z = cz + Math.cos(ang) * rad
      if (!walkable(x, z)) continue
      const y = height(x, z)
      if (this.pockets.some(p => Math.hypot(p.pos[0] - x, p.pos[2] - z) < 6.5 && Math.abs(p.pos[1] - y) < 3)) continue
      this.registerPocket({
        kind: 'terrace_p', pos: [x, y, z], rotY: ang + Math.PI + (rng() - 0.5) * 0.5,
        area: 30, height: 99, shelter: 0.12, light: 0.9, scenic: 0.3 + rng() * 0.3,
      }, -1)
    }
  }

  rebuildStruct(id: number) {
    const rt = this.structures.get(id)
    if (!rt) return
    for (const m of rt.meshes) {
      m.parent?.remove(m)
      m.geometry.dispose()
    }
    this.nav.removeStruct(id)
    this.pockets = this.pockets.filter(p => p.structId !== id)
    this.pockets.forEach((p, i) => { p.idx = i })
    this.structures.delete(id)
    this.buildStruct(rt.action, true)
  }

  // full deterministic rebuild from an action list (load / undo)
  rebuildAll(actions: Action[]) {
    for (const rt of this.structures.values()) {
      for (const m of rt.meshes) { m.parent?.remove(m); m.geometry.dispose() }
    }
    for (const c of [...this.waterGroup.children]) this.waterGroup.remove(c)
    this.structures.clear()
    this.pockets = []
    this.anchors.clear()
    this.waterSources = [SPOTS.springPool.clone()]
    this.designations = []
    this.clearDesignationMarks()
    this.nav = new Nav()
    this.seedNav()
    this.actions = []
    for (const a of actions) this.applyAction(structuredClone(a))
  }

  raycastTargets(): THREE.Object3D[] {
    return [this.terrainMesh, ...this.structGroup.children]
  }

  waterDistAt(p: THREE.Vector3): number {
    let wd = 1e9
    for (const w of this.waterSources) wd = Math.min(wd, w.distanceTo(p))
    return wd
  }
}

function mergeGeoms(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geoms.length === 1) return geoms[0]
  const total = { pos: 0 }
  const nonIndexed = geoms.map(g => (g.index ? g.toNonIndexed() : g))
  for (const g of nonIndexed) total.pos += g.attributes.position.count
  const pos = new Float32Array(total.pos * 3)
  const norm = new Float32Array(total.pos * 3)
  const tone = new Float32Array(total.pos * 2)
  let o = 0
  for (const g of nonIndexed) {
    ensureTone(g)
    const n = g.attributes.position.count
    pos.set(g.attributes.position.array as Float32Array, o * 3)
    norm.set(g.attributes.normal.array as Float32Array, o * 3)
    tone.set(g.attributes.aTone.array as Float32Array, o * 2)
    o += n
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3))
  out.setAttribute('aTone', new THREE.BufferAttribute(tone, 2))
  return out
}

function waterRibbon(a: [number, number, number], b: [number, number, number], w: number): THREE.BufferGeometry {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b)
  const L = A.distanceTo(B)
  const g = new THREE.BoxGeometry(L, 0.12, w)
  g.translate(L / 2, 0, 0)
  const dir = B.clone().sub(A)
  const rotY = Math.atan2(dir.x, dir.z) - Math.PI / 2
  const tilt = Math.atan2(dir.y, Math.hypot(dir.x, dir.z))
  g.rotateZ(tilt)
  g.rotateY(rotY)
  g.translate(A.x, A.y, A.z)
  ensureTone(g)
  return g
}
