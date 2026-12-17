# Read the Signals — desktop browser extension (Milestone 3)

Inline badges for coordinated promotion patterns in YouTube comments.
**Local-only scoring:** comments are read from the page you're already
viewing and scored in your browser by the exact same deterministic C1–C12
rubric as the watchlist (`lib/rubric.js` is generated from `../src/engine.js`
+ `../src/cluster.js` — never edit it by hand; run `npm run build:extension`
from the repo root after rubric changes). **No comment data leaves your
device. The extension makes no network calls for scoring** — no fetch, no
XHR, no beacons, no profile lookups. That is the privacy differentiator, and
it is also why this surface needs no platform API permission: if YouTube
denies the watchlist's derived-metrics application, the extension still
stands on its own.

- **Strong promotion pattern** → red badge. **Likely promotion cluster** →
  orange badge. **Watch** → no badge (pattern forming is not shown inline).
- Click a badge for the evidence panel: the comments, signals that fired
  with innocent explanations, signals that didn't fire (channel-age/content
  and cross-video signals are labeled *not visible from this page* — the
  extension never fetches profiles to fill them in), what's unknowable, and
  manual-report guidance. Pattern reads only: no bot verdicts, no
  percentages, no origin claims, no auto-reporting, no public list.
- Gaming lure pattern packs are active (free Robux/V-Bucks/Minecoins,
  DM-me migration, giveaway-by-DM, account selling, profile-link lures).
- Permissions are minimal: `storage` (the on/off toggle) and host access to
  `https://www.youtube.com/*` only. No background worker, no remote code.
- It reads rendered comments and re-scores as you scroll. It never
  auto-scrolls, auto-expands, posts, likes, or reports. If YouTube changes
  its page layout, it fails silent (no badges) rather than guessing.

## Try it yourself (load unpacked)

Nothing is published yet — the Chrome Web Store listing (one-time $5
developer registration + review) is a launch-time step. Until then:

1. Clone/open this repo on your machine (VS Code is fine).
2. In Chrome, go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select this `extension/` folder.
5. Open any YouTube video and scroll to the comments. Promotion clusters
   badge inline; click a badge for evidence. The toolbar icon opens the
   popup with the on/off toggle.

Edge works the same way (`edge://extensions`). Desktop browsers only — no
mobile app, TV, or console coverage; that limit is stated in the popup too.

## Verify

From the repo root:

```bash
npm test               # includes extension invariants (bundle freshness,
                       # permissions, no-network-code, DOM-only tiers)
npm run verify:extension   # real unpacked extension in headless Chromium
                           # vs fixture comment pages served as
                           # www.youtube.com/watch; asserts badges, panel,
                           # popup toggle, zero scoring network requests;
                           # saves preview screenshots
```

Fixtures live in `../test/extension-fixtures/` (Tom Bilyeu cluster —
transcribed real case; gaming lure; clean community). They mimic YouTube's
comment DOM; the real DOM drifts over time, so parser maintenance is a
permanent cost and a broken parser must fail silent.
