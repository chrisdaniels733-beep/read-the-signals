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

function dashboardPage({ user, entries, alerts, quotaState, message = null, creatorSummary = null }) {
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

  ${creatorSummary ? `
  <h2>Creator auto-hold</h2>
  <ul class="cards"><li>${creatorSummary}</li></ul>` : ''}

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

// ---------------- Milestone 4: creator auto-hold pages ----------------
function creatorPage({ user, connection, heldCount = 0, failedCount = 0, blocked = null,
  message = null, devPlanAvailable = false, isCreator = false }) {
  const connected = connection && connection.status !== 'disconnected';
  let body = '';
  if (!isCreator) {
    body = `
  <p class="lede">Promotion clusters attach to big comment sections because the audience is there.
  Creator auto-hold watches your own channel and holds Strong promotion-pattern comments for your
  review before viewers see them.</p>
  <ul class="cards">
    <li><strong>Parents and viewers: free.</strong> Screenshot checks, watchlist alerts, and the
    extension stay free for the people being targeted.</li>
    <li><strong>Creator plan: $29/month</strong> <span class="muted">(draft pricing — billing is not
    live yet)</span>. Connect your channel, auto-hold Strong clusters, review queue with evidence,
    blocked-words generator, full audit log.</li>
  </ul>
  <p>Auto-hold only ever <em>holds</em> comments for your review. It never rejects a comment and
  never bans an author on its own — those are your explicit decisions in the queue, and every
  action is audit-logged.</p>
  ${devPlanAvailable ? `<form method="post" action="/api/dev/creator-plan">
    <p class="draft-banner">Local dev only: no payment integration exists yet.
    <button type="submit">Enable Creator plan for this dev account</button></p></form>` : ''}`;
  } else if (!connected) {
    body = `
  <p class="lede">Connect your own YouTube channel. When a Strong promotion pattern is detected on
  your videos, those comments are held for your review — viewers never see them unless you publish
  them.</p>
  <ul>
    <li>Google asks you to approve one permission: manage comments on your channel
    (<span class="muted">youtube.force-ssl</span>). We verify the connected channel is yours
    before storing anything.</li>
    <li>Auto-hold only <strong>holds</strong>. Never auto-reject, never auto-ban. Likely-tier
    clusters are alert-only unless you opt in.</li>
    <li>Pause instantly any time. Disconnect revokes our Google token and deletes it here.</li>
    <li>If anything fails — token, quota, API — comments stay public, you get an alert instead,
    and the failure is shown here and in the audit log. No silent failures.</li>
  </ul>
  ${connection?.last_error ? `<p class="draft-banner">${esc(connection.last_error)}</p>` : ''}
  <p><a class="button" href="/creator/connect">Connect my YouTube channel</a></p>`;
  } else {
    const statusText = connection.status === 'error' ? 'Paused — token problem, reconnect to resume'
      : connection.auto_hold_enabled ? 'On — Strong clusters are held for your review'
      : 'Paused by you — alert-only';
    body = `
  <ul class="cards">
    <li><strong>${esc(connection.channel_title || connection.channel_id)}</strong>
      ${connection.channel_handle ? `<span class="muted">${esc(connection.channel_handle)}</span>` : ''}
      <div>Auto-hold: <strong>${esc(statusText)}</strong></div>
      <div class="muted">Connected ${timeEl(connection.connected_at)} ·
        Likely-tier holding: ${connection.hold_likely ? 'on (your opt-in)' : 'off (alert-only)'}</div>
      ${connection.last_error ? `<p class="draft-banner">${esc(connection.last_error)}</p>` : ''}
      <p><a class="button" href="/creator/queue">Review queue (${heldCount} held)</a>
      <a href="/creator/audit">Audit log</a></p>
      ${failedCount ? `<p class="muted">${failedCount} comment(s) could not be held and stayed
        public (alert-only fallback). Details in the audit log.</p>` : ''}
    </li>
  </ul>
  <h2>Settings</h2>
  <form method="post" action="/creator/settings">
    <label style="font-weight:400"><input type="checkbox" name="holdLikely" value="1"
      ${connection.hold_likely ? 'checked' : ''}>
      Also hold Likely-tier clusters (default off: Likely is alert-only)</label>
    <p><button type="submit">Save settings</button></p>
  </form>
  <form method="post" action="/creator/settings" style="display:inline">
    <input type="hidden" name="paused" value="${connection.auto_hold_enabled ? '1' : '0'}">
    <button type="submit">${connection.auto_hold_enabled ? 'Pause auto-hold now' : 'Resume auto-hold'}</button>
  </form>
  ${connection.status === 'error' ? `<p><a class="button" href="/creator/connect">Reconnect channel</a></p>` : ''}
  <form method="post" action="/creator/disconnect" style="display:inline">
    <button type="submit">Disconnect channel</button>
  </form>
  <p class="muted">Disconnect revokes our Google token and deletes it here. Comments already held
  stay held on YouTube — manage them in YouTube Studio or reconnect to use the queue.</p>`;
  }

  const blockedSection = isCreator ? `
  <h2>Blocked words for YouTube Studio</h2>
  <p>YouTube offers no API for blocked words, so this is a copy-paste block generated from the
  promoted entities detected on your channel${blocked?.entities?.length
    ? ` (${esc(blocked.entities.join(', '))})` : ''}, with spacing, dotted, leetspeak-lite, and
  domain variants. Paste it into YouTube Studio&rsquo;s Community settings (Blocked words) and
  YouTube itself will hold matching comments.</p>
  <p class="muted">Review before pasting: broad entries can hold ordinary comments too. Start with
  the exact names if you prefer a narrower list.</p>
  <form method="get" action="/creator">
    <label for="entity">Add an entity to generate variants for (optional)</label>
    <input id="entity" name="entity" placeholder="e.g. Vexorum"
      style="width:100%;font-size:1rem;padding:.6rem">
    <p><button type="submit">Generate</button></p>
  </form>
  ${blocked?.words?.length ? `
  <label for="blocked-words">Blocked-words block (${blocked.words.length} entries)</label>
  <textarea id="blocked-words" readonly rows="12"
    style="width:100%;font-size:.95rem;padding:.6rem">${esc(blocked.text)}</textarea>
  <p><button type="button" data-copy-target="blocked-words">Copy blocked words</button></p>`
  : '<p class="muted">No promoted entities detected on your channel yet. The block appears here after the first detection, or generate variants for an entity above.</p>'}` : '';

  return layout('Creator auto-hold', `
<section>
  <p><a href="/dashboard">&larr; Your watchlist</a></p>
  <h1>Creator auto-hold</h1>
  <p class="muted">Signed in as ${esc(user.email)} · plan: ${esc(user.plan)}</p>
  ${message ? `<p class="draft-banner">${esc(message)}</p>` : ''}
  ${body}
  ${blockedSection}
  <p class="muted">Pattern analysis by Read the Signals — not from YouTube. Holds are about a
  comment pattern with evidence shown, never a verdict about a person. Detection still depends on
  YouTube&rsquo;s derived-metrics permission for public launch; moderation acts only on your own
  channel with your consent.</p>
</section>`);
}

function queuePage({ user, connection, rows, message = null }) {
  const held = rows.filter(r => r.status === 'held');
  const failed = rows.filter(r => r.status === 'failed');
  const decided = rows.filter(r => ['published', 'rejected'].includes(r.status)).slice(0, 20);
  const clusters = new Map();
  for (const row of held) {
    if (!clusters.has(row.cluster_id)) clusters.set(row.cluster_id, []);
    clusters.get(row.cluster_id).push(row);
  }
  const clusterHtml = [...clusters.entries()].map(([clusterId, items]) => {
    const report = items[0].evidence_json?.report || {};
    const fired = (report.signalsFired || []).map(s =>
      `<li><strong>${esc(s.name)}.</strong> ${esc(s.observed || '')}
       ${s.innocent?.length ? `<br><span class="muted">Innocent explanations: ${esc(s.innocent.join('; '))}.</span>` : ''}</li>`).join('');
    const comments = items.map(row => {
      const c = row.evidence_json?.comment || {};
      return `<li>
        <strong>${esc(c.handle || 'commenter')}</strong>
        <span class="muted">${timeEl(c.publishedAt)} · held ${timeEl(row.held_at)}${c.inCluster ? '' : ' · related promotion'}</span>
        <blockquote style="margin:.4rem 0">&ldquo;${esc(c.text || '')}&rdquo;</blockquote>
        <form method="post" action="/creator/queue/decide" style="display:inline">
          <input type="hidden" name="commentId" value="${esc(row.comment_id)}">
          <button type="submit" name="decision" value="published">Publish</button>
          <button type="submit" name="decision" value="rejected">Reject</button>
          <label style="display:inline;font-weight:400"><input type="checkbox" name="banAuthor" value="1">
            also ban author (reject only)</label>
        </form>
      </li>`;
    }).join('');
    return `
    <h2>${esc(report.header || tierBadge(items[0].tier))}</h2>
    <p class="muted">${esc(report.disclosure || '')}</p>
    <p>Video: <a href="${esc(report.videoLink || '#')}" rel="noopener">${esc(report.videoTitle || items[0].video_id)}</a></p>
    <p>${esc(report.shortVersion || '')}</p>
    <ul class="cards">${comments}</ul>
    <form method="post" action="/creator/queue/decide">
      <input type="hidden" name="clusterId" value="${esc(clusterId)}">
      <p><button type="submit" name="decision" value="published">Publish whole cluster</button>
      <button type="submit" name="decision" value="rejected">Reject whole cluster</button>
      <label style="display:inline;font-weight:400"><input type="checkbox" name="banAuthor" value="1">
        also ban authors (reject only)</label></p>
    </form>
    ${fired ? `<h3>Signals that fired</h3><ul>${fired}</ul>` : ''}
    <h3>What&rsquo;s unknowable</h3>
    <ul>${(report.unknowable || []).map(n => `<li>${esc(n)}</li>`).join('')}</ul>`;
  }).join('');

  return layout('Creator review queue', `
<section>
  <p><a href="/creator">&larr; Creator auto-hold</a> · <a href="/creator/audit">Audit log</a></p>
  <h1>Review queue</h1>
  <p class="muted">Signed in as ${esc(user.email)}${connection
    ? ` · ${esc(connection.channel_title || connection.channel_id)}` : ''}</p>
  ${message ? `<p class="draft-banner">${esc(message)}</p>` : ''}
  ${connection?.last_error ? `<p class="draft-banner">${esc(connection.last_error)}</p>` : ''}
  ${held.length ? clusterHtml
    : '<p>No comments are held right now. Quiet comment sections are the normal state.</p>'}
  ${failed.length ? `<h2>Could not be held (alert-only fallback)</h2>
    <ul class="cards">${failed.map(r => `<li><strong>${esc(r.evidence_json?.comment?.handle || 'commenter')}</strong>
      <span class="muted">${timeEl(r.last_attempt_at)}</span>
      <div>${esc(r.last_error || 'Hold failed; comment stayed public.')}</div></li>`).join('')}</ul>` : ''}
  ${decided.length ? `<h2>Recently decided</h2><ul class="cards">${decided.map(r =>
    `<li>${esc(r.status)} · ${esc(r.evidence_json?.comment?.handle || r.comment_id)}
     <span class="muted">${timeEl(r.decided_at)}</span></li>`).join('')}</ul>` : ''}
  <p class="muted">Publishing releases a comment to viewers. Rejecting removes it. Banning is never
  automatic — it happens only when you tick the box on a reject. Every hold and decision is in the
  audit log.</p>
</section>`);
}

function auditPage({ user, entries, message = null }) {
  const rows = entries.length ? entries.map(e => `<li>
    <strong>${esc(e.action)}</strong> <span class="muted">by ${esc(e.actor)} · ${timeEl(e.created_at)}</span>
    ${e.comment_id ? `<div class="muted">comment ${esc(e.comment_id)}</div>` : ''}
    ${e.cluster_id ? `<div class="muted">cluster ${esc(e.cluster_id)}</div>` : ''}
    ${e.detail_json ? `<div>${esc(Object.entries(e.detail_json)
      .map(([k, v]) => `${k}: ${v}`).join(' · '))}</div>` : ''}
  </li>`).join('') : '<li class="muted">No moderation actions yet.</li>';
  return layout('Creator audit log', `
<section>
  <p><a href="/creator">&larr; Creator auto-hold</a> · <a href="/creator/queue">Review queue</a></p>
  <h1>Audit log</h1>
  <p class="muted">Signed in as ${esc(user.email)}. Every hold, publish, reject, pause, connect,
  and failure — who did it (system or you) and when. Comment text is not kept here.</p>
  ${message ? `<p class="draft-banner">${esc(message)}</p>` : ''}
  <ul class="cards">${rows}</ul>
</section>`);
}

function mockConsentPage({ state }) {
  const choice = (code, label) =>
    `<li><a href="/creator/oauth/callback?code=${code}&amp;state=${encodeURIComponent(state)}">${label}</a></li>`;
  return layout('Mock Google consent (dev only)', `
<section>
  <p class="draft-banner"><strong>Local dev mock — not Google.</strong> No real OAuth credentials
  exist yet, so this page simulates the consent step with fixture channels.</p>
  <h1>Choose a fixture channel to connect</h1>
  <ul class="cards">
    ${choice('mock-tom', 'Tom Bilyeu — Strong Vexorum/Quanturium cluster fixture')}
    ${choice('mock-gaming', 'BlockQuest Family — gaming free-currency lure fixture')}
    ${choice('mock-clean', 'Ledger and Logic — clean on-topic discussion fixture')}
    ${choice('mock-revoked', 'Tom Bilyeu with a revoked token (failure-path fixture)')}
    ${choice('mock-modfail', 'Tom Bilyeu with moderation API failure (fallback fixture)')}
  </ul>
  <p><a href="/creator">Cancel</a></p>
</section>`);
}

module.exports = { loginPage, dashboardPage, alertPage, timeEl,
  creatorPage, queuePage, auditPage, mockConsentPage };
