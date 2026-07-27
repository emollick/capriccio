import * as THREE from 'three'
import { World } from '../world/world'
import { Infill } from '../world/infill'
import { state } from './state'
import { SPOTS } from '../world/terrain'
import { WALL_ID } from '../world/scenario'

// ============================================================================
// Resident requests — the gentle story beats of the prototype scenario, plus
// rotating cozy flavor. No alarms; just a voice at the bottom of the screen.
// ============================================================================

export interface Request {
  id: string
  text: string
  favor: number
  done: (world: World, infill: Infill) => boolean
  thanks: string
}

export const REQUESTS: Request[] = [
  {
    id: 'reach-terrace',
    text: '“The high terrace has been beyond us since the old stair fell. Tullia still talks of gardens up there.” — Marcus, stonecutter',
    favor: 70,
    thanks: 'The way up is open. Children raced to the top before the mortar dried.',
    done: (w) => {
      const a = w.nav.nearest(new THREE.Vector3(-18, 0, 28), 24)
      const b = w.nav.nearest(SPOTS.terraceCenter, 40)
      if (a < 0 || b < 0) return false
      return w.nav.path(a, b).length > 0
    },
  },
  {
    id: 'water-terrace',
    text: '“No water climbs so high. The spring across the great void mocks us every dry summer.” — Tullia',
    favor: 90,
    thanks: 'Water crosses the void on stone legs. Tullia planted the first bed the same evening.',
    done: (w) => {
      for (const ws of w.waterSources) {
        if (ws.y > 14 && ws.x < 40 && ws.z < -40) return true
      }
      return false
    },
  },
  {
    id: 'market-hall',
    text: '“Rain spoils the cloth every market-day. A roofed hall would change our lives.” — the weavers',
    favor: 60,
    thanks: 'The stalls moved in under the vault within a week. It smells of bread and wet stone.',
    done: (w, inf) => {
      for (const it of inf.items) {
        if (it.kind !== 'stall' || it.stage < 1) continue
        const p = w.pockets[it.pocketIdx]
        if (p && (p.kind === 'interior' || p.kind === 'under_arch') && p.shelter > 0.7) return true
      }
      return false
    },
  },
  {
    id: 'through-wall',
    text: '“The great wall makes a half-hour of a hundred paces. A door through it would spare old legs.” — Livia',
    favor: 50,
    thanks: 'The passage breathes cool air through the wall. Livia sits in it at noon.',
    done: (w) => {
      const rt = w.structures.get(WALL_ID)
      if (!rt || rt.action.t !== 'wall') return false
      return (rt.action.openings ?? []).length > 0
    },
  },
  {
    id: 'evening-light',
    text: '“The under-arches go black after sunset. A few lanterns would make them kind.” — the night watch',
    favor: 30,
    thanks: 'Small lights swing under the arches now. The dark feels inhabited, not empty.',
    done: (w) => {
      let n = 0
      for (const a of w.actions) if (a.t === 'emb' && a.kind === 'lantern' && (a as any).id >= 1000) n++
      return n >= 3
    },
  },
]

export const FLAVOR = [
  'A trader asked the name of the city today. Nobody could quite agree.',
  'The swallows have found the new arches. They approve.',
  'Someone chalked a game board onto the plaza steps. It stays.',
  'Old men argue about which arch is oldest. All of them are wrong.',
  'A cat has claimed the warmest stone. Construction routes around it.',
  'The masons hum while they work. The vaults hum back.',
  'Laundry lines appeared between the columns overnight, like rigging.',
  'Children have invented seventeen names for the big pier. All are rude.',
]

export class RequestTracker {
  active: Request | null = null
  queue: Request[]
  onDone: ((r: Request) => void) | null = null
  onNew: ((r: Request) => void) | null = null
  flavorIdx = 0

  constructor() {
    this.resync()
  }

  // call again after a save is loaded (doneRequests only known then)
  resync() {
    this.queue = REQUESTS.filter(r => !state.doneRequests.has(r.id))
    this.active = this.queue[0] ?? null
  }

  check(world: World, infill: Infill) {
    if (!this.active) return
    if (this.active.done(world, infill)) {
      state.res.favor += this.active.favor
      state.doneRequests.add(this.active.id)
      const done = this.active
      this.queue = this.queue.filter(r => r !== done)
      this.onDone?.(done)
      this.active = this.queue[0] ?? null
      if (this.active) {
        const next = this.active
        setTimeout(() => this.onNew?.(next), 9000)
      }
    }
  }

  nextFlavor(): string {
    this.flavorIdx = (this.flavorIdx + 1) % FLAVOR.length
    return FLAVOR[this.flavorIdx]
  }
}
