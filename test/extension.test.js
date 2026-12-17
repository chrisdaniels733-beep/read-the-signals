// Extension tests (Milestone 3, v2 spec §10). Browser-level verification
// (real unpacked extension vs fixture pages, network capture, screenshots)
// is scripts/verify-extension.js; these tests pin the invariants that must
// hold in every commit: one shared rubric, minimal permissions, no network
// code in the scoring path, DOM-only tier behavior.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

test('rubric bundle is generated from src/ and current (no divergent fork)', () => {
  const { buildBundle } = require('../scripts/build-extension');
  assert.equal(read('extension/lib/rubric.js'), buildBundle(),
    'extension/lib/rubric.js is stale — run npm run build:extension');
});

test('bundled rubric matches src/cluster tiers under DOM-only conditions', () => {
  delete globalThis.RTSRubric;
  require('../extension/lib/rubric.js');
  const bundled = globalThis.RTSRubric;
  const { detectClusters } = require('../src/cluster');
  const { buildFixtures } = require('../src/mock-data');
  const now = new Date('2026-12-17T16:30:00Z');
  const fixtures = buildFixtures(now);
  const expected = { 'vid-tom-debt': 'strong', 'vid-gaming-build': 'strong', 'vid-crypto-review': null };
  for (const video of fixtures.videos) {
    const comments = fixtures.comments.filter(c => c.videoId === video.videoId);
    // DOM-only: no commenter stats (C6/C7), no cross-video history (C10).
    const args = { video, comments, stats: new Map(), history: [], now };
    const tiers = r => r.candidates.map(c => c.result.tier);
    assert.deepEqual(tiers(bundled.detectClusters(args)), tiers(detectClusters(args)),
      `${video.videoId}: bundle and src disagree`);
    const top = bundled.detectClusters(args).candidates[0];
    assert.equal(top ? top.result.tier : null, expected[video.videoId],
      `${video.videoId} DOM-only tier`);
  }
});

test('manifest: MV3, minimal permissions, youtube.com only, no remote code', () => {
  const m = JSON.parse(read('extension/manifest.json'));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual(m.permissions, ['storage']);
  assert.deepEqual(m.host_permissions, ['https://www.youtube.com/*']);
  assert.equal(m.content_scripts.length, 1);
  assert.deepEqual(m.content_scripts[0].matches, ['https://www.youtube.com/watch*']);
  assert.ok(!JSON.stringify(m).includes('<all_urls>'));
  assert.ok(!m.background, 'no background worker needed; toggle is storage-driven');
  for (const js of m.content_scripts[0].js) {
    assert.ok(fs.existsSync(path.join(root, 'extension', js)), `${js} exists`);
  }
});

test('scoring path contains no network code', () => {
  const banned = /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|\.ajax\s*\(/;
  for (const file of ['extension/content.js', 'extension/popup.js', 'extension/lib/rubric.js']) {
    assert.ok(!banned.test(read(file)), `${file} must not contain network APIs`);
  }
});

test('badge tiers and language rules are wired as specced', () => {
  const content = read('extension/content.js');
  assert.ok(content.includes("cand.result.tier === 'watch'"), 'Watch tier gets no badge');
  assert.ok(content.includes('not from YouTube'), 'disclosure present');
  assert.ok(content.includes('no comment data left this device'), 'local-only statement present');
  assert.ok(content.includes('never reports for you'), 'manual-report guidance present');
  const css = read('extension/content.css');
  assert.ok(/\.rts-badge-strong\s*\{[^}]*#b3261e/.test(css), 'Strong badge is red');
  assert.ok(/\.rts-badge-likely\s*\{[^}]*#e8710a/.test(css), 'Likely badge is orange');
  const popup = read('extension/popup.html');
  assert.ok(popup.includes('local-only') && popup.includes('no network calls for scoring'));
  assert.ok(popup.includes('https://readthesignals.com'), 'site link placeholder present');
});
