# Read the Signals

Plain-English social account signal checker. Upload a profile screenshot; get a
report explaining what looks normal, what looks unusual (with innocent
explanations), and what can't be known from a screenshot.

**No verdicts. No percentages. No origin/nationality claims. No database of
checked accounts. No auto-reporting. No public flagged list.**

One-launch product, built in milestones:

| Milestone | Scope | Status |
|---|---|---|
| 1 | Production web app foundation + screenshot checker (this code) | Built, local-only |
| 2 | YouTube watchlist flagger (automatic comment-cluster alerts, parent/kids-gaming angle) | Built, local-only (mock YouTube; no API key yet) |
| 3 | Desktop browser extension (inline badges, local-only scoring) | Built, local-only (not published) |
| 4 | Creator auto-hold (own-channel OAuth, Strong clusters held for review, queue, blocked words, audit log) | Built, local-only (mock OAuth/moderation; no Google credentials yet) |

Nothing is deployed and nothing has been purchased. Launch happens once,
with all milestones in, after validation and legal review gates pass.

## Run locally

Requires Node 20+. No dependencies to install for local dev.

```bash
npm run dev        # http://localhost:8787
npm test           # engine + API + extension tests (stub extraction, no keys)
npm run validate   # rubric validation fixtures vs the false-positive bar
npm run verify:extension  # real unpacked extension in headless Chromium
                          # vs fixture comment pages (badges, panel, popup,
                          # zero scoring network requests, screenshots)
```

**Extension (Milestone 3):** to try it in your own Chrome —
`chrome://extensions` → turn on **Developer mode** → **Load unpacked** →
select the `extension/` folder → open a YouTube video and scroll to the
comments. Scoring is local-only: no comment data leaves your device, no
network calls for scoring. See `extension/README.md`. Nothing is published;
the Chrome Web Store $5 registration + review is a launch-time step.

The dev server enables **stub extraction** so the full flow works with no API
key. Try the two real regression cases:

- http://localhost:8787/check?stub=shrabyabarber
- http://localhost:8787/check?stub=dxisymolinx
- Watchlist: http://localhost:8787/account/login — dev sign-in link is shown
  on the page; add `@TomBilyeu` to see the Strong promotion-pattern alert
  from the real 2026-12-17 cluster fixture, or `@BlockQuestFamily` for the
  gaming free-currency lure fixture. Mock YouTube data only.
- Creator: http://localhost:8787/creator — enable the dev Creator plan
  (no payment integration yet), connect the mock Tom Bilyeu channel, and
  the Strong cluster's 4 comments (incl. the Quanturium related promotion)
  land in the review queue. Mock OAuth/moderation only; clean, revoked-token,
  and moderation-failure fixture channels are on the mock consent page.

Upload any PNG/JPG/WebP; the stub returns the scenario's extracted fields.
The UI labels demo mode when stub extraction is used. Production refuses the
stub unless `ALLOW_STUB_EXTRACTION=1` is set — never set it in production.

To use a real vision provider locally, copy `.env.example` to `.env`, fill in
`VISION_PROVIDER` / `VISION_MODEL` / `VISION_API_KEY`, and export those vars
before `npm run dev` (the dev server reads `process.env`).

## Project layout

```
src/
  index.js        Cloudflare Workers entry (bundled by wrangler)
  worker.js       Routes: /, /check, /how-it-works, /terms, /privacy,
                  /health, POST /api/check; /account/*, /dashboard,
                  /alerts/:id, /api/watchlist, /webhooks/youtube.
  engine.js       Deterministic 14-signal rubric + report + banned-claim
                  validation. The model never scores.
  extraction.js   Vision extraction: provider-configurable (gemini /
                  anthropic / openai-compatible / stub), model-swappable.
  limits.js       Rate limits + spend caps + kill switch + Turnstile verify.
  uploads.js      Magic-byte validation, size caps, EXIF/metadata stripping.
  pages.js        Server-rendered pages (landing, checker, how-it-works).
  legal.js        Terms/privacy text generated from docs/*-draft.md.
  cluster.js      Deterministic C1–C12 cluster rubric + alert report.
  youtube.js      YouTube Data API client: mock fixtures / real API.
  mock-data.js    Fixture channels/videos/comments (Tom Bilyeu regression).
  watchlist.js    Scheduler, quota guardrails, retention purge, push webhook.
  auth.js         Email magic-link sign-in (hashed single-use tokens).
  store.js        Repository: in-memory (dev/tests) / D1 (production).
  dashboard.js    Account + watchlist + alert + creator pages.
  creator.js      Creator auto-hold: OAuth connect (mock/real), AES-GCM
                  refresh-token storage, hold engine, review decisions,
                  blocked-words generator, audit log.
  schema.sql      D1 data model (apply at deploy; mirrors store.js).
  dev-server.js   Local Node dev server running the same Worker handler.
public/           app.js, styles.css (Workers Assets in production)
extension/        Manifest V3 desktop extension: content.js (DOM reader,
                  badges, evidence panel), popup, icons; lib/rubric.js is
                  GENERATED from src/engine.js + src/cluster.js by
                  scripts/build-extension.js — one rubric, never forked.
scripts/          build-extension.js (rubric bundle), verify-extension.js
                  (headless-Chromium end-to-end extension verification)
test/             engine/api/cluster/watchlist/extension tests,
                  validation-runner.js, fixtures.js, extension-fixtures/
docs/             architecture.md, terms-draft.md, privacy-draft.md
wrangler.toml     Cloudflare config (assets, KV, vars; secrets via wrangler)
```

## How a check works

1. Upload validation (magic bytes, ≤6 MB/file, ≤3 files), metadata stripped.
2. Rate limits + spend caps checked **before** any paid vision call.
3. Vision extraction transcribes visible fields only. Explicit zero content
   ("This channel doesn't have any content") extracts as `0`, never missing.
4. Deterministic rubric scores 14 signals; promotional comments score as
   warning, not coherence; viewpoint is never scored.
5. Seven-section report, band always paired with evidence completeness,
   banned-claim validation with templated fallback.
6. Screenshots exist only in request memory. Nothing is stored.

## Config needed at deploy time (Chris provides)

Nothing here is purchased or created yet. At deploy:

1. **Cloudflare account** (Chris's) + domain `readthesignals.com`
   (~$11.17/yr at Cloudflare Registrar, confirm at checkout).
2. **Workers Paid** plan, $5/month, with a Workers spending limit set.
3. **KV namespace** for rate-limit counters:
   `npx wrangler kv namespace create RATE_LIMIT_KV`, paste the id into
   `wrangler.toml` (commented block provided).
4. **Vision API key**: pick provider/model after extraction validation
   (candidates: Gemini 2.5 Flash-Lite, Claude Haiku 5.5, GPT-6 Luna — all
   ~$0.10/$0.40–0.50 per 1M tokens; budget 1¢/check). Set as a secret:
   `npx wrangler secret put VISION_API_KEY`. Prepaid credits with
   auto-recharge **off** and a **$50/month hard provider cap**.
5. **Turnstile keys**: create a widget in the Cloudflare dashboard;
   `TURNSTILE_SITE_KEY` goes in `wrangler.toml` vars,
   `npx wrangler secret put TURNSTILE_SECRET_KEY` for the secret.
6. **Legal review** of terms/privacy/report language before public launch
   (both pages currently render with a draft banner).
7. **Milestone 4 deploy config**: Google OAuth web client in Chris's Google
   Cloud project (authorized redirect
   `https://readthesignals.com/creator/oauth/callback`, scope
   `youtube.force-ssl` only; `GOOGLE_OAUTH_CLIENT_ID` var +
   `wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET`); token encryption key
   (`openssl rand -base64 32`, `wrangler secret put
   CREATOR_TOKEN_ENCRYPTION_KEY` — losing it means creators reconnect,
   rotating it means re-encrypt or reconnect; never reuse the published
   dev-server key); Stripe for Creator-plan billing ($29/mo draft pricing;
   until then `users.plan` is set manually — parents/viewers stay free).
   Real OAuth/moderation is code-complete but untested until a Google
   project + a real channel exist. Detection still gates on the
   derived-metrics permission above; moderation acts only on the
   creator's own channel with their consent.
8. **Milestone 2 deploy config**: D1 database
   (`npx wrangler d1 create read-the-signals`, apply `src/schema.sql`,
   paste id into `wrangler.toml`); Google Cloud project with YouTube Data
   API v3 enabled + restricted API key (`wrangler secret put
   YOUTUBE_API_KEY`); **YouTube compliance audit / derived-metrics
   permission** (gates public watchlist launch — application package
   prepped); `APP_BASE_URL` var; `HUB_SECRET` secret + `ENABLE_PUSH=1`
   for PubSubHubbub; Resend account + verified sending domain
   (`RESEND_API_KEY` secret, `EMAIL_FROM` var) for magic-link email.
   Cron trigger is already in `wrangler.toml`.

Deploy (only when Chris says go): `npm install` (for wrangler), then
`npm run deploy`.

## Verification anchors

- dxisymolinx (real, 2026-12-16): **Few warning signs · Medium evidence**,
  mean −0.57. If a rubric change breaks this, the change is wrong.
- ShrabyaBarber (real promoter, 2026-12-17): **Several warning signs ·
  Medium evidence** after the S11/S5 fixes (prototype missed at Few/Low).
- Validation fixtures (synthetic modeled shapes): held-out known-real
  Several rate 0.8% (bar <5%), worst subgroup 8.3% (bar ≤10%), zero
  banned-claim escapes. See `npm run validate`.
- Tom Bilyeu comment cluster (real, 2026-12-17): **Strong promotion
  pattern** — burst timing, repeated Vexorum promotion, `&quot;` markup
  leak, off-topic. Gaming free-currency lure fixture also Strong; clean
  fixtures (fan copypasta, creator giveaway, non-English handles, small
  channel, on-topic crypto discussion, single/pair promos) produce no
  Strong/Likely alerts. Fixture behavior only — not a real-world rate.
- Creator auto-hold (mock): connected Tom Bilyeu fixture holds exactly the
  4 cluster/related-promotion comments in one batched
  `heldForReview` call, never auto-rejects/bans; clean channel holds
  nothing; Likely is alert-only until opt-in; revoked token pauses with a
  creator-visible notice. Fixture behavior only — real OAuth/moderation
  untested without Google credentials and a real channel.
- Creator early polling: connected auto-hold channels poll
  +2/+5/+10/+20/+40m then taper (13 polls, ~24 units/channel-day modeled
  vs ~21 watchlist); 2 promo comments at +2m hold nothing (3-account
  gate), a third by +5m holds all three. Creator early polls are exempt
  from soft-cap thinning.
- Extension DOM-only scoring (no channel stats/history): Tom Bilyeu and
  gaming-lure fixtures still badge **Strong**; clean-community fixture
  badges nothing; scoring makes zero network requests
  (`npm run verify:extension`).
