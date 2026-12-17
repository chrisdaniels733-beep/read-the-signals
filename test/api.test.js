// API end-to-end tests through the Worker handler with stub extraction.
// No network, no keys. Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const { handle } = require('../src/worker');
const limits = require('../src/limits');

// Minimal valid 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');

function checkRequest({ scenario = 'shrabyabarber', platform = 'YouTube', ip = '203.0.113.7' } = {}) {
  const form = new FormData();
  form.append('platform', platform);
  form.append('stubScenario', scenario);
  form.append('profile', new File([PNG], 'profile.png', { type: 'image/png' }));
  form.append('comment', new File([PNG], 'comment.png', { type: 'image/png' }));
  return new Request('http://localhost/api/check', {
    method: 'POST', body: form, headers: { 'cf-connecting-ip': ip },
  });
}

test('pages render', async () => {
  for (const [path, needle] of [['/', 'Read the Signals'], ['/check', 'Check an account'],
      ['/how-it-works', "what it can"], ['/terms', 'Draft — pending legal review'],
      ['/privacy', "keep your screenshots"]]) {
    const res = await handle(new Request('http://localhost' + path), {}, limits.memoryStore());
    assert.equal(res.status, 200, path);
    assert.ok((await res.text()).includes(needle), `${path} contains ${needle}`);
  }
});

test('checker flow end to end (stub): ShrabyaBarber', async () => {
  const res = await handle(checkRequest(), { ALLOW_STUB_EXTRACTION: '1' }, limits.memoryStore());
  assert.equal(res.status, 200);
  const { report, stub } = await res.json();
  assert.equal(stub, true);
  assert.equal(report.header, 'YouTube · @ShrabyaBarber · Several warning signs · Medium evidence');
  assert.equal(report.signals.find(s => s.id === 'S11').score, 2);
  assert.equal(report.signals.find(s => s.id === 'S5').score, 1);
});

test('checker flow end to end (stub): dxisymolinx regression', async () => {
  const res = await handle(checkRequest({ scenario: 'dxisymolinx', platform: 'Instagram' }),
    { ALLOW_STUB_EXTRACTION: '1' }, limits.memoryStore());
  const { report } = await res.json();
  assert.equal(report.header, 'Instagram · @dxisymolinx · Few warning signs · Medium evidence');
});

test('stub extraction refused without explicit enable', async () => {
  const res = await handle(checkRequest(), {}, limits.memoryStore());
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'EXTRACTION_NOT_CONFIGURED');
});

test('kill switch disables checks', async () => {
  const res = await handle(checkRequest(), { ALLOW_STUB_EXTRACTION: '1', KILL_SWITCH: '1' }, limits.memoryStore());
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'KILL_SWITCH');
});

test('global daily cap trips', async () => {
  const env = { ALLOW_STUB_EXTRACTION: '1', GLOBAL_CHECKS_PER_DAY: '1' };
  const store = limits.memoryStore();
  assert.equal((await handle(checkRequest(), env, store)).status, 200);
  const res = await handle(checkRequest({ ip: '203.0.113.8' }), env, store);
  assert.equal(res.status, 429);
  assert.equal((await res.json()).code, 'GLOBAL_DAILY_CAP');
});

test('non-image upload rejected by magic bytes', async () => {
  const form = new FormData();
  form.append('platform', 'Instagram');
  form.append('profile', new File([Buffer.from('not an image')], 'x.png', { type: 'image/png' }));
  const res = await handle(new Request('http://localhost/api/check', { method: 'POST', body: form }),
    { ALLOW_STUB_EXTRACTION: '1' }, limits.memoryStore());
  assert.equal(res.status, 415);
});

test('watchlist API requires sign-in (Milestone 2)', async () => {
  const res = await handle(new Request('http://localhost/api/watchlist', { method: 'POST' }), {}, limits.memoryStore());
  assert.equal(res.status, 401);
  const dash = await handle(new Request('http://localhost/dashboard'), {}, limits.memoryStore());
  assert.equal(dash.status, 303); // redirect to login
});
