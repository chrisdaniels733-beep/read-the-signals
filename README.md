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
| 2 | YouTube watchlist flagger (automatic comment-cluster alerts, parent/kids-gaming angle) | Specced, not built |
| 3 | Desktop browser extension (inline badges, local-only scoring) | Specced, not built |

Nothing is deployed and nothing has been purchased. Launch happens once,
with all milestones in, after validation and legal review gates pass.

## Run locally

Requires Node 20+. No dependencies to install for local dev.

```bash
npm run dev        # http://localhost:8787
npm test           # engine + API tests (stub extraction, no keys needed)
npm run validate   # rubric validation fixtures vs the false-positive bar
```

The dev server enables **stub extraction** so the full flow works with no API
key. Try the two real regression cases:

- http://localhost:8787/check?stub=shrabyabarber
- http://localhost:8787/check?stub=dxisymolinx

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
                  /health, POST /api/check. Milestone 2 mount point included.
  engine.js       Deterministic 14-signal rubric + report + banned-claim
                  validation. The model never scores.
  extraction.js   Vision extraction: provider-configurable (gemini /
                  anthropic / openai-compatible / stub), model-swappable.
  limits.js       Rate limits + spend caps + kill switch + Turnstile verify.
  uploads.js      Magic-byte validation, size caps, EXIF/metadata stripping.
  pages.js        Server-rendered pages (landing, checker, how-it-works).
  legal.js        Terms/privacy text generated from docs/*-draft.md.
  schema.sql      Designed data model for Milestone 2 (not applied yet).
  dev-server.js   Local Node dev server running the same Worker handler.
public/           app.js, styles.css (Workers Assets in production)
test/             engine.test.js, api.test.js, validation-runner.js, fixtures.js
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
