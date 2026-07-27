import { ToolName, VARIANTS } from '../game/tools'
import { state } from '../game/state'
import { District } from '../world/districts'
import * as THREE from 'three'

// ============================================================================
// The HUD: sparse, engraved. Ivory paper panels, hairline ink rules, serif
// small caps. Construction menus read like plate captions, not app chrome.
// ============================================================================

const CSS = `
#hud { position: fixed; inset: 0; pointer-events: none; z-index: 10;
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
  color: #2a2318; user-select: none; }
#hud * { box-sizing: border-box; }
.panel { background: rgba(241,234,217,0.93); border: 1px solid #2a2318;
  box-shadow: 0 1px 0 rgba(42,35,24,0.25), inset 0 0 0 3px rgba(241,234,217,0.9), inset 0 0 0 4px rgba(42,35,24,0.35);
  pointer-events: auto; }
#topbar { position: absolute; top: 10px; left: 50%; transform: translateX(-50%);
  padding: 5px 22px 6px; text-align: center; }
#cityname { font-size: 19px; letter-spacing: 0.34em; font-weight: 600; }
#daytime { font-size: 11.5px; letter-spacing: 0.18em; font-style: italic; opacity: 0.85; margin-top: 1px;}
#resources { position: absolute; top: 10px; left: 10px; padding: 7px 14px; font-size: 13px;
  letter-spacing: 0.06em; line-height: 1.75; }
#resources .num { display: inline-block; min-width: 44px; text-align: right; font-variant-numeric: tabular-nums; }
#resources .lbl { opacity: 0.75; font-size: 11px; letter-spacing: 0.14em; }
#quals { position: absolute; top: 10px; right: 10px; padding: 7px 14px; font-size: 11px;
  letter-spacing: 0.12em; line-height: 1.9; text-align: right; }
.qbar { display: inline-block; width: 64px; height: 5px; border: 1px solid #2a2318; margin-left: 8px;
  vertical-align: middle; position: relative; }
.qbar i { position: absolute; inset: 0; right: auto; background: #2a2318; opacity: 0.75; }
#palette { position: absolute; bottom: 12px; left: 50%; transform: translateX(-50%);
  display: flex; gap: 0; }
.tool { padding: 9px 15px 7px; cursor: pointer; text-align: center; border-right: none !important; }
.tool:last-child { border-right: 1px solid #2a2318 !important; }
.tool svg { display: block; margin: 0 auto 3px; width: 30px; height: 26px; }
.tool .tl { font-size: 10.5px; letter-spacing: 0.2em; }
.tool.on { background: #2a2318; color: #f1ead9; }
.tool.on svg * { stroke: #f1ead9 !important; fill: none; }
#variants { position: absolute; bottom: 86px; left: 50%; transform: translateX(-50%);
  display: none; }
#variants .var { padding: 7px 16px; cursor: pointer; display: inline-block; }
#variants .var .vl { font-size: 12.5px; letter-spacing: 0.1em; }
#variants .var .vh { font-size: 10.5px; font-style: italic; opacity: 0.7; margin-top: 1px; }
#variants .var.on { background: #2a2318; color: #f1ead9; }
#request { position: absolute; bottom: 12px; left: 12px; max-width: 340px; padding: 10px 16px;
  font-size: 12.5px; font-style: italic; line-height: 1.5; }
#request .who { font-style: normal; font-size: 10.5px; letter-spacing: 0.16em; opacity: 0.7; margin-top: 4px; }
#modes { position: absolute; bottom: 12px; right: 12px; display: flex; }
.mode { padding: 9px 13px 8px; cursor: pointer; font-size: 10.5px; letter-spacing: 0.18em; border-right: none !important; }
.mode:last-child { border-right: 1px solid #2a2318 !important; }
.mode.on { background: #2a2318; color: #f1ead9; }
#undo { position: absolute; top: 156px; left: 10px; padding: 6px 13px; font-size: 10.5px;
  letter-spacing: 0.18em; cursor: pointer; }
#toast { position: absolute; top: 74px; left: 50%; transform: translateX(-50%); padding: 9px 22px;
  font-size: 13px; font-style: italic; opacity: 0; transition: opacity 0.6s; max-width: 480px; text-align: center; }
#sectionctl { position: absolute; top: 120px; right: 10px; width: 190px; padding: 10px 14px; display: none;
  font-size: 11px; letter-spacing: 0.1em; }
#sectionctl input[type=range] { width: 100%; accent-color: #2a2318; }
#sectionctl .btnrow { display: flex; gap: 6px; margin-top: 6px; }
#sectionctl button, #platectl button { background: none; border: 1px solid #2a2318; font-family: inherit;
  font-size: 10px; letter-spacing: 0.14em; padding: 4px 8px; cursor: pointer; color: #2a2318; flex: 1; }
#sectionctl button.on, #platectl button.on { background: #2a2318; color: #f1ead9; }
#platectl { position: absolute; top: 120px; right: 10px; width: 210px; padding: 10px 14px; display: none;
  font-size: 11px; letter-spacing: 0.1em; }
#platectl input[type=range] { width: 100%; accent-color: #2a2318; }
#platectl .btnrow { display: flex; gap: 6px; margin: 6px 0; }
#platectl .engrave { width: 100%; padding: 8px; font-size: 11px; margin-top: 4px; }
#wanderhint { position: absolute; bottom: 14px; left: 50%; transform: translateX(-50%); padding: 7px 18px;
  font-size: 11px; letter-spacing: 0.15em; display: none; font-style: italic; }
#platemark { position: absolute; inset: 9px; border: 1px solid rgba(42,35,24,0.35); pointer-events: none; }
#platemark::after { content: ''; position: absolute; inset: 3px; border: 1px solid rgba(42,35,24,0.16); }
#labels { position: absolute; inset: 0; overflow: hidden; }
.dlabel { position: absolute; transform: translate(-50%, -50%); font-size: 13px; font-style: italic;
  letter-spacing: 0.22em; color: #2a2318; text-shadow: 0 0 6px rgba(241,234,217,0.9), 0 0 2px rgba(241,234,217,1);
  white-space: nowrap; transition: opacity 1.2s; }
#frame { position: absolute; inset: 0; display: none; pointer-events: none; }
#frame .bar { position: absolute; background: rgba(28,23,15,0.88); }
#veil { position: fixed; inset: 0; background: #ece5d3; z-index: 50; display: flex; flex-direction: column;
  align-items: center; justify-content: center; transition: opacity 1.4s; pointer-events: auto; }
#veil h1 { font-size: 44px; letter-spacing: 0.5em; font-weight: 500; margin: 0 0 6px 0.5em; }
#veil .sub { font-style: italic; font-size: 15px; opacity: 0.8; letter-spacing: 0.06em; }
#veil .rule { width: 220px; border-bottom: 1px solid #2a2318; margin: 22px 0; position: relative; }
#veil .hint { font-size: 12px; letter-spacing: 0.14em; opacity: 0.65; line-height: 2; text-align: center; }
#veil .begin { margin-top: 26px; border: 1px solid #2a2318; padding: 10px 38px; font-size: 13px;
  letter-spacing: 0.3em; cursor: pointer; background: none; font-family: inherit; color: #2a2318; }
#veil .begin:hover { background: #2a2318; color: #ece5d3; }

@media (max-width: 1020px) {
  #quals { display: none; }
  .tool { padding: 7px 9px 5px; }
  .tool svg { width: 24px; height: 21px; }
  .tool .tl { font-size: 8.5px; letter-spacing: 0.12em; }
  .mode { padding: 8px 9px 7px; font-size: 9.5px; }
  #request { max-width: 240px; font-size: 11px; padding: 8px 12px; }
  #cityname { font-size: 15px; }
  #resources { font-size: 11.5px; padding: 5px 10px; line-height: 1.6; }
  #resources .num { min-width: 34px; }
  #undo { top: 162px; }
  #variants .var { padding: 6px 10px; }
  #variants .var .vh { display: none; }
}
@media (max-width: 640px) {
  #request { display: none !important; }
  #topbar { display: none; }
  .tool svg { width: 20px; height: 18px; }
  #platemark { inset: 5px; }
  /* stack: modes row sits above the full-width scrollable palette */
  #palette { left: 0; right: 0; transform: none; overflow-x: auto; justify-content: flex-start; }
  #modes { bottom: 64px; right: 50%; transform: translateX(50%); }
  #variants { bottom: 132px; width: 94vw; overflow-x: auto; white-space: nowrap; }
}
`

const ICONS: Record<string, string> = {
  anchor: `<svg viewBox="0 0 30 26"><g stroke="#2a2318" stroke-width="1.4" fill="none">
    <path d="M11 24 V6 h8 v18 M8 24 h14 M9 6 h12 M11 3 h8 v3 h-8 z"/></g></svg>`,
  span: `<svg viewBox="0 0 30 26"><g stroke="#2a2318" stroke-width="1.4" fill="none">
    <path d="M2 8 h26 M2 5 h26 M4 8 v4 a4 4 0 0 0 8 0 v-4 M12 8 v4 a4 4 0 0 0 8 0 v-4 M20 8 v4 a4 4 0 0 0 8 0 v-4 M4 12 v12 M28 12 v12"/></g></svg>`,
  rise: `<svg viewBox="0 0 30 26"><g stroke="#2a2318" stroke-width="1.4" fill="none">
    <path d="M2 24 h7 v-5 h7 v-5 h7 v-5 h5 M2 24 v-2 h5 v-5 h7 v-5 h7 v-5 h7"/></g></svg>`,
  vault: `<svg viewBox="0 0 30 26"><g stroke="#2a2318" stroke-width="1.4" fill="none">
    <path d="M3 24 V12 a12 9 0 0 1 24 0 V24 M8 24 V14 a7 6 0 0 1 14 0 V24"/></g></svg>`,
  carve: `<svg viewBox="0 0 30 26"><g stroke="#2a2318" stroke-width="1.4" fill="none">
    <path d="M3 3 h24 v21 h-24 z M11 24 V14 a4 4 0 0 1 8 0 V24"/>
    <path d="M6 6 l4 4 M24 6 l-4 4" stroke-dasharray="1.5 1.5"/></g></svg>`,
  emb: `<svg viewBox="0 0 30 26"><g stroke="#2a2318" stroke-width="1.4" fill="none">
    <path d="M11 24 h8 M12 21 h6 M13 21 V13 M17 21 V13 M15 13 m-3 0 a3 4.5 0 1 1 6 0 a3 4.5 0 1 1 -6 0 M15 5 v-2"/></g></svg>`,
  designate: `<svg viewBox="0 0 30 26"><g stroke="#2a2318" stroke-width="1.4" fill="none">
    <path d="M5 21 c4 -3 7 1 10 -1 s6 -4 10 -2 M5 21 c0 2 2 3 4 3 s16 -1 16 -4" />
    <path d="M20 4 l4 4 -10 10 -5 1 1 -5 z"/></g></svg>`,
}

export interface HudCallbacks {
  onTool: (t: ToolName, variant: string) => void
  onMode: (m: 'build' | 'section' | 'wander' | 'plate') => void
  onUndo: () => void
  onSection: (o: { axis?: 'x' | 'z', offset?: number, flip?: number }) => void
  onPlate: (o: { aspect?: string, fov?: number, hour?: number }) => void
  onEngrave: () => void
  onBegin: () => void
  onFolio: () => void
  onAnew: () => void
}

export class Hud {
  cb: HudCallbacks
  root: HTMLElement
  toolBtns = new Map<string, HTMLElement>()
  modeBtns = new Map<string, HTMLElement>()
  varRow!: HTMLElement
  toastEl!: HTMLElement
  requestEl!: HTMLElement
  labelsEl!: HTMLElement
  sectionCtl!: HTMLElement
  plateCtl!: HTMLElement
  wanderHint!: HTMLElement
  frameEl!: HTMLElement
  veil!: HTMLElement
  resStone!: HTMLElement
  resTimber!: HTMLElement
  resFavor!: HTMLElement
  resPop!: HTMLElement
  dayEl!: HTMLElement
  qualBars = new Map<string, HTMLElement>()
  private toastTimer = 0

  constructor(cb: HudCallbacks) {
    this.cb = cb
    const style = document.createElement('style')
    style.textContent = CSS
    document.head.appendChild(style)
    this.root = document.createElement('div')
    this.root.id = 'hud'
    document.body.appendChild(this.root)
    this.build()
  }

  private build() {
    const h = this.root
    h.innerHTML = `
      <div id="platemark"></div>
      <div id="labels"></div>
      <div id="topbar" class="panel"><div id="cityname">CAPRICCIO</div><div id="daytime">day I · morning</div></div>
      <div id="resources" class="panel">
        <div><span class="num" id="r-stone">0</span> <span class="lbl">STONE</span></div>
        <div><span class="num" id="r-timber">0</span> <span class="lbl">TIMBER</span></div>
        <div><span class="num" id="r-favor">0</span> <span class="lbl">FAVOR</span></div>
        <div><span class="num" id="r-pop">0</span> <span class="lbl">SOULS</span></div>
        <div id="folio-line" title="No costs, no span limits — build freely."
          style="margin-top:3px; font-size:10px; letter-spacing:0.16em; opacity:0.6; cursor:pointer; font-style:italic">✦ play without resources</div>
        <div id="anew-line" title="Erase this city and begin again."
          style="margin-top:2px; font-size:10px; letter-spacing:0.16em; opacity:0.5; cursor:pointer; font-style:italic">⟳ begin anew</div>
      </div>
      <div id="undo" class="panel">UNDO</div>
      <div id="quals" class="panel"></div>
      <div id="toast" class="panel"></div>
      <div id="request" class="panel" style="display:none"></div>
      <div id="variants" class="panel"></div>
      <div id="palette"></div>
      <div id="modes"></div>
      <div id="sectionctl" class="panel">
        <div style="letter-spacing:0.2em; margin-bottom:4px">SECTION</div>
        <input type="range" id="sec-off" min="-150" max="150" value="0" step="1"/>
        <div class="btnrow">
          <button id="sec-x" class="on">E–W</button><button id="sec-z">N–S</button><button id="sec-flip">FLIP</button>
        </div>
      </div>
      <div id="platectl" class="panel">
        <div style="letter-spacing:0.2em; margin-bottom:4px">PLATE</div>
        <div class="btnrow"><button data-a="3:2" class="on">3:2</button><button data-a="4:5">4:5</button><button data-a="21:9">21:9</button></div>
        <div>LENS <input type="range" id="plate-fov" min="22" max="70" value="42"/></div>
        <div>HOUR <input type="range" id="plate-hour" min="5.6" max="20.4" value="16.2" step="0.1"/></div>
        <button class="engrave" id="plate-go">ENGRAVE THIS PLATE</button>
      </div>
      <div id="wanderhint" class="panel">W A S D walk · SHIFT hurry · ESC return</div>
      <div id="frame"><div class="bar" id="fb-t"></div><div class="bar" id="fb-b"></div><div class="bar" id="fb-l"></div><div class="bar" id="fb-r"></div></div>
      <div id="veil">
        <h1>CAPRICCIO</h1>
        <div class="sub">a city of arches, grown inside its own monuments</div>
        <div class="rule"></div>
        <div class="hint">
          RAISE the great architecture — piers, spans, stairs, vaults.<br/>
          The citizens will find their own uses for what you leave them.<br/>
          Bring a way, and water, to the high terrace.
        </div>
        <button class="begin">BEGIN</button>
      </div>
    `
    // palette
    const pal = h.querySelector('#palette')!
    const tools: [string, string][] = [
      ['anchor', 'ESTABLISH'], ['span', 'SPAN'], ['rise', 'RISE'],
      ['vault', 'VAULT'], ['carve', 'CARVE'], ['emb', 'ADORN'], ['designate', 'INVITE'],
    ]
    for (const [key, label] of tools) {
      const d = document.createElement('div')
      d.className = 'tool panel'
      d.innerHTML = `${ICONS[key]}<div class="tl">${label}</div>`
      d.onclick = () => this.pickTool(key as ToolName)
      pal.appendChild(d)
      this.toolBtns.set(key, d)
    }
    // modes
    const modes = h.querySelector('#modes')!
    for (const [key, label] of [['build', 'BUILD'], ['section', 'SECTION'], ['wander', 'WANDER'], ['plate', 'PLATE']]) {
      const d = document.createElement('div')
      d.className = 'mode panel' + (key === 'build' ? ' on' : '')
      d.textContent = label
      d.onclick = () => this.pickMode(key as any)
      modes.appendChild(d)
      this.modeBtns.set(key, d)
    }
    this.varRow = h.querySelector('#variants')!
    this.toastEl = h.querySelector('#toast')!
    this.requestEl = h.querySelector('#request')!
    this.labelsEl = h.querySelector('#labels')!
    this.sectionCtl = h.querySelector('#sectionctl')!
    this.plateCtl = h.querySelector('#platectl')!
    this.wanderHint = h.querySelector('#wanderhint')!
    this.frameEl = h.querySelector('#frame')!
    this.veil = h.querySelector('#veil')!
    this.resStone = h.querySelector('#r-stone')!
    this.resTimber = h.querySelector('#r-timber')!
    this.resFavor = h.querySelector('#r-favor')!
    this.resPop = h.querySelector('#r-pop')!
    this.dayEl = h.querySelector('#daytime')!

    const quals = h.querySelector('#quals')!
    for (const q of ['ACCESS', 'SHELTER', 'LIGHT', 'BELONGING', 'GRANDEUR']) {
      const row = document.createElement('div')
      row.innerHTML = `${q}<span class="qbar"><i style="width:30%"></i></span>`
      quals.appendChild(row)
      this.qualBars.set(q, row.querySelector('i')!)
    }

    ;(h.querySelector('#undo') as HTMLElement).onclick = () => this.cb.onUndo()
    ;(h.querySelector('#folio-line') as HTMLElement).onclick = () => this.cb.onFolio()
    // begin-anew wants a second, deliberate click
    const anew = h.querySelector('#anew-line') as HTMLElement
    let armed = 0
    anew.onclick = () => {
      const now = Date.now()
      if (now - armed < 5000) { this.cb.onAnew(); return }
      armed = now
      anew.textContent = '⟳ click again to erase the city'
      setTimeout(() => { anew.textContent = '⟳ begin anew'; armed = 0 }, 5000)
    }

    // section controls
    const secOff = h.querySelector('#sec-off') as HTMLInputElement
    secOff.oninput = () => this.cb.onSection({ offset: Number(secOff.value) })
    const bx = h.querySelector('#sec-x') as HTMLButtonElement
    const bz = h.querySelector('#sec-z') as HTMLButtonElement
    bx.onclick = () => { bx.classList.add('on'); bz.classList.remove('on'); this.cb.onSection({ axis: 'x' }) }
    bz.onclick = () => { bz.classList.add('on'); bx.classList.remove('on'); this.cb.onSection({ axis: 'z' }) }
    let flip = 1
    ;(h.querySelector('#sec-flip') as HTMLButtonElement).onclick = () => { flip *= -1; this.cb.onSection({ flip }) }

    // plate controls
    for (const b of this.plateCtl.querySelectorAll('button[data-a]')) {
      ;(b as HTMLButtonElement).onclick = () => {
        this.plateCtl.querySelectorAll('button[data-a]').forEach(x => x.classList.remove('on'))
        b.classList.add('on')
        this.cb.onPlate({ aspect: (b as HTMLElement).dataset.a })
      }
    }
    const pf = h.querySelector('#plate-fov') as HTMLInputElement
    pf.oninput = () => this.cb.onPlate({ fov: Number(pf.value) })
    const ph = h.querySelector('#plate-hour') as HTMLInputElement
    ph.oninput = () => this.cb.onPlate({ hour: Number(ph.value) })
    ;(h.querySelector('#plate-go') as HTMLButtonElement).onclick = () => this.cb.onEngrave()

    ;(h.querySelector('#veil .begin') as HTMLButtonElement).onclick = () => {
      this.veil.style.opacity = '0'
      setTimeout(() => { this.veil.style.display = 'none' }, 1500)
      this.cb.onBegin()
    }
  }

  pickTool(t: ToolName) {
    const cur = [...this.toolBtns.entries()].find(([, el]) => el.classList.contains('on'))?.[0]
    for (const el of this.toolBtns.values()) el.classList.remove('on')
    if (cur === t || t === null) {
      this.varRow.style.display = 'none'
      this.cb.onTool(null, '')
      return
    }
    this.toolBtns.get(t!)!.classList.add('on')
    this.showVariants(t!)
    this.cb.onTool(t, VARIANTS[t!][0].key)
  }

  private showVariants(t: Exclude<ToolName, null>) {
    this.varRow.style.display = 'block'
    this.varRow.innerHTML = ''
    VARIANTS[t].forEach((v, i) => {
      const d = document.createElement('div')
      d.className = 'var' + (i === 0 ? ' on' : '')
      d.innerHTML = `<div class="vl">${v.label}</div><div class="vh">${v.hint}</div>`
      d.onclick = () => {
        this.varRow.querySelectorAll('.var').forEach(x => x.classList.remove('on'))
        d.classList.add('on')
        this.cb.onTool(t, v.key)
      }
      this.varRow.appendChild(d)
    })
  }

  pickMode(m: 'build' | 'section' | 'wander' | 'plate') {
    for (const el of this.modeBtns.values()) el.classList.remove('on')
    this.modeBtns.get(m)!.classList.add('on')
    this.sectionCtl.style.display = m === 'section' ? 'block' : 'none'
    this.plateCtl.style.display = m === 'plate' ? 'block' : 'none'
    this.frameEl.style.display = m === 'plate' ? 'block' : 'none'
    const showBuild = m === 'build' || m === 'section'
    ;(this.root.querySelector('#palette') as HTMLElement).style.display = showBuild ? 'flex' : 'none'
    if (!showBuild) { this.varRow.style.display = 'none'; for (const el of this.toolBtns.values()) el.classList.remove('on') }
    this.cb.onMode(m)
  }

  toast(msg: string, ms = 4200) {
    this.toastEl.textContent = msg
    this.toastEl.style.opacity = '1'
    clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => { this.toastEl.style.opacity = '0' }, ms)
  }

  setRequest(text: string | null) {
    if (!text) { this.requestEl.style.display = 'none'; return }
    this.requestEl.style.display = 'block'
    const m = text.match(/^(.*?)(—[^—]*)$/s)
    this.requestEl.innerHTML = m
      ? `${m[1].trim()}<div class="who">${m[2].trim()}</div>`
      : text
  }

  setWanderHint(on: boolean) { this.wanderHint.style.display = on ? 'block' : 'none' }

  updateResources(pop: number) {
    if (state.folio) {
      this.resStone.textContent = '∞'
      this.resTimber.textContent = '∞'
    } else {
      this.resStone.textContent = String(Math.floor(state.res.stone))
      this.resTimber.textContent = String(Math.floor(state.res.timber))
    }
    this.resFavor.textContent = String(Math.floor(state.res.favor))
    this.resPop.textContent = String(pop)
    const fl = this.root.querySelector('#folio-line') as HTMLElement
    if (fl) fl.textContent = state.folio ? '✦ resources are off — restore them' : '✦ play without resources'
  }

  updateClock(day: number, hour: number) {
    const names = ['night', 'dawn', 'morning', 'midday', 'afternoon', 'evening', 'dusk']
    const idx = hour < 6 ? 0 : hour < 7.5 ? 1 : hour < 11.5 ? 2 : hour < 14 ? 3 : hour < 17.5 ? 4 : hour < 19.5 ? 5 : 6
    this.dayEl.textContent = `day ${roman(day)} · ${names[idx]}`
  }

  updateQuals(q: Record<string, number>) {
    for (const [k, v] of Object.entries(q)) {
      const bar = this.qualBars.get(k)
      if (bar) bar.style.width = `${Math.round(v * 100)}%`
    }
  }

  syncSection(axis: 'x' | 'z', offset: number) {
    const off = this.root.querySelector('#sec-off') as HTMLInputElement
    if (off) off.value = String(offset)
    const bx = this.root.querySelector('#sec-x') as HTMLButtonElement
    const bz = this.root.querySelector('#sec-z') as HTMLButtonElement
    if (bx && bz) {
      bx.classList.toggle('on', axis === 'x')
      bz.classList.toggle('on', axis === 'z')
    }
  }

  // the pulled plate, shown like a print fresh off the press
  showPlate(dataUrl: string, filename: string) {
    const overlay = document.createElement('div')
    overlay.style.cssText = `position:fixed;inset:0;z-index:60;background:rgba(28,23,15,0.78);
      display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;pointer-events:auto`
    const img = document.createElement('img')
    img.src = dataUrl
    img.style.cssText = 'max-width:88vw;max-height:78vh;box-shadow:0 8px 40px rgba(0,0,0,0.5)'
    overlay.appendChild(img)
    const row = document.createElement('div')
    row.style.cssText = 'display:flex;gap:10px'
    const mk = (label: string) => {
      const b = document.createElement('button')
      b.textContent = label
      b.style.cssText = `background:#f1ead9;border:1px solid #2a2318;color:#2a2318;
        font-family:inherit;font-size:11px;letter-spacing:0.22em;padding:9px 22px;cursor:pointer`
      row.appendChild(b)
      return b
    }
    mk('SAVE PLATE').onclick = () => {
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = filename
      a.click()
    }
    mk('CLOSE').onclick = () => overlay.remove()
    overlay.appendChild(row)
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove() }
    this.root.appendChild(overlay)
  }

  updateFrame(aspect: number, w: number, h: number) {
    const cur = w / h
    let bw = 0, bh = 0
    if (cur > aspect) bw = (w - h * aspect) / 2
    else bh = (h - w / aspect) / 2
    ;(this.root.querySelector('#fb-t') as HTMLElement).style.cssText = `top:0;left:0;right:0;height:${bh}px`
    ;(this.root.querySelector('#fb-b') as HTMLElement).style.cssText = `bottom:0;left:0;right:0;height:${bh}px`
    ;(this.root.querySelector('#fb-l') as HTMLElement).style.cssText = `top:0;bottom:0;left:0;width:${bw}px`
    ;(this.root.querySelector('#fb-r') as HTMLElement).style.cssText = `top:0;bottom:0;right:0;width:${bw}px`
  }

  updateLabels(districts: District[], camera: THREE.PerspectiveCamera, show: boolean) {
    this.labelsEl.innerHTML = ''
    if (!show) return
    const v = new THREE.Vector3()
    for (const d of districts) {
      v.set(d.x, d.y, d.z).project(camera)
      if (v.z > 1 || v.x < -0.95 || v.x > 0.95 || v.y < -0.95 || v.y > 0.95) continue
      const el = document.createElement('div')
      el.className = 'dlabel'
      el.textContent = d.name
      el.style.left = `${(v.x * 0.5 + 0.5) * 100}%`
      el.style.top = `${(-v.y * 0.5 + 0.5) * 100}%`
      const dist = camera.position.distanceTo(new THREE.Vector3(d.x, d.y, d.z))
      el.style.opacity = String(Math.max(0, Math.min(0.85, 1.6 - dist / 220)))
      this.labelsEl.appendChild(el)
    }
  }
}

function roman(n: number): string {
  const table: [number, string][] = [[100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]
  let out = ''
  for (const [v, s] of table) { while (n >= v) { out += s; n -= v } }
  return out || 'I'
}
