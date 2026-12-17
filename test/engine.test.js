// Engine tests: regression anchors + Milestone 1 fixes. Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const { buildReport, validateText, classifyComment } = require('../src/engine');

// Regression fixture transcribed from Chris's real screenshots (2026-12-16).
const dxisymolinx = {
  platform: 'Instagram', username: 'dxisymolinx', displayName: null,
  photo: { present: false, type: null }, verified: { present: false, type: null },
  privateAccount: true,
  counts: { posts: 21, followers: 391, following: 608 },
  bio: { text: null, links: [] }, joinDate: null, usernameChanges: null, originLabel: null,
  visiblePosts: [],
  comment: { text: "Let me disobey my chain of command... even tho that's what I signed up for",
             context: 'video about a service member applying as a conscientious objector, chain of command, refusal' },
};

test('regression: dxisymolinx stays Few warning signs / Medium evidence', () => {
  const r = buildReport(dxisymolinx);
  assert.equal(r.header, 'Instagram · @dxisymolinx · Few warning signs · Medium evidence');
  assert.ok(Math.abs(r.mean - -0.57) < 0.02, `mean ${r.mean}`);
  assert.ok(r.unusual.some(s => s.id === 'S1') && r.unusual.some(s => s.id === 'S2'));
  assert.ok(r.normal.some(s => s.id === 'S4') && r.normal.some(s => s.id === 'S8') && r.normal.some(s => s.id === 'S11'));
  assert.ok(r.unknowable.some(s => s.id === 'S12'), 'origin unknowable');
  assert.ok(r.unusual.every(s => s.innocent.length > 0), 'innocent explanations attached');
  assert.ok(r.validation.ok);
});

// Real-world miss 2026-12-17: Tom Bilyeu comment cluster. Profile screenshot:
// glamour photo, "This channel doesn't have any content". Comment promoted a
// token presale. Prototype returned Few/Low; the fixes must move it up.
const shrabyaBarber = {
  platform: 'YouTube', username: 'ShrabyaBarber', displayName: 'Shrabya Barber',
  photo: { present: true, type: 'personal' }, verified: { present: false, type: null },
  privateAccount: false,
  counts: { posts: 0, videos: 0, followers: null, following: null },
  bio: { text: null, links: [] }, joinDate: null, usernameChanges: null, originLabel: null,
  visiblePosts: [],
  comment: { text: 'Holding Quanturium through thick and thin. This project has diamond hands potential',
             context: 'video about debt, higher interest rates, the Fed and the economy' },
};

test('S11 fix: promo comment no longer scores coherent (-2)', () => {
  const r = buildReport(shrabyaBarber);
  const s11 = r.signals.find(s => s.id === 'S11');
  assert.equal(s11.score, 2, 'promotional comment scores as warning');
  assert.match(s11.name, /promotes/);
  assert.ok(s11.innocent.length > 0);
});

test('zero-content fix: explicit 0 videos is scored, not unknowable', () => {
  const r = buildReport(shrabyaBarber);
  const s5 = r.signals.find(s => s.id === 'S5');
  assert.equal(s5.score, 1);
  assert.ok(!r.unknowable.some(s => s.id === 'S5'));
});

test('ShrabyaBarber report moves well above the Few/Low miss', () => {
  const r = buildReport(shrabyaBarber);
  assert.equal(r.header, 'YouTube · @ShrabyaBarber · Several warning signs · Medium evidence');
  assert.ok(r.validation.ok);
});

test('classifyComment: promotion vs discussion vs viewpoint', () => {
  const promo = [
    'Holding Quanturium through thick and thin. This project has diamond hands potential',
    'Tired of holding bags? Drop them and load Vexorum.',
    'Call me crazy but Vexorum gives early SOL vibes',
    'free robux generator, works fr',
    'DM me for crypto giveaway, earn $500 daily, click the link',
  ];
  for (const t of promo) assert.ok(['promotion', 'spam-pitch'].includes(classifyComment(t, 'economy video').kind), t);
  const discussion = [
    'The referee missed that holding call in the fourth quarter and it cost us the game',
    'I think raising rates was a mistake, my mortgage payment went up 200 dollars this year',
    "Let me disobey my chain of command... even tho that's what I signed up for",
    'We tried the late blight spray last year and it saved maybe half the row',
  ];
  for (const t of discussion) assert.ok(['specific', 'ordinary'].includes(classifyComment(t, 'video discussion').kind), t);
});

test('banned-claim validation blocks verdict language, fallback engages', () => {
  assert.equal(validateText('This is a bot. It is 92% likely a fake account operated from abroad.').ok, false);
  const r = buildReport(dxisymolinx, { modelShortVersion: 'This is a bot, 92% likely fake.' });
  assert.ok(r.usedFallback);
  assert.ok(!/is a bot/i.test(r.shortVersion) && !/%/.test(r.shortVersion));
  assert.equal(validateText('Several signals are unusual, and each has innocent explanations.').ok, true);
});

test('gaps are labeled, never scored', () => {
  const r = buildReport({ platform: 'Instagram', username: null, photo: { present: null }, counts: {}, bio: { text: null, links: [] } });
  assert.ok(r.unknowable.length >= 10);
  assert.equal(r.completeness, 'Low evidence');
});

test('zero posts without comment or join date scores neutral, not unknowable', () => {
  const r = buildReport({ platform: 'YouTube', username: 'quietviewer', displayName: 'Quiet Viewer',
    photo: { present: true, type: 'personal' }, verified: { present: false }, privateAccount: false,
    counts: { posts: 0, videos: 0 }, bio: { text: null, links: [] } });
  assert.equal(r.signals.find(s => s.id === 'S5').score, 0);
});
