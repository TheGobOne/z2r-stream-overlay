"use client"

import { useEffect, useState } from "react"

/** The cover screen's countdown to `endsAt` (epoch ms); renders nothing while unset. Style it through `.ss-count`. */
export function StartingCountdown({ endsAt }: { endsAt?: number }) {
  const [now, setNow] = useState(0)

  useEffect(() => {
    if (!endsAt) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(id)
  }, [endsAt])

  if (!endsAt || !now) return null
  const total = Math.max(0, Math.ceil((endsAt - now) / 1000))
  const h = Math.floor(total / 3600)
  const mm = String(Math.floor((total % 3600) / 60)).padStart(2, "0")
  const ss = String(total % 60).padStart(2, "0")
  return <div className="ss-count">{h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`}</div>
}
