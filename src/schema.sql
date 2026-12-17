-- Read the Signals data model (Cloudflare D1 / SQLite) — Milestone 2.
-- Apply at deploy:  npx wrangler d1 execute read-the-signals --file=src/schema.sql
-- Column set mirrors src/store.js TABLES exactly; keep them in sync.
--
-- PRIVACY INVARIANTS:
-- * No checked_accounts table, no stored checked usernames, no screenshot
--   or screenshot-report storage (Milestone 1 checker is stateless).
-- * Watchlist comment data is operational and retention-bound: raw comment
--   rows purged at 14 days, alert evidence degraded at 30 days (YouTube
--   Developer Policies ceiling, v2 spec §6). Purge jobs are code
--   (src/watchlist.js runRetention), not promises.
-- * Alerts are private to the watching user. No public flagged list.
-- * Account holder is an adult (18+); parent-facing for kids/gaming
--   (§11). No children's data is requested or stored.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  sensitivity TEXT NOT NULL DEFAULT 'balanced',
  adult_confirmed_at TEXT
);

CREATE TABLE IF NOT EXISTS magic_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS watched_channels (
  channel_id TEXT PRIMARY KEY,
  title TEXT,
  handle TEXT,
  uploads_playlist_id TEXT,
  subscriber_count INTEGER,
  video_count INTEGER,
  channel_created_at TEXT,
  last_upload_check_at TEXT,
  next_upload_check_at TEXT,
  push_lease_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS watchlist_entries (
  user_id TEXT NOT NULL REFERENCES users(id),
  channel_id TEXT NOT NULL REFERENCES watched_channels(channel_id),
  label TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, channel_id)
);

CREATE TABLE IF NOT EXISTS polled_videos (
  video_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES watched_channels(channel_id),
  title TEXT,
  description TEXT,
  tags_json TEXT,
  published_at TEXT,
  poll_stage INTEGER NOT NULL DEFAULT 0,
  next_poll_at TEXT,
  done_at TEXT,
  comments_disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS comments (
  comment_id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES polled_videos(video_id),
  channel_id TEXT NOT NULL,
  author_channel_id TEXT,
  author_handle TEXT,
  text TEXT,
  like_count INTEGER,
  published_at TEXT,
  captured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_video ON comments(video_id);
CREATE INDEX IF NOT EXISTS idx_comments_captured ON comments(captured_at);

CREATE TABLE IF NOT EXISTS commenter_stats (
  channel_id TEXT PRIMARY KEY,
  handle TEXT,
  channel_created_at TEXT,
  subscriber_count INTEGER,
  video_count INTEGER,
  fetched_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  channel_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  entity_key TEXT,
  tier TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  dismissed_at TEXT,
  purge_after TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alerts_user ON alerts(user_id, created_at);

CREATE TABLE IF NOT EXISTS alert_feedback (
  alert_id TEXT NOT NULL REFERENCES alerts(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  verdict TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (alert_id, user_id)
);

CREATE TABLE IF NOT EXISTS suppressions (
  user_id TEXT NOT NULL REFERENCES users(id),
  channel_id TEXT NOT NULL,
  entity_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  PRIMARY KEY (user_id, channel_id, entity_key)
);

CREATE TABLE IF NOT EXISTS quota_usage (
  day TEXT PRIMARY KEY,
  units INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS daily_stats (
  day TEXT PRIMARY KEY,
  checks INTEGER NOT NULL DEFAULT 0,
  band_few INTEGER NOT NULL DEFAULT 0,
  band_mixed INTEGER NOT NULL DEFAULT 0,
  band_several INTEGER NOT NULL DEFAULT 0
);

-- Milestone 4 — creator auto-hold. Refresh tokens are stored ONLY as
-- AES-GCM ciphertext + IV; the key is a platform secret
-- (CREATOR_TOKEN_ENCRYPTION_KEY), never in this database. Access tokens
-- are never stored. Held-comment evidence degrades at 30 days like alert
-- evidence; audit detail never contains comment text.
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS creator_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  channel_id TEXT NOT NULL,
  channel_title TEXT,
  channel_handle TEXT,
  status TEXT NOT NULL DEFAULT 'connected',
  auto_hold_enabled INTEGER NOT NULL DEFAULT 1,
  hold_likely INTEGER NOT NULL DEFAULT 0,
  refresh_token_ciphertext TEXT,
  refresh_token_iv TEXT,
  token_key_version INTEGER,
  scope TEXT,
  last_error TEXT,
  last_error_at TEXT,
  connected_at TEXT,
  disconnected_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_creator_connections_user ON creator_connections(user_id);
CREATE INDEX IF NOT EXISTS idx_creator_connections_channel ON creator_connections(channel_id);

CREATE TABLE IF NOT EXISTS held_comments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  connection_id TEXT,
  channel_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  cluster_id TEXT NOT NULL,
  entity_key TEXT,
  tier TEXT NOT NULL,
  status TEXT NOT NULL,
  evidence_json TEXT,
  held_at TEXT,
  decided_at TEXT,
  last_attempt_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  purge_after TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_held_comments_user ON held_comments(user_id, status);
CREATE INDEX IF NOT EXISTS idx_held_comments_comment ON held_comments(user_id, comment_id);

CREATE TABLE IF NOT EXISTS moderation_audit (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  connection_id TEXT,
  channel_id TEXT,
  video_id TEXT,
  comment_id TEXT,
  cluster_id TEXT,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  detail_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moderation_audit_user ON moderation_audit(user_id, created_at);
