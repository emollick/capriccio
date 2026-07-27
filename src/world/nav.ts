import * as THREE from 'three'
import { height, walkable } from './terrain'

// ============================================================================
// Navigation graph. Terrain contributes a coarse walkable grid; every built
// structure contributes its own walk polylines (decks, stairs, interiors)
// which splice into the grid at their endpoints. Citizens A* over the result.
// ============================================================================

export interface NavNode {
  p: THREE.Vector3
  links: Map<number, number>   // node index -> cost
  ground: boolean              // belongs to the terrain grid
  structId: number             // -1 for terrain
}

const GRID = 7

export class Nav {
  nodes: NavNode[] = []
  private cell = new Map<string, number[]>()   // spatial hash (xz, 10m cells)

  private key(x: number, z: number) {
    return `${Math.round(x / 10)},${Math.round(z / 10)}`
  }

  add(p: THREE.Vector3, structId = -1, ground = false): number {
    const id = this.nodes.length
    this.nodes.push({ p: p.clone(), links: new Map(), ground, structId })
    const k = this.key(p.x, p.z)
    let arr = this.cell.get(k)
    if (!arr) { arr = []; this.cell.set(k, arr) }
    arr.push(id)
    return id
  }

  link(a: number, b: number, mult = 1) {
    if (a === b || a < 0 || b < 0) return
    const pa = this.nodes[a].p, pb = this.nodes[b].p
    const dy = Math.abs(pa.y - pb.y)
    const cost = (pa.distanceTo(pb) + dy * 1.5) * mult
    this.nodes[a].links.set(b, cost)
    this.nodes[b].links.set(a, cost)
  }

  // nearest node within r, optional filter
  nearest(p: THREE.Vector3, r = 9, filter?: (n: NavNode, id: number) => boolean): number {
    let best = -1, bd = r * r
    const cx = Math.round(p.x / 10), cz = Math.round(p.z / 10)
    const rr = Math.ceil(r / 10)
    for (let gx = cx - rr; gx <= cx + rr; gx++) {
      for (let gz = cz - rr; gz <= cz + rr; gz++) {
        const arr = this.cell.get(`${gx},${gz}`)
        if (!arr) continue
        for (const id of arr) {
          const n = this.nodes[id]
          if (n.structId === -999) continue
          if (filter && !filter(n, id)) continue
          const dx = n.p.x - p.x, dz = n.p.z - p.z
          const dy = (n.p.y - p.y) * 1.6
          const d = dx * dx + dz * dz + dy * dy
          if (d < bd) { bd = d; best = id }
        }
      }
    }
    return best
  }

  path(a: number, b: number): number[] {
    if (a < 0 || b < 0) return []
    if (a === b) return [a]
    const open = new MinHeap()
    const g = new Map<number, number>()
    const from = new Map<number, number>()
    const target = this.nodes[b].p
    g.set(a, 0)
    open.push(a, target.distanceTo(this.nodes[a].p))
    const closed = new Set<number>()
    let iter = 0
    while (open.size > 0 && iter++ < 20000) {
      const cur = open.pop()
      if (cur === b) {
        const out = [b]
        let c = b
        while (from.has(c)) { c = from.get(c)!; out.push(c) }
        return out.reverse()
      }
      if (closed.has(cur)) continue
      closed.add(cur)
      const gc = g.get(cur)!
      for (const [nb, cost] of this.nodes[cur].links) {
        if (closed.has(nb)) continue
        const ng = gc + cost
        if (ng < (g.get(nb) ?? Infinity)) {
          g.set(nb, ng)
          from.set(nb, cur)
          open.push(nb, ng + target.distanceTo(this.nodes[nb].p))
        }
      }
    }
    return []
  }

  // Seed the terrain walking grid over given rectangular regions.
  seedTerrain(regions: { x0: number, x1: number, z0: number, z1: number }[]) {
    const idx = new Map<string, number>()
    for (const r of regions) {
      for (let x = r.x0; x <= r.x1; x += GRID) {
        for (let z = r.z0; z <= r.z1; z += GRID) {
          if (!walkable(x, z)) continue
          const k = `${x},${z}`
          if (idx.has(k)) continue
          idx.set(k, this.add(new THREE.Vector3(x, height(x, z), z), -1, true))
        }
      }
    }
    // 8-way links where the step is climbable and midpoint walkable
    for (const [k, id] of idx) {
      const [xs, zs] = k.split(',').map(Number)
      for (const [dx, dz] of [[GRID, 0], [0, GRID], [GRID, GRID], [GRID, -GRID]]) {
        const nk = `${xs + dx},${zs + dz}`
        const nid = idx.get(nk)
        if (nid === undefined) continue
        const a = this.nodes[id].p, b = this.nodes[nid].p
        if (Math.abs(a.y - b.y) > 2.4) continue
        const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2
        if (!walkable(mx, mz)) continue
        this.link(id, nid)
      }
    }
  }

  // Remove all nodes belonging to a structure (on rebuild/undo).
  removeStruct(structId: number) {
    // Rebuilds are rare; mark dead by clearing links (ids stay stable).
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i]
      if (n.structId === structId) {
        for (const nb of n.links.keys()) this.nodes[nb].links.delete(i)
        n.links.clear()
        n.structId = -999
      }
    }
  }
}

class MinHeap {
  ids: number[] = []
  ks: number[] = []
  get size() { return this.ids.length }
  push(id: number, k: number) {
    this.ids.push(id); this.ks.push(k)
    let i = this.ids.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.ks[p] <= this.ks[i]) break
      this.swap(i, p); i = p
    }
  }
  pop(): number {
    const top = this.ids[0]
    const li = this.ids.length - 1
    this.swap(0, li)
    this.ids.pop(); this.ks.pop()
    let i = 0
    for (;;) {
      const l = i * 2 + 1, r = l + 1
      let m = i
      if (l < this.ids.length && this.ks[l] < this.ks[m]) m = l
      if (r < this.ids.length && this.ks[r] < this.ks[m]) m = r
      if (m === i) break
      this.swap(i, m); i = m
    }
    return top
  }
  private swap(a: number, b: number) {
    ;[this.ids[a], this.ids[b]] = [this.ids[b], this.ids[a]]
    ;[this.ks[a], this.ks[b]] = [this.ks[b], this.ks[a]]
  }
}
