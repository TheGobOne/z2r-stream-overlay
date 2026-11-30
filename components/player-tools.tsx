"use client"

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { createPortal } from "react-dom"
import { getParentDomains, loadTwitchEmbed, type VodPlayerHandle } from "@/components/twitch-vod-player"
import { VodPanel } from "@/components/vod-panel"
import { VodCropSelector } from "@/components/vod-crop-selector"
import { frameInWindow, toTwitchTime, UNCROPPED_VIEW, type VodConfig, type WindowRect } from "@/lib/vod"

export type ToolsPlayer = {
  label: string
  config: VodConfig
  onChange: (patch: Partial<VodConfig>) => void
  playerRef: RefObject<VodPlayerHandle | null>
  /** The player's real window on the overlay, which the crop is saved for. */
  cropTarget: WindowRect
}

type Props = {
  /** Unique prefix for element ids. */
  id: string
  players: ToolsPlayer[]
  selected: number
  onSelect: (index: number) => void
  defaultZoom?: number
  groupLabel: string
  /** Stretch crops to fill the window; otherwise keep their aspect with black bars. */
  fillCrop?: boolean
  linkToTimer: boolean
  onLinkToTimerChange: (value: boolean) => void
  onPlayAll: () => void
  onPauseAll: () => void
  /** Shown under the heading, e.g. a fix for squeezed frames. */
  notice?: ReactNode
  /** The booth copy of the panel, while pinned: gets the sound controls. */
  compactSlot: HTMLElement | null
}

const PREVIEW_WINDOW: WindowRect = { left: 0, top: 0, width: 768, height: 432 }
const PREVIEW_LAYOUT = { ...frameInWindow(PREVIEW_WINDOW, UNCROPPED_VIEW), onTop: true }

function previewSrc(config: VodConfig, startSeconds: number) {
  if (config.platform === "youtube") {
    const params = new URLSearchParams({
      // Autoplay muted so the frame at `start` is drawn; paused right after via the JS API
      autoplay: "1",
      mute: "1",
      enablejsapi: "1",
      start: String(Math.floor(startSeconds)),
      controls: "0",
      disablekb: "1",
      modestbranding: "1",
      rel: "0",
      playsinline: "1",
    })
    return `https://www.youtube.com/embed/${config.videoId}?${params}`
  }
  const params = new URLSearchParams({ autoplay: "false", muted: "true", controls: "false" })
  if (config.videoId) {
    params.set("video", `v${config.videoId}`)
    params.set("time", toTwitchTime(startSeconds))
  } else if (config.channel) {
    params.set("channel", config.channel)
  }
  getParentDomains().forEach((host) => params.append("parent", host))
  return `https://player.twitch.tv/?${params}`
}

function liveThumbnail(channel: string, stamp: number) {
  return `https://static-cdn.jtvnw.net/previews-ttv/live_user_${channel.toLowerCase()}-1280x720.jpg?t=${stamp}`
}

const SNAPSHOT_GIVE_UP_MS = 6000
const FRESH_FRAME_STEP_S = 10
const YOUTUBE_SETTLE_MS = 1500

/**
 * Twitch shows the VOD's thumbnail, not the frame at `time`, until it plays. Play muted, then pause
 * on the first frame so the crop is lined up against what the overlay shows.
 */
function TwitchSnapshot({ config, startAt, onReady }: { config: VodConfig; startAt: number; onReady: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady

  useEffect(() => {
    const host = hostRef.current
    if (!host || !config.videoId) return
    let cancelled = false
    let done = false
    const finish = () => {
      if (cancelled || done) return
      done = true
      onReadyRef.current()
    }
    const giveUp = window.setTimeout(finish, SNAPSHOT_GIVE_UP_MS)
    loadTwitchEmbed()
      .then(() => {
        if (cancelled || !window.Twitch) return
        const player = new window.Twitch.Player(host, {
          width: "100%",
          height: "100%",
          video: `v${config.videoId}`,
          time: toTwitchTime(startAt),
          autoplay: true,
          muted: true,
          controls: false,
          parent: getParentDomains(),
        })
        player.addEventListener("playing", () => {
          if (cancelled || done) return
          player.pause()
          player.seek(startAt)
          // Give the seek a moment to draw before the selector covers the frame
          window.setTimeout(finish, 400)
        })
      })
      .catch((error) => {
        console.error(error)
        finish()
      })
    return () => {
      cancelled = true
      window.clearTimeout(giveUp)
      host.replaceChildren()
    }
  }, [config.videoId, startAt])

  return (
    <div
      ref={hostRef}
      className="tools-crop-video"
      style={{ left: PREVIEW_LAYOUT.left, top: PREVIEW_LAYOUT.top, width: PREVIEW_LAYOUT.width, height: PREVIEW_LAYOUT.height }}
    />
  )
}

/** A private, muted copy of the video where the crop is picked, so the live overlay never shows it uncropped. */
function CropPreview({
  player,
  fill,
  onDone,
}: {
  player: ToolsPlayer
  fill: boolean
  onDone: () => void
}) {
  const [startAt, setStartAt] = useState(() => player.playerRef.current?.getCurrentTime() ?? player.config.startSeconds)
  const [thumbFailed, setThumbFailed] = useState(false)
  const [thumbStamp, setThumbStamp] = useState(() => Date.now())
  const isTwitchVod = player.config.platform !== "youtube" && Boolean(player.config.videoId)
  const isLive = Boolean(player.config.channel && !player.config.videoId)
  // The selector waits until the preview shows the current frame, since covering a Twitch
  // embed stops it from playing to that frame.
  const [frameReady, setFrameReady] = useState(isLive)
  const iframeRef = useRef<HTMLIFrameElement>(null)

  // A moment where the game is hard to see (a fade, a menu) can be swapped for one a bit later
  function anotherMoment() {
    if (isLive) {
      setThumbFailed(false)
      setThumbStamp(Date.now())
      return
    }
    setFrameReady(false)
    setStartAt((t) => t + FRESH_FRAME_STEP_S)
  }

  function pauseYouTube() {
    const win = iframeRef.current?.contentWindow
    const send = (func: string, args: unknown[] = []) =>
      win?.postMessage(JSON.stringify({ event: "command", func, args }), "*")
    window.setTimeout(() => {
      send("pauseVideo")
      send("seekTo", [startAt, true])
      window.setTimeout(() => setFrameReady(true), 300)
    }, YOUTUBE_SETTLE_MS)
  }

  return (
    <div className="tools-crop">
      <div className="vod-row" style={{ justifyContent: "space-between" }}>
        <p className="tools-crop-title">Crop {player.label}</p>
        <button
          type="button"
          className="vod-btn"
          disabled={!frameReady}
          onClick={anotherMoment}
          title={isLive ? "Fetch Twitch's newest preview image" : `Show the video ${FRESH_FRAME_STEP_S} seconds later`}
        >
          {isLive ? "Fresh frame" : `+${FRESH_FRAME_STEP_S}s frame`}
        </button>
      </div>
      <div
        className="tools-crop-stage"
        style={{ width: PREVIEW_WINDOW.width, height: PREVIEW_WINDOW.height, overflow: "visible", marginBottom: 52 }}
      >
        {/* Twitch pauses any embed that is covered, and the selector has to cover the preview, so a
            live channel is shown as Twitch's own still preview of the stream instead of a player. */}
        {isLive ? (
          thumbFailed ? (
            <p className="tools-crop-offline">No live preview available. Is {player.config.channel} live?</p>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className="tools-crop-video"
              style={{
                left: PREVIEW_LAYOUT.left,
                top: PREVIEW_LAYOUT.top,
                width: PREVIEW_LAYOUT.width,
                height: PREVIEW_LAYOUT.height,
              }}
              src={liveThumbnail(player.config.channel ?? "", thumbStamp)}
              alt=""
              draggable={false}
              onError={() => setThumbFailed(true)}
            />
          )
        ) : isTwitchVod ? (
          <TwitchSnapshot key={startAt} config={player.config} startAt={startAt} onReady={() => setFrameReady(true)} />
        ) : (
          <iframe
            ref={iframeRef}
            onLoad={pauseYouTube}
            className="tools-crop-video"
            style={{
              left: PREVIEW_LAYOUT.left,
              top: PREVIEW_LAYOUT.top,
              width: PREVIEW_LAYOUT.width,
              height: PREVIEW_LAYOUT.height,
            }}
            key={startAt}
            src={previewSrc(player.config, startAt)}
            title={`${player.label} crop preview`}
            allow="autoplay; encrypted-media"
          />
        )}
        {/* Sits below the stage: anything over the Twitch frame stops it from playing to the current moment */}
        {!frameReady && (
          <p className="tools-crop-offline" style={{ inset: "auto", left: 0, right: 0, top: "100%", height: 40 }}>
            Loading the current frame…
          </p>
        )}
        {frameReady && (
        <VodCropSelector
          win={PREVIEW_WINDOW}
          frame={PREVIEW_LAYOUT}
          target={player.cropTarget}
          fill={fill}
          backdrop={false}
          stageHeight={PREVIEW_WINDOW.height}
          instructionsBelow
          onApply={(view) => {
            player.onChange(view)
            onDone()
          }}
          onCancel={onDone}
        />
        )}
      </div>
    </div>
  )
}

export function PlayerTools({
  id,
  players,
  selected,
  onSelect,
  defaultZoom,
  groupLabel,
  fillCrop = true,
  linkToTimer,
  onLinkToTimerChange,
  onPlayAll,
  onPauseAll,
  notice,
  compactSlot,
}: Props) {
  const [cropMode, setCropMode] = useState(false)
  const index = Math.min(selected, players.length - 1)
  const player = players[index]
  useEffect(() => setCropMode(false), [index])

  // One row for every player at once, for the booth
  const volumeRows = (
    <div className="tools-volume-rows">
      {players.map((p, i) => {
        const off = !(p.config.videoId || p.config.channel)
        return (
          <div key={i} className="tools-volume">
            <span className="tools-volume-name" title={p.label}>
              {p.label}
            </span>
            <input
              type="range"
              className="vod-range"
              min={0}
              max={1}
              step={0.05}
              value={p.config.volume}
              disabled={off}
              aria-label={`${p.label} volume`}
              onChange={(e) => p.onChange({ volume: Number(e.target.value) })}
            />
            <span className="vod-value">{Math.round(p.config.volume * 100)}%</span>
            <button
              type="button"
              className={`vod-btn${p.config.muted ? " vod-btn-primary" : ""}`}
              disabled={off}
              aria-label={`${p.config.muted ? "Unmute" : "Mute"} ${p.label}`}
              onClick={() => p.onChange({ muted: !p.config.muted })}
            >
              {p.config.muted ? "Unmute" : "Mute"}
            </button>
            {players.length > 1 && (
              <button
                type="button"
                className="vod-btn"
                disabled={off}
                aria-label={`Use ${p.label}`}
                title="Unmute this runner and mute the others"
                onClick={() => players.forEach((other, n) => other.onChange({ muted: n !== i }))}
              >
                Use
              </button>
            )}
          </div>
        )
      })}
    </div>
  )

  return (
    <section className="tools-card" aria-labelledby={`${id}-players-title`}>
      <h2 id={`${id}-players-title`} className="tools-card-title">
        Videos
      </h2>
      {notice}
      {compactSlot && createPortal(volumeRows, compactSlot)}
      <div className="tools-tabs" role="tablist" aria-label="Players">
        {players.map((p, i) => (
          <button
            key={i}
            type="button"
            role="tab"
            id={`${id}-tab-${i}`}
            aria-selected={i === index}
            aria-controls={`${id}-tabpanel`}
            // Roving tabindex: Tab reaches the selected tab, arrow keys move between them
            tabIndex={i === index ? 0 : -1}
            className="tools-tab"
            title={p.label}
            onClick={() => onSelect(i)}
            onKeyDown={(e) => {
              const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0
              if (!step) return
              e.preventDefault()
              const next = (index + step + players.length) % players.length
              onSelect(next)
              e.currentTarget.ownerDocument.getElementById(`${id}-tab-${next}`)?.focus()
            }}
          >
            <span className="tools-tab-label">{p.label}</span>
            {(p.config.videoId || p.config.channel) && <span className="tools-tab-dot" aria-label="(video loaded)" />}
          </button>
        ))}
      </div>

      <div id={`${id}-tabpanel`} role="tabpanel" aria-labelledby={`${id}-tab-${index}`}>
        {players.length > 1 && (
          <div className="vod-row" style={{ marginBottom: 12 }}>
            <button
              type="button"
              className="vod-btn vod-btn-primary"
              disabled={!(player.config.videoId || player.config.channel)}
              onClick={() => players.forEach((p, i) => p.onChange({ muted: i !== index }))}
              title="Unmute this runner and mute the others. The note by each name shows who is on."
            >
              Listen to {player.label} only
            </button>
            <button
              type="button"
              className={`vod-btn${player.config.audioBad ? " vod-btn-primary" : ""}`}
              aria-pressed={!!player.config.audioBad}
              onClick={() => player.onChange({ audioBad: !player.config.audioBad })}
              title="Chat can't vote for this runner. With fewer than two usable runners, the overlay says audio can't be swapped."
            >
              {player.config.audioBad ? "Audio marked unusable" : "Mark audio unusable"}
            </button>
          </div>
        )}
        {cropMode && (player.config.videoId || player.config.channel) ? (
          <CropPreview key={`${index}-${player.config.loadKey}`} player={player} fill={fillCrop} onDone={() => setCropMode(false)} />
        ) : (
          <VodPanel
            // Remount when the video changes from outside (racetime import, Swap slots, Clear), so the draft URL follows
            key={`${index}-${player.config.loadKey}-${player.config.url}`}
            inline
            side={`${id}-${index}`}
            defaultZoom={defaultZoom}
            groupLabel={groupLabel}
            playerLabel={player.label}
            config={player.config}
            onChange={player.onChange}
            playerRef={player.playerRef}
            cropMode={cropMode}
            onCropModeChange={setCropMode}
            linkToTimer={linkToTimer}
            onLinkToTimerChange={onLinkToTimerChange}
            onPlayBoth={onPlayAll}
            onPauseBoth={onPauseAll}
          />
        )}
      </div>
    </section>
  )
}
