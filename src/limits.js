// Rate limiting + spend caps (launch plan §4). Defense in depth, cheapest first.
//
// Storage: a KV-compatible async store ({get, put}). In production this is
// Cloudflare KV (binding RATE_LIMIT_KV); locally it is an in-memory map.
// Counters only — no checked usernames, no screenshot data, ever.
//
// Config (env, all optional with launch-plan defaults):
//   KILL_SWITCH=1                 disable the check endpoint instantly
//   FREE_CHECKS_PER_DAY=3         per user (IP + device cookie)
//   IP_CHECKS_PER_DAY=10          absolute per-IP ceiling
//   IP_BURST_PER_MINUTE=5
//   GLOBAL_CHECKS_PER_DAY=1000    viral circuit-breaker
//   MONTHLY_BUDGET_USD=40         app-level budget counter cap
//   EST_COST_PER_CHECK_USD=0.01   planning rate (launch plan §3)
//   TURNSTILE_SECRET_KEY          enables Turnstile verification when set

function memoryStore() {
  const map = new Map();
  return {
    async get(key) {
      const e = map.get(key);
      if (!e || e.expires < Date.now()) { map.delete(key); return null; }
      return e.value;
    },
    async put(key, value, { expirationTtl } = {}) {
      map.set(key, { value: String(value), expires: Date.now() + (expirationTtl || 86400) * 1000 });
    },
  };
}

function kvStore(kv) {
  return {
    get: key => kv.get(key),
    put: (key, value, opts) => kv.put(key, String(value), opts),
  };
}

const num = (env, key, dflt) => {
  const v = Number(env && env[key]);
  return Number.isFinite(v) && v > 0 ? v : dflt;
};

function config(env = {}) {
  return {
    killSwitch: env.KILL_SWITCH === '1',
    freePerDay: num(env, 'FREE_CHECKS_PER_DAY', 3),
    ipPerDay: num(env, 'IP_CHECKS_PER_DAY', 10),
    burstPerMinute: num(env, 'IP_BURST_PER_MINUTE', 5),
    globalPerDay: num(env, 'GLOBAL_CHECKS_PER_DAY', 1000),
    monthlyBudgetUsd: num(env, 'MONTHLY_BUDGET_USD', 40),
    estCostPerCheckUsd: num(env, 'EST_COST_PER_CHECK_USD', 0.01),
    turnstileSecret: env.TURNSTILE_SECRET_KEY || null,
  };
}

const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);
const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
const minuteKey = (d = new Date()) => d.toISOString().slice(0, 16);

async function incr(store, key, ttlSeconds) {
  const current = Number((await store.get(key)) || 0);
  const next = current + 1;
  await store.put(key, next, { expirationTtl: ttlSeconds });
  return next;
}
async function peek(store, key) { return Number((await store.get(key)) || 0); }

// Returns { ok: true } or { ok: false, status, code, message }.
// Does not increment: call recordCheck() only after a check actually runs,
// so rejected uploads and extraction failures don't burn the user's quota.
async function checkLimits(store, cfg, { ip, deviceId }) {
  if (cfg.killSwitch) return { ok: false, status: 503, code: 'KILL_SWITCH', message: 'Checks are paused right now. Please try again later.' };

  const today = dayKey();
  const [globalToday, ipToday, deviceToday, burst, monthSpend] = await Promise.all([
    peek(store, `global:${today}`),
    peek(store, `ip:${today}:${ip}`),
    deviceId ? peek(store, `device:${today}:${deviceId}`) : 0,
    peek(store, `burst:${minuteKey()}:${ip}`),
    peek(store, `spend-usd:${monthKey()}`),
  ]);

  if (monthSpend >= cfg.monthlyBudgetUsd)
    return { ok: false, status: 503, code: 'MONTHLY_BUDGET_CAP', message: 'This month\u2019s free checks are used up. Back next month — the cap keeps the tool free and sustainable.' };
  if (globalToday >= cfg.globalPerDay)
    return { ok: false, status: 429, code: 'GLOBAL_DAILY_CAP', message: 'Today\u2019s free checks are used up — back tomorrow.' };
  if (burst >= cfg.burstPerMinute)
    return { ok: false, status: 429, code: 'BURST_LIMIT', message: 'Too many checks in a row. Wait a minute and try again.' };
  if (ipToday >= cfg.ipPerDay)
    return { ok: false, status: 429, code: 'IP_DAILY_LIMIT', message: 'Daily check limit reached for this connection. Back tomorrow.' };
  if (deviceId && deviceToday >= cfg.freePerDay)
    return { ok: false, status: 429, code: 'FREE_DAILY_LIMIT', message: `Free tier is ${cfg.freePerDay} checks a day. Back tomorrow for more.` };
  return { ok: true, remainingToday: deviceId ? Math.max(0, cfg.freePerDay - deviceToday) : null };
}

async function recordCheck(store, cfg, { ip, deviceId }) {
  const today = dayKey();
  await Promise.all([
    incr(store, `global:${today}`, 90000),
    incr(store, `ip:${today}:${ip}`, 90000),
    deviceId ? incr(store, `device:${today}:${deviceId}`, 90000) : null,
    incr(store, `burst:${minuteKey()}:${ip}`, 120),
  ]);
  // Store spend as a float string of dollars, updated read-modify-write.
  // (KV is eventually consistent; this is a soft cap sitting below the
  // provider's hard cap by design — launch plan §4.6.)
  const key = `spend-usd:${monthKey()}`;
  const current = Number((await store.get(key)) || 0);
  await store.put(key, (current + cfg.estCostPerCheckUsd).toFixed(4), { expirationTtl: 32 * 86400 });
}

// checkLimits reads spend-usd, not spend — keep them consistent.
async function checkLimitsWithSpend(store, cfg, ids) {
  const spend = Number((await store.get(`spend-usd:${monthKey()}`)) || 0);
  if (!cfg.killSwitch && spend >= cfg.monthlyBudgetUsd)
    return { ok: false, status: 503, code: 'MONTHLY_BUDGET_CAP', message: 'This month\u2019s free checks are used up. Back next month — the cap keeps the tool free and sustainable.' };
  return checkLimits(store, cfg, ids);
}

async function verifyTurnstile(cfg, token, ip) {
  if (!cfg.turnstileSecret) return { ok: true, skipped: true }; // config-gated; no keys yet
  if (!token) return { ok: false, status: 403, code: 'TURNSTILE_REQUIRED', message: 'Bot check required. Please reload and try again.' };
  const body = new FormData();
  body.append('secret', cfg.turnstileSecret);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const data = await res.json().catch(() => ({}));
  return data.success ? { ok: true } : { ok: false, status: 403, code: 'TURNSTILE_FAILED', message: 'Bot check failed. Please reload and try again.' };
}

module.exports = { memoryStore, kvStore, config, checkLimits: checkLimitsWithSpend, recordCheck, verifyTurnstile };
