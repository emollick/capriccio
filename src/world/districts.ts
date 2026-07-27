import { World } from './world'
import { Infill } from './infill'
import { hashStr, mulberry32, pick } from '../core/math'

// ============================================================================
// Districts emerge from inhabited pockets; names emerge from what the place
// physically is. Recomputed occasionally; rendered as floating labels.
// ============================================================================

export interface District {
  name: string
  x: number
  y: number
  z: number
  size: number
}

const ADJ_LANTERN = ['Lantern', 'Ember', 'Candle']
const ADJ_WATER = ['Cistern', 'Spring', 'Well']
const ADJ_GREEN = ['Garden', 'Laurel', 'Green']
const ADJ_QUIET = ['Quiet', 'Sleeping', 'Patient']
const ADJ_BRIGHT = ['Bright', 'Morning', 'White']

export function computeDistricts(world: World, infill: Infill): District[] {
  const items = infill.items.filter(i => i.stage >= 1)
  if (items.length < 2) return []
  // union-find over proximity
  const parent = items.map((_, i) => i)
  const find = (i: number): number => parent[i] === i ? i : (parent[i] = find(parent[i]))
  const union = (a: number, b: number) => { parent[find(a)] = find(b) }
  for (let i = 0; i < items.length; i++) {
    const pi = world.pockets[items[i].pocketIdx]
    if (!pi) continue
    for (let j = i + 1; j < items.length; j++) {
      const pj = world.pockets[items[j].pocketIdx]
      if (!pj) continue
      const d = Math.hypot(pi.pos[0] - pj.pos[0], pi.pos[2] - pj.pos[2]) + Math.abs(pi.pos[1] - pj.pos[1]) * 1.5
      if (d < 26) union(i, j)
    }
  }
  const groups = new Map<number, number[]>()
  for (let i = 0; i < items.length; i++) {
    const r = find(i)
    let g = groups.get(r)
    if (!g) { g = []; groups.set(r, g) }
    g.push(i)
  }

  const out: District[] = []
  for (const g of groups.values()) {
    if (g.length < 3) continue
    let cx = 0, cy = 0, cz = 0
    const kinds = new Map<string, number>()
    let lanterns = 0, gardens = 0, waterNear = 0, shade = 0
    for (const idx of g) {
      const it = items[idx]
      const p = world.pockets[it.pocketIdx]
      cx += p.pos[0]; cy += p.pos[1]; cz += p.pos[2]
      kinds.set(p.kind, (kinds.get(p.kind) ?? 0) + 1)
      if (it.kind === 'garden') gardens++
      if (p.waterDist < 35) waterNear++
      if (p.light < 0.5) shade++
    }
    cx /= g.length; cy /= g.length; cz /= g.length
    for (const a of world.actions) {
      if (a.t === 'emb' && a.kind === 'lantern' && Math.hypot(a.x - cx, a.z - cz) < 24) lanterns++
    }

    const rng = mulberry32(hashStr(`d${Math.round(cx)}:${Math.round(cz)}`))
    const domKind = [...kinds.entries()].sort((a, b) => b[1] - a[1])[0][0]
    let noun = 'Quarter'
    if (domKind === 'under_arch') noun = 'Undercroft'
    else if (domKind === 'landing') noun = 'Stairs'
    else if (domKind === 'interior') noun = 'Vaults'
    else if (domKind === 'deck') noun = cy > 12 ? 'High Row' : 'Bridge Row'
    else if (cy > 14) noun = 'Terrace'

    let adjPool = ADJ_QUIET
    if (lanterns >= 2) adjPool = ADJ_LANTERN
    else if (gardens >= 2) adjPool = ADJ_GREEN
    else if (waterNear > g.length / 2) adjPool = ADJ_WATER
    else if (shade < g.length / 3) adjPool = ADJ_BRIGHT

    out.push({
      name: `The ${pick(rng, adjPool)} ${noun}`,
      x: cx, y: cy + 7, z: cz, size: g.length,
    })
  }
  out.sort((a, b) => b.size - a.size)
  return out.slice(0, 7)
}
