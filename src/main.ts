import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { Engraving } from './render/pipeline'
import { makeMaterials, sharedTime, shared, syncLightModel } from './render/materials'
import { World } from './world/world'
import { scenarioActions, buildScenery, makeBirds } from './world/scenario'
import { SPOTS } from './world/terrain'
import { Infill } from './world/infill'
import { Citizens } from './world/citizens'
import { computeDistricts, District } from './world/districts'
import { Tools, ToolName } from './game/tools'
import { state, regen, save, load } from './game/state'
import { RequestTracker } from './game/requests'
import { SectionMode, WanderMode, plateAspects, composePlate } from './cameras/modes'
import { Ambience } from './audio/ambience'
import { Hud } from './ui/hud'
import { clamp, lerp, smoothstep } from './core/math'

// ============================================================================
// CAPRICCIO — a cozy Piranesi city builder.
// You raise the monumental armature; the citizens grow a city inside it.
// ============================================================================

const app = document.getElementById('app')!
// high-end phones/tablets: lighter supersampling and shadows, same look
const isTouch = window.matchMedia?.('(pointer: coarse)').matches ?? false
const engraving = new Engraving(app, { supersample: isTouch ? 1.05 : 1.4 })
const renderer = engraving.renderer

const scene = new THREE.Scene()
scene.fog = new THREE.FogExp2(engraving.paper.getHex(), engraving.fogDensity)

const camera = new THREE.PerspectiveCamera(46, 2, 0.4, 1200)
camera.position.set(46, 33, 88)

const controls = new OrbitControls(camera, renderer.domElement)
controls.target.set(-24, 7, -8)
controls.enableDamping = true
controls.dampingFactor = 0.09
controls.maxPolarAngle = Math.PI * 0.49
controls.minDistance = 5
controls.maxDistance = 520
controls.update()

// ---- lights ----
const sun = new THREE.DirectionalLight('#fff4e0', 3.5)
sun.castShadow = true
sun.shadow.mapSize.set(isTouch ? 2048 : 4096, isTouch ? 2048 : 4096)
sun.shadow.camera.left = -240
sun.shadow.camera.right = 240
sun.shadow.camera.top = 240
sun.shadow.camera.bottom = -240
sun.shadow.camera.near = 10
sun.shadow.camera.far = 900
sun.shadow.bias = -0.0003
sun.shadow.normalBias = 0.35
scene.add(sun)
scene.add(sun.target)

const hemi = new THREE.HemisphereLight('#dfe3dd', '#8d8064', 0.6)
scene.add(hemi)

const mats = makeMaterials()
for (const m of Object.values(mats)) (m as THREE.Material).clipShadows = true

// ---- world ----
const world = new World(scene, mats)
world.buildTerrain()
world.seedNav()
for (const a of scenarioActions()) world.applyAction(a)
world.seedGroundPockets(-18, 30, 14, 12, 34)
world.seedGroundPockets(-24, -80, 12, 10, 30, 77)   // the terrace, once reachable
buildScenery(world)
const updateBirds = makeBirds(world)

const infill = new Infill(world)
const citizens = new Citizens(world, infill, scene)
const requests = new RequestTracker()
const ambience = new Ambience()
window.addEventListener('pointerdown', () => ambience.start(), { once: true })

// ============================================================================
// Time of day
// ============================================================================
const time = {
  hour: 9.1,
  day: 1,
  speed: 15 / 570,     // 15 daylight hours per ~9.5 real minutes
  paused: false,
}

function sunFromHour(h: number) {
  const t = clamp((h - 5.5) / 15, 0, 1)
  // east (+x, over the ravine) at dawn → south → west at dusk; kept LOW all
  // day — engravings live on raking light
  const az = lerp(2.05, -2.05, t)
  const el = 0.09 + Math.sin(Math.PI * t) * 0.43
  const dir = new THREE.Vector3(
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    Math.cos(az) * Math.cos(el),
  )
  sun.position.copy(dir.multiplyScalar(420))
  sun.target.position.set(0, 0, 0)

  const lowSun = 1 - Math.sin(Math.PI * t)
  const dusk = smoothstep(0.45, 0.95, lowSun)
  sun.color.setStyle(dusk > 0.4 ? '#ffdba6' : '#fff4e0')
  sun.intensity = lerp(3.5, 2.55, dusk)
  hemi.intensity = lerp(0.6, 0.42, dusk)
  engraving.setDusk(dusk)
  engraving.setSunDir(sun.position.clone().normalize())
  syncLightModel(sun, hemi)

  const glow = world.glowMat
  const g = 0.3 + dusk * 1.25
  glow.color.setRGB(1.05 * g + 0.1, 0.74 * g + 0.08, 0.36 * g + 0.04)
}
sunFromHour(time.hour)

// ============================================================================
// Modes & tools
// ============================================================================
type Mode = 'build' | 'section' | 'wander' | 'plate'
let mode: Mode = 'build'
let wanderArmed = false
const savedCam = { pos: new THREE.Vector3(), target: new THREE.Vector3() }

const tools = new Tools(world, camera, scene)
const section = new SectionMode(world, renderer)
const wander = new WanderMode(world, camera, renderer.domElement)
const plate = { aspect: '3:2' as keyof typeof plateAspects, fov: 42 }

const hud = new Hud({
  onTool: (t: ToolName, variant: string) => {
    tools.setTool(t, variant)
    // on touch, an armed tool claims one-finger drags for aiming;
    // two fingers still move the camera
    if (isTouch) controls.enableRotate = t === null
    if (t) hud.toast(hintFor(t), 3400)
  },
  onMode: (m) => switchMode(m),
  onUndo: () => undo(),
  onSection: (o) => {
    if (o.axis !== undefined) section.setAxis(o.axis)
    if (o.offset !== undefined) section.setOffset(o.offset)
    if (o.flip !== undefined) section.setFlip(o.flip)
  },
  onPlate: (o) => {
    if (o.aspect) { plate.aspect = o.aspect as any; layoutFrame() }
    if (o.fov) { plate.fov = o.fov; camera.fov = o.fov; camera.updateProjectionMatrix() }
    if (o.hour) { time.hour = o.hour; sunFromHour(o.hour) }
  },
  onEngrave: () => engravePlate(),
  onBegin: () => { time.paused = false },
  onFolio: () => {
    state.folio = !state.folio
    state.dirty = true
    hud.toast(state.folio
      ? 'Resources are off — build freely.'
      : 'Resources restored — stone must be won again.')
  },
  onAnew: () => {
    wiping = true                      // block every autosave path
    localStorage.removeItem('capriccio-save-v1')
    location.reload()
  },
})

function hintFor(t: Exclude<ToolName, null>): string {
  switch (t) {
    case 'anchor': return 'Click anywhere to found a pier. Build spans and stairs from it.'
    case 'span': return 'Click a start point (pier tops snap), then an end point.'
    case 'rise': return 'Click the low place, then the high place.'
    case 'vault': return 'Click one end of the hall, then the other.'
    case 'carve': return 'Click a wall to cut an arched passage through it.'
    case 'emb': return 'Click to place. Small things make districts feel owned.'
    case 'designate': return 'Paint an invitation. The citizens decide the rest.'
  }
}

function switchMode(m: Mode) {
  if (mode === 'wander' && m !== 'wander' && wander.active) wander.exit()
  mode = m
  tools.setTool(null)
  if (m === 'section') {
    // cut straight through whatever the player is looking at
    const f = controls.target.clone().sub(camera.position)
    const axis: 'x' | 'z' = Math.abs(f.x) >= Math.abs(f.z) ? 'x' : 'z'
    const flip = (axis === 'x' ? f.x : f.z) < 0 ? 1 : -1
    const offset = Math.round(axis === 'x' ? controls.target.x : controls.target.z)
    section.setAxis(axis)
    section.setFlip(flip)
    section.setOffset(offset)
    hud.syncSection(axis, offset)
    hud.toast('The section cuts where you look. Slide to move the blade.', 4200)
  }
  section.set(m === 'section')
  controls.enabled = m !== 'wander'
  hud.setWanderHint(false)
  wanderArmed = false
  if (m === 'plate') {
    camera.fov = plate.fov
    camera.updateProjectionMatrix()
    layoutFrame()
  } else {
    camera.fov = 46
    camera.updateProjectionMatrix()
  }
  if (m === 'wander') {
    hud.toast('Click a place to stand.', 5000)
    wanderArmed = true
  }
}

// wander needs a keyboard — hide it on touch devices
if (isTouch) {
  const wb = hud.modeBtns.get('wander')
  if (wb) wb.style.display = 'none'
}

wander.onExit = () => {
  camera.position.copy(savedCam.pos)
  controls.target.copy(savedCam.target)
  camera.fov = 46
  camera.updateProjectionMatrix()
  controls.enabled = true
  hud.setWanderHint(false)
  hud.pickMode('build')
}

function layoutFrame() {
  hud.updateFrame(plateAspects[plate.aspect], app.clientWidth, app.clientHeight)
}

// ============================================================================
// Input: click vs drag discrimination over OrbitControls
// ============================================================================
const press = { x: 0, y: 0, t: 0, down: false }
renderer.domElement.addEventListener('pointerdown', (e) => {
  press.x = e.clientX; press.y = e.clientY; press.t = performance.now(); press.down = true
})
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!press.down) return
  press.down = false
  const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y)
  const dt = performance.now() - press.t
  if (moved > 7 || dt > 450) return
  const ndc = new THREE.Vector2(
    (e.clientX / app.clientWidth) * 2 - 1,
    -(e.clientY / app.clientHeight) * 2 + 1,
  )
  if (wanderArmed) {
    const hit = tools.pick(ndc)
    if (hit) {
      savedCam.pos.copy(camera.position)
      savedCam.target.copy(controls.target)
      controls.enabled = false
      wanderArmed = false
      hud.setWanderHint(true)
      const toPlaza = new THREE.Vector3(-18, hit.p.y, 28).sub(hit.p)
      wander.enter(hit.p, Math.atan2(toPlaza.x, toPlaza.z))
    }
    return
  }
  if (mode === 'build' || mode === 'section') tools.click(ndc)
})
renderer.domElement.addEventListener('pointermove', (e) => {
  if (mode !== 'build' && mode !== 'section') return
  const ndc = new THREE.Vector2(
    (e.clientX / app.clientWidth) * 2 - 1,
    -(e.clientY / app.clientHeight) * 2 + 1,
  )
  tools.hover(ndc)
})
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') {
    if (mode === 'wander') return // pointerlockchange handles
    tools.setTool(null)
    hud.pickTool(null)
  }
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') undo()
  // P: pull a plate of exactly what you see, from any mode
  if (e.code === 'KeyP' && !e.ctrlKey && !e.metaKey && mode !== 'wander') {
    engravePlate(mode !== 'plate')
  }
})

tools.onMessage = (s) => hud.toast(s)
tools.onCommit = (a) => {
  state.dirty = true
  const names: Record<string, string> = {
    anchor: 'The pier is founded.', span: 'The span leaps.', rise: 'The stair climbs.',
    vault: 'The vault closes overhead.', carve: 'The wall is pierced.',
    emb: 'It is placed.', designate: 'The invitation is painted.',
  }
  hud.toast(names[a.t] ?? 'Built.')
}

// ============================================================================
// Undo — pop last player action, rebuild deterministically, restore infill
// ============================================================================
function undo() {
  const a = state.playerActions.pop()
  if (!a) { hud.toast('Nothing to undo.'); return }
  const cost = tools.costOf(a)
  state.res.stone += cost.stone
  state.res.timber += cost.timber
  const savedInfill = infill.serialize()
  infill.clear()
  world.rebuildAll([...scenarioActions(), ...state.playerActions])
  world.seedGroundPockets(-18, 30, 14, 12, 34)
  world.seedGroundPockets(-24, -80, 12, 10, 30, 77)
  restoreInfill(savedInfill)
  citizens.sync()
  hud.toast('Unbuilt. The stone returns to the yard.')
}

function restoreInfill(saved: { key: string, kind: string, stage: number }[]) {
  infill.restore(saved, (key) => {
    const structId = Number(key.split(':')[0])
    const kind = key.split(':')[1]
    const cands = world.pockets.filter(p => p.structId === structId && p.occupiedBy < 0)
    if (!cands.length) return null
    // prefer pockets whose kind historically suited this infill
    const pref = cands.find(p =>
      (kind === 'stall' && (p.kind === 'under_arch' || p.kind === 'interior')) ||
      (kind === 'garden' && p.light > 0.6) ||
      (kind === 'house'))
    return pref ?? cands[0]
  })
}

// ============================================================================
// Plates
// ============================================================================
async function engravePlate(useViewAspect = false) {
  const aspect = useViewAspect
    ? (app.clientWidth || 3) / Math.max(app.clientHeight, 2)
    : plateAspects[plate.aspect]
  const W = 2000
  const H = Math.round(W / aspect)
  hud.toast('The burin bites the copper…', 2500)
  await new Promise(r => setTimeout(r, 30))
  const img = engraving.snap(scene, camera, W, H)
  const n = state.plates.length + 1
  const districtsNow = districts.length ? districts[0].name : state.cityName
  const caption = `${districtsNow} · day ${time.day}`
  const composed = await composePlate(img, caption, n)
  state.plates.push({
    cam: [...camera.position.toArray(), ...controls.target.toArray()],
    hour: time.hour, caption, n,
  })
  // the plate appears in hand — saving is one click, never a silent download
  hud.showPlate(composed, `capriccio-plate-${String(n).padStart(2, '0')}.png`)
  state.res.favor += 6
  state.dirty = true
}

// ============================================================================
// Qualities (soft objectives — never optimized, only noticed)
// ============================================================================
let districts: District[] = []
function computeQuals() {
  const occ = world.pockets.filter(p => p.occupiedBy >= 0)
  const access = occ.length ? occ.filter(p => p.navNode >= 0).length / occ.length : 0.3
  const shelter = occ.length ? occ.reduce((s, p) => s + p.shelter, 0) / occ.length : 0.3
  const light = occ.length ? occ.reduce((s, p) => s + p.light, 0) / occ.length : 0.5
  const lanterns = world.actions.filter(a => a.t === 'emb' && a.kind === 'lantern').length
  const belonging = clamp(districts.length * 0.18 + lanterns * 0.05 + infill.items.length * 0.015, 0, 1)
  let grandeur = 0
  for (const [, rt] of world.structures) {
    const a = rt.action
    if (a.t === 'span') grandeur += 0.14
    if (a.t === 'vault') grandeur += 0.12
    if (a.t === 'rise') grandeur += 0.08
    if (a.t === 'anchor' && a.style === 'giant') grandeur += 0.08
  }
  hud.updateQuals({
    ACCESS: access, SHELTER: shelter, LIGHT: light,
    BELONGING: belonging, GRANDEUR: clamp(grandeur, 0, 1),
  })
}

// ============================================================================
// Save / load
// ============================================================================
let wiping = false
function doSave() {
  if (wiping) return
  save({ day: time.day, hour: time.hour, infill: infill.serialize() })
}

if (new URLSearchParams(location.search).has('fresh')) {
  localStorage.removeItem('capriccio-save-v1')
}
const loaded = load()
if (loaded) {
  state.playerActions = loaded.actions
  state.nextId = 1000 + loaded.actions.length + 5
  for (const a of loaded.actions) {
    a.id = a.id ?? state.nextId++
    world.applyAction(structuredClone(a))
    state.nextId = Math.max(state.nextId, (a.id ?? 0) + 1)
  }
  state.res = loaded.res
  state.plates = loaded.plates ?? []
  state.doneRequests = new Set(loaded.doneRequests ?? [])
  state.folio = loaded.folio ?? false
  time.day = loaded.day
  time.hour = loaded.hour
  restoreInfill(loaded.infill ?? [])
  requests.resync()
  sunFromHour(time.hour)
  const btn = document.querySelector('#veil .begin') as HTMLButtonElement | null
  if (btn) btn.textContent = 'CONTINUE'
} else {
  // the starting settlement: a handful of homes already cling to the ruins
  const seeds: [string, number][] = [['house', 6], ['stall', 2], ['garden', 1]]
  for (const [kind, n] of seeds) {
    for (let i = 0; i < n; i++) {
      const p = world.pockets.filter(q => q.occupiedBy < 0 && q.kind === 'terrace_p' &&
        Math.hypot(q.pos[0] + 18, q.pos[2] - 30) < 46)[0]
      if (p) infill.spawn(p, kind as any, true)
    }
  }
}
citizens.sync()

// extra links under the veil button
{
  const veil = document.querySelector('#veil') as HTMLElement
  const folioLink = document.createElement('div')
  folioLink.textContent = state.folio ? '(playing without resources)' : 'or play without resources'
  folioLink.style.cssText = 'margin-top:14px;font-size:11px;letter-spacing:0.12em;opacity:0.6;cursor:pointer;font-style:italic'
  folioLink.onclick = () => {
    state.folio = true
    state.dirty = true
    folioLink.textContent = '(playing without resources)'
    ;(document.querySelector('#veil .begin') as HTMLButtonElement)?.click()
  }
  veil.appendChild(folioLink)
  const anew = document.createElement('div')
  anew.textContent = loaded ? 'or begin anew (erases the saved city)' : ''
  anew.style.cssText = 'margin-top:9px;font-size:11px;letter-spacing:0.12em;opacity:0.55;cursor:pointer;font-style:italic'
  anew.onclick = () => { wiping = true; localStorage.removeItem('capriccio-save-v1'); location.reload() }
  veil.appendChild(anew)
}

// requests → hud
requests.onDone = (r) => {
  hud.toast(r.thanks + `  (+${r.favor} favor)`, 7000)
  hud.setRequest(null)
}
requests.onNew = (r) => hud.setRequest(r.text)
if (requests.active) hud.setRequest(requests.active.text)

world.onStructureBuilt = () => { /* hooks for future sound */ }

// ============================================================================
// Loop
// ============================================================================
let lastT = performance.now()
let slowAcc = 0
let midAcc = 0
time.paused = true   // until BEGIN

function tick(dtMs: number) {
  const dt = Math.min(dtMs, 120) / 1000
  sharedTime.value += dt
  updateBirds(sharedTime.value)

  if (!time.paused) {
    time.hour += dt * time.speed
    if (time.hour > 20.5) { time.hour = 5.6; time.day++; state.dirty = true }
    sunFromHour(time.hour)
    regen(dt * time.speed)
    citizens.update(dt, time.hour)
    if (wander.active) wander.update(dt)

    midAcc += dt
    if (midAcc > 2.2) {
      midAcc = 0
      infill.grow(time.hour, 10 + state.res.favor * 0.28 + world.pockets.filter(p => p.kind !== 'terrace_p').length * 0.12)
      requests.check(world, infill)
      citizens.sync()
    }
    slowAcc += dt
    if (slowAcc > 8) {
      slowAcc = 0
      districts = computeDistricts(world, infill)
      computeQuals()
      if (state.dirty) doSave()
    }

    const camP = camera.position
    ambience.update(dt, {
      dusk: (engraving.postMat.uniforms.uDusk.value as number),
      waterDist: world.waterDistAt(camP),
      constructing: infill.items.some(i => i.stage < 1),
      hour: time.hour,
    })
  }
  if (!wander.active) controls.update()

  hud.updateResources(citizens.population)
  hud.updateClock(time.day, time.hour)
  hud.updateLabels(districts, camera, (mode === 'build' || mode === 'section') && !tools.tool)
}

function frame() {
  const now = performance.now()
  tick(now - lastT)
  lastT = now
  engraving.render(scene, camera)
  if (!document.hidden) requestAnimationFrame(frame)
}

function hiddenPump() {
  if (document.hidden) {
    const now = performance.now()
    tick(now - lastT)
    lastT = now
    engraving.render(scene, camera)
    setTimeout(hiddenPump, 500)
  }
}

document.addEventListener('visibilitychange', () => {
  lastT = performance.now()
  if (document.hidden) { doSave(); hiddenPump() }
  else requestAnimationFrame(frame)
})

function onResize() {
  const w = app.clientWidth || window.innerWidth
  const h = app.clientHeight || window.innerHeight
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  engraving.resize(w, h)
  if (mode === 'plate') layoutFrame()
}
window.addEventListener('resize', onResize)
new ResizeObserver(onResize).observe(app)
camera.aspect = (app.clientWidth || window.innerWidth) / (app.clientHeight || window.innerHeight)
camera.updateProjectionMatrix()

requestAnimationFrame(frame)
if (document.hidden) hiddenPump()

// ============================================================================
// CAP — playtest / debug API
// ============================================================================
;(window as any).CAP = {
  scene, camera, controls, engraving, mats, shared, world, time, SPOTS,
  hemi, sunLight: sun, syncLightModel, tools, hud, infill, citizens, requests, state,
  wander, section, undo, doSave,
  async plateTest() {
    const img = engraving.snap(scene, camera, 800, 533)
    const composed = await composePlate(img, 'test plate · day 1', 1)
    return composed.length
  },
  snap(w = 1100, h = 660): string { return engraving.snap(scene, camera, w, h) },
  async post(name: string, w = 1100, h = 660) {
    const d = engraving.snap(scene, camera, w, h)
    const r = await fetch(`http://localhost:8992/shot?name=${name}`, { method: 'POST', body: d })
    return r.text()
  },
  cam(x: number, y: number, z: number, tx = 0, ty = 4, tz = 0) {
    camera.position.set(x, y, z); controls.target.set(tx, ty, tz); controls.update()
  },
  hour(h: number) { time.hour = h; sunFromHour(h) },
  begin() { time.paused = false; (document.querySelector('#veil') as HTMLElement).style.display = 'none' },
  act(a: any) {
    a.id = a.id ?? state.nextId++
    state.playerActions.push(structuredClone(a))
    return world.applyAction(a)
  },
  grow(n = 20) {
    for (let i = 0; i < n; i++) {
      infill.grow(12, 999)
      for (let k = 0; k < 9; k++) infill.grow(12, 0)   // let construction finish
    }
    citizens.sync()
    districts = computeDistricts(world, infill)
    return infill.items.length
  },
  skip(h: number) {
    time.hour += h
    while (time.hour > 20.5) { time.hour -= 14.9; time.day++ }
    sunFromHour(time.hour)
  },
  pathTest(ax: number, az: number, bx: number, bz: number) {
    const a = world.nav.nearest(new THREE.Vector3(ax, 0, az), 40)
    const b = world.nav.nearest(new THREE.Vector3(bx, 0, bz), 40)
    if (a < 0 || b < 0) return { a, b, len: -1 }
    return { a, b, len: world.nav.path(a, b).length }
  },
  status() {
    return {
      structures: world.structures.size,
      pockets: world.pockets.length,
      occupied: world.pockets.filter(p => p.occupiedBy >= 0).length,
      infill: infill.items.length,
      navNodes: world.nav.nodes.length,
      pop: citizens.population,
      res: { ...state.res },
      request: requests.active?.id ?? null,
      districts: districts.map(d => d.name),
      draws: engraving.lastDraws,
      tris: engraving.lastTris,
    }
  },
}
