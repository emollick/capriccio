import * as THREE from 'three'
import { Action } from './structures'
import { World } from './world'
import { height, SPOTS, RAVINE_FLOOR } from './terrain'
import { ensureTone, cypress, fragment, arcadeWall, toneByY } from './kit'
import { mulberry32 } from '../core/math'

// ============================================================================
// The prototype scenario: a monumental ruined hall over a lower settlement,
// an inaccessible upper terrace behind a great retaining wall, and a spring
// across the Great Ravine. The player brings water and access upward.
// Scenario structures are actions with ids < 1000; player ids start at 1000.
// ============================================================================

export const WALL_ID = 12          // the carvable retaining wall
export const STUB_ANCHOR_ID = 31   // broken aqueduct end on the massif rim

export function scenarioActions(): Action[] {
  const A: Action[] = []

  // The great retaining wall holding the terrace edge
  A.push({ t: 'wall', id: WALL_ID, ax: -88, az: -44, bx: 30, bz: -44, h: 23, th: 3.2, age: 0.55, openings: [] })

  // The ruined basilica hall (the future market, if the player vaults/uses it)
  A.push({ t: 'vault', id: 13, x: -38, z: -14, w: 21, l: 44, h: 15, rotY: 0.28, age: 0.6, ruin: 0.5 })

  // Giant pier standing at the wall — "an existing pier" to build around
  A.push({ t: 'anchor', id: 14, x: -2, z: -36, topY: 23.5, style: 'giant', age: 0.5 })

  // A rostral column in the town plaza
  A.push({ t: 'anchor', id: 15, x: -14, z: 34, topY: 13, style: 'column', age: 0.4 })

  // Town fountain (the town's only water)
  A.push({ t: 'emb', id: 16, kind: 'fountain', x: -22, y: 0, z: 28, rotY: 0 })

  // A fallen obelisk marker near the ravine rim viewpoint
  A.push({ t: 'emb', id: 17, kind: 'obelisk', x: 22, y: 0, z: 8, rotY: 0 })

  // Ruined aqueduct stub striding off the massif — its water spills as a fall
  A.push({ t: 'anchor', id: STUB_ANCHOR_ID, x: 93, z: -8, topY: 30.2, style: 'pier', age: 0.55 })
  A.push({
    t: 'span', id: 32, kind: 'aqueduct', width: 4.2,
    ax: 118, ay: 30.8, az: -6, bx: 93, by: 30.2, bz: -8, age: 0.55,
  })

  // cypress groves
  const spots: [number, number][] = [
    [-44, 44], [-52, 38], [12, 44], [-70, 6], [-64, -30], [18, -28],
    [-36, -70], [-20, -76], [122, -22], [134, 4], [-90, 30], [-8, 62],
  ]
  spots.forEach(([x, z], i) => {
    A.push({ t: 'emb', id: 40 + i, kind: 'cypress', x, y: height(x, z), z, rotY: i })
  })

  // lanterns around the plaza
  const lant: [number, number][] = [[-28, 24], [-16, 22], [-26, 36], [-10, 30]]
  lant.forEach(([x, z], i) => {
    A.push({ t: 'emb', id: 60 + i, kind: 'lantern', x, y: height(x, z), z, rotY: 0 })
  })

  return A
}

// Non-action scenery: spring pool, waterfall, ravine stream, rubble scatter.
export function buildScenery(world: World) {
  const rng = mulberry32(991)

  // spring pool on the massif
  const sp = SPOTS.springPool
  const pool = new THREE.CylinderGeometry(7.5, 7.5, 0.3, 22)
  pool.translate(sp.x, sp.y + 0.18, sp.z)
  ensureTone(pool)
  world.waterGroup.add(new THREE.Mesh(pool, world.mats.water))

  // pool rim
  const rim = new THREE.TorusGeometry(7.8, 0.55, 6, 22)
  rim.rotateX(Math.PI / 2)
  rim.translate(sp.x, sp.y + 0.35, sp.z)
  ensureTone(rim)
  const rimMesh = new THREE.Mesh(rim, world.mats.stoneOld)
  rimMesh.castShadow = true
  world.structGroup.add(rimMesh)

  // stream: pool → stub start (open channel on the ground)
  const chan = new THREE.BoxGeometry(26, 0.14, 1.6)
  chan.rotateY(Math.atan2(118 - sp.x, -6 - sp.z) - Math.PI / 2)
  chan.translate((sp.x + 118) / 2, sp.y + 0.42, (sp.z + -6) / 2)
  ensureTone(chan)
  world.waterGroup.add(new THREE.Mesh(chan, world.mats.water))

  // the waterfall at the broken stub end, spilling into the ravine
  const fallTop = new THREE.Vector3(93, 30.2, -8)
  const fallBot = new THREE.Vector3(80, RAVINE_FLOOR + 1, -9)
  const fall = new THREE.PlaneGeometry(2.4, fallTop.y - fallBot.y)
  fall.rotateY(Math.PI / 2 + 0.35)
  fall.translate((fallTop.x + fallBot.x) / 2 - 3, (fallTop.y + fallBot.y) / 2, (fallTop.z + fallBot.z) / 2)
  ensureTone(fall)
  const fallMesh = new THREE.Mesh(fall, world.mats.water)
  world.waterGroup.add(fallMesh)

  // ravine stream ribbon along the floor
  const streamPts: THREE.Vector3[] = []
  for (let z = -140; z <= 140; z += 10) {
    const cx = 60 + Math.sin(z * 0.011) * 7
    streamPts.push(new THREE.Vector3(cx, RAVINE_FLOOR + 0.8 + z * 0.012, z))
  }
  const curve = new THREE.CatmullRomCurve3(streamPts)
  const stream = new THREE.TubeGeometry(curve, 48, 2.4, 5)
  stream.scale(1, 0.08, 1)
  // scale flattens around origin — rebuild via translate per point instead
  stream.dispose()
  const streamGeo = flatRibbon(streamPts, 4.2)
  ensureTone(streamGeo)
  world.waterGroup.add(new THREE.Mesh(streamGeo, world.mats.water))

  // rubble scatter in town + ravine
  const rubbleSpots: [number, number][] = []
  for (let i = 0; i < 26; i++) rubbleSpots.push([-90 + rng() * 130, -38 + rng() * 130])
  for (let i = 0; i < 8; i++) rubbleSpots.push([48 + rng() * 26, -80 + rng() * 160])
  const geos: THREE.BufferGeometry[] = []
  for (const [x, z] of rubbleSpots) {
    const g = fragment(rng)
    g.rotateY(rng() * Math.PI * 2)
    g.translate(x, height(x, z) - 0.15, z)
    ensureTone(g, 1, 0.5)
    geos.push(g)
  }
  // distant capriccio country: lone arches + stumps far out (silhouettes in haze)
  for (let i = 0; i < 14; i++) {
    const ang = rng() * Math.PI * 2
    const rad = 200 + rng() * 80
    const x = Math.sin(ang) * rad, z = Math.cos(ang) * rad
    if (x > 40 && x < 110) continue
    const g = fragment(rng)
    g.scale(3 + rng() * 4, 3.5 + rng() * 5, 3 + rng() * 4)
    g.translate(x, height(x, z) - 1, z)
    ensureTone(g, 1, 0.6)
    geos.push(g)
  }
  const merged = mergeList(geos)
  const rubble = new THREE.Mesh(merged, world.mats.stoneOld)
  rubble.castShadow = true
  rubble.receiveShadow = true
  world.structGroup.add(rubble)

  // colossal ruined aqueducts on the horizon — the city extends beyond the
  // frame, the way every Piranesi plate implies
  const colossi: [number, number, number, number, number][] = [
    // x, z, rotY, width, height
    [-232, 128, 0.9, 130, 44],
    [-168, -208, 2.3, 96, 38],
    [212, 176, -0.7, 110, 40],
  ]
  for (const [cx, cz, ry, cw, chh] of colossi) {
    const g = arcadeWall(cw, chh, 5, Math.max(3, Math.round(cw / 22)), { rng, ruin: 0.55 })
    g.rotateY(ry)
    const gy = height(cx, cz)
    g.translate(cx, gy - 3, cz)
    toneByY(g, gy - 3, gy + 3, 0.9, 1, 0.6)
    const mesh = new THREE.Mesh(g, world.mats.distant)
    mesh.castShadow = false          // outside the shadow frustum anyway
    mesh.receiveShadow = false
    world.structGroup.add(mesh)
  }

  // a few cypresses by the spring
  const cyp: THREE.BufferGeometry[] = []
  for (let i = 0; i < 4; i++) {
    const g = cypress(5 + rng() * 3.5, rng)
    const x = sp.x - 6 + rng() * 12, z = sp.z + 8 + rng() * 6
    g.translate(x, height(x, z), z)
    ensureTone(g)
    cyp.push(g)
  }
  const cypMesh = new THREE.Mesh(mergeList(cyp), world.mats.green)
  cypMesh.castShadow = true
  world.structGroup.add(cypMesh)
}

// Circling birds — sparse dark chevrons, the engraver's sky punctuation.
export function makeBirds(world: World): (t: number) => void {
  const geo = new THREE.BufferGeometry()
  const v = new Float32Array([
    -0.9, 0, 0.25, 0, 0, 0, -0.75, 0.16, -0.2,
    0.9, 0, 0.25, 0.75, 0.16, -0.2, 0, 0, 0,
  ])
  geo.setAttribute('position', new THREE.BufferAttribute(v, 3))
  geo.computeVertexNormals()
  const mat = new THREE.MeshBasicMaterial({ color: '#3a3226', side: THREE.DoubleSide, fog: true })
  const N = 11
  const mesh = new THREE.InstancedMesh(geo, mat, N)
  mesh.frustumCulled = false
  world.scene.add(mesh)
  const flocks = [
    { cx: -30, cz: -20, cy: 42, r: 34 },
    { cx: 55, cz: 10, cy: 26, r: 40 },
  ]
  const dummy = new THREE.Object3D()
  const phase: number[] = []
  for (let i = 0; i < N; i++) phase.push(Math.random() * 100)
  return (t: number) => {
    for (let i = 0; i < N; i++) {
      const f = flocks[i % flocks.length]
      const sp = 0.09 + (i % 3) * 0.013
      const a = t * sp + phase[i]
      dummy.position.set(
        f.cx + Math.sin(a) * (f.r + (i % 4) * 4),
        f.cy + Math.sin(a * 2.3 + phase[i]) * 4 + (i % 5),
        f.cz + Math.cos(a) * (f.r + (i % 4) * 4),
      )
      dummy.rotation.set(0, a + Math.PI / 2, 0)
      const flap = 0.6 + Math.abs(Math.sin(t * 7 + phase[i])) * 0.55
      dummy.scale.set(1.1, flap, 1.1)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  }
}

function mergeList(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0
  const list = geos.map(g => (g.index ? g.toNonIndexed() : g))
  for (const g of list) total += g.attributes.position.count
  const pos = new Float32Array(total * 3)
  const norm = new Float32Array(total * 3)
  const tone = new Float32Array(total * 2)
  let o = 0
  for (const g of list) {
    ensureTone(g)
    pos.set(g.attributes.position.array as Float32Array, o * 3)
    norm.set(g.attributes.normal.array as Float32Array, o * 3)
    tone.set(g.attributes.aTone.array as Float32Array, o * 2)
    o += g.attributes.position.count
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3))
  out.setAttribute('aTone', new THREE.BufferAttribute(tone, 2))
  return out
}

function flatRibbon(pts: THREE.Vector3[], w: number): THREE.BufferGeometry {
  const verts: number[] = []
  const norms: number[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1]
    const dir = b.clone().sub(a).normalize()
    const side = new THREE.Vector3(dir.z, 0, -dir.x).multiplyScalar(w / 2)
    const a1 = a.clone().add(side), a2 = a.clone().sub(side)
    const b1 = b.clone().add(side), b2 = b.clone().sub(side)
    verts.push(a1.x, a1.y, a1.z, b1.x, b1.y, b1.z, a2.x, a2.y, a2.z)
    verts.push(a2.x, a2.y, a2.z, b1.x, b1.y, b1.z, b2.x, b2.y, b2.z)
    for (let k = 0; k < 6; k++) norms.push(0, 1, 0)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3))
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(norms), 3))
  return g
}
