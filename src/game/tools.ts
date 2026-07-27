import * as THREE from 'three'
import { World } from '../world/world'
import { Action, buildStructure, MatKey } from '../world/structures'
import { height } from '../world/terrain'
import { state, canAfford, pay, maxSpan } from './state'
import { WALL_ID } from '../world/scenario'
import { ensureTone } from '../world/kit'

// ============================================================================
// Build tools: Establish · Span · Rise · Vault · Carve · Embellish · Designate
// Click-flow with live translucent previews assembled by the same solver that
// builds the real thing.
// ============================================================================

export type ToolName = 'anchor' | 'span' | 'rise' | 'vault' | 'carve' | 'emb' | 'designate' | null

export interface ToolVariant { key: string, label: string, hint: string }

export const VARIANTS: Record<Exclude<ToolName, null>, ToolVariant[]> = {
  anchor: [
    { key: 'pier', label: 'Pier', hint: 'a stout foundation for spans' },
    { key: 'giant', label: 'Giant Pier', hint: 'colossal — its base becomes a place' },
    { key: 'column', label: 'Column', hint: 'a slender commemorative shaft' },
  ],
  span: [
    { key: 'bridge', label: 'Bridge', hint: 'an open crossing on great arches' },
    { key: 'aqueduct', label: 'Aqueduct', hint: 'carries water along its back' },
    { key: 'arcade', label: 'Gallery', hint: 'a roofed colonnade crossing' },
  ],
  rise: [
    { key: 'direct', label: 'Stair', hint: 'the shortest honest climb' },
    { key: 'ceremonial', label: 'Ceremonial', hint: 'broad, slow, magnificent' },
    { key: 'switchback', label: 'Switchback', hint: 'folds up the steep face' },
  ],
  vault: [
    { key: 'court', label: 'Cloister Hall', hint: 'intimate — 14 by 20 paces' },
    { key: 'market', label: 'Market Hall', hint: 'roomy — 18 by 34 paces' },
    { key: 'basilica', label: 'Basilica', hint: 'vast — 22 by 52 paces' },
  ],
  carve: [
    { key: 'door', label: 'Passage', hint: 'an arched way through wall or pier' },
    { key: 'gate', label: 'Great Gate', hint: 'ceremonial breach, 8 paces wide' },
  ],
  emb: [
    { key: 'statue', label: 'Statue', hint: 'a gilded figure on a plinth' },
    { key: 'fountain', label: 'Fountain', hint: 'water for a neighborhood' },
    { key: 'lantern', label: 'Lantern', hint: 'warm light after dusk' },
    { key: 'cypress', label: 'Cypress', hint: 'a dark green flame' },
  ],
  designate: [
    { key: 'dwelling', label: 'Dwelling', hint: 'invite homes here' },
    { key: 'trade', label: 'Trade', hint: 'invite stalls and shops' },
    { key: 'garden', label: 'Garden', hint: 'invite green things' },
    { key: 'gathering', label: 'Gathering', hint: 'invite idle evenings' },
  ],
}

const VAULT_DIMS: Record<string, { w: number, h: number }> = {
  court: { w: 13, h: 9 },
  market: { w: 17, h: 12 },
  basilica: { w: 22, h: 17 },
}

// ============================================================================
// Chalk: the surveyor's sanguine setting-out marks. When a tool is in hand,
// the places it can act on carry faint red-chalk construction lines — the way
// a mason strings a wall before cutting it. Never a highlight, always a mark.
// ============================================================================
class Chalk {
  marks = new THREE.Group()     // per-tool standing marks
  live = new THREE.Group()      // per-hover string/footprint
  dashMat: THREE.LineDashedMaterial
  stringMat: THREE.LineBasicMaterial

  constructor(scene: THREE.Scene) {
    scene.add(this.marks, this.live)
    this.dashMat = new THREE.LineDashedMaterial({
      color: '#8f4a34', transparent: true, opacity: 0.6,
      dashSize: 0.6, gapSize: 0.45,
    })
    this.stringMat = new THREE.LineBasicMaterial({
      color: '#6d3f2e', transparent: true, opacity: 0.65,
    })
  }

  private dashedLine(pts: THREE.Vector3[]): THREE.Line {
    const g = new THREE.BufferGeometry().setFromPoints(pts)
    const l = new THREE.Line(g, this.dashMat)
    l.computeLineDistances()
    return l
  }

  clearMarks() { disposeChildren(this.marks) }
  clearLive() { disposeChildren(this.live) }

  // dashed base lines along every carvable wall + squares round uncut piers
  markCarvables(world: World) {
    this.clearMarks()
    for (const [, rt] of world.structures) {
      if (rt.action.t === 'wall') {
        const w = rt.action
        const L = Math.hypot(w.bx - w.ax, w.bz - w.az)
        const dx = (w.bx - w.ax) / L, dz = (w.bz - w.az) / L
        const nx = Math.cos(Math.atan2(dx, dz)), nz = -Math.sin(Math.atan2(dx, dz))
        for (const side of [-1, 1]) {
          const pts: THREE.Vector3[] = []
          for (let s = 2; s <= L - 2; s += 5) {
            const x = w.ax + dx * s + nx * side * (w.th / 2 + 0.3)
            const z = w.az + dz * s + nz * side * (w.th / 2 + 0.3)
            pts.push(new THREE.Vector3(x, height(x, z) + 1.35, z))
          }
          if (pts.length > 1) this.marks.add(this.dashedLine(pts))
        }
      } else if (rt.action.t === 'anchor' && rt.action.style === 'giant' && !rt.action.carveAxis) {
        const a = rt.action
        const r0 = 5.2
        const pts: THREE.Vector3[] = []
        for (const [ox, oz] of [[-r0, -r0], [r0, -r0], [r0, r0], [-r0, r0], [-r0, -r0]]) {
          pts.push(new THREE.Vector3(a.x + ox, height(a.x + ox, a.z + oz) + 1.35, a.z + oz))
        }
        this.marks.add(this.dashedLine(pts))
      }
    }
  }

  // chalk circles + plumb ticks on anchor tops
  markAnchors(world: World) {
    this.clearMarks()
    for (const [, a] of world.anchors) {
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= 26; i++) {
        const t = (i / 26) * Math.PI * 2
        pts.push(new THREE.Vector3(a.top.x + Math.cos(t) * 2.6, a.top.y + 0.25, a.top.z + Math.sin(t) * 2.6))
      }
      this.marks.add(this.dashedLine(pts))
      this.marks.add(this.dashedLine([
        a.top.clone().add(new THREE.Vector3(0, 0.25, 0)),
        a.top.clone().add(new THREE.Vector3(0, 2.6, 0)),
      ]))
    }
  }

  // taut mason's string between the first click and the cursor
  string(a: THREE.Vector3, b: THREE.Vector3) {
    this.clearLive()
    const g = new THREE.BufferGeometry().setFromPoints([
      a.clone().add(new THREE.Vector3(0, 0.6, 0)),
      b.clone().add(new THREE.Vector3(0, 0.6, 0)),
    ])
    this.live.add(new THREE.Line(g, this.stringMat))
  }

  // dashed footprint rectangle set out on the ground
  footprint(ax: number, az: number, bx: number, bz: number, w: number) {
    this.clearLive()
    const L = Math.hypot(bx - ax, bz - az)
    if (L < 2) return
    const dx = (bx - ax) / L, dz = (bz - az) / L
    const nx = dz, nz = -dx
    const corners = [
      [ax + nx * w / 2, az + nz * w / 2], [bx + nx * w / 2, bz + nz * w / 2],
      [bx - nx * w / 2, bz - nz * w / 2], [ax - nx * w / 2, az - nz * w / 2],
    ]
    const pts: THREE.Vector3[] = []
    for (let i = 0; i <= 4; i++) {
      const [x, z] = corners[i % 4]
      pts.push(new THREE.Vector3(x, height(x, z) + 0.45, z))
    }
    this.live.add(this.dashedLine(pts))
    // axis string
    const g = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(ax, height(ax, az) + 0.5, az),
      new THREE.Vector3(bx, height(bx, bz) + 0.5, bz),
    ])
    this.live.add(new THREE.Line(g, this.stringMat))
  }
}

function disposeChildren(g: THREE.Group) {
  for (const c of [...g.children]) {
    g.remove(c)
    ;(c as THREE.Line).geometry?.dispose()
  }
}

export class Tools {
  world: World
  camera: THREE.Camera
  scene: THREE.Scene
  tool: ToolName = null
  variant = ''
  stage = 0                       // multi-click progress
  firstPoint: THREE.Vector3 | null = null
  firstAnchor = -1
  ghost: THREE.Mesh | null = null
  ghostOk = true
  marker: THREE.Mesh
  ray = new THREE.Raycaster()
  onCommit: ((a: Action) => void) | null = null
  onMessage: ((s: string) => void) | null = null
  lastHover: THREE.Vector3 | null = null
  private lastGhostAt = 0
  private ghostMat: THREE.MeshBasicMaterial
  private ghostBadMat: THREE.MeshBasicMaterial

  chalk: Chalk

  constructor(world: World, camera: THREE.Camera, scene: THREE.Scene) {
    this.world = world
    this.camera = camera
    this.scene = scene
    this.ghostMat = world.mats.ghost as THREE.MeshBasicMaterial
    this.ghostBadMat = world.mats.ghostBad as THREE.MeshBasicMaterial
    const mg = new THREE.CylinderGeometry(0.8, 0.8, 0.35, 16)
    this.marker = new THREE.Mesh(mg, this.ghostMat)
    this.marker.visible = false
    scene.add(this.marker)
    this.chalk = new Chalk(scene)
  }

  setTool(t: ToolName, variant?: string) {
    this.tool = t
    this.variant = variant ?? (t ? VARIANTS[t][0].key : '')
    this.reset()
    this.chalk.clearMarks()
    // the surveyor chalks what this tool can act on
    if (t === 'carve') this.chalk.markCarvables(this.world)
    if (t === 'span' || t === 'rise') this.chalk.markAnchors(this.world)
  }

  reset() {
    this.stage = 0
    this.firstPoint = null
    this.firstAnchor = -1
    this.clearGhost()
    this.chalk.clearLive()
    this.marker.visible = this.tool !== null
  }

  private clearGhost() {
    if (this.ghost) {
      this.ghost.parent?.remove(this.ghost)
      this.ghost.geometry.dispose()
      this.ghost = null
    }
  }

  // Raycast the world; snaps to anchor tops when close.
  pick(ndc: THREE.Vector2): { p: THREE.Vector3, anchorId: number, structId: number } | null {
    this.ray.setFromCamera(ndc, this.camera as THREE.PerspectiveCamera)
    const hits = this.ray.intersectObjects(this.world.raycastTargets(), false)
    if (!hits.length) return null
    const hit = hits[0]
    const p = hit.point.clone()
    const structId = hit.object.userData.structId ?? -1
    // snap to anchor tops
    let anchorId = -1
    let bd = 7
    for (const [id, a] of this.world.anchors) {
      const d = a.top.distanceTo(p)
      const dxz = Math.hypot(a.top.x - p.x, a.top.z - p.z)
      if (dxz < 6 && d < 26 && dxz < bd) { bd = dxz; anchorId = id }
    }
    return { p, anchorId, structId }
  }

  hover(ndc: THREE.Vector2) {
    if (!this.tool) { this.marker.visible = false; return }
    const hit = this.pick(ndc)
    if (!hit) { this.marker.visible = false; this.clearGhost(); this.chalk.clearLive(); return }
    let p = hit.p
    if (hit.anchorId >= 0 && (this.tool === 'span' || this.tool === 'rise')) {
      p = this.world.anchors.get(hit.anchorId)!.top.clone()
    }
    this.lastHover = p.clone()
    this.marker.position.copy(p)
    this.marker.visible = true

    // the marker itself confesses when the surface is wrong for the tool
    let carveMiss = false
    if (this.tool === 'carve') {
      const act = hit.structId >= 0 ? this.world.structures.get(hit.structId)?.action : undefined
      const ok = act && (act.t === 'wall' || (act.t === 'anchor' && act.style === 'giant' && !act.carveAxis))
      carveMiss = !ok
    }
    ;(this.marker.material as THREE.Material) = carveMiss ? this.ghostBadMat : this.ghostMat
    this.marker.scale.setScalar(carveMiss ? 0.55 : 1)

    // live chalk: mason's string / footprint follow the cursor every frame
    if (this.stage === 1 && this.firstPoint) {
      if (this.tool === 'vault') {
        const dims = VAULT_DIMS[this.variant] ?? VAULT_DIMS.market
        this.chalk.footprint(this.firstPoint.x, this.firstPoint.z, p.x, p.z, dims.w)
      } else {
        this.chalk.string(this.firstPoint, p)
      }
    }

    // live ghost
    const now = performance.now()
    if (now - this.lastGhostAt < 90) return
    this.lastGhostAt = now
    const a = this.draftAction(p, hit)
    if (a) {
      const affordable = this.showGhost(a)
      this.ghostOk = affordable
    } else {
      this.clearGhost()
    }
  }

  // Build the action this click sequence WOULD commit, for preview/commit.
  private draftAction(p: THREE.Vector3, hit: { anchorId: number, structId: number }): Action | null {
    const id = -1
    switch (this.tool) {
      case 'anchor': {
        const topY = p.y + (this.variant === 'giant' ? 22 : this.variant === 'column' ? 13 : 12)
        return { t: 'anchor', id, x: p.x, z: p.z, topY, style: this.variant as any }
      }
      case 'span': {
        if (this.stage === 0 || !this.firstPoint) return null
        return {
          t: 'span', id, kind: this.variant as any, width: this.variant === 'aqueduct' ? 4.5 : this.variant === 'arcade' ? 7 : 6.5,
          ax: this.firstPoint.x, ay: this.firstPoint.y, az: this.firstPoint.z,
          bx: p.x, by: p.y, bz: p.z,
        }
      }
      case 'rise': {
        if (this.stage === 0 || !this.firstPoint) return null
        return {
          t: 'rise', id, style: this.variant as any,
          ax: this.firstPoint.x, ay: this.firstPoint.y, az: this.firstPoint.z,
          bx: p.x, by: p.y, bz: p.z,
        }
      }
      case 'vault': {
        if (this.stage === 0 || !this.firstPoint) return null
        const dims = VAULT_DIMS[this.variant] ?? VAULT_DIMS.market
        const dx = p.x - this.firstPoint.x, dz = p.z - this.firstPoint.z
        const l = Math.max(12, Math.hypot(dx, dz))
        const rotY = Math.atan2(dx, dz)
        return {
          t: 'vault', id, x: (p.x + this.firstPoint.x) / 2, z: (p.z + this.firstPoint.z) / 2,
          w: dims.w, l, h: dims.h, rotY,
        }
      }
      case 'emb': {
        return { t: 'emb', id, kind: this.variant as any, x: p.x, y: p.y, z: p.z, rotY: 0 }
      }
      case 'carve': {
        if (hit.structId < 0) return null
        const rt = this.world.structures.get(hit.structId)
        if (!rt) return null
        if (rt.action.t === 'wall') {
          const wall = rt.action
          const dx = p.x - wall.ax, dz = p.z - wall.az
          const L = Math.hypot(wall.bx - wall.ax, wall.bz - wall.az)
          const dirx = (wall.bx - wall.ax) / L, dirz = (wall.bz - wall.az) / L
          const s = Math.max(4, Math.min(L - 4, dx * dirx + dz * dirz))
          const w = this.variant === 'gate' ? 8 : 4.5
          const h = this.variant === 'gate' ? 11 : 6.5
          return { t: 'carve', id, target: hit.structId, s, w, h }
        }
        if (rt.action.t === 'anchor' && rt.action.style === 'giant' && !rt.action.carveAxis) {
          // tunnel the pier along the axis of the face that was clicked
          const axisX = Math.abs(p.x - rt.action.x) > Math.abs(p.z - rt.action.z)
          return { t: 'carve', id, target: hit.structId, s: axisX ? 0 : 1, w: 4.2, h: 5.2 }
        }
        return null
      }
      case 'designate': {
        return { t: 'designate', id, kind: this.variant as any, x: p.x, z: p.z, r: 13 }
      }
    }
    return null
  }

  private showGhost(a: Action): boolean {
    this.clearGhost()
    let geo: THREE.BufferGeometry | null = null
    if (a.t === 'carve') {
      // a standing arch ring flush with the masonry — where the cut will go
      const rt = this.world.structures.get(a.target)!
      let px: number, pz: number, rotY: number
      if (rt.action.t === 'wall') {
        const wall = rt.action
        const L = Math.hypot(wall.bx - wall.ax, wall.bz - wall.az)
        const dirx = (wall.bx - wall.ax) / L, dirz = (wall.bz - wall.az) / L
        px = wall.ax + dirx * a.s; pz = wall.az + dirz * a.s
        rotY = Math.atan2(dirx, dirz)
      } else {
        const anc = rt.action as Extract<Action, { t: 'anchor' }>
        px = anc.x; pz = anc.z
        rotY = a.s < 0.5 ? Math.PI / 2 : 0    // tunnel axis
      }
      const r0 = a.w / 2 + 0.35
      geo = new THREE.TorusGeometry(r0, 0.3, 8, 22, Math.PI)
      geo.rotateY(rotY + Math.PI / 2)
      // jamb posts under the ring's springing
      const jambL = new THREE.CylinderGeometry(0.28, 0.28, a.h - r0, 8)
      jambL.translate(-r0, -(a.h - r0) / 2, 0)
      jambL.rotateY(rotY + Math.PI / 2)
      const jambR = new THREE.CylinderGeometry(0.28, 0.28, a.h - r0, 8)
      jambR.translate(r0, -(a.h - r0) / 2, 0)
      jambR.rotateY(rotY + Math.PI / 2)
      geo = mergePlain([geo, jambL, jambR])
      geo.translate(px, height(px, pz) + a.h - r0, pz)
    } else if (a.t === 'designate') {
      geo = new THREE.CylinderGeometry(a.r, a.r, 0.4, 28)
      geo.translate(a.x, height(a.x, a.z) + 0.3, a.z)
    } else {
      const result = buildStructure({ ...(a as any), id: 999999 })
      const geos: THREE.BufferGeometry[] = []
      for (const key of Object.keys(result.pieces) as MatKey[]) {
        for (const g of result.pieces[key]!) geos.push(g)
      }
      if (geos.length) {
        geo = mergePlain(geos)
      }
    }
    if (!geo) return true
    ensureTone(geo)
    const cost = this.costOf(a)
    const ok = this.validate(a) && canAfford(cost)
    this.ghost = new THREE.Mesh(geo, ok ? this.ghostMat : this.ghostBadMat)
    this.scene.add(this.ghost)
    return ok
  }

  costOf(a: Action): { stone: number, timber: number } {
    if (a.t === 'carve') return { stone: 30, timber: 10 }
    if (a.t === 'designate') return { stone: 0, timber: 0 }
    const r = buildStructure({ ...(a as any), id: 999998 })
    return { stone: Math.round(r.cost.stone), timber: Math.round(r.cost.timber) }
  }

  validate(a: Action): boolean {
    if (a.t === 'span') {
      const L = Math.hypot(a.bx - a.ax, a.bz - a.az)
      if (L < 8) return false
      if (L > maxSpan()) return false
      const slope = Math.abs(a.by - a.ay) / L
      if (slope > 0.14) return false
    }
    if (a.t === 'rise') {
      const rise = Math.abs(a.by - a.ay)
      if (rise < 2) return false
      if (rise > 40) return false
    }
    if (a.t === 'vault') {
      const cap = state.folio ? 75 : state.res.favor >= 60 ? 60 : 40
      if (a.l > cap) return false
    }
    return true
  }

  click(ndc: THREE.Vector2): boolean {
    if (!this.tool) return false
    const hit = this.pick(ndc)
    if (!hit) return false
    let p = hit.p
    if (hit.anchorId >= 0 && (this.tool === 'span' || this.tool === 'rise')) {
      p = this.world.anchors.get(hit.anchorId)!.top.clone()
    }

    const needsTwo = this.tool === 'span' || this.tool === 'rise' || this.tool === 'vault'
    if (needsTwo && this.stage === 0) {
      this.firstPoint = p.clone()
      this.firstAnchor = hit.anchorId
      this.stage = 1
      return true
    }

    const a = this.draftAction(p, hit)
    if (!a) {
      if (this.tool === 'carve') {
        this.onMessage?.('Carving wants solid masonry — the great wall, or an uncut giant pier.')
      }
      return false
    }
    const cost = this.costOf(a)
    if (!this.validate(a)) {
      this.onMessage?.('The masons shake their heads — this cannot stand.')
      return true
    }
    if (!canAfford(cost)) {
      this.onMessage?.(`Not enough stone (${cost.stone} needed).`)
      return true
    }
    ;(a as any).id = state.nextId++
    pay(cost)
    if (a.t === 'carve') state.res.stone += 15   // cut stone is salvaged
    state.playerActions.push(structuredClone(a))
    this.world.applyAction(a)
    this.onCommit?.(a)
    this.reset()
    // chalk marks may reference geometry the carve just replaced
    if (this.tool === 'carve') this.chalk.markCarvables(this.world)
    return true
  }
}

function mergePlain(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0
  const list = geos.map(g => (g.index ? g.toNonIndexed() : g))
  for (const g of list) total += g.attributes.position.count
  const pos = new Float32Array(total * 3)
  let o = 0
  for (const g of list) {
    pos.set(g.attributes.position.array as Float32Array, o * 3)
    o += g.attributes.position.count
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  out.computeVertexNormals()
  return out
}
