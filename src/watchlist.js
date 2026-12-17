// Read the Signals — YouTube watchlist service (Milestone 2, v2 spec §2/§5/§6).
//
// Shared polling, private results: a channel watched by 50 users is polled
// once; alerts are delivered privately to each watcher. No cross-user
// aggregation, no public list, no auto-reporting — ever.
//
// Retention is code: raw comment rows purge at 14 days, alert evidence
// degrades at 30 days (YouTube Developer Policies ceiling), commenter
// stats expire at 7 days. Quota guardrails thin cadence before the daily
// budget is exhausted; exhaustion surfaces, never fails silently.

const { detectClusters, buildAlertReport } = require('./cluster');
const { createCreatorService, creatorClientFromEnv, isCreatorPlan } = require('./creator');

const POLL_OFFSETS_MIN = [10, 25, 45, 70, 100, 150, 240, 360, 540, 780, 1440]; // 11 polls, first day
// Creator-connected channels (auto-hold enabled) poll denser in the
// publish window — clusters land in the first minutes, and a Strong
// cluster must be held before the audience arrives (Chris, 2026-12-17).
// Early offsets replace 25/45; the taper from +70m is unchanged.
// 13 polls vs 11: +2 comment polls per upload, creator channels only, so
// the shared watchlist pool keeps its quota profile.
const CREATOR_POLL_OFFSETS_MIN = [2, 5, 10, 20, 40, 70, 100, 150, 240, 360, 540, 780, 1440];
const CREATOR_EARLY_WINDOW_MIN = 40; // polls due within this window are never soft-cap thinned
const UPLOAD_FALLBACK_HOURS = 6;
const RAW_RETENTION_DAYS = 14;
const EVIDENCE_RETENTION_DAYS = 30;
const STATS_TTL_DAYS = 7;
const DAY = 86400000;
const iso = t => new Date(t).toISOString();
const FREE_WATCH_LIMIT = 5;
const PAID_WATCH_LIMIT = 25;
const ALERT_CAP_PER_DAY = 10;

function config(env = {}) {
  const num = (k, d) => { const v = Number(env[k]); return Number.isFinite(v) && v > 0 ? v : d; };
  return {
    dailyQuotaBudget: num('YOUTUBE_DAILY_QUOTA_BUDGET', 10000),
    quotaSoftCap: num('YOUTUBE_QUOTA_SOFT_CAP', 8000),
    appBaseUrl: (env.APP_BASE_URL || '').replace(/\/$/, ''),
    hubSecret: env.HUB_SECRET || null,
    pushEnabled: env.ENABLE_PUSH === '1',
  };
}

// Spec §2.3 quota model, as a testable function. Creator channels use
// the denser early schedule; avgPagesPerPoll 1.3 is conservative for
// them (the +2/+5m polls usually see a single short page). Moderation
// calls (50 units, only when a cluster actually holds) are event-driven
// and not part of the steady-state channel-day.
function simulateChannelDay({ uploadsPerDay = 1, avgPagesPerPoll = 1.3, enrichmentUnits = 2, creator = false } = {}) {
  const offsets = creator ? CREATOR_POLL_OFFSETS_MIN : POLL_OFFSETS_MIN;
  const fallback = 24 / UPLOAD_FALLBACK_HOURS;
  const videoMeta = uploadsPerDay;
  const commentPolls = uploadsPerDay * offsets.length * avgPagesPerPoll;
  const total = fallback + videoMeta + commentPolls + enrichmentUnits;
  return { fallback, videoMeta, commentPolls, enrichment: enrichmentUnits, total,
    pollsPerUpload: offsets.length, creator };
}

class QuotaGuard {
  constructor(db, cfg) { this.db = db; this.cfg = cfg; }
  dayKey(now) { return iso(now).slice(0, 10); }
  async used(now) {
    const row = await this.db.get('quota_usage', this.dayKey(now));
    return row ? row.units : 0;
  }
  async record(now, units) {
    const day = this.dayKey(now);
    const current = await this.used(now);
    await this.db.upsert('quota_usage', { day, units: current + units, updated_at: iso(now) });
    return current + units;
  }
  // Soft cap: thin cadence (drop late polls + fallback) before hard stop.
  async state(now) {
    const used = await this.used(now);
    return { used, softCapped: used >= this.cfg.quotaSoftCap, exhausted: used >= this.cfg.dailyQuotaBudget };
  }
}

function createService({ db, youtube, env = {}, fetchImpl = globalThis.fetch, creatorClient = null }) {
  const cfg = config(env);
  const quota = new QuotaGuard(db, cfg);
  // Milestone 4: creator auto-hold shares this quota guard (moderation
  // calls cost 50 units) and the same polling. ensureOwnChannel is a
  // hoisted function declaration below.
  const creator = createCreatorService({
    db, env, quota, fetchImpl,
    client: creatorClient || creatorClientFromEnv(env, fetchImpl),
    ensureMonitored: (user, channel, now) => ensureOwnChannel(user, channel, now),
  });

  async function call(now, fn) {
    const state = await quota.state(now);
    if (state.exhausted) {
      const e = new Error('Daily YouTube quota budget exhausted; polling paused until reset.');
      e.code = 'QUOTA_EXHAUSTED_LOCAL';
      throw e;
    }
    try {
      const result = await fn();
      if (result && result.units) await quota.record(now, result.units);
      return result;
    } catch (e) {
      if (e.units) await quota.record(now, e.units);
      throw e;
    }
  }

  // Channels with a connected creator + auto-hold enabled get the dense
  // early schedule. Paused/error/disconnected connections fall back to
  // the watchlist schedule — no auto-hold, no reason to spend the units.
  async function creatorChannelIds() {
    const rows = await db.find('creator_connections');
    return new Set(rows
      .filter(c => c.status === 'connected' && c.auto_hold_enabled)
      .map(c => c.channel_id));
  }
  async function offsetsFor(channelId, creatorIds = null) {
    const ids = creatorIds || await creatorChannelIds();
    return ids.has(channelId) ? CREATOR_POLL_OFFSETS_MIN : POLL_OFFSETS_MIN;
  }
  // A creator poll due inside the early window: highest scheduler
  // priority, exempt from soft-cap thinning.
  function isCreatorEarly(video, creatorIds) {
    if (!creatorIds.has(video.channel_id) || !video.next_poll_at) return false;
    const dueMin = (new Date(video.next_poll_at) - new Date(video.published_at)) / 60000;
    return dueMin <= CREATOR_EARLY_WINDOW_MIN;
  }

  // ---------- watchlist management ----------
  async function addChannel(user, input, { label = null, now = new Date() } = {}) {
    const limit = isCreatorPlan(user) ? PAID_WATCH_LIMIT : FREE_WATCH_LIMIT;
    const existing = await db.find('watchlist_entries', { user_id: user.id });
    const { channel } = await call(now, () => youtube.resolveChannel(input));
    if (!channel) return { ok: false, status: 404, code: 'CHANNEL_NOT_FOUND',
      message: 'Could not find that channel. Paste the channel URL or @handle.' };
    if (!existing.some(e => e.channel_id === channel.channelId) && existing.length >= limit)
      return { ok: false, status: 403, code: 'WATCH_LIMIT',
        message: `Your plan watches up to ${limit} channels. Remove one to add another.` };

    await db.upsert('watched_channels', {
      channel_id: channel.channelId, title: channel.title, handle: channel.handle,
      uploads_playlist_id: channel.uploadsPlaylistId,
      subscriber_count: channel.subscriberCount, video_count: channel.videoCount,
      channel_created_at: channel.createdAt,
      next_upload_check_at: iso(now), created_at: iso(now), updated_at: iso(now),
    });
    if (!existing.some(e => e.channel_id === channel.channelId))
      await db.insert('watchlist_entries', { user_id: user.id, channel_id: channel.channelId, label, created_at: iso(now) });
    await subscribePush(channel.channelId, now).catch(() => null); // push is best-effort; fallback polls cover
    // Immediate first look so the dashboard is useful right away.
    await checkUploads(channel.channelId, now).catch(() => null);
    await tick(now).catch(() => null);
    // A watcher joining mid-window still gets alerts for clusters already
    // scored on active videos (alert creation is deduped per user).
    const activeVideos = await db.find('polled_videos', { channel_id: channel.channelId });
    for (const v of activeVideos) await scoreVideo(v, now).catch(() => null);
    return { ok: true, channel };
  }

  // Creator connect: monitor the creator's own channel through the same
  // shared polling (watchlist entry labeled "Your channel"), with an
  // immediate first look so an active cluster is scored — and, at Strong
  // tier, auto-held — right away.
  async function ensureOwnChannel(user, channel, now = new Date()) {
    await db.upsert('watched_channels', {
      channel_id: channel.channelId, title: channel.title, handle: channel.handle,
      uploads_playlist_id: channel.uploadsPlaylistId,
      subscriber_count: channel.subscriberCount, video_count: channel.videoCount,
      channel_created_at: channel.createdAt || null,
      next_upload_check_at: iso(now), created_at: iso(now), updated_at: iso(now),
    });
    const existing = await db.find('watchlist_entries', { user_id: user.id, channel_id: channel.channelId });
    if (!existing.length)
      await db.insert('watchlist_entries', { user_id: user.id, channel_id: channel.channelId,
        label: 'Your channel', created_at: iso(now) });
    await subscribePush(channel.channelId, now).catch(() => null);
    await checkUploads(channel.channelId, now).catch(() => null);
    await tick(now).catch(() => null);
    const activeVideos = await db.find('polled_videos', { channel_id: channel.channelId });
    for (const v of activeVideos) await scoreVideo(v, now).catch(() => null);
    return { ok: true };
  }

  async function removeChannel(user, channelId, now = new Date()) {
    await db.removeWhere('watchlist_entries', { user_id: user.id, channel_id: channelId });
    // User-tied data for that channel goes now (v2 spec §2.1/§6).
    const alerts = await db.find('alerts', { user_id: user.id, channel_id: channelId });
    for (const a of alerts) await db.remove('alerts', a.id);
    await db.removeWhere('suppressions', { user_id: user.id, channel_id: channelId });
    const remaining = await db.find('watchlist_entries', { channel_id: channelId });
    // A connected creator channel keeps polling for auto-hold even if the
    // creator removes it from their personal watchlist view.
    const creatorConnected = (await db.find('creator_connections', { channel_id: channelId }))
      .some(c => c.status !== 'disconnected');
    if (!remaining.length && !creatorConnected) {
      // Nobody watches it: stop polling, purge operational data.
      const videos = await db.find('polled_videos', { channel_id: channelId });
      for (const v of videos) await db.removeWhere('comments', { video_id: v.video_id });
      await db.removeWhere('polled_videos', { channel_id: channelId });
      await db.remove('watched_channels', channelId);
    }
    return { ok: true };
  }

  // ---------- upload detection ----------
  async function registerVideo(channelId, video, now) {
    const existing = await db.get('polled_videos', video.videoId);
    if (existing) return existing;
    const published = new Date(video.publishedAt).getTime();
    const offsets = (await offsetsFor(channelId)).map(m => published + m * 60000);
    const elapsed = offsets.filter(t => t <= now.getTime()).length;
    const firstDue = offsets.find(t => t > now.getTime());
    const row = {
      video_id: video.videoId, channel_id: channelId, title: video.title || null,
      description: video.description || null, tags_json: video.tags || [],
      published_at: video.publishedAt,
      // Already inside the window (e.g. channel just added): catch-up poll
      // immediately, then resume the front-loaded cadence.
      poll_stage: Math.max(0, elapsed - 1),
      next_poll_at: elapsed ? iso(now) : (firstDue ? iso(firstDue) : iso(now)),
      done_at: null, comments_disabled: 0, created_at: iso(now), updated_at: iso(now),
    };
    await db.insert('polled_videos', row);
    return row;
  }

  async function checkUploads(channelId, now) {
    const channel = await db.get('watched_channels', channelId);
    if (!channel || !channel.uploads_playlist_id) return { registered: 0 };
    const { items } = await call(now, () => youtube.listUploads(channel.uploads_playlist_id));
    let registered = 0;
    const fresh = items.filter(i => now - new Date(i.publishedAt) < 2 * DAY);
    if (fresh.length) {
      const { videos } = await call(now, () => youtube.getVideos(fresh.map(i => i.videoId)));
      for (const v of videos) { await registerVideo(channelId, v, now); registered++; }
    }
    await db.update('watched_channels', channelId, {
      last_upload_check_at: iso(now),
      next_upload_check_at: iso(now.getTime() + UPLOAD_FALLBACK_HOURS * 3600000),
      updated_at: iso(now),
    });
    return { registered };
  }

  // PubSubHubbub subscription (free push; fallback polls cover misses).
  async function subscribePush(channelId, now = new Date()) {
    if (!cfg.pushEnabled || !cfg.appBaseUrl || !cfg.hubSecret) return { subscribed: false, reason: 'not configured' };
    const body = new URLSearchParams({
      'hub.callback': `${cfg.appBaseUrl}/webhooks/youtube`,
      'hub.topic': `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${channelId}`,
      'hub.mode': 'subscribe', 'hub.verify': 'async', 'hub.secret': cfg.hubSecret,
    });
    const res = await fetchImpl('https://pubsubhubbub.appspot.com/subscribe',
      { method: 'POST', body, signal: AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined });
    return { subscribed: res.ok || res.status === 202 };
  }

  // Webhook: GET = hub verification challenge; POST = Atom notification.
  async function handlePush(request, now = new Date()) {
    const url = new URL(request.url);
    if (request.method === 'GET') {
      const topic = url.searchParams.get('hub.topic') || '';
      const channelId = (topic.match(/channel_id=([\w-]+)/) || [])[1];
      const challenge = url.searchParams.get('hub.challenge');
      if (!channelId || !challenge) return new Response('bad request', { status: 400 });
      const watched = await db.get('watched_channels', channelId);
      if (!watched) return new Response('unknown channel', { status: 404 });
      const lease = Number(url.searchParams.get('hub.lease_seconds') || 864000);
      await db.update('watched_channels', channelId, {
        push_lease_expires_at: iso(now.getTime() + lease * 1000), updated_at: iso(now) });
      return new Response(challenge, { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    const text = await request.text();
    if (cfg.hubSecret) {
      const sig = request.headers.get('x-hub-signature') || '';
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(cfg.hubSecret),
        { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
      const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
      const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
      if (sig !== `sha1=${hex}`) return new Response('bad signature', { status: 403 });
    }
    const videoId = (text.match(/<yt:videoId>([\w-]+)<\/yt:videoId>/) || [])[1];
    const channelId = (text.match(/<yt:channelId>([\w-]+)<\/yt:channelId>/) || [])[1];
    if (videoId && channelId && await db.get('watched_channels', channelId)) {
      const { videos } = await call(now, () => youtube.getVideos([videoId])).catch(() => ({ videos: [] }));
      if (videos[0]) await registerVideo(channelId, videos[0], now);
    }
    return new Response('ok', { status: 200 });
  }

  // ---------- comment polling + cluster scoring ----------
  async function pollVideo(video, now, creatorIds = null) {
    const ids = creatorIds || await creatorChannelIds();
    const state = await quota.state(now);
    // Soft-cap thinning order: creator early polls (due ≤+40m) are never
    // thinned; late polls (stage ≥7) thin first, watchlist and creator
    // alike. Creator early detection is the paid promise — it goes last.
    if (state.softCapped && video.poll_stage >= 7 && !isCreatorEarly(video, ids))
      return { skipped: 'soft-cap thinning' };
    let pageToken = null, pages = 0, newComments = 0;
    try {
      do {
        const { comments, nextPageToken } = await call(now, () =>
          youtube.listComments(video.video_id, { pageToken, now }));
        pages++;
        for (const c of comments) {
          if (await db.get('comments', c.id)) continue;
          await db.insert('comments', {
            comment_id: c.id, video_id: video.video_id, channel_id: video.channel_id,
            author_channel_id: c.authorChannelId, author_handle: c.authorHandle,
            text: c.text, like_count: c.likeCount, published_at: c.publishedAt,
            captured_at: iso(now),
          });
          newComments++;
        }
        pageToken = nextPageToken;
        // 1 page by default; up to 3 when a full page arrives in one interval.
      } while (pageToken && pages < 3 && newComments >= 100);
    } catch (e) {
      if (e.code === 'COMMENTS_DISABLED') {
        await db.update('polled_videos', video.video_id, { comments_disabled: 1, done_at: iso(now), next_poll_at: null });
        return { disabled: true };
      }
      throw e;
    }
    const stage = video.poll_stage + 1;
    const published = new Date(video.published_at).getTime();
    // Time-based progression (not stage-indexed): the schedule is chosen
    // fresh each poll, so a channel connecting/pausing mid-window moves
    // between schedules monotonically. Next poll = first offset still in
    // the future; a late-running poll simply skips offsets already past.
    const offsets = ids.has(video.channel_id) ? CREATOR_POLL_OFFSETS_MIN : POLL_OFFSETS_MIN;
    const elapsedMin = (now.getTime() - published) / 60000;
    const nextOffset = offsets.find(m => m > elapsedMin);
    await db.update('polled_videos', video.video_id, {
      poll_stage: stage,
      next_poll_at: nextOffset != null ? iso(Math.max(published + nextOffset * 60000, now.getTime() + 60000)) : null,
      done_at: nextOffset == null ? iso(now) : null,
      updated_at: iso(now),
    });
    const alerts = await scoreVideo(video, now);
    return { newComments, pages, alerts };
  }

  async function enrich(commenterIds, now) {
    const stats = new Map();
    const missing = [];
    for (const id of commenterIds) {
      const cached = await db.get('commenter_stats', id);
      if (cached && new Date(cached.expires_at) > now) {
        stats.set(id, { handle: cached.handle, createdAt: cached.channel_created_at,
          subscriberCount: cached.subscriber_count, videoCount: cached.video_count });
      } else missing.push(id);
    }
    if (missing.length) {
      const { stats: fetched } = await call(now, () => youtube.getChannels(missing));
      for (const [id, s] of fetched) {
        stats.set(id, s);
        await db.upsert('commenter_stats', {
          channel_id: id, handle: s.handle, channel_created_at: s.createdAt,
          subscriber_count: s.subscriberCount, video_count: s.videoCount,
          fetched_at: iso(now), expires_at: iso(now.getTime() + STATS_TTL_DAYS * DAY),
        });
      }
    }
    return stats;
  }

  async function scoreVideo(videoRow, now) {
    const channel = await db.get('watched_channels', videoRow.channel_id);
    const rows = await db.find('comments', { video_id: videoRow.video_id });
    const comments = rows.map(r => ({
      id: r.comment_id, authorChannelId: r.author_channel_id, authorHandle: r.author_handle,
      text: r.text, likeCount: r.like_count, publishedAt: r.published_at,
    }));
    const video = { videoId: videoRow.video_id, title: videoRow.title,
      description: videoRow.description, tags: videoRow.tags_json || [],
      channelTitle: channel?.title, channelHandle: channel?.handle };

    // First pass without enrichment to find candidates (minimization:
    // ordinary commenters' channel data is never fetched).
    let { candidates } = detectClusters({ video, comments, now });
    const candidateIds = new Set();
    for (const cand of candidates) if (cand.result.tier || cand.result.accounts >= 3)
      for (const c of cand.comments) if (c.authorChannelId) candidateIds.add(c.authorChannelId);
    let stats = new Map();
    if (candidateIds.size) {
      stats = await enrich([...candidateIds], now).catch(() => new Map());
      // Cross-video history scoped per watcher below; rubric history is
      // entity-level within retention window (fingerprints only).
      ({ candidates } = detectClusters({ video, comments, stats, now }));
    }

    const watchers = await db.find('watchlist_entries', { channel_id: videoRow.channel_id });
    let created = 0;
    for (const cand of candidates) {
      if (!cand.result.tier) continue;
      const report = buildAlertReport({ video, channel, candidate: cand, detectedAt: now });
      for (const watcher of watchers) {
        const user = await db.get('users', watcher.user_id);
        if (!user) continue;
        if (user.sensitivity === 'strong-only' && cand.result.tier !== 'strong') continue;
        const suppressed = await db.first('suppressions',
          { user_id: user.id, channel_id: videoRow.channel_id, entity_key: report.entityKey });
        if (suppressed && (!suppressed.expires_at || new Date(suppressed.expires_at) > now)) continue;
        const existing = (await db.find('alerts', { user_id: user.id, video_id: videoRow.video_id }))
          .find(a => a.entity_key === report.entityKey);
        const todayAlerts = (await db.find('alerts', { user_id: user.id }))
          .filter(a => a.created_at.slice(0, 10) === iso(now).slice(0, 10)).length;
        const tier = !existing && todayAlerts >= ALERT_CAP_PER_DAY && cand.result.tier !== 'strong'
          ? 'watch' : cand.result.tier; // alert-volume cap: batch excess to Watch
        if (existing) {
          await db.update('alerts', existing.id, {
            tier, evidence_json: { ...report, tier }, updated_at: iso(now) });
        } else {
          await db.insert('alerts', {
            id: crypto.randomUUID(), user_id: user.id, channel_id: videoRow.channel_id,
            video_id: videoRow.video_id, entity_key: report.entityKey, tier,
            evidence_json: { ...report, tier }, created_at: iso(now), updated_at: iso(now),
            dismissed_at: null, purge_after: iso(now.getTime() + EVIDENCE_RETENTION_DAYS * DAY),
          });
          created++;
        }
      }
      // Milestone 4: if this is a connected creator's own channel, Strong
      // clusters auto-hold (Likely only on creator opt-in). Creator errors
      // are handled inside (alert-only fallback + creator notice); a throw
      // here must never break alert delivery for watchers.
      await creator.handleCluster({ videoRow, candidate: cand, report, now })
        .catch(() => null);
    }
    return created;
  }

  // ---------- scheduler tick (cron) ----------
  async function tick(now = new Date()) {
    const summary = { uploadChecks: 0, polls: 0, alerts: 0, purged: null, quota: null };
    const state = await quota.state(now);
    if (!state.exhausted) {
      const creatorIds = await creatorChannelIds();
      const channels = await db.find('watched_channels');
      for (const ch of channels) {
        // Renew push subscriptions well before lease expiry.
        if (ch.push_lease_expires_at && new Date(ch.push_lease_expires_at) - now < 2 * DAY)
          await subscribePush(ch.channel_id, now).catch(() => null);
        const due = !ch.next_upload_check_at || new Date(ch.next_upload_check_at) <= now;
        // Soft cap thins watchlist upload fallback, but creator channels
        // keep theirs: missing an upload defeats minutes-level holds,
        // and the check costs 1 unit per 6 hours.
        if (due && (!state.softCapped || creatorIds.has(ch.channel_id))) {
          await checkUploads(ch.channel_id, now).catch(() => null);
          summary.uploadChecks++;
        }
      }
      // Due polls in priority order: creator early-window first, then
      // other creator polls, then watchlist; earliest due first within
      // each class. Under quota pressure the paid early detection runs
      // before anything it could starve.
      const priority = v => isCreatorEarly(v, creatorIds) ? 0
        : creatorIds.has(v.channel_id) ? 1 : 2;
      const videos = (await db.find('polled_videos'))
        .filter(v => !v.done_at && !v.comments_disabled && v.next_poll_at
          && new Date(v.next_poll_at) <= now)
        .sort((a, b) => priority(a) - priority(b)
          || new Date(a.next_poll_at) - new Date(b.next_poll_at));
      for (const v of videos) {
        const r = await pollVideo(v, now, creatorIds).catch(e => ({ error: e.code || 'poll failed' }));
        if (!r.skipped) summary.polls++;
        summary.alerts += r.alerts || 0;
      }
    }
    summary.purged = await runRetention(now);
    summary.quota = await quota.state(now);
    return summary;
  }

  // ---------- retention / deletion (v2 spec §6) ----------
  async function runRetention(now = new Date()) {
    const rawCutoff = iso(now.getTime() - RAW_RETENTION_DAYS * DAY);
    const commentsDeleted = await db.removeWhere('comments', [['captured_at', '<', rawCutoff]]);
    const statsDeleted = await db.removeWhere('commenter_stats', [['expires_at', '<=', iso(now)]]);
    const tokensDeleted = await db.removeWhere('magic_tokens', [['expires_at', '<=', iso(now)]]);
    const sessionsDeleted = await db.removeWhere('sessions', [['expires_at', '<=', iso(now)]]);
    const oauthStatesDeleted = await db.removeWhere('oauth_states', [['expires_at', '<=', iso(now)]]);
    // Held-comment evidence degrades on the same 30-day ceiling; the audit
    // log keeps action/actor/cluster only (never comment text).
    let heldDegraded = 0;
    const expiredHeld = await db.find('held_comments', [['purge_after', '<=', iso(now)]]);
    for (const h of expiredHeld) {
      if (h.evidence_json?.degraded) continue;
      await db.update('held_comments', h.id, {
        evidence_json: { degraded: true, tier: h.tier, entityKey: h.entity_key,
          note: 'Evidence details were deleted on the 30-day retention schedule.' },
        purge_after: iso(now.getTime() + 365 * DAY),
      });
      heldDegraded++;
    }
    // Alert evidence degrades at the 30-day ceiling: quotes/handles removed,
    // summary without comment text retained (legal review may prefer delete).
    let alertsDegraded = 0;
    const expired = await db.find('alerts', [['purge_after', '<=', iso(now)]]);
    for (const a of expired) {
      const ev = a.evidence_json || {};
      if (ev.degraded) continue;
      await db.update('alerts', a.id, {
        evidence_json: { degraded: true, tier: a.tier, entityKey: a.entity_key,
          note: 'Evidence details were deleted on the 30-day retention schedule.' },
        purge_after: iso(now.getTime() + 365 * DAY),
      });
      alertsDegraded++;
    }
    // Finished videos past the raw window: drop operational rows.
    const staleVideos = (await db.find('polled_videos'))
      .filter(v => v.done_at && new Date(v.done_at) < now - RAW_RETENTION_DAYS * DAY);
    for (const v of staleVideos) {
      await db.removeWhere('comments', { video_id: v.video_id });
      await db.remove('polled_videos', v.video_id);
    }
    return { commentsDeleted, statsDeleted, tokensDeleted, sessionsDeleted, alertsDegraded,
      oauthStatesDeleted, heldDegraded };
  }

  async function dismissAlert(user, alertId, verdict, reason, now = new Date()) {
    const alert = await db.get('alerts', alertId);
    if (!alert || alert.user_id !== user.id) return { ok: false, status: 404 };
    const priorFeedback = await db.first('alert_feedback', { alert_id: alertId, user_id: user.id });
    if (priorFeedback) await db.updateWhere('alert_feedback',
      { alert_id: alertId, user_id: user.id }, { verdict, reason: reason || null });
    else await db.insert('alert_feedback', {
      alert_id: alertId, user_id: user.id, verdict, reason: reason || null, created_at: iso(now) });
    if (verdict === 'false_positive') {
      await db.update('alerts', alertId, { dismissed_at: iso(now) });
      // Suppress re-alerts for this entity on this channel, for this user only.
      const existing = await db.first('suppressions',
        { user_id: user.id, channel_id: alert.channel_id, entity_key: alert.entity_key });
      if (!existing) await db.insert('suppressions', {
        user_id: user.id, channel_id: alert.channel_id, entity_key: alert.entity_key,
        created_at: iso(now), expires_at: iso(now.getTime() + 90 * DAY) });
    }
    return { ok: true };
  }

  return { addChannel, removeChannel, ensureOwnChannel, checkUploads, registerVideo, pollVideo,
    scoreVideo, tick, runRetention, dismissAlert, handlePush, subscribePush, quota, cfg, creator };
}

module.exports = {
  createService, simulateChannelDay, POLL_OFFSETS_MIN, CREATOR_POLL_OFFSETS_MIN,
  CREATOR_EARLY_WINDOW_MIN,
  RAW_RETENTION_DAYS, EVIDENCE_RETENTION_DAYS, FREE_WATCH_LIMIT,
};
