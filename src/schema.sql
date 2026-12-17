-- Read the Signals data model (Cloudflare D1 / SQLite).
-- Milestone 1 uses NO database at all: the screenshot checker is stateless,
-- screenshots are processed in memory, and rate-limit counters live in KV.
-- This schema is the designed model for Milestone 2 (accounts + YouTube
-- watchlist) so the foundation anticipates it. It is not applied yet.
--
-- PRIVACY INVARIANT: there is deliberately no checked_accounts table, no
-- stored checked usernames, and no screenshot/report storage for the
-- screenshot checker. Watchlist alerts are private to the watching user;
-- there is no public flagged list (v3 earliest, behind safeguards).

-- Account holder (18+; parent-facing for kids/gaming use case, v2 spec §11).
CREATE TABLE users (
  id            TEXT PRIMARY KEY,           -- uuid
  email         TEXT NOT NULL UNIQUE,
  created_at    TEXT NOT NULL,              -- ISO 8601
  plan          TEXT NOT NULL DEFAULT 'free' -- free | paid (billing later)
);

CREATE TABLE sessions (
  id            TEXT PRIMARY KEY,           -- opaque token hash
  user_id       TEXT NOT NULL REFERENCES users(id),
  created_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL
);

-- A channel the user wants watched. Shared polling: many users can watch
-- the same channel; it is polled once (v2 spec §2.4).
CREATE TABLE watched_channels (
  channel_id    TEXT PRIMARY KEY,           -- YouTube channel ID
  title         TEXT,
  uploads_playlist_id TEXT,
  last_polled_at TEXT,
  next_poll_at  TEXT,
  created_at    TEXT NOT NULL
);

CREATE TABLE watchlist_entries (
  user_id       TEXT NOT NULL REFERENCES users(id),
  channel_id    TEXT NOT NULL REFERENCES watched_channels(channel_id),
  label         TEXT,                       -- user's own label, e.g. "kid's gaming channel"
  created_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, channel_id)
);

-- Videos under active comment polling (front-loaded cadence, v2 spec §2.2).
CREATE TABLE polled_videos (
  video_id      TEXT PRIMARY KEY,
  channel_id    TEXT NOT NULL REFERENCES watched_channels(channel_id),
  published_at  TEXT,
  poll_stage    INTEGER NOT NULL DEFAULT 0, -- index into cadence schedule
  next_poll_at  TEXT,
  done_at       TEXT
);

-- Private cluster alerts. Evidence is shown to the watching user only.
-- Retention: raw comment evidence purged on the v2 retention schedule
-- (14-day target, 30-day hard ceiling per YouTube policy, v2 spec §6).
CREATE TABLE alerts (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  channel_id    TEXT NOT NULL,
  video_id      TEXT NOT NULL,
  tier          TEXT NOT NULL,              -- watch | likely | strong
  evidence_json TEXT NOT NULL,              -- signals + attributed quotes
  created_at    TEXT NOT NULL,
  dismissed_at  TEXT,
  purge_after   TEXT NOT NULL
);

-- User dismissals feed false-positive tuning (v2 spec §5). No commenter
-- identity is retained beyond the alert retention window.
CREATE TABLE alert_feedback (
  alert_id      TEXT NOT NULL REFERENCES alerts(id),
  user_id       TEXT NOT NULL REFERENCES users(id),
  verdict       TEXT NOT NULL,              -- useful | false_positive | unsure
  created_at    TEXT NOT NULL,
  PRIMARY KEY (alert_id, user_id)
);

-- Aggregate, anonymized operational stats only (band distributions, check
-- counts). Must never be reconstructable to an account or person.
CREATE TABLE daily_stats (
  day           TEXT PRIMARY KEY,           -- YYYY-MM-DD
  checks        INTEGER NOT NULL DEFAULT 0,
  band_few      INTEGER NOT NULL DEFAULT 0,
  band_mixed    INTEGER NOT NULL DEFAULT 0,
  band_several  INTEGER NOT NULL DEFAULT 0
);
