import * as THREE from 'three'
import { World } from './world'
import { Infill } from './infill'
import { mulberry32 } from '../core/math'

// ============================================================================
// Citizens: ~120 small dark figures who make the architecture legible.
// They path over the nav graph between home, work and gathering places on a
// daily rhythm. Instanced; no individual economics — visible life only.
// ============================================================================

const MAX = 132

interface Agent {
  active: boolean
  pos: THREE.Vector3
  path: THREE.Vector3[]
  seg: number
  segT: number
  speed: number
  state: 'home' | 'towork' | 'work' | 'wander' | 'gather' | 'tohome'
  homeNode: number
  workNode: number
  offset: number       // schedule jitter (hours)
  bob: number
}

export class Citizens {
  world: World
  infill: Infill
  meshes: THREE.InstancedMesh[]
  agents: Agent[] = []
  population = 16
  private dummy = new THREE.Object3D()

  constructor(world: World, infill: Infill, scene: THREE.Scene) {
    this.world = world
    this.infill = infill
    const mat = world.mats.figure
    // three staffage poses — cloaked, with staff, gesturing — so groups read
    // like engraved figures, not clones
    this.meshes = [makeFigureGeometry(0), makeFigureGeometry(1), makeFigureGeometry(2)].map(geo => {
      const m = new THREE.InstancedMesh(geo, mat, MAX)
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      m.castShadow = true
      m.count = 0
      m.frustumCulled = false
      scene.add(m)
      return m
    })
    for (let i = 0; i < MAX; i++) {
      this.agents.push({
        active: false, pos: new THREE.Vector3(), path: [], seg: 0, segT: 0,
        speed: 1.15 + Math.random() * 0.5, state: 'home',
        homeNode: -1, workNode: -1, offset: Math.random() * 1.6 - 0.8,
        bob: Math.random() * 7,
      })
    }
  }

  private spawnPoints(): number[] {
    // homes: pockets with house infill; fallback: plaza area nodes
    const nodes: number[] = []
    for (const it of this.infill.items) {
      if (it.kind !== 'house' || it.stage < 1) continue
      const p = this.world.pockets[it.pocketIdx]
      if (p && p.navNode >= 0) nodes.push(p.navNode)
    }
    return nodes
  }

  private workPoints(): number[] {
    const nodes: number[] = []
    for (const it of this.infill.items) {
      if ((it.kind === 'stall' || it.kind === 'workshop' || it.kind === 'garden') && it.stage >= 1) {
        const p = this.world.pockets[it.pocketIdx]
        if (p && p.navNode >= 0) nodes.push(p.navNode)
      }
    }
    return nodes
  }

  private gatherPoints(): number[] {
    const out: number[] = []
    const plaza = this.world.nav.nearest(new THREE.Vector3(-18, 0, 28), 20)
    if (plaza >= 0) out.push(plaza)
    for (const p of this.world.pockets) {
      if (p.scenic > 0.7 && p.navNode >= 0) out.push(p.navNode)
      if (p.designation === 'gathering' && p.navNode >= 0) out.push(p.navNode)
    }
    return out
  }

  sync() {
    // match active agent count to population
    this.population = Math.min(MAX, 14 + this.infill.capacity)
    const homes = this.spawnPoints()
    const works = this.workPoints()
    const rng = mulberry32(777)
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i]
      const want = i < this.population
      if (want && !a.active) {
        a.active = true
        const hn = homes.length ? homes[i % homes.length] : this.world.nav.nearest(new THREE.Vector3(-18 + rng() * 24 - 12, 0, 28 + rng() * 20 - 10), 30)
        a.homeNode = hn
        a.workNode = works.length ? works[(i * 7) % works.length] : hn
        if (hn >= 0) a.pos.copy(this.world.nav.nodes[hn].p)
        a.state = 'home'
        a.path = []
      } else if (!want) {
        a.active = false
      }
    }
  }

  private goto(a: Agent, node: number) {
    if (node < 0) return
    const from = this.world.nav.nearest(a.pos, 16)
    if (from < 0) return
    const ids = this.world.nav.path(from, node)
    if (ids.length < 2) return
    a.path = ids.map(id => this.world.nav.nodes[id].p.clone())
    a.seg = 0
    a.segT = 0
  }

  update(dt: number, hour: number) {
    const works = this.workPoints()
    const gathers = this.gatherPoints()
    const rng = Math.random
    const cursors = [0, 0, 0]
    let ai = -1
    for (const a of this.agents) {
      ai++
      if (!a.active) continue
      const variant = ai % 3
      const mesh = this.meshes[variant]
      const mi = cursors[variant]
      const h = hour + a.offset

      // schedule transitions
      if (a.path.length === 0) {
        if (h > 7.4 && h < 11 && a.state === 'home') {
          a.state = 'towork'
          this.goto(a, a.workNode >= 0 ? a.workNode : (works.length ? works[(mi * 3) % works.length] : a.homeNode))
        } else if (h > 12 && h < 16.6 && a.state === 'work' && rng() < dt * 0.02) {
          a.state = 'wander'
          const g = gathers.length ? gathers[Math.floor(rng() * gathers.length)] : a.homeNode
          this.goto(a, g)
        } else if (h > 16.8 && h < 19.4 && (a.state === 'work' || a.state === 'wander')) {
          a.state = 'gather'
          const g = gathers.length ? gathers[Math.floor(rng() * gathers.length)] : a.homeNode
          this.goto(a, g)
        } else if ((h > 19.6 || h < 6) && a.state !== 'home' && a.state !== 'tohome') {
          a.state = 'tohome'
          this.goto(a, a.homeNode)
        } else if (a.state === 'towork') {
          a.state = 'work'
        } else if (a.state === 'tohome') {
          a.state = 'home'
        } else if (rng() < dt * 0.004) {
          // idle micro-wander
          const near = this.world.nav.nearest(a.pos, 14)
          if (near >= 0) {
            const links = [...this.world.nav.nodes[near].links.keys()]
            if (links.length) this.goto(a, links[Math.floor(rng() * links.length)])
          }
        }
      }

      // walk
      if (a.path.length >= 2) {
        const p0 = a.path[a.seg], p1 = a.path[a.seg + 1]
        const segLen = p0.distanceTo(p1)
        a.segT += (a.speed * dt) / Math.max(segLen, 0.01)
        if (a.segT >= 1) {
          a.seg++
          a.segT = 0
          if (a.seg >= a.path.length - 1) {
            a.pos.copy(a.path[a.path.length - 1])
            a.path = []
          }
        } else {
          a.pos.lerpVectors(p0, p1, a.segT)
        }
      }

      // place instance — idle agents fan out so gatherings read as small
      // knots of people, not a single stack
      a.bob += dt * (a.path.length ? 9 : 1.2)
      this.dummy.position.copy(a.pos)
      if (!a.path.length) {
        this.dummy.position.x += Math.sin(a.offset * 37.7) * 2.1
        this.dummy.position.z += Math.cos(a.offset * 51.3) * 2.1
      }
      this.dummy.position.y += a.path.length ? Math.abs(Math.sin(a.bob)) * 0.06 : 0
      if (a.path.length >= 2) {
        const p1 = a.path[Math.min(a.seg + 1, a.path.length - 1)]
        this.dummy.lookAt(p1.x, this.dummy.position.y, p1.z)
      } else {
        this.dummy.rotation.set(0, a.offset * 23.1, 0)
      }
      this.dummy.updateMatrix()
      mesh.setMatrixAt(mi, this.dummy.matrix)
      cursors[variant] = mi + 1
    }
    for (let v = 0; v < 3; v++) {
      this.meshes[v].count = cursors[v]
      this.meshes[v].instanceMatrix.needsUpdate = true
    }
  }
}

function makeFigureGeometry(variant: number): THREE.BufferGeometry {
  // engraved staffage ~1.7m: cloak cone + head, in three poses
  const parts: THREE.BufferGeometry[] = []
  const body = new THREE.CylinderGeometry(0.14, 0.26, 1.32, 7)
  body.translate(0, 0.66, 0)
  const head = new THREE.SphereGeometry(0.13, 7, 6)
  head.translate(0, 1.46, 0)
  const shoulders = new THREE.CylinderGeometry(0.19, 0.14, 0.3, 7)
  shoulders.translate(0, 1.25, 0)
  parts.push(body, shoulders, head)
  if (variant === 1) {
    // walking staff, held a little forward
    const staff = new THREE.CylinderGeometry(0.025, 0.03, 1.8, 5)
    staff.rotateX(0.12)
    staff.translate(0.24, 0.9, 0.1)
    parts.push(staff)
    const arm = new THREE.CylinderGeometry(0.05, 0.06, 0.45, 5)
    arm.rotateZ(-1.1)
    arm.translate(0.16, 1.18, 0.06)
    parts.push(arm)
  } else if (variant === 2) {
    // the pointing figure every Piranesi plate requires
    const arm = new THREE.CylinderGeometry(0.045, 0.06, 0.62, 5)
    arm.rotateZ(-1.35)
    arm.rotateY(0.2)
    arm.translate(0.3, 1.32, 0.05)
    parts.push(arm)
    body.rotateZ(-0.06)
    // bundle at the hip
    const bundle = new THREE.SphereGeometry(0.14, 6, 5)
    bundle.scale(1, 0.75, 1)
    bundle.translate(-0.2, 0.82, 0)
    parts.push(bundle)
  } else {
    // hooded cloak — a fuller cowl
    const cowl = new THREE.ConeGeometry(0.17, 0.34, 7)
    cowl.translate(0, 1.52, -0.02)
    parts.push(cowl)
  }
  return mergeSimple(parts)
}

function mergeSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0
  const list = geos.map(g => g.toNonIndexed())
  for (const g of list) total += g.attributes.position.count
  const pos = new Float32Array(total * 3)
  const norm = new Float32Array(total * 3)
  let o = 0
  for (const g of list) {
    pos.set(g.attributes.position.array as Float32Array, o * 3)
    norm.set(g.attributes.normal.array as Float32Array, o * 3)
    o += g.attributes.position.count
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3))
  return out
}
