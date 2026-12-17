// Regression tests for the Dec 17 small-fixes pass: mobile nav markup,
// local-time timestamps, and the dev-server port/Origin bug that rejected
// real browser form posts at localhost:8787 with 403 BAD_ORIGIN.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { timeEl, loginPage } = require('../src/dashboard');
const { landingPage, checkPage } = require('../src/pages');

test('timestamps render as <time> with UTC instant + labeled UTC fallback', () => {
  // 17:04 UTC on Dec 17 = 11:04 AM CST; the client rewrites to local time.
  const html = timeEl('2026-12-17T17:04:00.000Z');
  assert.ok(html.includes('datetime="2026-12-17T17:04:00.000Z"'));
  assert.ok(html.includes('data-local-time'));
  assert.ok(html.includes('Dec 17, 2026'), html);
  assert.ok(html.includes('5:04 PM UTC'), html);
  // Garbage in, escaped text out — never a broken element.
  assert.equal(timeEl('not-a-date'), 'not-a-date');
  assert.equal(timeEl(null), '');
});

test('every page loads /app.js exactly once (local-time conversion site-wide)', () => {
  for (const html of [landingPage(), checkPage(null), loginPage({})]) {
    assert.equal(html.split('/app.js').length - 1, 1);
    assert.ok(html.includes('class="site-header"'));
    assert.ok(html.includes('>How it works</a>'));
  }
});

test('dev server accepts browser form posts at its documented port', async () => {
  const port = 18787;
  const base = `http://localhost:${port}`;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'dev-server.js')], {
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });
  const post = (p, fields, headers = {}) => fetch(base + p, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, ...headers },
    body: new URLSearchParams(fields).toString(),
  });
  try {
    // Wait for listen.
    for (let i = 0; ; i++) {
      try { if ((await fetch(base + '/health')).ok) break; } catch { /* not up yet */ }
      assert.ok(i < 50, 'dev server did not start');
      await new Promise(r => setTimeout(r, 100));
    }
    // Sign-in form post with a browser Origin header (the BAD_ORIGIN case).
    const login = await post('/account/login', { email: 'parent@example.com', adult: '1' });
    assert.equal(login.status, 200);
    const loginHtml = await login.text();
    const link = loginHtml.match(/\/account\/verify\?token=[\w-]+/);
    assert.ok(link, 'dev magic link rendered');
    // Magic-link verify sets the session cookie.
    const verify = await fetch(base + link[0], { redirect: 'manual' });
    assert.equal(verify.status, 303);
    const cookie = verify.headers.get('set-cookie').split(';')[0];
    // Add-channel form post, again with Origin, must not 403.
    const add = await post('/api/watchlist', { channel: '@TomBilyeu', label: '' }, { cookie });
    assert.equal(add.status, 303);
    const dash = await fetch(base + '/dashboard', { headers: { cookie } });
    assert.equal(dash.status, 200);
    const dashHtml = await dash.text();
    assert.ok(dashHtml.includes('Strong promotion pattern'));
    assert.ok(dashHtml.includes('data-local-time'), 'alert timestamp is localizable');
  } finally {
    child.kill();
  }
});
