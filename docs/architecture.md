# Architecture — Read the Signals

One-launch product, three milestones. This document records how Milestone 1
is built and how Milestones 2–3 mount onto it. Specs live in the research
folder (`v1-spec.md`, `v2-youtube-watchlist-spec.md`, `launch-plan.md`,
`validation-report.md`); this file is the build-side summary.

## Milestone 1 (built, local-only)

- **Runtime:** Cloudflare Workers + Workers Assets (`public/`), per launch
  plan. The handler (`src/worker.js`) is plain web-standard JS, so the same
  code runs under Node for local dev/tests (`src/dev-server.js`).
- **Stateless checker:** `POST /api/check` — upload validation → rate limits
  → vision extraction (in memory) → deterministic rubric → validated report.
  No database, no stored screenshots, no stored usernames. Rate-limit
  counters in KV (in-memory locally).
- **Extraction is provider-configurable and model-swappable**
  (`src/extraction.js`): gemini / anthropic / openai-compatible / stub.
  Model churn is real (launch plan §3); nothing else in the system knows
  which model transcribed the screenshot.
- **Rubric is deterministic code** (`src/engine.js`), ported from the
  validated prototype engine with two 2026-12-17 fixes:
  S11 promotional comments score as warning (not coherence), and explicit
  zero post/video counts extract and score as 0 (not unknowable).
- **Cost controls are launch-blocking, not polish** (`src/limits.js`):
  per-user 3/day, per-IP 10/day, burst 5/min, global 1,000/day,
  $40/month app budget counter under a $50 provider hard cap, kill switch,
  Turnstile verification when keys are configured. Worst case ≈ $56/month.

## Milestone 2 (built, local-only): YouTube watchlist flagger

- Accounts (email magic-link, hashed single-use tokens, 18+ account
  holder) + watchlists. Repository pattern (`src/store.js`): in-memory
  locally/tests, D1 in production (`src/schema.sql` mirrors the table
  metadata). D1 adapter is code-complete but untested against live D1.
- YouTube client (`src/youtube.js`): mock fixtures locally; real Data API
  v3 client code-complete behind `YOUTUBE_API_KEY`, untested live (no key
  exists yet). `search.list` avoided by design.
- Shared polling: PubSubHubbub push (config-gated `ENABLE_PUSH=1`) +
  6-hour uploads-playlist fallback; front-loaded comment polls
  (+10m…+24h, 11 polls); quota accounting with soft-cap thinning and
  hard-stop surfacing (~21 units/channel-day modeled; ~300 channels fit
  default quota). Cron Trigger every 5 minutes in `wrangler.toml`.
- Cluster rubric C1–C12 deterministic (`src/cluster.js`), gating rules
  (entity/template required, ≥3 accounts, Strong needs a hard tell,
  creator-context suppression), gaming lure pattern packs, private
  dashboard alerts with evidence + innocent explanations, dismiss/
  feedback with per-user suppression, manual-report deep links only.
- Retention jobs in code: raw comments 14 days, alert evidence degraded
  at 30 days, commenter stats 7 days, expired tokens/sessions purged.
- **Gate:** YouTube derived-metrics permission via compliance audit.
  File early, in parallel; if declined, v2 does not launch on the API and
  there is no scraping workaround.
- Parent/kids-gaming is a first-class use case: parent is the account
  holder, alerts go to the parent, no children's data collected.

## Milestone 3 (built, local-only): desktop extension

- Manifest V3 in `extension/`, inline badges on YouTube watch pages:
  Strong = red, Likely = orange, Watch = no badge. Click → shadow-DOM
  evidence panel (signals fired with innocent explanations, not-fired
  signals with C6/C7/C10 labeled not-visible, unknowable, manual-report
  guidance, "not from YouTube" disclosure).
- Local-only scoring from rendered DOM: `extension/lib/rubric.js` is
  generated from `src/engine.js` + `src/cluster.js` by
  `scripts/build-extension.js` (one rubric, no fork; freshness pinned by
  test). No server calls, no viewed-username transmission, zero marginal
  cost. Permissions: `storage` + `https://www.youtube.com/*` only; no
  background worker, no remote code.
- Verified by `npm run verify:extension`: real unpacked extension in
  headless Chromium against fixture comment pages served as
  www.youtube.com/watch (Tom Bilyeu + gaming lure badge Strong, clean
  community badges nothing, popup toggle works, zero scoring network
  requests). Chrome Web Store $5 one-time fee + review at launch.
- Desktop only; no mobile/TV/console coverage. Fail-silent on parser
  breaks; relative timestamps and visible-comments-only scoring are the
  honest accuracy limits vs. the API watchlist.

## Invariants across all milestones

- No verdicts, percentages, or origin/nationality determinations.
- No database of checked accounts; no public flagged list (v3-warning-list
  concept remains behind its nine safeguards, earliest after launch).
- No auto-reporting, ever. Manual-report assist only.
- Evidence shown with innocent explanations; band always paired with
  evidence completeness; banned-claim validation on generated text.
- One launch: nothing public until all milestones + validation + legal
  review gates pass and Chris says go.
