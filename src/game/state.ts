import { Action } from '../world/structures'

// ============================================================================
// Game state: resources, unlocks, save/load. The save is the player action
// list + a little derived state; the world rebuilds deterministically.
// ============================================================================

export interface Resources {
  stone: number
  timber: number
  favor: number
}

export interface SaveData {
  v: number
  actions: Action[]
  day: number
  hour: number
  res: Resources
  infill: { key: string, kind: string, stage: number }[]
  plates: { cam: number[], hour: number, caption: string, n: number }[]
  cityName: string
  doneRequests: string[]
  folio?: boolean
}

export const state = {
  res: { stone: 700, timber: 160, favor: 12 } as Resources,
  playerActions: [] as Action[],
  nextId: 1000,
  plates: [] as SaveData['plates'],
  cityName: 'CAPRICCIO',
  doneRequests: new Set<string>(),
  dirty: false,
  // Folio mode: the drawing board owes nothing to the quarry — no costs,
  // no span limits. Toggleable; saved with the city.
  folio: false,
}

export function regen(dtHours: number) {
  state.res.stone = Math.min(2600, state.res.stone + dtHours * 18)
  state.res.timber = Math.min(900, state.res.timber + dtHours * 6)
}

export function canAfford(cost: { stone: number, timber: number }): boolean {
  if (state.folio) return true
  return state.res.stone >= cost.stone && state.res.timber >= (cost.timber || 0)
}

export function pay(cost: { stone: number, timber: number }) {
  if (state.folio) return
  state.res.stone -= cost.stone
  state.res.timber -= cost.timber || 0
  state.dirty = true
}

// span length allowed by favor tier — progression = spatial ambition
export function maxSpan(): number {
  if (state.folio) return 160
  if (state.res.favor >= 150) return 150
  if (state.res.favor >= 60) return 95
  return 55
}

const KEY = 'capriccio-save-v1'

export function save(extra: { day: number, hour: number, infill: SaveData['infill'] }) {
  const data: SaveData = {
    v: 1,
    actions: state.playerActions,
    day: extra.day,
    hour: extra.hour,
    res: state.res,
    infill: extra.infill,
    plates: state.plates.slice(-16),
    cityName: state.cityName,
    doneRequests: [...state.doneRequests],
    folio: state.folio,
  }
  try { localStorage.setItem(KEY, JSON.stringify(data)) } catch { /* full */ }
  state.dirty = false
}

export function load(): SaveData | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const d = JSON.parse(raw) as SaveData
    if (d.v !== 1) return null
    return d
  } catch { return null }
}

export function clearSave() {
  localStorage.removeItem(KEY)
}
