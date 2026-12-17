// Watchlist end-to-end tests (Milestone 2): auth, add channel, shared
// polling, private Strong alert, dashboard, dismissal/suppression,
// retention purge, quota math, PubSubHubbub. Mock YouTube fixtures only.
const test = require('node:test');
const assert = require('node:assert');
const { handle } = require('../src/worker');
const limits = require('../src/limits');
const store = require('../src/store');
const { mockClient } = require('../src/youtube');
const { buildFixtures } = require('../src/mock-data');
const { createService, simulateChannelDay, POLL_OFFSETS_MIN } = require('../src/watchlist');

const NOW = new Date('2026-12-17T16:30:00Z');
const ENV = { DEV_MAGIC_LINK: '1', APP_BASE_URL: 'http://localhost', HUB_SECRET: 'test-hub-secret' };

function makeDeps() {
  const db = store.memoryStore();
  const youtube = mockClient(buildFixtures(NOW));
  return { db, youtube, rateStore: limits.memoryStore(), now: () => NOW };
}
const form = obj => {
  const f = new FormData();
  for (const [k, v] of Object.entries(obj)) f.append(k, v);
  return f;
};
async function signIn(deps, email = 'parent@example.com') {
  const login = await handle(new Request('http://localhost/account/login', {
    method: 'POST', body: form({ email, adult: '1' }) }), ENV, deps);
  assert.equal(login.status, 200);
  const html = await login.text();
  const link = html.match(/\/account\/verify\?token=([\w-]+)/);
  assert.ok(link, 'dev magic link rendered');
  const verify = await handle(new Request('http://localhost/account/verify?token=' + link[1]), ENV, deps);
  assert.equal(verify.status, 303);
  const cookie = verify.headers.get('set-cookie').split(';')[0];
  // Magic link is single-use.
  const reuse = await handle(new Request('http://localhost/account/verify?token=' + link[1]), ENV, deps);
  assert.equal(reuse.status, 400);
  return cookie;
}
const req = (path, cookie, opts = {}) => new Request('http://localhost' + path,
  { ...opts, headers: { cookie, ...(opts.headers || {}) } });

test('auth + watchlist + Strong alert + dashboard end to end (mock)', async () => {
  const deps = makeDeps();
  // Adult confirmation is required.
  const noAdult = await handle(new Request('http://localhost/account/login', {
    method: 'POST', body: form({ email: 'a@b.com' }) }), ENV, deps);
  assert.equal(noAdult.status, 400);

  const cookie = await signIn(deps);
  const add = await handle(req('/api/watchlist', cookie,
    { method: 'POST', body: form({ channel: '@TomBilyeu', label: 'finance' }) }), ENV, deps);
  assert.equal(add.status, 303);

  const alerts = await deps.db.find('alerts');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].tier, 'strong');
  assert.equal(alerts[0].entity_key, 'vexorum');

  const dash = await handle(req('/dashboard', cookie), ENV, deps);
  const dashHtml = await dash.text();
  assert.ok(dashHtml.includes('Tom Bilyeu'));
  assert.ok(dashHtml.includes('Strong promotion pattern'));

  const alertPage = await handle(req('/alerts/' + alerts[0].id, cookie), ENV, deps);
  const alertHtml = await alertPage.text();
  assert.ok(alertHtml.includes('&amp;quot;'), 'entity-leak evidence shown (escaped)');
  assert.ok(alertHtml.includes('youtube.com/watch'), 'manual-report deep link present');
  assert.ok(alertHtml.includes('Innocent explanations'));
  assert.ok(alertHtml.includes('not from YouTube'));

  // Dismiss as false positive -> suppression for this user/entity/channel.
  const fb = await handle(req(`/api/alerts/${alerts[0].id}/feedback`, cookie,
    { method: 'POST', body: form({ verdict: 'false_positive' }) }), ENV, deps);
  assert.equal(fb.status, 303);
  assert.equal((await deps.db.find('suppressions')).length, 1);
  assert.ok((await deps.db.get('alerts', alerts[0].id)).dismissed_at);

  // Remove channel -> user alerts deleted, polling data purged.
  const remove = await handle(req('/api/watchlist/remove', cookie,
    { method: 'POST', body: form({ channelId: 'UCtomBilyeuMock' }) }), ENV, deps);
  assert.equal(remove.status, 303);
  assert.equal((await deps.db.find('alerts')).length, 0);
  assert.equal(await deps.db.get('watched_channels', 'UCtomBilyeuMock'), null);
});

test('clean channel produces no Strong/Likely alert', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps, 'reader@example.com');
  await handle(req('/api/watchlist', cookie,
    { method: 'POST', body: form({ channel: '@LedgerAndLogic' }) }), ENV, deps);
  const alerts = await deps.db.find('alerts');
  assert.equal(alerts.filter(a => a.tier === 'strong' || a.tier === 'likely').length, 0);
});

test('shared polling: two watchers, one poll, private alerts for both', async () => {
  const deps = makeDeps();
  const c1 = await signIn(deps, 'one@example.com');
  const c2 = await signIn(deps, 'two@example.com');
  await handle(req('/api/watchlist', c1, { method: 'POST', body: form({ channel: '@TomBilyeu' }) }), ENV, deps);
  const commentCallsAfterFirst = deps.youtube.calls.filter(c => c.method === 'commentThreads.list').length;
  await handle(req('/api/watchlist', c2, { method: 'POST', body: form({ channel: '@TomBilyeu' }) }), ENV, deps);
  const alerts = await deps.db.find('alerts');
  assert.equal(alerts.length, 2, 'each watcher gets a private alert');
  assert.notEqual(alerts[0].user_id, alerts[1].user_id);
  // Second add re-checks uploads but comment polling is shared/deduped:
  // total comment polls stay in single digits, not doubled per user.
  const commentCalls = deps.youtube.calls.filter(c => c.method === 'commentThreads.list').length;
  assert.ok(commentCalls <= commentCallsAfterFirst + 1, `comment polls shared (${commentCalls})`);
});

test('quota math matches spec §2.3 (~21 units/channel-day)', () => {
  const sim = simulateChannelDay();
  assert.ok(sim.total >= 20 && sim.total <= 22, `total ${sim.total}`);
  assert.equal(POLL_OFFSETS_MIN.length, 11);
  // ~300 distinct channels inside default 10,000/day with headroom.
  assert.ok(sim.total * 300 < 8000);
});

test('scheduler records quota units and thins at soft cap', async () => {
  const deps = makeDeps();
  const service = createService({ db: deps.db, youtube: deps.youtube, env: ENV });
  const user = await deps.db.insert('users', { id: 'u1', email: 'u1@example.com',
    created_at: NOW.toISOString(), plan: 'free', sensitivity: 'balanced', adult_confirmed_at: NOW.toISOString() });
  await service.addChannel(user, '@TomBilyeu', { now: NOW });
  const used = await service.quota.used(NOW);
  assert.ok(used > 0 && used <= 12, `units recorded for first look: ${used}`);
  // Exhaust the budget: tick must pause polling, not fail silently.
  await deps.db.upsert('quota_usage', { day: NOW.toISOString().slice(0, 10), units: 10000, updated_at: NOW.toISOString() });
  const summary = await service.tick(NOW);
  assert.equal(summary.polls, 0);
  assert.equal(summary.quota.exhausted, true);
});

test('retention: raw comments purged at 14d, evidence degraded at 30d', async () => {
  const deps = makeDeps();
  const service = createService({ db: deps.db, youtube: deps.youtube, env: ENV });
  const old = new Date(NOW - 15 * 86400000).toISOString();
  await deps.db.insert('comments', { comment_id: 'old1', video_id: 'v', channel_id: 'c',
    author_channel_id: 'a', author_handle: '@x', text: 'old', like_count: 0,
    published_at: old, captured_at: old });
  await deps.db.insert('comments', { comment_id: 'new1', video_id: 'v', channel_id: 'c',
    author_channel_id: 'a', author_handle: '@x', text: 'new', like_count: 0,
    published_at: NOW.toISOString(), captured_at: NOW.toISOString() });
  await deps.db.insert('alerts', { id: 'a1', user_id: 'u', channel_id: 'c', video_id: 'v',
    entity_key: 'vexorum', tier: 'strong',
    evidence_json: { evidence: [{ handle: '@x', text: 'quote' }] },
    created_at: old, updated_at: old, dismissed_at: null,
    purge_after: new Date(NOW - 86400000).toISOString() });
  const purged = await service.runRetention(NOW);
  assert.equal(purged.commentsDeleted, 1);
  assert.equal(await deps.db.get('comments', 'old1'), null);
  assert.ok(await deps.db.get('comments', 'new1'));
  assert.equal(purged.alertsDegraded, 1);
  const alert = await deps.db.get('alerts', 'a1');
  assert.equal(alert.evidence_json.degraded, true);
  assert.ok(!JSON.stringify(alert.evidence_json).includes('quote'));
});

test('PubSubHubbub: challenge verification + signed notification registers video', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps, 'hub@example.com');
  await handle(req('/api/watchlist', cookie,
    { method: 'POST', body: form({ channel: '@BlockQuestFamily' }) }), ENV, deps);
  const challenge = await handle(new Request(
    'http://localhost/webhooks/youtube?hub.mode=subscribe' +
    '&hub.topic=' + encodeURIComponent('https://www.youtube.com/xml/feeds/videos.xml?channel_id=UCgamingMock') +
    '&hub.challenge=abc123&hub.lease_seconds=864000'), ENV, deps);
  assert.equal(challenge.status, 200);
  assert.equal(await challenge.text(), 'abc123');
  const channel = await deps.db.get('watched_channels', 'UCgamingMock');
  assert.ok(channel.push_lease_expires_at);

  const atom = `<?xml version="1.0"?><feed><entry><yt:videoId>vid-gaming-build</yt:videoId>` +
    `<yt:channelId>UCgamingMock</yt:channelId><title>build</title></entry></feed>`;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(ENV.HUB_SECRET),
    { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(atom));
  const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
  const good = await handle(new Request('http://localhost/webhooks/youtube', {
    method: 'POST', body: atom, headers: { 'x-hub-signature': 'sha1=' + hex } }), ENV, deps);
  assert.equal(good.status, 200);
  const bad = await handle(new Request('http://localhost/webhooks/youtube', {
    method: 'POST', body: atom, headers: { 'x-hub-signature': 'sha1=deadbeef' } }), ENV, deps);
  assert.equal(bad.status, 403);
});

test('free watch limit enforced', async () => {
  const deps = makeDeps();
  const service = createService({ db: deps.db, youtube: deps.youtube, env: ENV });
  const user = await deps.db.insert('users', { id: 'u9', email: 'u9@example.com',
    created_at: NOW.toISOString(), plan: 'free', sensitivity: 'balanced', adult_confirmed_at: NOW.toISOString() });
  for (let i = 0; i < 5; i++)
    await deps.db.insert('watchlist_entries', { user_id: 'u9', channel_id: 'UCfake' + i, label: null, created_at: NOW.toISOString() });
  const result = await service.addChannel(user, '@TomBilyeu', { now: NOW });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'WATCH_LIMIT');
});

test('D1 store builds parameterized SQL from whitelisted identifiers', async () => {
  const seen = [];
  const fakeDb = { prepare(sql) { seen.push(sql); return {
    bind(...params) { seen.push(params); return this; },
    async run() { return { meta: { changes: 1 } }; },
    async first() { return null; },
    async all() { return { results: [] }; },
  }; } };
  const d1 = store.d1Store(fakeDb);
  await d1.insert('users', { id: 'u1', email: 'a@b.com', created_at: NOW.toISOString() });
  await d1.find('alerts', [['purge_after', '<=', NOW.toISOString()]]);
  assert.ok(seen[0].startsWith('INSERT INTO users'));
  assert.ok(seen.some(s => typeof s === 'string' && s.includes('WHERE purge_after <= ?')));
  await assert.rejects(() => d1.insert('users; DROP TABLE users', { id: 'x' }), /unknown table/);
});
