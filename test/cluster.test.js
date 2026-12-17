// Cluster rubric tests (Milestone 2, v2 spec §3/§8).
// Fixtures are modeled shapes + the transcribed real Tom Bilyeu cluster.
// Precision numbers here describe fixture behavior, not a real-world rate.
const test = require('node:test');
const assert = require('node:assert');
const { detectClusters, buildAlertReport } = require('../src/cluster');
const { buildFixtures } = require('../src/mock-data');

const NOW = new Date('2026-12-17T16:30:00Z');
const fixtures = buildFixtures(NOW);
const stats = new Map(Object.entries(fixtures.commenterStats));
const run = videoId => {
  const video = fixtures.videos.find(v => v.videoId === videoId);
  const comments = fixtures.comments.filter(c => c.videoId === videoId);
  return { video, comments, ...detectClusters({ video, comments, stats, now: NOW }) };
};

test('Tom Bilyeu regression fixture flags Strong with hard-tell evidence', () => {
  const { candidates } = run('vid-tom-debt');
  assert.ok(candidates.length >= 1);
  const top = candidates[0];
  assert.equal(top.entity.key, 'vexorum');
  assert.equal(top.result.tier, 'strong');
  const fired = top.result.signals.filter(s => s.fired).map(s => s.id);
  for (const id of ['C1', 'C2', 'C4', 'C9']) assert.ok(fired.includes(id), `${id} fired`);
  assert.ok(top.related.some(c => c.id === 'cmt-shrabya'), 'Quanturium promo shown as related');
});

test('alert report: evidence, innocent explanations, no banned claims', () => {
  const { video, candidates } = run('vid-tom-debt');
  const report = buildAlertReport({
    video, channel: { title: 'Tom Bilyeu' }, candidate: candidates[0], detectedAt: NOW });
  assert.equal(report.tierLabel, 'Strong promotion pattern');
  assert.ok(report.evidence.some(e => e.text.includes('&quot;')));
  assert.ok(report.evidence.every(e => e.deepLink.includes('youtube.com/watch')));
  assert.ok(report.signalsFired.every(s => s.innocent.length > 0));
  assert.ok(report.unknowable.length >= 3);
  assert.equal(report.validation.ok, true, JSON.stringify(report.validation.hits));
  assert.ok(!/\d+(\.\d+)?\s*%/.test(report.shortVersion), 'no percentages');
  assert.ok(report.disclosure.includes('not from YouTube'));
});

test('gaming free-currency lure cluster flags Strong (kids/gaming pack)', () => {
  const { candidates } = run('vid-gaming-build');
  assert.ok(candidates.length >= 1);
  assert.equal(candidates[0].entity.key, 'free-currency-lure');
  assert.equal(candidates[0].result.tier, 'strong');
});

test('clean crypto discussion: entity is the topic, suppression blocks alert', () => {
  const { candidates } = run('vid-crypto-review');
  assert.equal(candidates.filter(c => c.result.tier === 'strong' || c.result.tier === 'likely').length, 0);
});

// --- modeled clean-community shapes (v2 spec §5) ---
const MIN = 60000;
const mkVideo = (over = {}) => ({ videoId: 'v-clean', title: 'Sunday build challenge',
  description: 'Family build day. Winner announced Friday, enter in comments!',
  tags: ['gaming'], channelTitle: 'BlockQuest Family', ...over });
const mk = (id, handle, text, atMin, likes = 5) => ({ id, authorChannelId: 'UC' + id,
  authorHandle: handle, text, likeCount: likes,
  publishedAt: new Date(NOW - 180 * MIN + atMin * MIN).toISOString() });
const agedStats = comments => new Map(comments.map(c => [c.authorChannelId,
  { handle: c.authorHandle, createdAt: '2023-01-01T00:00:00Z', subscriberCount: 120, videoCount: 4 }]));

const cleanCases = {
  'fan copypasta, no promoted entity': () => {
    const comments = [0, 1, 2, 3].map(i => mk('f' + i, '@fan' + i,
      'the loop de loop at the end had me crying laughing every single time', 10 + i * 3, 20));
    return { video: mkVideo(), comments };
  },
  'creator giveaway, entry format in description': () => {
    const comments = [0, 1, 2, 3].map(i => mk('g' + i, '@viewer' + i,
      'Entering the giveaway, winner announced Friday, fingers crossed!', 10 + i * 2, 3));
    return { video: mkVideo(), comments };
  },
  'non-English handles, ordinary discussion': () => {
    const comments = [
      mk('n1', '@SofíaRamírez', 'El puente que construyeron es increíble, saludos desde México', 10, 15),
      mk('n2', '@MateuszKowalski', 'Świetna robota, pozdrowienia z Polski, czekam na następny odcinek', 14, 11),
      mk('n3', '@YukiTanaka', 'すごい建築でした！次の動画も楽しみにしています', 19, 9),
      mk('n4', '@AhmedHassan', 'عمل رائع، أتابعكم منذ سنة كاملة', 25, 7),
    ];
    return { video: mkVideo(), comments };
  },
  'small channel, few ordinary comments': () => {
    const comments = [
      mk('s1', '@neighborbob', 'Nice work on the roof section this week.', 10, 2),
      mk('s2', '@gardengal', 'What wood did you use for the frame?', 40, 1),
      mk('s3', '@timbuilds', 'Tried this Saturday, worked great.', 90, 4),
    ];
    return { video: mkVideo(), comments };
  },
  'single promotional comment never alerts': () => {
    const comments = [
      mk('p1', '@ShrabyaBarber', 'Holding Quanturium through thick and thin. This project has diamond hands potential', 10, 0),
      mk('p2', '@regularviewer', 'Great episode, the debt section was clear.', 20, 8),
      mk('p3', '@anotherregular', 'Timestamp for the interest part anyone?', 30, 3),
    ];
    return { video: mkVideo({ title: 'Debt and interest explained', description: 'Household debt basics.' }), comments };
  },
  'pair of promo comments never alerts': () => {
    const comments = [
      mk('q1', '@WylieRestrepo', 'Tired of holding bags? Drop them and load Vexorum.', 10, 0),
      mk('q2', '@DzielakTarallo', 'Everyone talks about utility, Vexorum is actually building it.', 12, 0),
      mk('q3', '@regularviewer', 'Great episode, the debt section was clear.', 20, 8),
    ];
    return { video: mkVideo({ title: 'Debt and interest explained', description: 'Household debt basics.' }), comments };
  },
};

for (const [name, build] of Object.entries(cleanCases)) {
  test(`clean fixture does not flag Strong/Likely: ${name}`, () => {
    const { video, comments } = build();
    const { candidates } = detectClusters({ video, comments, stats: agedStats(comments), now: NOW });
    const alerting = candidates.filter(c => c.result.tier === 'strong' || c.result.tier === 'likely');
    assert.equal(alerting.length, 0,
      JSON.stringify(candidates.map(c => ({ e: c.entity?.key, tier: c.result.tier }))));
  });
}

test('fixture-set precision accounting (modeled, not real-world)', () => {
  const positives = ['vid-tom-debt', 'vid-gaming-build'];
  const strongPositives = positives.filter(id =>
    run(id).candidates.some(c => c.result.tier === 'strong')).length;
  let strongFalse = 0, likelyFalse = 0, negatives = 0;
  const { candidates } = run('vid-crypto-review');
  negatives++;
  strongFalse += candidates.filter(c => c.result.tier === 'strong').length;
  likelyFalse += candidates.filter(c => c.result.tier === 'likely').length;
  for (const build of Object.values(cleanCases)) {
    const { video, comments } = build();
    const r = detectClusters({ video, comments, stats: agedStats(comments), now: NOW });
    negatives++;
    strongFalse += r.candidates.filter(c => c.result.tier === 'strong').length;
    likelyFalse += r.candidates.filter(c => c.result.tier === 'likely').length;
  }
  // Exact fixture outcomes, reported honestly in the milestone summary.
  assert.equal(strongPositives, 2, 'both modeled promotion clusters flag Strong');
  assert.equal(strongFalse, 0, `no Strong false alerts across ${negatives} clean fixtures`);
  assert.equal(likelyFalse, 0, `no Likely false alerts across ${negatives} clean fixtures`);
});
