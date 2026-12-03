"use client"

import { createPortal } from "react-dom"
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react"

const STORAGE_KEY = "z2r-booth-layout"

/** With `compact`, pinning adds those controls to the booth and the whole panel stays in its column. */
export type BoothPanelDef = { id: string; title: string; node: ReactNode; compact?: ReactNode }

/** Ends the layout id of the booth copy of a panel that has compact controls. */
const PIN = "@pin"
const baseId = (id: string) => id.replace(PIN, "")

/** The booth is the area across the top; the two columns sit under it. */
const BOOTH = ["booth1", "booth2", "booth3"] as const
const COLUMNS = ["left", "right"] as const
const ZONES = [...BOOTH, ...COLUMNS] as const
type Zone = (typeof ZONES)[number]
type Layout = Record<Zone, string[]> & { collapsed: string[] }
/** moveBefore moves a node without reloading its iframes. Not in this TypeScript's DOM types yet. */
type Movable = HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void }

const PANEL_GAP = 14
const MIN_BOOTH_COLUMN = 360

/** Where each panel starts, and the order new panels fall back to. */
const DEFAULT_LAYOUT: Layout = {
  booth1: [],
  booth2: [],
  booth3: [],
  left: ["monitor", "timer"],
  right: ["setup", "series", "racetime", "remote", "trackers", "videos", "chat", "starting", "music", "clear"],
  collapsed: [],
}

function homeColumn(id: string) {
  return DEFAULT_LAYOUT.left.includes(id) ? "left" : "right"
}

/** A saved layout with unknown and repeated ids dropped. An empty object gives the default layout. */
function buildLayout(saved: Partial<Layout>, ids: string[], compact: string[]): Layout {
  const known = new Set([...ids, ...compact.map((id) => id + PIN)])
  const seen = new Set<string>()
  const layout: Layout = { booth1: [], booth2: [], booth3: [], left: [], right: [], collapsed: [] }
  for (const zone of ZONES) {
    const list: unknown = saved[zone]
    const inBooth = (BOOTH as readonly Zone[]).includes(zone)
    layout[zone] = (Array.isArray(list) ? list : DEFAULT_LAYOUT[zone])
      // A layout saved when pinning moved the whole panel: the pin becomes the booth copy, the panel goes home
      .map((id) => (inBooth && compact.includes(id) ? id + PIN : id))
      .filter((id): id is string => {
        if (typeof id !== "string" || !known.has(id) || seen.has(id) || (!inBooth && id.endsWith(PIN))) return false
        seen.add(id)
        return true
      })
  }
  // Panels added after the layout was saved (or missing from it) go to the end of their default column
  for (const id of ids) if (!seen.has(id)) layout[homeColumn(id)].push(id)
  layout.collapsed = Array.isArray(saved.collapsed) ? saved.collapsed.filter((id) => known.has(id)) : []
  return layout
}

function readLayout(ids: string[], compact: string[]): Layout {
  try {
    return buildLayout(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") ?? {}, ids, compact)
  } catch {
    return buildLayout({}, ids, compact)
  }
}

function moveTo(layout: Layout, id: string, zone: Zone, index: number): Layout {
  const next = { ...layout }
  for (const z of ZONES) next[z] = layout[z].filter((p) => p !== id)
  next[zone].splice(Math.max(0, Math.min(index, next[zone].length)), 0, id)
  return next
}

function remove(layout: Layout, id: string): Layout {
  const next = { ...layout }
  for (const z of ZONES) next[z] = layout[z].filter((p) => p !== id)
  return next
}

/** Tallest first, each into whichever booth column is shortest so far. */
function arrangeBooth(layout: Layout, count: number, heightOf: (id: string) => number): Layout {
  const next: Layout = { ...layout, booth1: [], booth2: [], booth3: [] }
  const totals = Array<number>(count).fill(0)
  for (const id of BOOTH.flatMap((z) => layout[z]).sort((a, b) => heightOf(b) - heightOf(a))) {
    const column = totals.indexOf(Math.min(...totals))
    next[BOOTH[column]].push(id)
    totals[column] += heightOf(id) + PANEL_GAP
  }
  return next
}

/**
 * A booth area across the top (up to three columns) over two columns of panels. Panels drag between and
 * within all of them, collapse to their header, and the arrangement is saved in this browser's
 * localStorage (one layout per booth machine). Collapsed panels stay mounted but hidden, so the live
 * preview keeps running. Each panel renders into its own long-lived host element, which is what moves,
 * so a panel keeps its state (a screen capture, a crop in progress, a playing playlist).
 */
export function BoothLayout({ panels }: { panels: BoothPanelDef[] }) {
  const ids = panels.map((p) => p.id)
  const compact = panels.filter((p) => p.compact !== undefined).map((p) => p.id)
  const hostIds = [...ids, ...compact.map((id) => id + PIN)]
  const idsKey = hostIds.join("|")
  const [layout, setLayout] = useState<Layout>(DEFAULT_LAYOUT)
  const [loaded, setLoaded] = useState(false)
  const [resetArmed, setResetArmed] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ zone: Zone; index: number } | null>(null)
  const zones = useRef<Partial<Record<Zone, HTMLDivElement | null>>>({})
  const boothRef = useRef<HTMLDivElement>(null)
  const [hosts, setHosts] = useState<Record<string, HTMLDivElement>>({})

  // One host per panel, created in the document this layout renders into (the tools popup)
  useLayoutEffect(() => {
    const doc = boothRef.current?.ownerDocument
    if (!doc) return
    setHosts((prev) => {
      const missing = hostIds.filter((id) => !prev[id] || prev[id].ownerDocument !== doc)
      if (missing.length === 0) return prev
      const next = { ...prev }
      for (const id of missing) {
        const host = doc.createElement("div")
        host.className = "booth-panel-host"
        next[id] = host
      }
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey])

  // Before paint, so the popup never shows the default arrangement first
  useLayoutEffect(() => {
    setLayout(readLayout(ids, compact))
    setLoaded(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey])

  // The zones have no React children; the hosts are placed by hand so they are moved, not re-created
  useLayoutEffect(() => {
    if (!loaded) return
    const placed = ZONES.map((zone) => {
      const el = zones.current[zone] as Movable | null | undefined
      const list = layout[zone].map((id) => hosts[id]).filter(Boolean)
      list.forEach((host, i) => {
        const at = el?.children[i] ?? null
        if (!el || at === host) return
        if (el.moveBefore && host.isConnected) el.moveBefore(host, at)
        else el.insertBefore(host, at)
      })
      return { el, count: list.length }
    })
    // Only after every zone is filled, so a host on its way to a later zone is never detached
    for (const { el, count } of placed) while (el && el.children.length > count) el.lastElementChild?.remove()
  })

  useEffect(() => {
    if (!loaded) return
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout))
    } catch {
      /* private mode or full storage: the layout just won't persist */
    }
  }, [layout, loaded])

  const boothCount = BOOTH.reduce((n, z) => n + layout[z].length, 0)

  const toggle = (id: string) =>
    setLayout((prev) => ({
      ...prev,
      collapsed: prev.collapsed.includes(id) ? prev.collapsed.filter((c) => c !== id) : [...prev.collapsed, id],
    }))

  /** The layout id a panel takes in a zone: a panel with compact controls puts its copy in the booth. */
  const idIn = (id: string, zone: Zone) => (compact.includes(id) && (BOOTH as readonly Zone[]).includes(zone) ? id + PIN : id)

  /** The zone under the pointer and where in it the dragged panel would land. */
  function dropTarget(e: DragEvent) {
    const el = (e.target as HTMLElement).closest?.<HTMLElement>("[data-zone]")
    if (!el) return null
    const moving = dragId && idIn(dragId, el.dataset.zone as Zone)
    const items = [...el.querySelectorAll<HTMLElement>(":scope > .booth-panel-host > [data-layout-id]")].filter((n) => n.dataset.layoutId !== moving)
    const at = items.findIndex((n) => {
      const box = n.getBoundingClientRect()
      return e.clientY < box.top + box.height / 2
    })
    return { zone: el.dataset.zone as Zone, index: at === -1 ? items.length : at }
  }

  function onDragOver(e: DragEvent) {
    if (!dragId) return
    const target = dropTarget(e)
    if (!target) return setDrop(null)
    e.preventDefault()
    e.dataTransfer.dropEffect = "move"
    setDrop((prev) => (prev && prev.zone === target.zone && prev.index === target.index ? prev : target))
  }

  function onDrop(e: DragEvent) {
    const target = dragId ? dropTarget(e) : null
    if (!dragId || !target) return
    e.preventDefault()
    // A booth copy dropped on a column is just unpinned: its panel is already down there
    const unpin = dragId.endsWith(PIN) && !(BOOTH as readonly Zone[]).includes(target.zone)
    setLayout((prev) => (unpin ? remove(prev, dragId) : moveTo(prev, idIn(dragId, target.zone), target.zone, target.index)))
    endDrag()
  }

  function endDrag() {
    setDragId(null)
    setDrop(null)
  }

  // A browser without moveBefore drops focus when the panel moves; put it back on the button that was used
  function refocus(el: HTMLElement) {
    el.ownerDocument.defaultView?.requestAnimationFrame(() => el.focus())
  }

  function onKey(id: string, zone: Zone, e: KeyboardEvent<HTMLButtonElement>) {
    const at = layout[zone].indexOf(id)
    const group: readonly Zone[] = (BOOTH as readonly Zone[]).includes(zone) ? BOOTH : COLUMNS
    const side = e.key === "ArrowLeft" ? group[group.indexOf(zone) - 1] : e.key === "ArrowRight" ? group[group.indexOf(zone) + 1] : undefined
    let next: Layout | null = null
    if (e.key === "ArrowUp" && at > 0) next = moveTo(layout, id, zone, at - 1)
    else if (e.key === "ArrowDown" && at < layout[zone].length - 1) next = moveTo(layout, id, zone, at + 1)
    else if (side) next = moveTo(layout, id, side, layout[side].length)
    if (!next) return
    setLayout(next)
    e.preventDefault()
    refocus(e.currentTarget)
  }

  /** Into the emptiest booth column, or out of the booth again. */
  function pin(id: string, pinned: boolean, button: HTMLElement) {
    const emptiest = [...BOOTH].sort((a, b) => layout[a].length - layout[b].length)[0]
    if (compact.includes(baseId(id))) {
      const copy = baseId(id) + PIN
      setLayout(pinned ? remove(layout, copy) : moveTo(layout, copy, emptiest, layout[emptiest].length))
      // Unpinning from the copy removes the button that was used
      if (id !== copy) refocus(button)
      return
    }
    const zone = pinned ? homeColumn(id) : emptiest
    setLayout(moveTo(layout, id, zone, layout[zone].length))
    refocus(button)
  }

  function autoArrange() {
    const width = boothRef.current?.clientWidth ?? 0
    const count = Math.max(1, Math.min(BOOTH.length, boothCount, Math.floor(width / MIN_BOOTH_COLUMN)))
    setLayout(arrangeBooth(layout, count, (id) => hosts[id]?.offsetHeight ?? 0))
  }

  function renderPanel(panel: BoothPanelDef) {
    const zone = ZONES.find((z) => layout[z].includes(panel.id)) ?? homeColumn(baseId(panel.id))
    const inBooth = (BOOTH as readonly Zone[]).includes(zone)
    const pinned = inBooth || BOOTH.some((z) => layout[z].includes(panel.id + PIN))
    const collapsed = layout.collapsed.includes(panel.id)
    const dropBefore = drop?.zone === zone && layout[zone].filter((id) => id !== dragId)[drop.index] === panel.id
    return (
      <section
        data-panel-id={baseId(panel.id)}
        data-layout-id={panel.id}
        className={`booth-panel${collapsed ? " collapsed" : ""}${dragId === panel.id ? " dragging" : ""}${dropBefore ? " drop-before" : ""}`}
      >
        <header
          className="booth-panel-head"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move"
            e.dataTransfer.setData("text/plain", panel.id)
            const card = (e.currentTarget as HTMLElement).parentElement
            if (card) e.dataTransfer.setDragImage(card, 12, 12)
            // After this event: empty booth columns appear for the drag, and Chrome cancels a drag whose
            // source moves while it is starting
            e.currentTarget.ownerDocument.defaultView?.setTimeout(() => setDragId(panel.id), 0)
          }}
          onDragEnd={endDrag}
        >
          <button
            type="button"
            className="booth-panel-grip"
            aria-label={`Move ${panel.title}. Arrow keys move it.`}
            title="Drag to move. Arrow keys also move it."
            onKeyDown={(e) => onKey(panel.id, zone, e)}
          >
            ::
          </button>
          <h2 className="booth-panel-title">{panel.title}</h2>
          <button
            type="button"
            className="booth-panel-pin"
            aria-label={pinned ? `Move ${panel.title} out of the booth` : `Add ${panel.title} to the booth`}
            onClick={(e) => pin(panel.id, pinned, e.currentTarget)}
          >
            {pinned ? "Unpin" : "Pin"}
          </button>
          <button
            type="button"
            className="booth-panel-toggle"
            aria-expanded={!collapsed}
            aria-label={`${collapsed ? "Expand" : "Collapse"} ${panel.title}`}
            onClick={() => toggle(panel.id)}
          >
            {collapsed ? "+" : "-"}
          </button>
        </header>
        <div className="booth-panel-body" hidden={collapsed}>
          {panel.node}
        </div>
      </section>
    )
  }

  function renderZone(zone: Zone) {
    const others = layout[zone].filter((id) => id !== dragId)
    return (
      <div
        key={zone}
        data-zone={zone}
        ref={(el) => {
          zones.current[zone] = el
        }}
        className={`booth-column booth-column-${zone}${layout[zone].length === 0 ? " empty" : ""}${drop?.zone === zone && drop.index >= others.length ? " drop-end" : ""}`}
      />
    )
  }

  return (
    <>
      <div className="booth-toolbar">
        <button type="button" className="vod-btn" disabled={boothCount === 0} onClick={autoArrange} title="Fit the booth's panels into even columns">
          Auto arrange
        </button>
        <button
          type="button"
          className="vod-btn"
          onClick={() => {
            if (!resetArmed) {
              setResetArmed(true)
              return
            }
            setResetArmed(false)
            setLayout(buildLayout({}, ids, compact))
          }}
          onBlur={() => setResetArmed(false)}
          title="Put every panel back where it started"
        >
          {resetArmed ? "Click again to reset" : "Reset layout"}
        </button>
      </div>
      <div className={`booth-area${dragId ? " dragging" : ""}`} onDragOver={onDragOver} onDrop={onDrop}>
        <div ref={boothRef} className={`booth-deck${boothCount === 0 ? " all-empty" : ""}`} role="group" aria-label="Booth">
          {BOOTH.map(renderZone)}
          {boothCount === 0 && <p className="booth-deck-hint">Drag panels here</p>}
        </div>
        <div className="booth-grid">{COLUMNS.map(renderZone)}</div>
        {[
          ...panels,
          ...panels
            .filter((p) => compact.includes(p.id) && BOOTH.some((z) => layout[z].includes(p.id + PIN)))
            .map((p) => ({ id: p.id + PIN, title: p.title, node: p.compact })),
        ].map((panel) => (hosts[panel.id] ? createPortal(renderPanel(panel), hosts[panel.id], panel.id) : null))}
      </div>
    </>
  )
}
