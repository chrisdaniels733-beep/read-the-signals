// Read the Signals — Cloudflare Worker entry (Milestone 1).
// Routes: / (landing), /check (checker flow), /how-it-works, /terms,
// /privacy, /health, POST /api/check. Static assets (/app.js, /styles.css)
// are served by the Workers Assets binding in production and by the local
// dev server in development.
//
// Milestone 2 (watchlist) and 3 (extension) mount alongside this handler;
// the account/watchlist data model is designed in src/schema.sql and
// docs/architecture.md. No watchlist polling exists yet, by design.
//
// Privacy: screenshots live only in request memory. There is no
// checked-accounts table anywhere in this system.

const { buildReport } = require('./engine');
const { extractFields } = require('./extraction');
const limits = require('./limits');
const { validateUpload } = require('./uploads');
const pages = require('./pages');

const html = (body, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
const json = (obj, status = 200, headers = {}) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...headers } });

function deviceIdFrom(request) {
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)rts_device=([A-Za-z0-9-]{8,64})/);
  return m ? m[1] : null;
}

async function handleCheck(request, env, store) {
  const cfg = limits.config(env);
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
  let deviceId = deviceIdFrom(request);
  const setCookie = deviceId ? null
    : `rts_device=${crypto.randomUUID()}; Path=/; Max-Age=86400; SameSite=Lax; HttpOnly`;
  if (!deviceId) deviceId = setCookie.match(/rts_device=([A-Za-z0-9-]+)/)[1];
  const cookieHeaders = setCookie ? { 'set-cookie': setCookie } : {};

  const limit = await limits.checkLimits(store, cfg, { ip, deviceId });
  if (!limit.ok) return json({ error: limit.message, code: limit.code }, limit.status, cookieHeaders);

  let form;
  try { form = await request.formData(); }
  catch { return json({ error: 'Expected a multipart form upload.', code: 'BAD_FORM' }, 400, cookieHeaders); }

  const turnstile = await limits.verifyTurnstile(cfg, form.get('cf-turnstile-response'), ip);
  if (!turnstile.ok) return json({ error: turnstile.message, code: turnstile.code }, turnstile.status, cookieHeaders);

  const platform = String(form.get('platform') || 'Not sure');
  let images;
  try {
    const profile = await validateUpload(form.get('profile'), 'Profile screenshot');
    if (!profile) return json({ error: 'A profile screenshot is required.', code: 'PROFILE_REQUIRED' }, 400, cookieHeaders);
    const about = await validateUpload(form.get('about'), 'About-panel screenshot');
    const comment = await validateUpload(form.get('comment'), 'Comment screenshot');
    images = [profile, about, comment].filter(Boolean);
  } catch (e) {
    return json({ error: e.message, code: e.code || 'UPLOAD_INVALID' }, e.status || 400, cookieHeaders);
  }

  let extraction;
  try {
    extraction = await extractFields(env, images, {
      requestedPlatform: platform,
      stubScenario: String(form.get('stubScenario') || ''),
    });
  } catch (e) {
    if (e.code === 'EXTRACTION_NOT_CONFIGURED')
      return json({ error: 'The checker is not configured yet (no vision provider). See README config section.', code: e.code }, 503, cookieHeaders);
    return json({ error: 'Could not read that screenshot. Try a sharper, full-size screenshot.', code: 'EXTRACTION_FAILED' }, 502, cookieHeaders);
  } finally {
    images = null; // bytes go out of scope; nothing was stored
  }

  const fields = extraction.fields;
  const hasProfile = fields.username || fields.counts.followers != null || fields.counts.posts != null || fields.photo.present != null;
  if (!hasProfile && !fields.comment) {
    return json({
      error: 'This doesn\u2019t look like a profile page. Screenshot the profile itself — username, photo, and counts in frame — and try again.',
      code: 'NOT_A_PROFILE',
    }, 422, cookieHeaders);
  }

  const report = buildReport(fields);
  await limits.recordCheck(store, cfg, { ip, deviceId });
  return json({ report, stub: extraction.stub }, 200, cookieHeaders);
}

async function handle(request, env = {}, store) {
  const url = new URL(request.url);
  const path = url.pathname;
  store = store || (env.RATE_LIMIT_KV ? limits.kvStore(env.RATE_LIMIT_KV) : limits.memoryStore());

  if (request.method === 'GET') {
    if (path === '/') return html(pages.landingPage());
    if (path === '/check') return html(pages.checkPage(env.TURNSTILE_SITE_KEY || null));
    if (path === '/how-it-works') return html(pages.howItWorksPage());
    if (path === '/terms') return html(pages.termsPage());
    if (path === '/privacy') return html(pages.privacyPage());
    if (path === '/health') return json({ ok: true, service: 'read-the-signals', milestone: 1 });
    // Milestone 2 mount point: account + watchlist routes land here.
    if (path.startsWith('/api/watchlist') || path.startsWith('/account'))
      return json({ error: 'Watchlist accounts are Milestone 2 and not built yet.', code: 'NOT_BUILT' }, 501);
  }
  if (request.method === 'POST' && path === '/api/check') return handleCheck(request, env, store);
  return html('<h1>Not found</h1><p><a href="/">Read the Signals</a></p>', 404);
}

module.exports = { handle };
// Cloudflare Workers entry (wrangler main). Guarded so Node tests can
// require this file without a Workers runtime.
if (typeof addEventListener === 'function' && typeof Response !== 'undefined' && !globalThis.process?.versions?.node) {
  addEventListener('fetch', event => event.respondWith(handle(event.request, globalThis.__ENV__ || {})));
}
