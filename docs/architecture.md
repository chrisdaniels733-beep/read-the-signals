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

## Milestone 2 (specced, not built): YouTube watchlist flagger

- Accounts + watchlists on D1 (`src/schema.sql` is the designed model;
  `/api/watchlist` and `/account` routes currently return honest 501s).
- Shared polling of watched channels via YouTube Data API v3
  (~21 quota units/channel-day; ~300 channels fit default quota).
- Cluster rubric C1–C12, private alerts with evidence, dismiss/feedback
  loop, retention/deletion jobs (14-day target, 30-day ceiling).
- **Gate:** YouTube derived-metrics permission via compliance audit.
  File early, in parallel; if declined, v2 does not launch on the API and
  there is no scraping workaround.
- Parent/kids-gaming is a first-class use case: parent is the account
  holder, alerts go to the parent, no children's data collected.

## Milestone 3 (specced, not built): desktop extension

- Manifest V3, inline badges in comment sections, YouTube first.
- Local-only scoring from rendered DOM: no server calls, no viewed-username
  transmission, zero marginal cost. Chrome Web Store $5 one-time fee.
- Desktop only; no mobile/TV/console coverage. Fail-silent on parser breaks.

## Invariants across all milestones

- No verdicts, percentages, or origin/nationality determinations.
- No database of checked accounts; no public flagged list (v3-warning-list
  concept remains behind its nine safeguards, earliest after launch).
- No auto-reporting, ever. Manual-report assist only.
- Evidence shown with innocent explanations; band always paired with
  evidence completeness; banned-claim validation on generated text.
- One launch: nothing public until all milestones + validation + legal
  review gates pass and Chris says go.
