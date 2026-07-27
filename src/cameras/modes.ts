import * as THREE from 'three'
import { World } from '../world/world'
import { shared } from '../render/materials'

// ============================================================================
// Camera modes beyond the build orbit: Section (engraved cutaway), Wander
// (human-scale first person), Plate (composition + export).
// ============================================================================

export class SectionMode {
  world: World
  renderer: THREE.WebGLRenderer
  plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0)
  active = false
  axis: 'x' | 'z' = 'x'
  offset = 0
  flip = 1

  constructor(world: World, renderer: THREE.WebGLRenderer) {
    this.world = world
    this.renderer = renderer
  }

  set(active: boolean) {
    this.active = active
    shared.uCutting.value = active ? 1 : 0
    this.apply()
  }

  setAxis(axis: 'x' | 'z') { this.axis = axis; this.apply() }
  setOffset(o: number) { this.offset = o; this.apply() }
  setFlip(f: number) { this.flip = f; this.apply() }

  apply() {
    if (!this.active) {
      this.renderer.clippingPlanes = []
      return
    }
    const n = this.axis === 'x'
      ? new THREE.Vector3(-this.flip, 0, 0)
      : new THREE.Vector3(0, 0, -this.flip)
    this.plane.set(n, this.flip * this.offset)
    this.renderer.clippingPlanes = [this.plane]
  }
}

// ----------------------------------------------------------------------------
export class WanderMode {
  world: World
  camera: THREE.PerspectiveCamera
  dom: HTMLElement
  active = false
  vel = new THREE.Vector3()
  pos = new THREE.Vector3()
  yaw = 0
  pitch = 0
  keys = new Set<string>()
  grounded = false
  onExit: (() => void) | null = null
  private ray = new THREE.Raycaster()
  private boundMove: (e: MouseEvent) => void
  private boundKey: (e: KeyboardEvent) => void
  private boundKeyUp: (e: KeyboardEvent) => void
  private boundLockChange: () => void

  constructor(world: World, camera: THREE.PerspectiveCamera, dom: HTMLElement) {
    this.world = world
    this.camera = camera
    this.dom = dom
    this.boundMove = (e) => this.onMouse(e)
    this.boundKey = (e) => { this.keys.add(e.code); if (e.code === 'Space') e.preventDefault() }
    this.boundKeyUp = (e) => this.keys.delete(e.code)
    this.boundLockChange = () => {
      if (document.pointerLockElement !== this.dom && this.active) this.exit()
    }
  }

  enter(at: THREE.Vector3, yaw = 0) {
    this.active = true
    this.pos.copy(at)
    this.pos.y += 1.7
    this.yaw = yaw
    this.pitch = 0
    this.vel.set(0, 0, 0)
    document.addEventListener('mousemove', this.boundMove)
    document.addEventListener('keydown', this.boundKey)
    document.addEventListener('keyup', this.boundKeyUp)
    document.addEventListener('pointerlockchange', this.boundLockChange)
    this.dom.requestPointerLock()
  }

  exit() {
    this.active = false
    document.removeEventListener('mousemove', this.boundMove)
    document.removeEventListener('keydown', this.boundKey)
    document.removeEventListener('keyup', this.boundKeyUp)
    document.removeEventListener('pointerlockchange', this.boundLockChange)
    if (document.pointerLockElement) document.exitPointerLock()
    this.onExit?.()
  }

  private onMouse(e: MouseEvent) {
    if (!this.active) return
    this.yaw -= e.movementX * 0.0021
    this.pitch -= e.movementY * 0.0019
    this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch))
  }

  private groundAt(x: number, z: number, fromY: number): number {
    this.ray.set(new THREE.Vector3(x, fromY + 1.4, z), new THREE.Vector3(0, -1, 0))
    this.ray.far = 60
    const hits = this.ray.intersectObjects(this.world.raycastTargets(), false)
    if (!hits.length) return -999
    return hits[0].point.y
  }

  update(dt: number) {
    if (!this.active) return
    const speed = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 7.2 : 3.4
    const f = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)).multiplyScalar(-1)
    const r = new THREE.Vector3(-f.z, 0, f.x)
    const wish = new THREE.Vector3()
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) wish.add(f)
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) wish.sub(f)
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) wish.add(r)
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) wish.sub(r)
    if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(speed)

    const feetY = this.pos.y - 1.7
    const nx = this.pos.x + wish.x * dt
    const nz = this.pos.z + wish.z * dt
    const gNow = this.groundAt(this.pos.x, this.pos.z, feetY + 0.6)
    const gNext = this.groundAt(nx, nz, feetY + 0.6)
    const step = gNext - feetY

    if (gNext > -900 && step < 0.55) {
      this.pos.x = nx
      this.pos.z = nz
    } else if (gNext > -900 && step < 1.1) {
      // half-step: slow climb
      this.pos.x = this.pos.x + wish.x * dt * 0.4
      this.pos.z = this.pos.z + wish.z * dt * 0.4
    }
    const g = this.groundAt(this.pos.x, this.pos.z, feetY + 0.7)
    const target = (g > -900 ? g : gNow > -900 ? gNow : feetY) + 1.7
    // smooth stepping, hard fall
    if (target < this.pos.y - 0.02) {
      this.pos.y = Math.max(target, this.pos.y - 9.8 * dt * 1.6)
    } else {
      this.pos.y += (target - this.pos.y) * Math.min(1, dt * 14)
    }

    this.camera.position.copy(this.pos)
    const look = new THREE.Vector3(
      this.pos.x - Math.sin(this.yaw) * Math.cos(this.pitch),
      this.pos.y + Math.sin(this.pitch),
      this.pos.z - Math.cos(this.yaw) * Math.cos(this.pitch),
    )
    this.camera.lookAt(look)
  }
}

// ----------------------------------------------------------------------------
export interface PlateSettings {
  aspect: '3:2' | '4:5' | '21:9'
  fov: number
}

export const plateAspects: Record<PlateSettings['aspect'], number> = {
  '3:2': 3 / 2, '4:5': 4 / 5, '21:9': 21 / 9,
}

// Compose an exported plate: engraving margin, caption, plate number.
export function composePlate(imgDataUrl: string, caption: string, plateNo: number): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const mTop = Math.round(img.height * 0.06)
      const mSide = Math.round(img.height * 0.075)
      const mBot = Math.round(img.height * 0.15)
      const W = img.width + mSide * 2
      const H = img.height + mTop + mBot
      const c = document.createElement('canvas')
      c.width = W; c.height = H
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#f1ead9'
      ctx.fillRect(0, 0, W, H)
      // plate mark line
      ctx.strokeStyle = 'rgba(35,29,19,0.75)'
      ctx.lineWidth = Math.max(1.5, img.width / 900)
      ctx.strokeRect(mSide - 6, mTop - 6, img.width + 12, img.height + 12)
      ctx.drawImage(img, mSide, mTop)
      // caption
      const fs = Math.round(img.height * 0.032)
      ctx.fillStyle = '#2a2318'
      ctx.font = `${fs}px "Iowan Old Style", Palatino, Georgia, serif`
      ctx.textAlign = 'center'
      ctx.fillText(caption.toUpperCase(), W / 2, img.height + mTop + mBot * 0.45)
      const rn = roman(plateNo)
      ctx.font = `italic ${Math.round(fs * 0.82)}px "Iowan Old Style", Palatino, Georgia, serif`
      ctx.fillText(`— Tav. ${rn} —`, W / 2, img.height + mTop + mBot * 0.75)
      resolve(c.toDataURL('image/png'))
    }
    img.src = imgDataUrl
  })
}

export function roman(n: number): string {
  const table: [number, string][] = [[100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]
  let out = ''
  for (const [v, s] of table) { while (n >= v) { out += s; n -= v } }
  return out || 'I'
}
