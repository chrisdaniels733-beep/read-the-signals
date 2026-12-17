// Creator auto-hold tests (Milestone 4): mock OAuth + mock moderation.
// Tom Bilyeu as connected creator -> Strong cluster -> 4 held (incl. the
// Quanturium related promotion) -> queue -> publish 1, reject rest ->
// audit log. Plus clean/Likely/revoked/wrong-channel/pause/quota paths.
const test = require('node:test');
const assert = require('node:assert');
const { handle } = require('../src/worker');
const limits = require('../src/limits');
const store = require('../src/store');
const { mockClient } = require('../src/youtube');
const { buildFixtures } = require('../src/mock-data');
const { createService } = require('../src/watchlist');
const creator = require('../src/creator');
const { detectClusters, buildAlertReport } = require('../src/cluster');

const NOW = new Date('2026-12-17T16:30:00Z');
const ENV = {
  DEV_MAGIC_LINK: '1', APP_BASE_URL: 'http://localhost', HUB_SECRET: 'test-hub-secret',
  CREATOR_OAUTH_PROVIDER: 'mock', ALLOW_DEV_CREATOR_PLAN: '1',
  CREATOR_TOKEN_ENCRYPTION_KEY: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=',
};

function makeDeps() {
  const db = store.memoryStore();
  const youtube = mockClient(buildFixtures(NOW));
  const creatorClient = creator.mockCreatorClient();
  return { db, youtube, creatorClient, rateStore: limits.memoryStore(), now: () => NOW };
}
const form = obj => {
  const f = new FormData();
  for (const [k, v] of Object.entries(obj)) f.append(k, v);
  return f;
};
async function signIn(deps, email = 'creator@example.com') {
  const login = await handle(new Request('http://localhost/account/login', {
    method: 'POST', body: form({ email, adult: '1' }) }), ENV, deps);
  const html = await login.text();
  const link = html.match(/\/account\/verify\?token=([\w-]+)/);
  assert.ok(link, 'dev magic link rendered');
  const verify = await handle(new Request('http://localhost/account/verify?token=' + link[1]), ENV, deps);
  assert.equal(verify.status, 303);
  return verify.headers.get('set-cookie').split(';')[0];
}
const req = (path, cookie, opts = {}) => new Request('http://localhost' + path,
  { ...opts, headers: { cookie, ...(opts.headers || {}) } });

async function connectChannel(deps, cookie, code) {
  const start = await handle(req('/creator/connect', cookie), ENV, deps);
  assert.equal(start.status, 303);
  const location = start.headers.get('location');
  assert.ok(location.startsWith('/creator/oauth/mock?state='), location);
  const state = new URLSearchParams(location.split('?')[1]).get('state');
  const consent = await handle(req(location, cookie), ENV, deps);
  assert.equal(consent.status, 200);
  assert.ok((await consent.text()).includes('Local dev mock'));
  const callback = await handle(req(
    `/creator/oauth/callback?code=${code}&state=${encodeURIComponent(state)}`, cookie), ENV, deps);
  assert.equal(callback.status, 303);
  return { callback, state };
}
async function creatorUser(deps, cookie) {
  const plan = await handle(req('/api/dev/creator-plan', cookie, { method: 'POST', body: form({}) }), ENV, deps);
  assert.equal(plan.status, 303);
  return (await deps.db.find('users'))[0];
}
const moderationCalls = deps => deps.creatorClient.calls
  .filter(c => c.method === 'comments.setModerationStatus');

test('token encryption round-trips and ciphertext is not plaintext', async () => {
  const enc = await creator.encryptToken(ENV, 'refresh-secret-value', creator.tokenAad('u1', 'UC1'));
  assert.ok(!enc.ciphertext.includes('refresh-secret'));
  assert.equal(await creator.decryptToken(ENV, enc, creator.tokenAad('u1', 'UC1')), 'refresh-secret-value');
  await assert.rejects(() => creator.decryptToken(ENV, enc, creator.tokenAad('u2', 'UC1')));
});

test('blocked-words generator: variants, lure phrases, honest cap', () => {
  const { words, text } = creator.generateBlockedWords([
    { entityKey: 'vexorum', entityLabel: 'Vexorum' },
    { entityKey: 'free-currency-lure', entityLabel: 'free in-game currency lure' },
  ]);
  for (const expected of ['vexorum', 'v e x o r u m', 'v.e.x.o.r.u.m', 'v3x0rum',
    'vexorum.com', 'vexorum.io', 'free robux', 'robux generator'])
    assert.ok(words.includes(expected), `missing ${expected}`);
  assert.equal(text, words.join('\n'));
  assert.ok(words.length <= 120);
});

test('free plan is gated; creator page shows draft pricing, parents free', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps, 'parent@example.com');
  const page = await handle(req('/creator', cookie), ENV, deps);
  const html = await page.text();
  assert.ok(html.includes('Parents and viewers: free'));
  assert.ok(html.includes('$29/month'));
  assert.ok(html.includes('draft pricing'));
  const connect = await handle(req('/creator/connect', cookie), ENV, deps);
  assert.equal(connect.status, 303);
  assert.ok(decodeURIComponent(connect.headers.get('location')).includes('Creator plan'));
  assert.equal((await deps.db.find('creator_connections')).length, 0);
});

test('Tom Bilyeu connected: Strong cluster holds 4, queue, publish 1 reject rest, audit', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps);
  const user = await creatorUser(deps, cookie);
  assert.equal((await deps.db.get('users', user.id)).plan, 'creator');

  const { state } = await connectChannel(deps, cookie, 'mock-tom');

  const connection = (await deps.db.find('creator_connections'))[0];
  assert.equal(connection.channel_id, 'UCtomBilyeuMock');
  assert.equal(connection.status, 'connected');
  assert.ok(connection.refresh_token_ciphertext);
  assert.ok(!connection.refresh_token_ciphertext.includes('mock-refresh'));
  assert.equal(await creator.decryptToken(ENV,
    { ciphertext: connection.refresh_token_ciphertext, iv: connection.refresh_token_iv },
    creator.tokenAad(user.id, 'UCtomBilyeuMock')), 'mock-refresh-tom');

  const held = await deps.db.find('held_comments', { status: 'held' });
  assert.equal(held.length, 4, '3 Vexorum cluster + Quanturium related promotion');
  assert.deepEqual(held.map(r => r.comment_id).sort(),
    ['cmt-dzielak', 'cmt-shrabya', 'cmt-vlastimil', 'cmt-wylie']);
  const holds = moderationCalls(deps).filter(c => c.status === 'heldForReview');
  assert.equal(holds.length, 1, 'one batched moderation call');
  assert.equal(holds[0].commentIds.length, 4);
  assert.equal(holds[0].banAuthor, false, 'never auto-ban');
  assert.ok(moderationCalls(deps).every(c => c.status !== 'rejected'), 'never auto-reject');

  // Quota: moderation 50 units recorded into the shared daily budget.
  const service = createService({ db: deps.db, youtube: deps.youtube, env: ENV,
    creatorClient: deps.creatorClient });
  assert.ok(await service.quota.used(NOW) >= 51);

  // Idempotent: rescoring does not re-hold or re-call moderation.
  const video = await deps.db.get('polled_videos', 'vid-tom-debt');
  await service.scoreVideo(video, NOW);
  assert.equal(moderationCalls(deps).filter(c => c.status === 'heldForReview').length, 1);
  assert.equal((await deps.db.find('held_comments')).length, 4);

  // OAuth state is single-use.
  const reuse = await handle(req(
    `/creator/oauth/callback?code=mock-tom&state=${encodeURIComponent(state)}`, cookie), ENV, deps);
  assert.ok(decodeURIComponent(reuse.headers.get('location')).includes('expired or was already used'));

  const queue = await handle(req('/creator/queue', cookie), ENV, deps);
  const queueHtml = await queue.text();
  assert.ok(queueHtml.includes('Strong promotion pattern'));
  assert.ok(queueHtml.includes('ShrabyaBarber'));
  assert.ok(queueHtml.includes('related promotion'));
  assert.ok(queueHtml.includes('Innocent explanations'));
  assert.ok(queueHtml.includes('also ban author (reject only)'));

  const publish = await handle(req('/creator/queue/decide', cookie,
    { method: 'POST', body: form({ commentId: 'cmt-shrabya', decision: 'published' }) }), ENV, deps);
  assert.equal(publish.status, 303);
  const clusterId = held[0].cluster_id;
  const reject = await handle(req('/creator/queue/decide', cookie,
    { method: 'POST', body: form({ clusterId, decision: 'rejected', banAuthor: '1' }) }), ENV, deps);
  assert.equal(reject.status, 303);

  assert.equal(deps.creatorClient.statuses.get('cmt-shrabya'), 'published');
  for (const id of ['cmt-dzielak', 'cmt-vlastimil', 'cmt-wylie'])
    assert.equal(deps.creatorClient.statuses.get(id), 'rejected');
  const rejectCall = moderationCalls(deps).find(c => c.status === 'rejected');
  assert.equal(rejectCall.banAuthor, true, 'ban only from explicit creator checkbox');
  assert.equal((await deps.db.find('held_comments', { status: 'held' })).length, 0);

  const audit = await deps.db.find('moderation_audit');
  assert.equal(audit.filter(a => a.action === 'held' && a.actor === 'system').length, 4);
  assert.equal(audit.filter(a => a.action === 'published' && a.actor === 'creator').length, 1);
  assert.equal(audit.filter(a => a.action === 'rejected' && a.actor === 'creator').length, 3);
  assert.ok(audit.every(a => a.cluster_id || a.action === 'connected'));
  const auditPage = await handle(req('/creator/audit', cookie), ENV, deps);
  assert.ok((await auditPage.text()).includes('Audit log'));

  // Blocked words from detected entities.
  const creatorPage = await handle(req('/creator', cookie), ENV, deps);
  const creatorHtml = await creatorPage.text();
  assert.ok(creatorHtml.includes('vexorum'));
  assert.ok(creatorHtml.includes('no API for blocked words'));
});

test('clean connected channel: nothing held', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps, 'clean@example.com');
  await creatorUser(deps, cookie);
  await connectChannel(deps, cookie, 'mock-clean');
  assert.equal((await deps.db.find('held_comments')).length, 0);
  assert.equal(moderationCalls(deps).length, 0);
});

function syntheticCandidate(tierWanted) {
  const base = NOW.getTime() - 5 * 3600000;
  const mk = (id, handle, text, atMin) => ({
    id, authorChannelId: 'UC' + id, authorHandle: handle, text, likeCount: 0,
    publishedAt: new Date(base + atMin * 60000).toISOString(),
  });
  const comments = tierWanted === 'strong' ? [
    mk('s1', '@AlphaOne', 'Everyone talks about &quot;utility&quot; — Moonshot is actually building it.', 0),
    mk('s2', '@BravoTwo', 'Drop them and load Moonshot now.', 5),
    mk('s3', '@CharlieThree', 'Call me crazy but Moonshot gives early gains vibes, load Moonshot.', 9),
  ] : [
    mk('l1', '@AlphaOne', 'Load Moonshot now, best gains this week.', 0),
    mk('l2', '@BravoTwo', 'Moonshot is the one, load Moonshot before it runs.', 120),
    mk('l3', '@CharlieThree', 'Holding Moonshot through everything, diamond hands.', 240),
  ];
  const video = { videoId: 'vid-synthetic', title: 'Weeknight pasta, three ways',
    description: 'Cooking at home.', tags: ['cooking'] };
  const stats = new Map(comments.map(c => [c.authorChannelId, {
    handle: c.authorHandle, createdAt: new Date(NOW - 10 * 86400000).toISOString(),
    subscriberCount: 0, videoCount: 0 }]));
  const { candidates } = detectClusters({ video, comments, stats, now: NOW });
  const candidate = candidates.find(c => c.result.tier === tierWanted);
  assert.ok(candidate, `synthetic ${tierWanted} candidate (got ${candidates.map(c => c.result.tier)})`);
  const report = buildAlertReport({ video, channel: { title: 'Ledger and Logic' },
    candidate, detectedAt: NOW });
  return { candidate, report };
}

test('Likely tier: alert-only by default, holds only after creator opt-in', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps, 'likely@example.com');
  const user = await creatorUser(deps, cookie);
  await connectChannel(deps, cookie, 'mock-clean');
  const service = createService({ db: deps.db, youtube: deps.youtube, env: ENV,
    creatorClient: deps.creatorClient });
  const { candidate, report } = syntheticCandidate('likely');
  const videoRow = { video_id: 'vid-synthetic', channel_id: 'UCcryptoMock' };

  const before = await service.creator.handleCluster({ videoRow, candidate, report, now: NOW });
  assert.equal(before[0].code, 'ALERT_ONLY');
  assert.equal((await deps.db.find('held_comments')).length, 0);

  const settings = await handle(req('/creator/settings', cookie,
    { method: 'POST', body: form({ holdLikely: '1' }) }), ENV, deps);
  assert.equal(settings.status, 303);
  const after = await service.creator.handleCluster({ videoRow, candidate, report, now: NOW });
  assert.equal(after[0].held, 3);
  assert.equal((await deps.db.find('held_comments', { status: 'held' })).length, 3);
});

test('pause kill switch stops holds; resume restores', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps, 'pause@example.com');
  await creatorUser(deps, cookie);
  await connectChannel(deps, cookie, 'mock-clean');
  const service = createService({ db: deps.db, youtube: deps.youtube, env: ENV,
    creatorClient: deps.creatorClient });
  const { candidate, report } = syntheticCandidate('strong');
  const videoRow = { video_id: 'vid-synthetic', channel_id: 'UCcryptoMock' };

  await handle(req('/creator/settings', cookie,
    { method: 'POST', body: form({ paused: '1' }) }), ENV, deps);
  const paused = await service.creator.handleCluster({ videoRow, candidate, report, now: NOW });
  assert.equal(paused[0].code, 'AUTO_HOLD_PAUSED');
  assert.equal((await deps.db.find('held_comments')).length, 0);

  await handle(req('/creator/settings', cookie,
    { method: 'POST', body: form({ paused: '0' }) }), ENV, deps);
  const resumed = await service.creator.handleCluster({ videoRow, candidate, report, now: NOW });
  assert.equal(resumed[0].held, 3);
});

test('wrong channel: hard refusal to hold, audit-logged', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps, 'wrong@example.com');
  const user = await creatorUser(deps, cookie);
  await connectChannel(deps, cookie, 'mock-clean');
  const service = createService({ db: deps.db, youtube: deps.youtube, env: ENV,
    creatorClient: deps.creatorClient });
  const connection = await service.creator.getConnection(user.id);
  const { candidate, report } = syntheticCandidate('strong');
  const result = await service.creator.processForConnection(connection, {
    videoRow: { video_id: 'vid-synthetic', channel_id: 'UCtomBilyeuMock' },
    candidate, report, now: NOW });
  assert.equal(result.code, 'WRONG_CHANNEL');
  assert.equal(result.held, 0);
  assert.equal(moderationCalls(deps).length, 0);
  const audit = await deps.db.find('moderation_audit', { action: 'hold_refused' });
  assert.equal(audit.length, 1);
});

test('revoked token: auto-hold pauses, creator alerted, no crash, nothing held', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps, 'revoked@example.com');
  await creatorUser(deps, cookie);
  await connectChannel(deps, cookie, 'mock-revoked');
  const connection = (await deps.db.find('creator_connections'))[0];
  assert.equal(connection.status, 'error');
  assert.equal(connection.auto_hold_enabled, 0);
  assert.ok(connection.last_error.includes('alert-only until you reconnect'));
  assert.equal((await deps.db.find('held_comments', { status: 'held' })).length, 0);
  assert.equal((await deps.db.find('held_comments', { status: 'failed' })).length, 4);
  assert.equal((await deps.db.find('moderation_audit', { action: 'auto_hold_paused' })).length, 1);
  const page = await handle(req('/creator', cookie), ENV, deps);
  assert.ok((await page.text()).includes('token problem'));
});

test('moderation API failure: alert-only fallback, failure surfaced', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps, 'modfail@example.com');
  await creatorUser(deps, cookie);
  await connectChannel(deps, cookie, 'mock-modfail');
  const connection = (await deps.db.find('creator_connections'))[0];
  assert.equal(connection.status, 'connected');
  assert.ok(connection.last_error.includes('alert-only'));
  assert.equal((await deps.db.find('held_comments', { status: 'held' })).length, 0);
  assert.equal((await deps.db.find('held_comments', { status: 'failed' })).length, 4);
  assert.equal((await deps.db.find('moderation_audit', { action: 'hold_failed' })).length, 1);
});

test('quota exhausted: no moderation call, alert-only fallback', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps, 'quota@example.com');
  await creatorUser(deps, cookie);
  await connectChannel(deps, cookie, 'mock-clean');
  await deps.db.upsert('quota_usage',
    { day: NOW.toISOString().slice(0, 10), units: 10000, updated_at: NOW.toISOString() });
  const service = createService({ db: deps.db, youtube: deps.youtube, env: ENV,
    creatorClient: deps.creatorClient });
  const { candidate, report } = syntheticCandidate('strong');
  const result = await service.creator.handleCluster({
    videoRow: { video_id: 'vid-synthetic', channel_id: 'UCcryptoMock' },
    candidate, report, now: NOW });
  assert.equal(result[0].code, 'QUOTA_EXHAUSTED_LOCAL');
  assert.equal(moderationCalls(deps).length, 0);
  assert.equal((await deps.db.find('held_comments', { status: 'failed' })).length, 3);
});

test('disconnect revokes and deletes token; queue decisions then refuse', async () => {
  const deps = makeDeps();
  const cookie = await signIn(deps, 'bye@example.com');
  await creatorUser(deps, cookie);
  await connectChannel(deps, cookie, 'mock-tom');
  assert.equal((await deps.db.find('held_comments', { status: 'held' })).length, 4);
  const disconnect = await handle(req('/creator/disconnect', cookie,
    { method: 'POST', body: form({}) }), ENV, deps);
  assert.equal(disconnect.status, 303);
  const connection = (await deps.db.find('creator_connections'))[0];
  assert.equal(connection.status, 'disconnected');
  assert.equal(connection.refresh_token_ciphertext, null);
  assert.ok(deps.creatorClient.calls.some(c => c.method === 'oauth.revoke'));
  const decide = await handle(req('/creator/queue/decide', cookie,
    { method: 'POST', body: form({ commentId: 'cmt-wylie', decision: 'published' }) }), ENV, deps);
  assert.ok(decodeURIComponent(decide.headers.get('location')).includes('Reconnect'));
  assert.equal((await deps.db.find('held_comments', { status: 'held' })).length, 4,
    'held comments stay held until creator acts in Studio or reconnects');
});
