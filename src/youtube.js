// Read the Signals — YouTube Data API v3 client (Milestone 2, v2 spec §1).
//
// One interface, two implementations:
//   - mockClient(): fixture-backed, for local dev + tests. No key exists
//     yet; nothing here touches the network.
//   - realClient(env): code-complete against the official API, behind
//     config (YOUTUBE_API_KEY secret). Untested against the live API until
//     Chris provides a key — stated plainly in README/architecture docs.
//
// Official API only. No scraping fallback, ever (Developer Policies
// §III.E.6). Every method reports quota units consumed so the scheduler's
// guardrails (§2.3) account honestly. search.list is avoided by design.

const { buildFixtures } = require('./mock-data');

const UNITS = { channels: 1, playlistItems: 1, videos: 1, commentThreads: 1 };

function parseChannelInput(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  let m = s.match(/youtube\.com\/channel\/(UC[\w-]+)/i) || s.match(/^(UC[\w-]{10,})$/);
  if (m) return { channelId: m[1] };
  m = s.match(/youtube\.com\/@([\w.-]+)/i) || s.match(/^@?([\w.-]{3,})$/);
  if (m) return { handle: '@' + m[1].replace(/^@/, '') };
  return null;
}

// ---------------- mock client (fixtures) ----------------
function mockClient(fixtures = buildFixtures()) {
  const calls = [];
  const record = (method, units) => calls.push({ method, units });
  return {
    kind: 'mock',
    calls,
    async resolveChannel(input) {
      record('channels.list', UNITS.channels);
      const parsed = parseChannelInput(input);
      if (!parsed) return { channel: null, units: UNITS.channels };
      const channel = fixtures.channels.find(ch =>
        (parsed.channelId && ch.channelId === parsed.channelId) ||
        (parsed.handle && ch.handle.toLowerCase() === parsed.handle.toLowerCase())) || null;
      return { channel, units: UNITS.channels };
    },
    async listUploads(uploadsPlaylistId) {
      record('playlistItems.list', UNITS.playlistItems);
      const channel = fixtures.channels.find(ch => ch.uploadsPlaylistId === uploadsPlaylistId);
      const items = channel
        ? fixtures.videos.filter(v => v.channelId === channel.channelId)
            .map(v => ({ videoId: v.videoId, title: v.title, publishedAt: v.publishedAt }))
        : [];
      return { items, units: UNITS.playlistItems };
    },
    async getVideos(videoIds) {
      record('videos.list', UNITS.videos);
      return { videos: fixtures.videos.filter(v => videoIds.includes(v.videoId)), units: UNITS.videos };
    },
    async listComments(videoId, { pageToken = null, now = new Date() } = {}) {
      record('commentThreads.list', UNITS.commentThreads);
      const all = fixtures.comments
        .filter(c => c.videoId === videoId && new Date(c.publishedAt) <= now)
        .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt)); // newest first, order=time
      const pageSize = 100;
      const start = pageToken ? Number(pageToken) : 0;
      const page = all.slice(start, start + pageSize);
      const nextPageToken = start + pageSize < all.length ? String(start + pageSize) : null;
      return { comments: page, nextPageToken, units: UNITS.commentThreads };
    },
    async getChannels(channelIds) {
      record('channels.list', UNITS.channels);
      const stats = new Map();
      for (const id of channelIds.slice(0, 50)) {
        const s = fixtures.commenterStats[id] ||
          fixtures.channels.find(ch => ch.channelId === id);
        if (s) stats.set(id, {
          handle: s.handle, createdAt: s.createdAt,
          subscriberCount: s.subscriberCount, videoCount: s.videoCount,
        });
      }
      return { stats, units: UNITS.channels };
    },
  };
}

// ---------------- real client (official API, behind config) ----------------
function realClient(env = {}, fetchImpl = globalThis.fetch) {
  const apiKey = env.YOUTUBE_API_KEY;
  if (!apiKey) {
    const e = new Error('YouTube API key not configured (YOUTUBE_API_KEY secret).');
    e.code = 'YOUTUBE_NOT_CONFIGURED';
    throw e;
  }
  const base = 'https://www.googleapis.com/youtube/v3';
  async function api(path, params, units) {
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
    url.searchParams.set('key', apiKey);
    const res = await fetchImpl(url.toString());
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = body?.error?.errors?.[0]?.reason || '';
      const e = new Error(`YouTube API ${res.status} ${reason}`.trim());
      e.code = reason === 'quotaExceeded' || reason === 'dailyLimitExceeded' ? 'QUOTA_EXCEEDED'
        : reason === 'commentsDisabled' ? 'COMMENTS_DISABLED' : 'YOUTUBE_API_ERROR';
      e.units = units; // every request costs, including invalid ones
      throw e;
    }
    return body;
  }
  const mapChannel = item => item && {
    channelId: item.id,
    handle: item.snippet?.customUrl || null,
    title: item.snippet?.title || null,
    createdAt: item.snippet?.publishedAt || null,
    uploadsPlaylistId: item.contentDetails?.relatedPlaylists?.uploads || null,
    subscriberCount: item.statistics?.hiddenSubscriberCount ? null
      : Number(item.statistics?.subscriberCount ?? NaN),
    videoCount: Number(item.statistics?.videoCount ?? NaN),
  };
  return {
    kind: 'real',
    async resolveChannel(input) {
      const parsed = parseChannelInput(input);
      if (!parsed) return { channel: null, units: 0 };
      const params = { part: 'snippet,statistics,contentDetails' };
      if (parsed.channelId) params.id = parsed.channelId; else params.forHandle = parsed.handle;
      const body = await api('/channels', params, UNITS.channels);
      return { channel: mapChannel(body.items?.[0]), units: UNITS.channels };
    },
    async listUploads(uploadsPlaylistId) {
      const body = await api('/playlistItems',
        { part: 'snippet,contentDetails', playlistId: uploadsPlaylistId, maxResults: 10 }, UNITS.playlistItems);
      const items = (body.items || []).map(i => ({
        videoId: i.contentDetails?.videoId,
        title: i.snippet?.title,
        publishedAt: i.contentDetails?.videoPublishedAt || i.snippet?.publishedAt,
      })).filter(i => i.videoId);
      return { items, units: UNITS.playlistItems };
    },
    async getVideos(videoIds) {
      const body = await api('/videos',
        { part: 'snippet,statistics', id: videoIds.slice(0, 50).join(',') }, UNITS.videos);
      const videos = (body.items || []).map(i => ({
        videoId: i.id, channelId: i.snippet?.channelId,
        title: i.snippet?.title, description: i.snippet?.description,
        tags: i.snippet?.tags || [], publishedAt: i.snippet?.publishedAt,
        commentCount: Number(i.statistics?.commentCount ?? NaN),
      }));
      return { videos, units: UNITS.videos };
    },
    async listComments(videoId, { pageToken = null } = {}) {
      const body = await api('/commentThreads', {
        part: 'snippet', videoId, order: 'time', maxResults: 100,
        textFormat: 'plainText', pageToken,
      }, UNITS.commentThreads);
      const comments = (body.items || []).map(i => {
        const s = i.snippet?.topLevelComment?.snippet || {};
        return {
          id: i.snippet?.topLevelComment?.id || i.id, videoId,
          authorChannelId: s.authorChannelId?.value || null,
          authorHandle: s.authorDisplayName || null,
          text: s.textOriginal || s.textDisplay || '',
          likeCount: s.likeCount ?? 0,
          publishedAt: s.publishedAt,
        };
      });
      return { comments, nextPageToken: body.nextPageToken || null, units: UNITS.commentThreads };
    },
    async getChannels(channelIds) {
      const stats = new Map();
      const body = await api('/channels',
        { part: 'snippet,statistics', id: channelIds.slice(0, 50).join(',') }, UNITS.channels);
      for (const item of body.items || []) {
        const ch = mapChannel(item);
        stats.set(ch.channelId, { handle: ch.handle, createdAt: ch.createdAt,
          subscriberCount: ch.subscriberCount, videoCount: ch.videoCount });
      }
      return { stats, units: UNITS.channels };
    },
  };
}

function clientFromEnv(env = {}) {
  if (env.YOUTUBE_PROVIDER === 'mock') return mockClient();
  return realClient(env);
}

module.exports = { UNITS, parseChannelInput, mockClient, realClient, clientFromEnv };
