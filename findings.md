# Review findings (HEAD 2a031f0)

Status key: [ ] open, [x] fixed. Update this file as items are fixed or cleared.
Verified = I read the cited lines. Unverified = agent report only.

## Fix status (tsc clean, nothing committed, nothing tested live)

Fixed: all top tier items except the separate starting-screen peer id (helper code can still take over the starting screen; "New code" now warns). All next tier items except the 500 ms vote re-render (needed for the countdown). Cleanup: dead `findNames`, brick comments, `start` script, README hosting section, CSS and UI items except shrink-to-fit for long names (JS-owned, ellipsis added), Actions pinned to SHAs.
Still open: starting-screen secret peer id, FourPlayerOverlay memo, /mockups and Tailwind removal, dead classic-theme PNGs (still referenced), Vercel alias removal (yours to do), CSP meta.

## Top tier: wrong output or breakage on a live stream (about 25 min)

- [ ] lib/racetime.ts:145 (verified). `locateRunner` skips names of 4 or fewer characters, so racetime import can swap P1 and P2 versus the room title.
- [ ] app/overlay.css:1522 vs 1524 (verified). Armed "Click again to reset" button turns cyan on hover (specificity 0,4,0 beats 0,3,0). Fix: add a `:hover:not(:disabled)` danger rule.
- [ ] app/page.tsx:1210, components/remote-tracker-tools.tsx:37 (unverified). "New code" silently breaks the OBS starting-screen link, which the UI says never changes.
- [ ] lib/use-starting-link.ts:34, lib/tracker-link.ts:309 (unverified). Starting screen trusts any peer holding the helper code, so a former helper can put text on stream during an overlay reload.
- [ ] lib/tracker-link.ts:236-241 (verified no watchdog). `peer.reconnect()` can hang after a network blip while the tools window still says "Sharing".

## Next tier: wrong results in less common cases (about 30 min)

- [ ] components/chat-help.tsx:13 (verified). `PollLine` starts with a stale `now`, so a new vote shows an old countdown for up to 500 ms.
- [ ] components/youtube-audio.tsx:137-147 (verified). `playerRef` is set only in `onReady`, so a player replaced before ready is never destroyed.
- [ ] lib/use-chat-commands.ts:162 (unverified). `nextId` resets when the join effect re-runs, giving duplicate React keys in the chat log.
- [ ] components/tools-window.tsx:39 (unverified). `ready` is never reset when `win` changes, so panels mount twice after a fast close and reopen.
- [ ] app/page.tsx:1380 (unverified). Non-numeric `startedAt` shows "NaN:NaN:NaN". Use `Number.isFinite`.
- [ ] lib/tracker-link.ts:190-222 (unverified). No cap on connection attempts, rate tokens spent before validation, starting screen counted as a helper.
- [ ] app/track/page.tsx:91-106 (unverified). `join()` keeps the old snapshot after switching codes.
- [ ] lib/vod.ts:290-321 (unverified). Twitch clip links load the live channel, YouTube id regex too loose, `restoreVodConfig` accepts any `videoId`.
- [ ] .github/workflows/pages.yml:15 (verified). `cancel-in-progress: true` can kill a deploy partway. Set to false.
- [ ] Hosting (verified): production is GitHub Pages since 6c2acf4, `old/main` is 18 commits behind. The Vercel project still aliases z2rrestream.app and DNS is at Vercel. Remove the alias, add a README line. After each deploy OBS may need "Refresh cache of current page".

## Cleanup: performance, dead code, styling (about 40 min)

- [ ] lib/use-chat-commands.ts:139: vote poll re-renders all of `Home` every 500 ms.
- [ ] app/page.tsx: no `memo` on `FourPlayerOverlay`. Profile first.
- [ ] /mockups route and Tailwind only used there. Dead classic theme PNG and brick-tile.png.
- [ ] package.json `start` script does not work with static export. README lacks env var names.
- [ ] Dead code: `findNames` in lib/racetime.ts, exports `BRICK_COLS` and `BRICK_ROWS`. lib/quad.ts comments still say bricks (project rule: use pixels).
- [ ] CSS and UI: mute buttons 8px (overlay.css:1205), booth buttons hidden until hover (:1190), no focus ring on `.zelda-input` (:85), Reset layout has no confirm (booth-layout.tsx:338), booth hides the Spotify tip (:1197), long names clip (four-player-overlay.css:349), small booth titles and low-contrast borders (:1167), drag cue is color only (:1163).
- [ ] Pin Actions to commit SHAs, security headers not possible on Pages (CSP meta only).

Accepted, not an issue: TURN credentials in NEXT_PUBLIC_* vars.
