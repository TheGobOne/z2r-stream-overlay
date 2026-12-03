import { frameInWindow, hasSource, type VodConfig, type VodFrameLayout, type WindowRect } from "@/lib/vod"

// The 1456x816 stage is laid out on a 41x23 grid of cells (each ~35.5px, near-square)
// so every border and divider is exactly one whole cell (about 35.5px) thick.
export const STAGE_WIDTH = 1456
export const STAGE_HEIGHT = 816
const BRICK_COLS = 41
const BRICK_ROWS = 23
export const BRICK_W = STAGE_WIDTH / BRICK_COLS
export const BRICK_H = STAGE_HEIGHT / BRICK_ROWS

// Exactly four grid cells (about 142px) wide so each tracker lines up with the grid columns above and below it.
export const QUAD_TRACKER_WIDTH = 4 * BRICK_W

function brickRect(col: number, row: number, cols: number, rows: number): WindowRect {
  return { left: col * BRICK_W, top: row * BRICK_H, width: cols * BRICK_W, height: rows * BRICK_H }
}

export type PanelStyle = "wide" | "rails"

export type GridLayout = {
  count: number
  cells: WindowRect[]
  windows: WindowRect[]
  panel: WindowRect
  /** wide: a quadrant with grouped sections; rails: the race info and commentary blocks inside the side rails. */
  panelStyle: PanelStyle
  /** Which side of each cell's video its tracker column sits on. */
  trackerSides: TrackerSide[]
  /** "rails" layouts: full-height black columns either side of the windows (P1/P3 on the left, P2/P4 on the right). */
  rails?: { left: WindowRect; right: WindowRect }
  defaultZoom: number
}

export type TrackerSide = "left" | "right"

/** The shape of the 3 and 4 player video windows. */
const VIDEO_ASPECT = 4 / 3

function buildLayout(
  cells: WindowRect[],
  panel: WindowRect,
  panelStyle: PanelStyle,
  trackerSides: TrackerSide[] = cells.map(() => "right"),
): GridLayout {
  // Each cell's tracker column sits beside its video, so a zoomed frame can spill
  // sideways under the tracker and divider without ever reaching the next player's video.
  // The tracker is centered in whatever the video leaves free.
  const windows = cells.map((cell, i) => {
    const width = cell.height * VIDEO_ASPECT
    return {
      left: trackerSides[i] === "left" ? cell.left + cell.width - width : cell.left,
      top: cell.top,
      width,
      height: cell.height,
    }
  })
  return {
    count: cells.length,
    cells,
    windows,
    trackerSides,
    panel,
    panelStyle,
    // Zoom at which a 16:9 video exactly fills the window's height
    defaultZoom: Math.round((windows[0].height / ((windows[0].width * 9) / 16)) * 100) / 100,
  }
}

function buildRailLayout(windows: WindowRect[], rails: { left: WindowRect; right: WindowRect }): GridLayout {
  return {
    count: windows.length,
    // The windows sit directly on the stage background, so each one is its own black backing cell.
    cells: windows,
    windows,
    trackerSides: windows.map(() => "right"),
    panel: rails.right,
    panelStyle: "rails",
    rails,
    defaultZoom: Math.round((windows[0].height / ((windows[0].width * 9) / 16)) * 100) / 100,
  }
}

// Wide Quad: four 4:3 windows in the middle with a black rail on each side. Each rail holds two
// runners' name and trackers (P1/P3 left, P2/P4 right) around a block of race info on the left and
// commentary, tracking and the timer on the right. The spacing is tighter than a 35.5px grid cell so that the
// rails stay wide enough for the six-icon tracker rows.
const RAIL_WIDTH = 207
const RAIL_GAP = 20
const QUAD_VIDEO_WIDTH = 10 * BRICK_H * VIDEO_ASPECT
const RAIL_EDGE = (STAGE_WIDTH - 2 * RAIL_WIDTH - 2 * QUAD_VIDEO_WIDTH - 3 * RAIL_GAP) / 2
const QUAD_COLUMNS = [RAIL_EDGE + RAIL_WIDTH + RAIL_GAP, RAIL_EDGE + RAIL_WIDTH + 2 * RAIL_GAP + QUAD_VIDEO_WIDTH]

function railRect(left: number): WindowRect {
  return { ...brickRect(0, 1, 1, 21), left, width: RAIL_WIDTH }
}

export const QUAD_LAYOUT = buildRailLayout(
  [1, 12].flatMap((row) => QUAD_COLUMNS.map((left) => ({ ...brickRect(0, row, 1, 10), left, width: QUAD_VIDEO_WIDTH }))),
  { left: railRect(RAIL_EDGE), right: railRect(STAGE_WIDTH - RAIL_EDGE - RAIL_WIDTH) },
)

// Players 1 and 2 split the top half, player 3 takes the bottom-left quadrant and the panel the bottom-right.
// The space between the boxes equals the space outside them, across and down.
const TRIO_BOX_WIDTH = 639
const TRIO_BOX_HEIGHT = 355

function trioRect(column: 0 | 1, row: 0 | 1): WindowRect {
  const gapX = (STAGE_WIDTH - 2 * TRIO_BOX_WIDTH) / 3
  const gapY = (STAGE_HEIGHT - 2 * TRIO_BOX_HEIGHT) / 3
  return {
    left: gapX + column * (TRIO_BOX_WIDTH + gapX),
    top: gapY + row * (TRIO_BOX_HEIGHT + gapY),
    width: TRIO_BOX_WIDTH,
    height: TRIO_BOX_HEIGHT,
  }
}

export const TRIO_LAYOUT = buildLayout(
  [trioRect(0, 0), trioRect(1, 0), trioRect(0, 1)],
  trioRect(1, 1),
  "wide",
  ["left", "right", "left"],
)

type Span = { start: number; size: number }
type Bounds = { lo: number; hi: number }

/**
 * Valid frame starts on one axis at `scale`: the frame must cover its window, stay inside
 * `bounds` (clear of a Twitch neighbor), and keep the originally visible area `[c0, c1]`
 * (video fractions) inside the window. Returns null when no start satisfies all three.
 */
function startRange(frame: Span, win: Span, c0: number, c1: number, bounds: Bounds, scale: number) {
  const size = frame.size * scale
  const winEnd = win.start + win.size
  const min = Math.max(winEnd - size, win.start - c0 * size, bounds.lo)
  const max = Math.min(win.start, winEnd - c1 * size, bounds.hi - size)
  return min <= max + 1e-6 ? { min, max: Math.max(min, max), size } : null
}

/** Largest scale (≤ `cap`) at which the axis has a valid start, placed as close to centered as possible. */
function fitAxis(frame: Span, win: Span, bounds: Bounds, floor = 0, cap = 1): Span & { scale: number } {
  const c0 = (win.start - frame.start) / frame.size
  const c1 = (win.start + win.size - frame.start) / frame.size
  const minScale = Math.max(floor, win.size / frame.size)
  let scale = Math.min(cap, 1)
  if (!startRange(frame, win, c0, c1, bounds, scale)) {
    let lo = minScale
    let hi = scale
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2
      if (startRange(frame, win, c0, c1, bounds, mid)) lo = mid
      else hi = mid
    }
    scale = lo
  }
  const range = startRange(frame, win, c0, c1, bounds, scale) ?? { min: win.start, max: win.start, size: win.size }
  const centered = win.start + win.size / 2 - ((c0 + c1) / 2) * range.size
  const start = Math.min(range.max, Math.max(range.min, centered))
  return { start, size: range.size, scale: range.size / frame.size }
}

/** The frame at exactly `scale`, its crop as centered in the window as the limits allow. */
function placeAt(frame: Span, win: Span, bounds: Bounds, scale: number): Span {
  const c0 = (win.start - frame.start) / frame.size
  const c1 = (win.start + win.size - frame.start) / frame.size
  const size = frame.size * scale
  const centered = win.start + win.size / 2 - ((c0 + c1) / 2) * size
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
  const range = startRange(frame, win, c0, c1, bounds, scale)
  if (range) return { start: clamp(centered, range.min, range.max), size }
  // Smaller than the window: stay inside it, which is clear of every neighbor
  if (size <= win.size) return { start: clamp(centered, win.start, win.start + win.size - size), size }
  return { start: clamp(centered, win.start + win.size - size, win.start), size }
}

/**
 * Twitch pauses any embed whose iframe rect is covered, even where it's clipped away; YouTube
 * doesn't care. Twitch frames stack above YouTube ones, so a frame may freely overlap a YouTube
 * neighbor's window. Like the 2-player layout, Twitch frames are stacked by how far they spill
 * out of their windows: the top frame is never adjusted, and a lower frame only has to stay clear
 * of the windows of the Twitch frames above it (their overflow is clipped, so it covers nothing).
 * A lower frame first slides as far as it can while its crop stays fully inside its window, and
 * only zooms out (about the crop) by the minimum needed when sliding alone isn't enough.
 */
export function resolveQuadLayouts(windows: WindowRect[], configs: VodConfig[], fill = true): VodFrameLayout[] {
  return solveQuad(windows, configs, fill).layouts
}

/** The layouts plus how much picture width the lower frames lose in total (0 = no squeeze). */
function solveQuad(windows: WindowRect[], configs: VodConfig[], fill: boolean) {
  const frames = configs.map((config, i) => {
    const own = windows[i]
    const frame = frameInWindow(own, config, fill)
    return {
      x: { start: own.left + frame.left, size: frame.width } as Span,
      y: { start: own.top + frame.top, size: frame.height } as Span,
    }
  })
  const isLiveTwitch = configs.map((c) => hasSource(c) && c.platform === "twitch")
  const overflow = (i: number) => {
    const w = windows[i]
    const { x, y } = frames[i]
    return (
      Math.max(0, w.left - x.start) +
      Math.max(0, x.start + x.size - (w.left + w.width)) +
      Math.max(0, w.top - y.start) +
      Math.max(0, y.start + y.size - (w.top + w.height))
    )
  }
  // Top of the stack first.
  const defaultStack = configs
    .map((_, i) => i)
    .filter((i) => isLiveTwitch[i])
    .sort((a, b) => overflow(b) - overflow(a) || a - b)

  /** Frames with the given players stacked top to bottom; each lower frame yields to the windows above it. */
  function solve(stack: number[]) {
    const solved = frames.map((f) => ({ ...f }))
    stack.forEach((i, depth) => {
      const own = windows[i]
      let { x, y } = frames[i]
      const ownX: Span = { start: own.left, size: own.width }
      const ownY: Span = { start: own.top, size: own.height }
      {
        // Limits from every Twitch window above are combined before fitting, so satisfying one
        // can never push the frame back into another.
        const bx: Bounds = { lo: -Infinity, hi: Infinity }
        const by: Bounds = { lo: -Infinity, hi: Infinity }
        const within = (span: Span, b: Bounds) => span.start >= b.lo - 1e-6 && span.start + span.size <= b.hi + 1e-6
        const ownRight = own.left + own.width
        const ownBottom = own.top + own.height

        stack.slice(0, depth).forEach((j) => {
          const win = windows[j]
          const options: { axis: "x" | "y"; bounds: Bounds }[] = []
          if (win.left >= ownRight) options.push({ axis: "x", bounds: { lo: -Infinity, hi: win.left } })
          if (win.left + win.width <= own.left) options.push({ axis: "x", bounds: { lo: win.left + win.width, hi: Infinity } })
          if (win.top >= ownBottom) options.push({ axis: "y", bounds: { lo: -Infinity, hi: win.top } })
          if (win.top + win.height <= own.top) options.push({ axis: "y", bounds: { lo: win.top + win.height, hi: Infinity } })

          const merged = options.map((o) => {
            const cur = o.axis === "x" ? bx : by
            return { axis: o.axis, bounds: { lo: Math.max(cur.lo, o.bounds.lo), hi: Math.min(cur.hi, o.bounds.hi) } }
          })
          // Already clear of this neighbor on some axis: no new limit needed.
          if (merged.some((o) => within(o.axis === "x" ? x : y, o.bounds))) return
          const best = merged
            .map((o) => ({ ...o, scale: (o.axis === "x" ? fitAxis(x, ownX, o.bounds) : fitAxis(y, ownY, o.bounds)).scale }))
            .sort((a, b) => b.scale - a.scale)[0]
          if (!best) return
          Object.assign(best.axis === "x" ? bx : by, best.bounds)
        })

        if (!within(x, bx) || !within(y, by)) {
          // Zoom both axes by the same amount so the picture keeps its shape. The axis that
          // could have stayed bigger ends up smaller than its window and gets thin black bars.
          const scale = Math.min(fitAxis(x, ownX, bx).scale, fitAxis(y, ownY, by).scale)
          x = placeAt(x, ownX, bx, scale)
          y = placeAt(y, ownY, by, scale)
        }
      }
      solved[i] = { x, y }
    })
    return solved
  }

  // Whichever frame sits lower has to shrink, so try every stacking order and keep the one that
  // costs the least picture size overall (the default order wins ties).
  let stack = defaultStack
  let solved = solve(defaultStack)
  const shrink = (order: number[], result: typeof frames) =>
    order.reduce((total, i) => total + (1 - result[i].x.size / frames[i].x.size), 0)
  let bestShrink = shrink(defaultStack, solved)
  for (const order of permutations(defaultStack)) {
    const result = solve(order)
    const cost = shrink(order, result)
    if (cost < bestShrink - 1e-6) {
      bestShrink = cost
      stack = order
      solved = result
    }
  }
  solved.forEach((f, i) => {
    frames[i] = f
  })

  const layouts = configs.map((config, i): VodFrameLayout => {
    const own = windows[i]
    const { x, y } = frames[i]
    const depth = stack.indexOf(i)
    return {
      left: x.start - own.left,
      top: y.start - own.top,
      width: x.size,
      height: y.size,
      onTop: config.platform === "twitch",
      z: depth >= 0 ? QUAD_TWITCH_Z + stack.length - 1 - depth : undefined,
    }
  })
  return { layouts, shrink: bestShrink }
}

/** Ignore squeezes smaller than this (fraction of one frame's width). */
const MIN_SQUEEZE = 0.03

export type Arrangement = {
  /** order[slot] is the runner (current slot index) that moves into that slot. */
  order: number[]
  /** True when the new order removes the squeeze completely. */
  fixesAll: boolean
}

/**
 * A squeeze happens when a runner's game sits where their frame must spill into a neighbor's
 * window (say, the game on the right of a stream in the right-hand slot). Moving runners to other
 * slots often lets every frame spill onto a rail instead. Returns the slot order with the least
 * squeeze, moving as few runners as possible, or null when no order helps. In 1v1s each pair
 * stays together in one row.
 */
export function betterArrangement(windows: WindowRect[], configs: VodConfig[], fill = true, pairs = false): Arrangement | null {
  const base = solveQuad(windows, configs, fill).shrink
  if (base < MIN_SQUEEZE) return null
  const sameRow = (a: number, b: number) => (a < 2) === (b < 2)
  const orders = permutations(configs.map((_, i) => i))
    .filter((o) => !(pairs && o.length === 4) || (sameRow(o[0], o[1]) && sameRow(o[2], o[3])))
    .map((o) => ({ o, moved: o.filter((r, slot) => r !== slot).length }))
    .sort((a, b) => a.moved - b.moved)
  let best: number[] | null = null
  let bestShrink = base
  for (const { o, moved } of orders) {
    if (moved === 0) continue
    const cost = solveQuad(windows, o.map((r) => configs[r]), fill).shrink
    if (cost < bestShrink - 1e-6) {
      best = o
      bestShrink = cost
    }
  }
  if (!best || base - bestShrink < MIN_SQUEEZE) return null
  return { order: best, fixesAll: bestShrink < 0.005 }
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items]
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  )
}

/** Twitch frames take z-indexes from here up, one per frame, below the place badges. */
const QUAD_TWITCH_Z = 14
