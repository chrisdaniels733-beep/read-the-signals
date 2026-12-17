// Read the Signals — data store (Milestone 2).
//
// One repository interface, two implementations:
//   - memoryStore(): local dev + tests (no database needed).
//   - d1Store(env.DB): Cloudflare D1 in production (schema in schema.sql).
//
// Both expose generic CRUD over a whitelisted table/column set so the SQL
// builder can never be fed arbitrary identifiers. Columns ending in _json
// are stored as JSON text in D1 and as objects in memory; the store
// normalizes both directions. Booleans normalize to 0/1 in D1.
//
// PRIVACY INVARIANT: there is no checked_accounts table and no screenshot
// storage anywhere. Watchlist comment data is operational, retention-bound
// (14-day raw target, 30-day hard ceiling — v2 spec §6), and alerts are
// private to the watching user. No public flagged list exists.

const TABLES = {
  users:            { pk: 'id',         cols: ['id', 'email', 'created_at', 'plan', 'sensitivity', 'adult_confirmed_at'] },
  magic_tokens:     { pk: 'token_hash', cols: ['token_hash', 'user_id', 'email', 'created_at', 'expires_at', 'used_at'] },
  sessions:         { pk: 'id',         cols: ['id', 'user_id', 'created_at', 'expires_at'] },
  watched_channels: { pk: 'channel_id', cols: ['channel_id', 'title', 'handle', 'uploads_playlist_id', 'subscriber_count', 'video_count', 'channel_created_at', 'last_upload_check_at', 'next_upload_check_at', 'push_lease_expires_at', 'created_at', 'updated_at'] },
  watchlist_entries:{ pk: null,         cols: ['user_id', 'channel_id', 'label', 'created_at'] },
  polled_videos:    { pk: 'video_id',   cols: ['video_id', 'channel_id', 'title', 'description', 'tags_json', 'published_at', 'poll_stage', 'next_poll_at', 'done_at', 'comments_disabled', 'created_at', 'updated_at'] },
  comments:         { pk: 'comment_id', cols: ['comment_id', 'video_id', 'channel_id', 'author_channel_id', 'author_handle', 'text', 'like_count', 'published_at', 'captured_at'] },
  commenter_stats:  { pk: 'channel_id', cols: ['channel_id', 'handle', 'channel_created_at', 'subscriber_count', 'video_count', 'fetched_at', 'expires_at'] },
  alerts:           { pk: 'id',         cols: ['id', 'user_id', 'channel_id', 'video_id', 'entity_key', 'tier', 'evidence_json', 'created_at', 'updated_at', 'dismissed_at', 'purge_after'] },
  alert_feedback:   { pk: null,         cols: ['alert_id', 'user_id', 'verdict', 'reason', 'created_at'] },
  suppressions:     { pk: null,         cols: ['user_id', 'channel_id', 'entity_key', 'created_at', 'expires_at'] },
  quota_usage:      { pk: 'day',        cols: ['day', 'units', 'updated_at'] },
  daily_stats:      { pk: 'day',        cols: ['day', 'checks', 'band_few', 'band_mixed', 'band_several'] },
  // Milestone 4 — creator auto-hold. Refresh tokens only as AES-GCM
  // ciphertext + IV (key in env secret); access tokens never stored.
  oauth_states:     { pk: 'state_hash', cols: ['state_hash', 'user_id', 'created_at', 'expires_at', 'used_at'] },
  creator_connections: { pk: 'id',      cols: ['id', 'user_id', 'channel_id', 'channel_title', 'channel_handle', 'status', 'auto_hold_enabled', 'hold_likely', 'refresh_token_ciphertext', 'refresh_token_iv', 'token_key_version', 'scope', 'last_error', 'last_error_at', 'connected_at', 'disconnected_at', 'created_at', 'updated_at'] },
  held_comments:    { pk: 'id',         cols: ['id', 'user_id', 'connection_id', 'channel_id', 'video_id', 'comment_id', 'cluster_id', 'entity_key', 'tier', 'status', 'evidence_json', 'held_at', 'decided_at', 'last_attempt_at', 'last_error', 'created_at', 'updated_at', 'purge_after'] },
  moderation_audit: { pk: 'id',         cols: ['id', 'user_id', 'connection_id', 'channel_id', 'video_id', 'comment_id', 'cluster_id', 'action', 'actor', 'detail_json', 'created_at'] },
};

function assertTable(table) {
  if (!TABLES[table]) throw new Error(`unknown table: ${table}`);
  return TABLES[table];
}
function assertCols(table, row) {
  const { cols } = assertTable(table);
  for (const k of Object.keys(row)) if (!cols.includes(k)) throw new Error(`unknown column ${table}.${k}`);
}
// where: {col: value} equality, or [[col, op, value], ...] with op in =, <, <=, >, >=
function whereClauses(table, where) {
  const { cols } = assertTable(table);
  if (!where) return [];
  const entries = Array.isArray(where) ? where : Object.entries(where).map(([c, v]) => [c, '=', v]);
  for (const [c, op] of entries) {
    if (!cols.includes(c)) throw new Error(`unknown column ${table}.${c}`);
    if (!['=', '<', '<=', '>', '>='].includes(op)) throw new Error(`bad operator ${op}`);
  }
  return entries;
}
const toStored = (col, v) => {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (col.endsWith('_json') && v !== null && typeof v !== 'string') return JSON.stringify(v);
  return v;
};
const fromStored = (col, v) => {
  if (v === null || v === undefined) return null;
  if (col.endsWith('_json') && typeof v === 'string') { try { return JSON.parse(v); } catch { return null; } }
  return v;
};
const normalizeRow = (table, row) => {
  if (!row) return null;
  const out = {};
  for (const c of TABLES[table].cols) out[c] = fromStored(c, row[c]);
  return out;
};

// ---------------- in-memory implementation (dev + tests) ----------------
function memoryStore() {
  const data = {};
  for (const t of Object.keys(TABLES)) data[t] = [];
  const matches = (row, clauses) => clauses.every(([c, op, v]) => {
    const rv = row[c];
    if (op === '=') return rv === v;
    if (rv === null || rv === undefined) return false;
    if (op === '<') return rv < v;
    if (op === '<=') return rv <= v;
    if (op === '>') return rv > v;
    if (op === '>=') return rv >= v;
    return false;
  });
  return {
    kind: 'memory',
    async insert(table, row) {
      assertCols(table, row);
      const stored = {};
      for (const c of TABLES[table].cols) stored[c] = toStored(c, row[c]);
      data[table].push(stored);
      return normalizeRow(table, stored);
    },
    async upsert(table, row) {
      assertCols(table, row);
      const { pk } = TABLES[table];
      if (!pk) throw new Error(`upsert needs pk: ${table}`);
      const existing = data[table].find(r => r[pk] === row[pk]);
      if (existing) {
        for (const [k, v] of Object.entries(row)) existing[k] = toStored(k, v);
        return normalizeRow(table, existing);
      }
      return this.insert(table, row);
    },
    async get(table, pkValue) {
      const { pk } = assertTable(table);
      return normalizeRow(table, data[table].find(r => r[pk] === pkValue) || null);
    },
    async find(table, where) {
      const clauses = whereClauses(table, where);
      return data[table].filter(r => matches(r, clauses)).map(r => normalizeRow(table, r));
    },
    async first(table, where) { return (await this.find(table, where))[0] || null; },
    async update(table, pkValue, patch) {
      assertCols(table, patch);
      const { pk } = TABLES[table];
      const row = data[table].find(r => r[pk] === pkValue);
      if (!row) return null;
      for (const [k, v] of Object.entries(patch)) row[k] = toStored(k, v);
      return normalizeRow(table, row);
    },
    async updateWhere(table, where, patch) {
      assertCols(table, patch);
      const clauses = whereClauses(table, where);
      let n = 0;
      for (const row of data[table]) if (matches(row, clauses)) {
        for (const [k, v] of Object.entries(patch)) row[k] = toStored(k, v);
        n++;
      }
      return n;
    },
    async remove(table, pkValue) {
      const { pk } = TABLES[table];
      const before = data[table].length;
      data[table] = data[table].filter(r => r[pk] !== pkValue);
      return before - data[table].length;
    },
    async removeWhere(table, where) {
      const clauses = whereClauses(table, where);
      const before = data[table].length;
      data[table] = data[table].filter(r => !matches(r, clauses));
      return before - data[table].length;
    },
    async count(table, where) { return (await this.find(table, where)).length; },
    _data: data, // test introspection only
  };
}

// ---------------- D1 implementation (production) ----------------
// env.DB is a Cloudflare D1 binding. Identifiers come only from TABLES.
function d1Store(db) {
  const sqlWhere = (table, where) => {
    const clauses = whereClauses(table, where);
    if (!clauses.length) return { sql: '', params: [] };
    return {
      sql: ' WHERE ' + clauses.map(([c, op]) => `${c} ${op} ?`).join(' AND '),
      params: clauses.map(([c, , v]) => toStored(c, v)),
    };
  };
  return {
    kind: 'd1',
    async insert(table, row) {
      assertCols(table, row);
      const cols = TABLES[table].cols.filter(c => row[c] !== undefined);
      const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
      await db.prepare(sql).bind(...cols.map(c => toStored(c, row[c]))).run();
      return normalizeRow(table, row);
    },
    async upsert(table, row) {
      assertCols(table, row);
      const { pk } = TABLES[table];
      if (!pk) throw new Error(`upsert needs pk: ${table}`);
      const cols = TABLES[table].cols.filter(c => row[c] !== undefined);
      const updates = cols.filter(c => c !== pk).map(c => `${c} = excluded.${c}`).join(', ');
      const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})` +
        (updates ? ` ON CONFLICT(${pk}) DO UPDATE SET ${updates}` : ` ON CONFLICT(${pk}) DO NOTHING`);
      await db.prepare(sql).bind(...cols.map(c => toStored(c, row[c]))).run();
      return this.get(table, row[pk]);
    },
    async get(table, pkValue) {
      const { pk } = assertTable(table);
      const row = await db.prepare(`SELECT * FROM ${table} WHERE ${pk} = ?`).bind(pkValue).first();
      return normalizeRow(table, row);
    },
    async find(table, where) {
      const { sql, params } = sqlWhere(table, where);
      const { results } = await db.prepare(`SELECT * FROM ${table}${sql}`).bind(...params).all();
      return (results || []).map(r => normalizeRow(table, r));
    },
    async first(table, where) { return (await this.find(table, where))[0] || null; },
    async update(table, pkValue, patch) {
      assertCols(table, patch);
      const { pk } = TABLES[table];
      const cols = Object.keys(patch);
      if (!cols.length) return this.get(table, pkValue);
      const sql = `UPDATE ${table} SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE ${pk} = ?`;
      await db.prepare(sql).bind(...cols.map(c => toStored(c, patch[c])), pkValue).run();
      return this.get(table, pkValue);
    },
    async updateWhere(table, where, patch) {
      assertCols(table, patch);
      const cols = Object.keys(patch);
      const { sql, params } = sqlWhere(table, where);
      const res = await db.prepare(`UPDATE ${table} SET ${cols.map(c => `${c} = ?`).join(', ')}${sql}`)
        .bind(...cols.map(c => toStored(c, patch[c])), ...params).run();
      return res.meta?.changes ?? 0;
    },
    async remove(table, pkValue) {
      const { pk } = TABLES[table];
      const res = await db.prepare(`DELETE FROM ${table} WHERE ${pk} = ?`).bind(pkValue).run();
      return res.meta?.changes ?? 0;
    },
    async removeWhere(table, where) {
      const { sql, params } = sqlWhere(table, where);
      const res = await db.prepare(`DELETE FROM ${table}${sql}`).bind(...params).run();
      return res.meta?.changes ?? 0;
    },
    async count(table, where) { return (await this.find(table, where)).length; },
  };
}

module.exports = { TABLES, memoryStore, d1Store };
