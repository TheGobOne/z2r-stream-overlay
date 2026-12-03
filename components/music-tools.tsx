"use client"

import { useState, type FormEvent } from "react"
import { createPortal } from "react-dom"
import { YouTubeAudio } from "@/components/youtube-audio"
import { parsePlaylist } from "@/lib/playlist"

const STORAGE_KEY = "z2r-booth-music"

function readLink() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? ""
  } catch {
    return ""
  }
}

/** A YouTube playlist as sound only, or a Spotify one in Spotify's player. Only rendered in the tools window, never on the server. */
export function MusicTools({ compactSlot }: { compactSlot: HTMLElement | null }) {
  const [link, setLink] = useState(readLink)
  // The saved playlist loads with the window but stays silent until play is pressed
  const [embed, setEmbed] = useState(() => parsePlaylist(readLink()))
  const [error, setError] = useState("")
  // Pressing Load again on the same link starts a fresh player
  const [loads, setLoads] = useState(0)

  function save(value: string) {
    try {
      window.localStorage.setItem(STORAGE_KEY, value)
    } catch {
      /* private mode or full storage: the link just won't persist */
    }
  }

  function load(e: FormEvent) {
    e.preventDefault()
    const next = parsePlaylist(link)
    if (!next) {
      setError("That isn't a YouTube playlist link, a set of YouTube video links, or a Spotify playlist or album link.")
      return
    }
    setError("")
    setEmbed(next)
    setLoads((n) => n + 1)
    save(link.trim())
  }

  function remove() {
    setEmbed(null)
    setLink("")
    setError("")
    save("")
  }

  return (
    <section className="tools-card" aria-labelledby="tools-music-title">
      <h2 id="tools-music-title" className="tools-card-title">
        Music
      </h2>
      <form className="vod-panel-section" onSubmit={load}>
        <label className="vod-label" htmlFor="tools-music-link">
          Playlist or video links
        </label>
        <input
          id="tools-music-link"
          className="vod-input"
          type="text"
          value={link}
          placeholder="Playlist, or several video links"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setLink(e.target.value)}
        />
        <div className="vod-row">
          <button type="submit" className="vod-btn vod-btn-primary" disabled={!link.trim()}>
            Load
          </button>
          {embed && (
            <button type="button" className="vod-btn" onClick={remove}>
              Remove
            </button>
          )}
        </div>
        {error && (
          <p className="tools-hint" role="alert">
            {error}
          </p>
        )}
      </form>
      {embed?.service === "youtube" && <YouTubeAudio key={`${embed.list}-${loads}`} list={embed.list} compactSlot={compactSlot} />}
      {embed?.service === "spotify" && (
        <iframe
          key={embed.src}
          className="tools-music-player"
          src={embed.src}
          title="Spotify player"
          allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      )}
      {/* Spotify's player cannot be shown twice, and moving it would restart it */}
      {compactSlot &&
        embed?.service !== "youtube" &&
        createPortal(<p className="tools-hint">{embed ? "Spotify plays in the Music panel below." : "Load a playlist in the Music panel below."}</p>, compactSlot)}
      <p className="tools-hint tools-note">Viewers hear this if OBS captures this browser&apos;s sound. Copyrighted music can get a Twitch VOD muted.</p>
      {embed?.service === "spotify" && (
        <p className="tools-hint tools-warn">Only 30-second previews? Log in to Spotify in this browser. The volume knob works with YouTube playlists only.</p>
      )}
    </section>
  )
}
