export type PlaylistEmbed = { service: "youtube"; list: string } | { service: "spotify"; src: string }

function spotify(kind: string, id: string): PlaylistEmbed {
  return { service: "spotify", src: `https://open.spotify.com/embed/${kind}/${id}` }
}

function parseUrl(text: string) {
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
}

const bareHost = (url: URL) => url.hostname.replace(/^(www|m|music)\./, "")

/** The video's own ID. A playlist the link was copied from is ignored. */
function videoId(link: string) {
  const url = parseUrl(link)
  if (!url) return null
  const host = bareHost(url)
  const id = host === "youtu.be" ? url.pathname.slice(1) : host === "youtube.com" ? url.searchParams.get("v") : null
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null
}

/**
 * Reads a pasted playlist or album link, or several YouTube video links. Only checked IDs are passed on to the player.
 * For video links, `list` is their IDs joined by commas.
 */
export function parsePlaylist(input: string): PlaylistEmbed | null {
  const trimmed = input.trim()
  const uri = /^spotify:(playlist|album):([A-Za-z0-9]+)$/.exec(trimmed)
  if (uri) return spotify(uri[1], uri[2])
  // Links pasted from separate lines can arrive with nothing between them
  const links = trimmed.split(/[\s,]+|(?=https?:\/\/)/i).filter(Boolean)
  if (links.length > 1) {
    const ids = links.map(videoId)
    return ids.every(Boolean) ? { service: "youtube", list: ids.join(",") } : null
  }
  const url = parseUrl(trimmed)
  if (!url) return null
  const host = bareHost(url)
  if (host === "youtube.com" || host === "youtu.be") {
    const list = url.searchParams.get("list")
    if (!list || !/^[A-Za-z0-9_-]+$/.test(list)) return null
    return { service: "youtube", list }
  }
  if (url.hostname !== "open.spotify.com") return null
  const path = /^\/(?:intl-[a-z-]+\/)?(?:embed\/)?(?:user\/[^/]+\/)?(playlist|album)\/([A-Za-z0-9]+)\/?$/.exec(url.pathname)
  return path ? spotify(path[1], path[2]) : null
}
