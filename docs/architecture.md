# Architecture — Read the Signals

One-launch product, four milestones. This document records how Milestone 1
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
  (+10m…+24h, 11 polls; creator-connected channels poll denser early —
  see Milestone 4); quota accounting with soft-cap thinning and
  hard-stop surfacing (~21 units/channel-day modeled; ~300 channels fit
  default quota). Cron Trigger every minute in `wrangler.toml` so early
  polls fire within ~a minute of due; quota is spent only on due work.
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

## Milestone 4 (built, local-only): creator auto-hold

- A creator connects their OWN channel via OAuth 2.0 authorization-code
  flow (`src/creator.js`), scope `youtube.force-ssl` only, ownership
  verified with `channels.list?mine=true`. Refresh tokens are stored
  AES-GCM-encrypted (env-held 32-byte key, per-connection IV + key
  version, AAD bound to user+channel); access tokens are never stored.
  Disconnect revokes at Google and deletes the ciphertext. Mock OAuth +
  mock moderation locally; real client code-complete behind config,
  untested live (no Google credentials or real channel yet).
- Auto-hold engine mounts on the Milestone 2 scorer: Strong-tier clusters
  on the connected channel batch `comments.setModerationStatus`
  `heldForReview` (50 units/call, ≤50 IDs, shared quota guard), including
  related promotional comments shown in the evidence. Likely is
  alert-only unless the creator opts in. Hard channel-id match; wrong
  channel is a refused, audit-logged no-op. NEVER auto-reject, NEVER
  `banAuthor` automatically; publish/reject/ban are explicit queue
  decisions. Idempotent per comment; failed holds retry at most hourly.
- Denser early polling (2026-12-17): clusters land in the first
  minutes, so connected channels with auto-hold enabled poll at
  +2/+5/+10/+20/+40m, then the shared taper (+70m…+24h) — 13 polls vs
  the watchlist 11, ~24 vs ~21 units/channel-day modeled (early polls
  usually see one short page, so the model is conservative). Scoring +
  auto-hold evaluation run after every poll; small-sample gating is
  unchanged (≥3 distinct accounts, entity/template, hard tell for
  Strong — 2 promo comments at +2m hold nothing, a third by +5m holds
  all). Paused/error/disconnected connections fall back to the
  watchlist schedule. Under soft-cap quota pressure, creator early
  polls (due ≤+40m) and creator upload checks are never thinned; late
  polls thin first. Schedule is chosen fresh each poll (time-based
  progression), so connecting/pausing mid-window is monotonic.
- Failure posture: token refresh failure pauses auto-hold and alerts the
  creator (dashboard banner + audit + email when Resend is configured);
  quota/API failure falls back to alert-only with the failure surfaced.
  Per-creator pause kill switch. Every hold/publish/reject/pause/connect/
  failure is in a creator-visible audit log (actor system/creator, cluster
  id, no comment text). Held evidence degrades at 30 days like alerts.
- Blocked-words generator: entity variants (spacing/dots/leetspeak-lite/
  domain forms, lure phrases) as a copy-paste block for YouTube Studio.
  No blocked-words API exists; the UI says so.
- Creator tier gating reads `users.plan` (`creator`; legacy `paid` also
  accepted). Draft pricing $29/mo on the landing page, parents/viewers
  free; Stripe is launch-time, dev plan toggle is local-only.
- **Gate unchanged:** detection still needs YouTube derived-metrics
  permission for public launch. Moderation itself is standard
  owner-consented API use on the creator's own channel.

## Invariants across all milestones

- No verdicts, percentages, or origin/nationality determinations.
- No database of checked accounts; no public flagged list (v3-warning-list
  concept remains behind its nine safeguards, earliest after launch).
- No auto-reporting, ever. Manual-report assist only. The sole automated
  action is a creator holding comments on their own channel for review.
- Evidence shown with innocent explanations; band always paired with
  evidence completeness; banned-claim validation on generated text.
- One launch: nothing public until all milestones + validation + legal
  review gates pass and Chris says go.
