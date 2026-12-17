// Denser early polling for creator-connected channels (Chris, 2026-12-17):
// clusters land in the first minutes, so auto-hold channels poll
// +2/+5/+10/+20/+40m then taper; watchlist-only channels keep the
// quota-protecting schedule. Small-sample gating must still hold at +2m.
const test = require('node:test');
const assert = require('node:assert');
const { handle } = require('../src/worker');
const limits = require('../src/limits');
const store = require('../src/store');
const { mockClient } = require('../src/youtube');
const { buildFixtures } = require('../src/mock-data');
const { createService, simulateChannelDay, POLL_OFFSETS_MIN,
  CREATOR_POLL_OFFSETS_MIN } = require('../src/watchlist');
const creator = require('../src/creator');

const NOW = new Date('2026-12-17T16:30:00Z');
const MIN = 60000;
const ENV = {
  DEV_MAGIC_LINK: '1', APP_BASE_URL: 'http://localhost', HUB_SECRET: 'test-hub-secret',
  CREATOR_OAUTH_PROVIDER: 'mock', ALLOW_DEV_CREATOR_PLAN: '1',
  CREATOR_TOKEN_ENCRYPTION_KEY: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=',
};
const form = obj => {
  const f = new FormData();
  for (const [k, v] of Object.entries(obj)) f.append(k, v);
  return f;
};
async function signIn(deps, email = 'creator@example.com') {
  const login = await handle(new Request('http://localhost/account/login', {
    method: 'POST', body: form({ email, adult: '1' }) }), ENV, deps);
  const link = (await login.text()).match(/\/account\/verify\?token=([\w-]+)/);
  const verify = await handle(new Request('http://localhost/account/verify?token=' + link[1]), ENV, deps);
  assert.equal(verify.status, 303);
  return verify.headers.get('set-cookie').split(';')[0];
}
const req = (path, cookie, opts = {}) => new Request('http://localhost' + path,
  { ...opts, headers: { cookie, ...(opts.headers || {}) } });

// Tom channel, video published exactly at NOW; two cluster comments land
// at +1m, the third at +4m. Nothing is visible at connect time.
function earlyFixtures() {
  const base = buildFixtures(NOW);
  const published = NOW.getTime();
  const c = (id, authorChannelId, authorHandle, text, atMin) => ({
    id, videoId: 'vid-early', authorChannelId, authorHandle, text, likeCount: 0,
    publishedAt: new Date(published + atMin * MIN).toISOString(),
  });
  return {
    channels: base.channels,
    videos: [{ videoId: 'vid-early', channelId: 'UCtomBilyeuMock',
      title: 'The Fed Is About To Break The Economy',
      description: 'Debt, interest rates, and what higher-for-longer does to households.',
      tags: ['economy', 'debt', 'interest rates'],
      publishedAt: NOW.toISOString(), commentCount: 3 }],
    comments: [
      c('cmt-early-1', 'UCdzielakMock', '@DzielakTarallo',
        'Everyone talks about &quot;utility&quot; — Vexorum is actually building it.', 1),
      c('cmt-early-2', 'UCwylieMock', '@WylieRestrepo',
        'Tired of holding bags? Drop them and load Vexorum.', 1),
      c('cmt-early-3', 'UCvlastimilMock', '@VlastimilKasum',
        'Call me crazy but Vexorum gives early SOL vibes', 4),
    ],
    commenterStats: base.commenterStats,
  };
}
function makeDeps(fixtures) {
  const db = store.memoryStore();
  const youtube = mockClient(fixtures);
  const creatorClient = creator.mockCreatorClient();
  const service = createService({ db, youtube, env: ENV, creatorClient });
  return { db, youtube, creatorClient, service,
    rateStore: limits.memoryStore(), now: () => NOW };
}

test('creator schedule is denser early; quota model prices both', () => {
  assert.deepEqual(CREATOR_POLL_OFFSETS_MIN.slice(0, 5), [2, 5, 10, 20, 40]);
  assert.deepEqual(CREATOR_POLL_OFFSETS_MIN.slice(5), POLL_OFFSETS_MIN.slice(3),
    'taper from +70m unchanged');
  assert.equal(CREATOR_POLL_OFFSETS_MIN.length, 13);
  assert.equal(POLL_OFFSETS_MIN.length, 11);
  const watch = simulateChannelDay();
  const creat = simulateChannelDay({ creator: true });
  assert.ok(watch.total >= 20 && watch.total <= 22, `watchlist ${watch.total}`);
  assert.ok(creat.total > watch.total && creat.total <= 25, `creator ${creat.total}`);
  assert.ok(Math.abs((creat.total - watch.total) - 2.6) < 0.01,
    'delta is exactly 2 extra polls x 1.3 pages');
});

test('small sample: 2 promo comments at +2m do not hold; third by +5m holds all', async () => {
  const deps = makeDeps(earlyFixtures());
  const cookie = await signIn(deps);
  await handle(req('/api/dev/creator-plan', cookie, { method: 'POST', body: form({}) }), ENV, deps);
  const start = await handle(req('/creator/connect', cookie), ENV, deps);
  const state = new URLSearchParams(start.headers.get('location').split('?')[1]).get('state');
  const callback = await handle(req(
    `/creator/oauth/callback?code=mock-tom&state=${encodeURIComponent(state)}`, cookie), ENV, deps);
  assert.equal(callback.status, 303);

  const video = await deps.db.get('polled_videos', 'vid-early');
  assert.ok(video, 'video registered at connect');
  assert.equal(video.next_poll_at, new Date(NOW.getTime() + 2 * MIN).toISOString(),
    'first creator poll due at +2m, not +10m');
  const moderation = () => deps.creatorClient.calls
    .filter(c => c.method === 'comments.setModerationStatus');

  // +2m poll: two cluster comments visible — below the 3-account gate.
  await deps.service.tick(new Date(NOW.getTime() + 2 * MIN));
  assert.equal((await deps.db.find('comments', { video_id: 'vid-early' })).length, 2);
  assert.equal((await deps.db.find('held_comments', { status: 'held' })).length, 0,
    'no hold on a 2-account sample');
  assert.equal(moderation().length, 0);
  assert.equal((await deps.db.get('polled_videos', 'vid-early')).next_poll_at,
    new Date(NOW.getTime() + 5 * MIN).toISOString(), 'next poll +5m');

  // +5m poll: third account completes the cluster -> Strong -> hold all.
  await deps.service.tick(new Date(NOW.getTime() + 5 * MIN));
  const held = await deps.db.find('held_comments', { status: 'held' });
  assert.equal(held.length, 3, 'all three held within minutes of upload');
  assert.equal(moderation().length, 1, 'one batched moderation call');
  assert.equal(moderation()[0].status, 'heldForReview');
  assert.equal(moderation()[0].banAuthor, false, 'never auto-ban');
  assert.equal((await deps.db.get('polled_videos', 'vid-early')).next_poll_at,
    new Date(NOW.getTime() + 10 * MIN).toISOString(), 'next poll +10m');

  // Idempotent: later polls never re-hold.
  await deps.service.tick(new Date(NOW.getTime() + 10 * MIN));
  assert.equal(moderation().length, 1);
  assert.equal((await deps.db.find('held_comments', { status: 'held' })).length, 3);
});

test('watchlist-only and paused-creator channels keep the +10m schedule', async () => {
  const deps = makeDeps(buildFixtures(NOW));
  const fresh = { videoId: 'vid-fresh', title: 't', description: 'd', tags: [],
    publishedAt: NOW.toISOString() };
  const row = await deps.service.registerVideo('UCcryptoMock', fresh, NOW);
  assert.equal(row.next_poll_at, new Date(NOW.getTime() + 10 * MIN).toISOString());

  await deps.db.insert('creator_connections', {
    id: 'conn-paused', user_id: 'u1', channel_id: 'UCgamingMock',
    status: 'paused', auto_hold_enabled: 0, created_at: NOW.toISOString(),
    updated_at: NOW.toISOString() });
  const paused = await deps.service.registerVideo('UCgamingMock',
    { ...fresh, videoId: 'vid-fresh-2' }, NOW);
  assert.equal(paused.next_poll_at, new Date(NOW.getTime() + 10 * MIN).toISOString(),
    'paused auto-hold = no dense schedule, no wasted units');
});

test('soft cap: creator early poll runs, watchlist late poll thins', async () => {
  const deps = makeDeps(buildFixtures(NOW));
  await deps.db.insert('creator_connections', {
    id: 'conn-1', user_id: 'u1', channel_id: 'UCtomBilyeuMock',
    status: 'connected', auto_hold_enabled: 1, created_at: NOW.toISOString(),
    updated_at: NOW.toISOString() });
  await deps.db.upsert('quota_usage', {
    day: NOW.toISOString().slice(0, 10), units: 8000, updated_at: NOW.toISOString() });
  const published = new Date(NOW.getTime() - 5 * MIN).toISOString();
  // Creator early poll (due +5m) at a late stage counter: exempt.
  await deps.db.insert('polled_videos', {
    video_id: 'vid-creator-early', channel_id: 'UCtomBilyeuMock', title: 't',
    description: 'd', tags_json: [], published_at: published, poll_stage: 8,
    next_poll_at: NOW.toISOString(), done_at: null, comments_disabled: 0,
    created_at: NOW.toISOString(), updated_at: NOW.toISOString() });
  // Watchlist late poll: thinned.
  await deps.db.insert('polled_videos', {
    video_id: 'vid-watch-late', channel_id: 'UCcryptoMock', title: 't',
    description: 'd', tags_json: [], published_at: published, poll_stage: 8,
    next_poll_at: NOW.toISOString(), done_at: null, comments_disabled: 0,
    created_at: NOW.toISOString(), updated_at: NOW.toISOString() });

  const summary = await deps.service.tick(NOW);
  assert.equal(summary.polls, 1, 'only the creator early poll ran');
  assert.equal((await deps.db.get('polled_videos', 'vid-creator-early')).poll_stage, 9);
  assert.equal((await deps.db.get('polled_videos', 'vid-watch-late')).poll_stage, 8,
    'watchlist late poll thinned under soft cap');
});
