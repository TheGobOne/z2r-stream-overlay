"use client"

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react"
import { createPortal } from "react-dom"

const VOLUME_KEY = "z2r-booth-music-volume"
const DEFAULT_VOLUME = 30
const PLAYING = 1
const BUFFERING = 3

type MusicPlayer = {
  playVideo(): void
  pauseVideo(): void
  nextVideo(): void
  previousVideo(): void
  setLoop(loop: boolean): void
  setVolume(volume: number): void
  unMute(): void
  getPlaylist(): string[] | null | undefined
  getPlaylistIndex(): number
  getVideoData?(): { title?: string }
  getIframe(): HTMLIFrameElement
  cuePlaylist(videos: string[]): void
  destroy(): void
}

type ApiWindow = Window & {
  YT?: { Player?: new (element: HTMLElement, options: object) => MusicPlayer }
  onYouTubeIframeAPIReady?: () => void
}

// Keyed by document: F5 gives the same window a fresh document with no script in it
const apis = new WeakMap<Document, Promise<void>>()

/** A player's events only reach the script running in the window that holds it, so each window loads its own. */
function loadApi(win: ApiWindow) {
  if (win.YT?.Player) return Promise.resolve()
  const doc = win.document
  let loading = apis.get(doc)
  if (!loading) {
    loading = new Promise<void>((resolve, reject) => {
      win.onYouTubeIframeAPIReady = () => resolve()
      const script = doc.createElement("script")
      script.src = "https://www.youtube.com/iframe_api"
      script.async = true
      script.onerror = () => {
        apis.delete(doc)
        script.remove()
        reject(new Error("Failed to load the YouTube embed script"))
      }
      doc.head.appendChild(script)
    })
    apis.set(doc, loading)
  }
  return loading
}

function readVolume() {
  try {
    const saved = window.localStorage.getItem(VOLUME_KEY)
    const volume = saved === null ? NaN : Number(saved)
    return volume >= 0 && volume <= 100 ? volume : DEFAULT_VOLUME
  } catch {
    return DEFAULT_VOLUME
  }
}

/** Turns by dragging up or right, so a click never makes the volume jump on a live stream. */
function VolumeKnob({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const drag = useRef<{ x: number; y: number; value: number } | null>(null)
  const set = (next: number) => onChange(Math.round(Math.max(0, Math.min(100, next))))

  function onKeyDown(e: KeyboardEvent) {
    const steps: Record<string, number> = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5, PageUp: 20, PageDown: -20, Home: -100, End: 100 }
    if (!(e.key in steps)) return
    e.preventDefault()
    set(value + steps[e.key])
  }

  return (
    <div
      role="slider"
      tabIndex={0}
      className="tools-knob"
      aria-label="Music volume"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      title="Drag up or down to change the volume. Arrow keys also work."
      style={{ "--turn": `${value * 2.7 - 135}deg` } as CSSProperties}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.focus()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, y: e.clientY, value }
      }}
      onPointerMove={(e) => {
        const from = drag.current
        if (from) set(from.value + (from.y - e.clientY) + (e.clientX - from.x))
      }}
      onLostPointerCapture={() => {
        drag.current = null
      }}
    />
  )
}

/** Plays a YouTube playlist ID, or comma-joined video IDs, in a loop through a player kept out of view. */
export function YouTubeAudio({ list, compactSlot }: { list: string; compactSlot: HTMLElement | null }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const playerRef = useRef<MusicPlayer | null>(null)
  // Music only starts, or skips to another track, once Play or a skip button has been pressed
  const wantsPlayRef = useRef(false)
  const failedRef = useRef(false)
  const failuresRef = useRef(0)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [track, setTrack] = useState("")
  const [error, setError] = useState("")
  const [volume, setVolume] = useState(readVolume)
  const volumeRef = useRef(volume)

  useEffect(() => {
    const host = hostRef.current
    const win = host?.ownerDocument.defaultView as ApiWindow | null | undefined
    if (!host || !win) return
    let cancelled = false
    let created: { destroy(): void } | null = null
    const mount = host.ownerDocument.createElement("div")
    host.replaceChildren(mount)

    loadApi(win)
      .then(() => {
        const Player = win.YT?.Player
        if (cancelled || !Player) return
        const videos = list.includes(",") ? list.split(",") : null
        const player = new Player(mount, {
          width: 200,
          height: 200,
          playerVars: { ...(videos ? {} : { listType: "playlist", list }), playsinline: 1, origin: win.location.origin },
          events: {
            onReady: () => {
              if (cancelled) return
              player.getIframe().tabIndex = -1
              player.setVolume(volumeRef.current)
              if (videos) player.cuePlaylist(videos)
              playerRef.current = player
              setReady(true)
            },
            onStateChange: ({ data }: { data: number }) => {
              if (cancelled) return
              setPlaying(data === PLAYING || data === BUFFERING)
              if (data !== PLAYING) return
              failedRef.current = false
              failuresRef.current = 0
              setError("")
              player.setLoop(true)
              const count = player.getPlaylist()?.length ?? 0
              const title = player.getVideoData?.().title ?? ""
              setTrack(count ? `${player.getPlaylistIndex() + 1} of ${count}: ${title}` : title)
            },
            onError: ({ data }: { data: number }) => {
              if (cancelled) return
              failedRef.current = true
              setPlaying(false)
              const count = player.getPlaylist()?.length ?? 0
              if (!count) {
                setError(`YouTube can't open this playlist (error ${data}). Paste the links of its videos instead, separated by spaces.`)
              } else if (++failuresRef.current >= count) {
                wantsPlayRef.current = false
                setError(`YouTube won't play any video in this playlist outside youtube.com (error ${data}).`)
              } else {
                setError(`YouTube won't play that video here (error ${data}).`)
                if (!wantsPlayRef.current) return
                player.setLoop(true)
                player.nextVideo()
              }
            },
          },
        })
        created = player
      })
      .catch((err) => {
        console.error(err)
        if (!cancelled) setError("Couldn't reach YouTube. Press Load to try again.")
      })

    return () => {
      cancelled = true
      try {
        created?.destroy()
      } catch {}
      playerRef.current = null
      host.replaceChildren()
    }
  }, [list])

  function changeVolume(next: number) {
    volumeRef.current = next
    setVolume(next)
    playerRef.current?.unMute()
    playerRef.current?.setVolume(next)
    try {
      window.localStorage.setItem(VOLUME_KEY, String(next))
    } catch {
      /* private mode or full storage: the volume just won't persist */
    }
  }

  function press(action: "toggle" | "next" | "previous") {
    const player = playerRef.current
    if (!player) return
    if (action === "toggle" && playing) {
      wantsPlayRef.current = false
      player.pauseVideo()
      return
    }
    wantsPlayRef.current = true
    player.unMute()
    if (action === "previous") player.previousVideo()
    // A track that failed can't be resumed, so Play moves past it
    else if (action === "next" || failedRef.current) player.nextVideo()
    else player.playVideo()
  }

  // Drawn here and, while pinned, in the booth too: both drive the one player
  const controls = (
    <>
      <p className="tools-music-track">{track || (ready ? "Press Play to start." : "Loading the playlist...")}</p>
      <div className="vod-row">
        <button type="button" className="vod-btn" disabled={!ready} onClick={() => press("previous")}>
          Previous
        </button>
        <button type="button" className="vod-btn vod-btn-primary" disabled={!ready} onClick={() => press("toggle")}>
          {playing ? "Pause" : "Play"}
        </button>
        <button type="button" className="vod-btn" disabled={!ready} onClick={() => press("next")}>
          Next
        </button>
      </div>
      {/* The columns show the knob, the booth shows the slider */}
      <div className="tools-volume">
        <VolumeKnob value={volume} onChange={changeVolume} />
        <input
          type="range"
          className="vod-range tools-music-slider"
          min={0}
          max={100}
          value={volume}
          aria-label="Music volume"
          onChange={(e) => changeVolume(Number(e.target.value))}
        />
        <span className="vod-value">{volume}%</span>
      </div>
      {error && (
        <p className="tools-hint" role="alert">
          {error}
        </p>
      )}
    </>
  )

  return (
    <div className="vod-panel-section tools-music">
      <div ref={hostRef} className="tools-music-engine" aria-hidden="true" />
      {controls}
      {compactSlot && createPortal(<div className="vod-panel-section">{controls}</div>, compactSlot)}
    </div>
  )
}
