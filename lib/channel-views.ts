import { restoreVodConfig, type VodConfig } from "@/lib/vod"

/** How a player's picture is framed: zoom, stretch and the crop. Kept per Twitch channel on this computer. */
export type ChannelView = Pick<VodConfig, "zoom" | "stretchY" | "centerX" | "centerY" | "crop">

const KEY = "z2r-channel-views"

function readAll(): Record<string, unknown> {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null")
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function viewOf(config: VodConfig): ChannelView {
  return { zoom: config.zoom, stretchY: config.stretchY, centerX: config.centerX, centerY: config.centerY, crop: config.crop }
}

/** The saved framing for a channel, or {} when none is saved (so the current framing stays). */
export function savedViewFor(channel: string | null): Partial<ChannelView> {
  if (!channel) return {}
  const saved = readAll()[channel.toLowerCase()]
  return saved ? viewOf(restoreVodConfig(saved)) : {}
}

export function saveChannelView(channel: string, view: ChannelView) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [channel.toLowerCase()]: view }))
  } catch {}
}

/** Saves the framing when the user changed it on the same channel. Channel switches are not saved. */
export function persistViewChange(prev: VodConfig | undefined, next: VodConfig) {
  if (!next.channel || !prev || prev.channel !== next.channel) return
  if (JSON.stringify(viewOf(prev)) === JSON.stringify(viewOf(next))) return
  saveChannelView(next.channel, viewOf(next))
}
