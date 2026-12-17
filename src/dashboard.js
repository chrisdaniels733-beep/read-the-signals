// Read the Signals — account + watchlist dashboard pages (Milestone 2).
// Server-rendered, form-post driven (works without JavaScript). Alerts are
// private to the watching user; evidence + innocent explanations always
// shown; manual-report deep links only — never auto-report.

const { layout, esc } = require('./pages');
const { TIERS } = require('./cluster');

function loginPage({ message = null, devLink = null } = {}) {
  return layout('Sign in', `
<section>
  <h1>Watchlist sign-in</h1>
  <p class="lede">Pick channels you watch. We monitor new videos&rsquo; comments in the
  first hours and privately alert you when a set of comments shows a coordinated-promotion
  pattern — with the evidence shown.</p>
  <p>Parents: add the gaming channels your kid watches and alerts come to you.
  We never collect children&rsquo;s data, and we don&rsquo;t monitor in-game chat,
  Twitch, or Discord — public YouTube comments only.</p>
  ${message ? `<p class="draft-banner">${esc(message)}</p>` : ''}
  ${devLink ? `<p class="draft-banner">Dev mode sign-in link: <a href="${esc(devLink)}">${esc(devLink)}</a></p>` : ''}
  <form method="post" action="/account/login">
    <label for="email">Email</label>
    <input id="email" name="email" type="email" required autocomplete="email"
      style="width:100%;font-size:1rem;padding:.6rem">
    <label style="font-weight:400"><input type="checkbox" name="adult" value="1" required>
      I&rsquo;m 18 or older. (Parents/guardians hold the account; alerts go to you.)</label>
    <p><button class="button" type="submit">Email me a sign-in link</button></p>
    <p class="muted">No password. The link works once and expires in 15 minutes.</p>
  </form>
</section>`);
}

function tierBadge(tier) {
  return `<strong>${esc(TIERS[tier] || tier)}</strong>`;
}

// Timestamps are stored as UTC ISO strings. The server (Worker) has no idea
// what timezone the viewer is in, so render a <time> element carrying the
// UTC instant in `datetime` with a clearly-labeled UTC fallback as its text;
// /app.js rewrites the text in the viewer's local timezone. Without JS the
// fallback still reads sensibly ("Dec 17, 2026, 5:04 PM UTC").
const FALLBACK_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
});
function timeEl(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return esc(iso || '');
  return `<time datetime="${esc(d.toISOString())}" data-local-time>${esc(FALLBACK_FMT.format(d))}</time>`;
}

function dashboardPage({ user, entries, alerts, quotaState, message = null }) {
  const entryRows = entries.length ? entries.map(e => `
    <li>
      <strong>${esc(e.channel.title || e.channel_id)}</strong>
      ${e.channel.handle ? `<span class="muted">${esc(e.channel.handle)}</span>` : ''}
      ${e.label ? `<span class="muted">· ${esc(e.label)}</span>` : ''}
      <form method="post" action="/api/watchlist/remove" style="display:inline">
        <input type="hidden" name="channelId" value="${esc(e.channel_id)}">
        <button type="submit">Stop watching</button>
      </form>
    </li>`).join('') : '<li class="muted">No channels yet. Add the first one below.</li>';

  const alertRows = alerts.length ? alerts.map(a => {
    const ev = a.evidence_json || {};
    return `<li>
      ${tierBadge(a.tier)} · <a href="/alerts/${esc(a.id)}">${esc(ev.videoTitle || a.video_id)}</a>
      <span class="muted">${timeEl(a.created_at)}</span>
      ${a.dismissed_at ? '<span class="muted">(dismissed)</span>' : ''}
      <div>${esc(ev.shortVersion || ev.note || '')}</div>
    </li>`;
  }).join('') : '<li class="muted">No alerts. Quiet comment sections are the normal state.</li>';

  return layout('Your watchlist', `
<section>
  <h1>Your watchlist</h1>
  <p class="muted">Signed in as ${esc(user.email)} · plan: ${esc(user.plan)} ·
    <form method="post" action="/account/logout" style="display:inline">
      <button type="submit">Sign out</button></form></p>
  ${message ? `<p class="draft-banner">${esc(message)}</p>` : ''}
  ${quotaState && quotaState.exhausted ? `<p class="draft-banner">Comment monitoring is paused until the daily quota resets. Nothing is being silently dropped — polling resumes automatically.</p>` : ''}

  <h2>Channels you watch</h2>
  <ul class="cards">${entryRows}</ul>
  <form method="post" action="/api/watchlist">
    <label for="channel">Add a channel (URL or @handle)</label>
    <input id="channel" name="channel" required placeholder="@TomBilyeu or https://www.youtube.com/@TomBilyeu"
      style="width:100%;font-size:1rem;padding:.6rem">
    <label for="label">Your label (optional, e.g. &ldquo;kid&rsquo;s gaming channel&rdquo;)</label>
    <input id="label" name="label" style="width:100%;font-size:1rem;padding:.6rem">
    <p><button class="button" type="submit">Watch this channel</button></p>
  </form>

  <h2>Private alerts</h2>
  <p class="muted">Pattern reads with evidence — not verdicts about people. Only you see these.
  We keep no public list of accounts and never report anything for you.</p>
  <ul class="cards">${alertRows}</ul>
</section>`);
}

function alertPage({ user, alert, channel }) {
  const ev = alert.evidence_json || {};
  if (ev.degraded) {
    return layout('Alert', `<section><h1>${tierBadge(alert.tier)}</h1>
      <p>${esc(ev.note || 'Evidence details were deleted on the retention schedule.')}</p>
      <p><a href="/dashboard">Back to your watchlist</a></p></section>`);
  }
  const evidence = (ev.evidence || []).map(e => `
    <li>
      <strong>${esc(e.handle || 'commenter')}</strong>
      <span class="muted">${timeEl(e.publishedAt)} · ${e.likeCount} likes${e.inCluster ? '' : ' · related promotion'}</span>
      <blockquote style="margin:.4rem 0">&ldquo;${esc(e.text)}&rdquo;</blockquote>
      <a href="${esc(e.deepLink)}" rel="noopener">Open this comment on YouTube</a>
      <span class="muted">— if it breaks YouTube&rsquo;s rules, you can report it there. We never report for you.</span>
    </li>`).join('');
  const fired = (ev.signalsFired || []).map(s => `
    <li><strong>${esc(s.name)}.</strong> ${esc(s.observed)} ${esc(s.explanation)}
    ${s.innocent && s.innocent.length ? `<br><span class="muted">Innocent explanations: ${esc(s.innocent.join('; '))}.</span>` : ''}</li>`).join('');
  const notFired = (ev.signalsNotFired || []).map(s => esc(s.name)).join(', ');

  return layout('Promotion pattern alert', `
<section>
  <p><a href="/dashboard">&larr; Your watchlist</a></p>
  <h1>${esc(ev.header || tierBadge(alert.tier))}</h1>
  <p class="muted">${esc(ev.disclosure || '')}</p>
  <p>Video: <a href="${esc(ev.videoLink)}" rel="noopener">${esc(ev.videoTitle || alert.video_id)}</a>
     · Detected ${timeEl(alert.created_at)}</p>
  <h2>The short version</h2>
  <p>${esc(ev.shortVersion || '')}</p>
  <h2>Evidence</h2>
  <ul class="cards">${evidence}</ul>
  <h2>Signals that fired</h2>
  <ul>${fired}</ul>
  ${notFired ? `<h2>Signals that didn&rsquo;t fire</h2><p>${notFired}.</p>` : ''}
  <h2>What&rsquo;s normal here</h2>
  <ul>${(ev.normal || []).map(n => `<li>${esc(n)}</li>`).join('')}</ul>
  <h2>What&rsquo;s unknowable</h2>
  <ul>${(ev.unknowable || []).map(n => `<li>${esc(n)}</li>`).join('')}</ul>
  <h2>What you can do</h2>
  <ul>${(ev.actions || []).map(n => `<li>${esc(n)}</li>`).join('')}</ul>
  <form method="post" action="/api/alerts/${esc(alert.id)}/feedback">
    <p>
      <button type="submit" name="verdict" value="useful">This was useful</button>
      <button type="submit" name="verdict" value="false_positive">This looks like a real community</button>
      <button type="submit" name="verdict" value="unsure">Not sure</button>
    </p>
    <p class="muted">Dismissing as a real community stops re-alerts for this promotion on this channel, for you only.</p>
  </form>
  <p class="muted">${esc(ev.footer || '')}</p>
</section>`);
}

module.exports = { loginPage, dashboardPage, alertPage, timeEl };
