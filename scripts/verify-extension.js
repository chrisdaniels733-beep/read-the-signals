// Verify the Milestone 3 extension end to end in headless Chromium:
// the real unpacked extension runs against fixture comment pages served as
// www.youtube.com/watch (host-resolver mapping to a local server), badges
// are asserted, the evidence panel is opened, network traffic is captured
// (scoring must make zero requests), the popup toggle is exercised, and
// preview screenshots are saved.
//
// Usage: npm run verify:extension [-- <screenshot-dir>]
// Requires a Chromium/Chrome binary (CHROME_BIN env, else Playwright cache,
// else PATH). Local only; nothing is published.
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const extDir = path.join(root, 'extension');
const fixtureDir = path.join(root, 'test/extension-fixtures');
const shotDir = process.argv[2] ||
  path.join(os.homedir(), 'workspace/your_files/bot-checker-research/milestone3-preview');
const DEBUG_PORT = 9333;

function findChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1208/chrome-linux64/chrome'),
    '/opt/meta-chromium/chrome',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  for (const name of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) {
    try { return execFileSync('which', [name], { encoding: 'utf8' }).trim(); } catch {}
  }
  throw new Error('No Chromium binary found (set CHROME_BIN)');
}

const FIXTURES = { tom: 'tom-bilyeu.html', gaming: 'gaming-lure.html', clean: 'clean-community.html' };
function startServer() {
  // Throwaway self-signed cert for www.youtube.com; Chrome is launched with
  // --ignore-certificate-errors. The content script matches https:// only,
  // exactly as in production.
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-cert-'));
  const key = path.join(certDir, 'key.pem'), cert = path.join(certDir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', key, '-out', cert, '-days', '1',
    '-subj', '/CN=www.youtube.com',
    '-addext', 'subjectAltName=DNS:www.youtube.com'], { stdio: 'ignore' });
  return new Promise(resolve => {
    const server = https.createServer(
      { key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
      const url = new URL(req.url, 'http://www.youtube.com');
      if (url.pathname === '/fixture.css') {
        res.writeHead(200, { 'content-type': 'text/css' });
        return res.end(fs.readFileSync(path.join(fixtureDir, 'fixture.css')));
      }
      if (url.pathname === '/watch' && FIXTURES[url.searchParams.get('v')]) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(fs.readFileSync(path.join(fixtureDir, FIXTURES[url.searchParams.get('v')])));
      }
      res.writeHead(404); res.end('not found');
    });
    server.listen(443, '127.0.0.1', () => resolve(server));
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, what, timeoutMs = 15000) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for ' + what);
    await sleep(250);
  }
}

// Minimal CDP client over the built-in WebSocket (Node 22+).
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = new Map();
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
      }
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    return new CDP(ws);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('evaluate failed: ' +
      JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails));
    return r.result.value;
  }
  async navigate(url) {
    await this.send('Page.navigate', { url });
    await waitFor(async () =>
      (await this.evaluate('document.readyState')) === 'complete', 'load ' + url);
  }
  async screenshot(file, { fullPage = false, clip = null } = {}) {
    const params = { format: 'png', captureBeyondViewport: fullPage };
    if (clip) params.clip = { ...clip, scale: 1 };
    else if (fullPage) {
      const m = await this.send('Page.getLayoutMetrics');
      const size = m.cssContentSize || m.contentSize;
      params.clip = { x: 0, y: 0, width: Math.ceil(size.width),
        height: Math.ceil(size.height), scale: 1 };
    }
    const r = await this.send('Page.captureScreenshot', params);
    fs.mkdirSync(shotDir, { recursive: true });
    fs.writeFileSync(path.join(shotDir, file), Buffer.from(r.data, 'base64'));
    return file;
  }
}

function unpackedExtensionId(dir) {
  const hex = crypto.createHash('sha256').update(dir, 'utf8').digest('hex').slice(0, 32);
  return [...hex].map(ch => String.fromCharCode(97 + parseInt(ch, 16))).join('');
}

async function main() {
  const chromeBin = findChrome();
  const server = await startServer();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-ext-profile-'));
  const chrome = spawn(chromeBin, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run',
    '--disable-dev-shm-usage',
    `--user-data-dir=${profile}`,
    `--load-extension=${extDir}`,
    `--disable-extensions-except=${extDir}`,
    '--host-resolver-rules=MAP www.youtube.com 127.0.0.1',
    '--ignore-certificate-errors',
    '--no-proxy-server',
    `--remote-debugging-port=${DEBUG_PORT}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let chromeErr = '';
  chrome.stderr.on('data', d => { chromeErr += d; });

  const results = { screenshots: [], checks: {} };
  const check = (name, cond, detail) => {
    results.checks[name] = detail ? { pass: !!cond, detail } : !!cond;
    if (!cond) throw new Error(`CHECK FAILED: ${name} ${detail ? JSON.stringify(detail) : ''}`);
  };

  try {
    await waitFor(async () => {
      try { return (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)).ok; }
      catch { return false; }
    }, 'chrome debugging port');
    const target = await (await fetch(
      `http://127.0.0.1:${DEBUG_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
    const cdp = await CDP.connect(target.webSocketDebuggerUrl);
    const requests = [];
    cdp.on('Network.requestWillBeSent', p => requests.push(p.request.url));
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride',
      { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

    const badgeInfo = () => cdp.evaluate(`[...document.querySelectorAll('.rts-badge')].map(b => ({
      tier: b.dataset.rtsTier, entity: b.dataset.rtsEntity, text: b.textContent.trim(),
      handle: b.closest('ytd-comment-thread-renderer')?.querySelector('#author-text')?.textContent.trim()
    }))`);

    // --- Tom Bilyeu fixture: Strong/red badges + evidence panel ---
    await cdp.navigate('https://www.youtube.com/watch?v=tom');
    await waitFor(async () => (await badgeInfo()).length >= 3, 'tom badges');
    const tomBadges = await badgeInfo();
    check('tom: 3 Strong badges', tomBadges.length === 3 &&
      tomBadges.every(b => b.tier === 'strong' && b.entity === 'vexorum'), tomBadges);
    check('tom: badged handles are the cluster',
      ['@VlastimilKasum', '@WylieRestrepo', '@DzielakTarallo']
        .every(h => tomBadges.some(b => b.handle === h)), tomBadges);
    results.screenshots.push(await cdp.screenshot('01-tom-bilyeu-badges.png', { fullPage: true }));

    await cdp.evaluate(`document.querySelector('.rts-badge').click()`);
    const panelText = await waitFor(() => cdp.evaluate(
      `document.getElementById('rts-panel-host')?.shadowRoot?.textContent || ''`), 'evidence panel');
    check('panel: tier + entity + markup leak evidence',
      panelText.includes('Strong promotion pattern') && panelText.includes('Vexorum') &&
      panelText.includes('&quot;'));
    check('panel: innocent explanations + unknowable + disclosure',
      panelText.includes('Innocent explanations') &&
      panelText.includes("What can't be known") &&
      panelText.includes('not from YouTube') &&
      panelText.includes('no comment data left this device'));
    check('panel: related Quanturium promotion shown',
      panelText.includes('Related promotion') && panelText.includes('Quanturium'));
    check('panel: not-visible signals labeled',
      panelText.includes('not visible from this page'));
    check('panel: no percentages / verdict language',
      !/\d+(\.\d+)?\s*%/.test(panelText) && !/\bbot(s)?\b/i.test(panelText));
    results.screenshots.push(await cdp.screenshot('02-tom-bilyeu-evidence-panel.png'));
    await cdp.evaluate(
      `document.getElementById('rts-panel-host').shadowRoot.querySelector('.close').click()`);

    // Re-score on DOM mutation must make zero network requests.
    const beforeMutation = requests.length;
    await cdp.evaluate(`(() => {
      const t = document.querySelector('ytd-comment-thread-renderer').cloneNode(true);
      t.querySelector('#author-text').textContent = '@lateviewer';
      t.querySelector('#content-text').textContent = 'Catching up on this one, thanks for posting.';
      t.querySelectorAll('.rts-badge').forEach(b => b.remove());
      document.getElementById('comments').prepend(t);
    })()`);
    await sleep(2000);
    check('rescore after mutation: zero new network requests',
      requests.length === beforeMutation, requests.slice(beforeMutation));
    check('badges survive rescore', (await badgeInfo()).length === 3);

    // --- Gaming lure fixture: Strong badges ---
    await cdp.navigate('https://www.youtube.com/watch?v=gaming');
    await waitFor(async () => (await badgeInfo()).length >= 3, 'gaming badges');
    const gamingBadges = await badgeInfo();
    check('gaming: 3 Strong free-currency badges', gamingBadges.length === 3 &&
      gamingBadges.every(b => b.tier === 'strong' && b.entity === 'free-currency-lure'),
      gamingBadges);
    results.screenshots.push(await cdp.screenshot('03-gaming-lure-badges.png', { fullPage: true }));
    await cdp.evaluate(`document.querySelector('.rts-badge').click()`);
    const gamingPanel = await waitFor(() => cdp.evaluate(
      `document.getElementById('rts-panel-host')?.shadowRoot?.textContent || ''`), 'gaming panel');
    check('gaming panel: lure evidence + manual-report guidance',
      gamingPanel.includes('free in-game currency lure') &&
      gamingPanel.includes('never reports for you'));
    results.screenshots.push(await cdp.screenshot('04-gaming-lure-evidence-panel.png'));

    // --- Clean community fixture: no badges ---
    await cdp.navigate('https://www.youtube.com/watch?v=clean');
    await sleep(2500); // give the scanner its chance to (not) badge
    const cleanBadges = await badgeInfo();
    check('clean: zero badges', cleanBadges.length === 0, cleanBadges);
    results.screenshots.push(await cdp.screenshot('05-clean-community-no-badges.png', { fullPage: true }));

    // --- Popup + toggle ---
    const extId = unpackedExtensionId(extDir);
    await cdp.navigate(`chrome-extension://${extId}/popup.html`);
    const popupText = await cdp.evaluate('document.body.textContent');
    check('popup: plain-English + local-only privacy',
      popupText.includes('local-only') && popupText.includes('no network calls for scoring') &&
      popupText.includes('readthesignals.com'));
    results.screenshots.push(await cdp.screenshot('06-popup.png',
      { clip: { x: 0, y: 0, width: 380, height: 820 } }));

    await cdp.evaluate(`document.getElementById('enabled').click()`); // off
    await sleep(400);
    await cdp.navigate('https://www.youtube.com/watch?v=tom');
    await sleep(2500);
    check('toggle off: no badges', (await badgeInfo()).length === 0);
    await cdp.navigate(`chrome-extension://${extId}/popup.html`);
    await cdp.evaluate(`document.getElementById('enabled').click()`); // back on
    await sleep(400);
    await cdp.navigate('https://www.youtube.com/watch?v=tom');
    await waitFor(async () => (await badgeInfo()).length >= 3, 'badges return after toggle on');
    check('toggle on: badges return', true);

    // --- Network audit: only the local fixture document + its CSS ---
    const httpRequests = requests.filter(u => /^https?:/.test(u));
    const unexpected = httpRequests.filter(u => {
      const url = new URL(u);
      return url.hostname !== 'www.youtube.com' ||
        !['/watch', '/fixture.css', '/favicon.ico'].includes(url.pathname);
    });
    check('network: only fixture page + css requests, nothing external',
      unexpected.length === 0, { total: httpRequests.length, unexpected });
    results.network = { totalHttpRequests: httpRequests.length, urls: [...new Set(httpRequests)] };

    console.log(JSON.stringify(results, null, 2));
    console.log('VERIFY-EXTENSION: ALL CHECKS PASSED');
  } catch (err) {
    console.error(JSON.stringify(results, null, 2));
    console.error('chrome stderr (tail):', chromeErr.slice(-2000));
    throw err;
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

main().catch(err => { console.error(err.message); process.exit(1); });
