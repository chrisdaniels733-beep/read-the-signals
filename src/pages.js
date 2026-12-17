// Server-rendered pages. Mobile-first, no framework. The checker flow is
// enhanced by /app.js; everything readable works without JavaScript except
// the upload itself.
const { TERMS_MD, PRIVACY_MD } = require('./legal');

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Tiny markdown renderer for the legal drafts (headings, lists, bold, paras).
function mdToHtml(md) {
  const lines = md.split('\n');
  let html = '', inList = false;
  const inline = s => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>');
  for (const line of lines) {
    const t = line.trim();
    if (/^#{1,3}\s/.test(t)) {
      if (inList) { html += '</ul>'; inList = false; }
      const level = t.match(/^#+/)[0].length;
      html += `<h${level}>${inline(t.replace(/^#+\s/, ''))}</h${level}>`;
    } else if (/^[-*]\s/.test(t)) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${inline(t.replace(/^[-*]\s/, ''))}</li>`;
    } else if (t === '---') {
      if (inList) { html += '</ul>'; inList = false; }
      html += '<hr>';
    } else if (t) {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<p>${inline(t)}</p>`;
    }
  }
  if (inList) html += '</ul>';
  return html;
}

function layout(title, body, extraHead = '') {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — Read the Signals</title>
<meta name="description" content="Read the Signals explains the visible signals on a social media profile in plain English — what looks normal, what looks unusual, and what can't be known. No verdicts, no percentages.">
<link rel="stylesheet" href="/styles.css">
${extraHead}
</head>
<body>
<header class="site-header">
  <a class="brand" href="/">Read the Signals</a>
  <nav>
    <a href="/check">Check an account</a>
    <a href="/how-it-works">How it works</a>
    <a href="/dashboard">Watchlist</a>
    <a href="/creator">Creator</a>
  </nav>
</header>
<main>
${body}
</main>
<footer class="site-footer">
  <p>Signals aren&rsquo;t proof. Real people trip warning signs, and sophisticated inauthentic accounts are built to look normal.</p>
  <p><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/how-it-works">How this works / what it can&rsquo;t do</a></p>
  <p class="muted">Not affiliated with Instagram, TikTok, X, YouTube, Facebook, Meta, Google, or ByteDance.</p>
</footer>
<script src="/app.js" defer></script>
</body>
</html>`;
}

function landingPage() {
  return layout('Plain-English account signal checks', `
<section class="hero">
  <h1>Wondering if that account is real?</h1>
  <p class="lede">Screenshot the profile. We read the signals visible in it and explain them in plain English:
  what looks <strong>normal</strong>, what looks <strong>unusual</strong>, and what <strong>can&rsquo;t be known</strong> from a screenshot.</p>
  <p>We can&rsquo;t tell you for certain whether an account is a bot — nobody can from a screenshot.
  Anyone who gives you a percentage is guessing. We show our work instead, including the innocent
  explanations for every unusual sign.</p>
  <p><a class="button" href="/check">Upload a profile screenshot</a></p>
  <p class="muted">Free tier: 3 checks a day, no account needed. Screenshots are deleted after analysis.
  We don&rsquo;t keep a list of checked accounts.</p>
</section>

<section>
  <h2>What you get</h2>
  <ul class="cards">
    <li><strong>A plain-English report</strong> — a qualitative band (few / mixed / several warning signs)
    always paired with how much evidence the screenshot actually contained.</li>
    <li><strong>Every signal named</strong> — photo, username pattern, counts, account age, comment patterns,
    and more, each with its innocent explanations.</li>
    <li><strong>What&rsquo;s unknowable, said out loud</strong> — who operates the account, where they are,
    and whether they&rsquo;re part of any coordinated effort cannot be read from one profile. We say so.</li>
    <li><strong>What to check next</strong> — concrete steps you can take in the platform&rsquo;s own app.</li>
  </ul>
</section>

<section>
  <h2>For parents</h2>
  <p>Gaming comment sections are where scam promotion clusters hunt kids: free Robux and V-Bucks lures,
  fake giveaways, &ldquo;DM me&rdquo; bait. If an account in your child&rsquo;s favorite creator&rsquo;s comments
  looks off, screenshot it and read the signals before anyone clicks anything.
  Automatic comment-section watching for channels you pick is in development as part of this product.</p>
</section>

<section>
  <h2>For creators</h2>
  <p>Promotion clusters attach to your comment section because your audience is there. Connect your
  own YouTube channel and Strong promotion-pattern comments are <strong>held for your review</strong>
  before viewers see them — with the evidence shown, one-tap publish/reject, a blocked-words list
  generated from what was detected, and a full audit log. Auto-hold never rejects a comment and
  never bans an author on its own; those stay your decisions.</p>
  <ul class="cards">
    <li><strong>Parents and viewers: free.</strong> Screenshot checks, watchlist alerts for channels
    you pick, and the desktop extension.</li>
    <li><strong>Creator plan: $29/month</strong> <span class="muted">(draft pricing — billing is not
    live yet)</span>. Channel auto-hold, review queue, blocked-words generator, audit log.</li>
  </ul>
  <p><a class="button" href="/creator">Creator auto-hold</a></p>
</section>

<section>
  <h2>The lines we don&rsquo;t cross</h2>
  <ul>
    <li>No verdicts — never &ldquo;this is a bot.&rdquo;</li>
    <li>No percentages or probability scores.</li>
    <li>No claims about where an operator is or what nationality they are.</li>
    <li>No database of checked accounts, no public flagged list.</li>
    <li>No auto-reporting. If an account breaks platform rules, we show you how to report the behavior yourself.
    The one automated action in the product is a creator holding comments on <em>their own</em> channel for their own review.</li>
  </ul>
  <p><a href="/how-it-works">How this works — and what it can&rsquo;t do</a></p>
</section>`);
}

const PLATFORMS = ['Instagram', 'TikTok', 'X', 'YouTube', 'Facebook', 'Not sure'];

const GUIDES = {
  Instagram: [
    'Screenshot 1 (required): the profile page — username, photo (or its absence), post/follower/following counts, bio. For private accounts, the header and counts are the whole surface; that\u2019s expected.',
    'Screenshot 2 (optional): tap ⋯ → About this account — date joined and former-username count. A country label only shows for some accounts; its absence is normal.',
    'Screenshot 3 (optional): the comment that caught your eye, ideally with some thread context.',
  ],
  TikTok: [
    'Screenshot 1 (required): the profile page — username, photo, following/follower/like counts, bio, top videos if public.',
    'Screenshot 2 (optional): the video grid scrolled to show dates. TikTok doesn\u2019t show when an account joined, so that signal will be marked unknowable.',
    'Screenshot 3 (optional): the comment that caught your eye, with thread context.',
  ],
  X: [
    'Screenshot 1 (required): profile header — name, @handle, photo, bio, joined date, following/follower counts.',
    'Screenshot 2 (optional): tap the Joined date → About this account — based-in label, username-change count.',
    'Screenshot 3 (optional): a post or reply by the account.',
  ],
  YouTube: [
    'Screenshot 1 (required): channel page header — name, handle, avatar, subscriber and video counts, recent uploads. If it says the channel has no content, include that — zero is data.',
    'Screenshot 2 (optional): channel About — creation date, total views, country if set.',
    'Screenshot 3 (optional): a comment by the channel.',
  ],
  Facebook: [
    'Screenshot 1 (required): profile or Page header — name, photo, follower/friend counts if shown, intro lines.',
    'Screenshot 2 (optional): Page/Profile transparency — creation date, previous names. Ordinary profiles have no transparency panel; the read will be thinner, and that\u2019s a platform limit, not a signal.',
    'Screenshot 3 (optional): a comment by the account.',
  ],
  'Not sure': [
    'Screenshot 1 (required): the profile page, showing the username, photo, and counts if the platform shows them.',
    'Screenshot 2 (optional): any About/transparency panel the platform offers.',
    'Screenshot 3 (optional): the comment that caught your eye.',
  ],
};

function checkPage(turnstileSiteKey) {
  const options = PLATFORMS.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
  const guides = Object.entries(GUIDES).map(([p, steps]) =>
    `<div class="guide" data-platform="${esc(p)}" hidden><ol>${steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol></div>`).join('\n');
  return layout('Check an account', `
<section>
  <h1>Check an account</h1>
  <p>We read the signals visible in your screenshot and explain them in plain English.
  We can&rsquo;t tell you for certain whether an account is a bot — nobody can from a screenshot.
  We can show you what looks normal, what looks unusual, and what can&rsquo;t be known.</p>

  <form id="check-form">
    <label for="platform">Platform</label>
    <select id="platform" name="platform">${options}</select>
    <div id="guides">${guides}</div>

    <label for="profile">1 · Profile screenshot (required)</label>
    <input id="profile" name="profile" type="file" accept="image/png,image/jpeg,image/webp" required>

    <label for="about">2 · About / transparency panel (optional)</label>
    <input id="about" name="about" type="file" accept="image/png,image/jpeg,image/webp">

    <label for="comment">3 · The comment that caught your eye (optional)</label>
    <input id="comment" name="comment" type="file" accept="image/png,image/jpeg,image/webp">
    <p class="muted">What an account says is often the strongest signal — especially if it&rsquo;s promoting something.</p>

    ${turnstileSiteKey ? `<div class="cf-turnstile" data-sitekey="${esc(turnstileSiteKey)}"></div>` : ''}
    <button class="button" type="submit" id="submit">Read the signals</button>
    <p class="muted">Screenshots are processed in memory and deleted after analysis.
    We don&rsquo;t keep a list of checked accounts. Free tier: 3 checks a day.</p>
  </form>

  <div id="status" role="status" aria-live="polite"></div>
  <article id="report" hidden></article>
</section>
${turnstileSiteKey ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>' : ''}`);
}

function howItWorksPage() {
  return layout('How this works', `
<section>
  <h1>How this works — and what it can&rsquo;t do</h1>
  <h2>How a check works</h2>
  <ol>
    <li>You upload a screenshot of a profile (and optionally its transparency panel and a comment).</li>
    <li>A vision model transcribes only the fields visible in the screenshot — username, counts, bio, join date if shown, comment text. It never identifies a person in a photo and never guesses cropped values.</li>
    <li>A deterministic rubric scores 14 signals. The model never scores and never decides the result.</li>
    <li>You get a fixed-format report: the short version, what&rsquo;s normal, what&rsquo;s unusual (with innocent explanations), what&rsquo;s unknowable, and what to check next. The band is always shown with an evidence-completeness label.</li>
  </ol>
  <h2>What it can&rsquo;t do</h2>
  <ul>
    <li><strong>It cannot prove an account is a bot or a real person.</strong> Signals are patterns, not proof.</li>
    <li><strong>Well-built personas read as normal.</strong> In our validation on modeled profile shapes, crude automation (follow farms, scam commenters) surfaced clearly, while AI-persona and aged-takeover shapes mostly read as ordinary from a screenshot. That blind spot is real and we publish it rather than hide it.</li>
    <li><strong>It cannot tell you where an operator is or their nationality.</strong> If a platform shows a country label, we quote it as the platform&rsquo;s assessment with its caveats — travel, VPNs, living abroad, and platform error all produce mismatches.</li>
    <li><strong>One profile cannot show coordination.</strong> Whether accounts act together is a network property; a single screenshot can&rsquo;t prove it.</li>
    <li><strong>Reads are only as good as the screenshot.</strong> Cropped, outdated, or edited screenshots produce thinner or wrong reads, which is why evidence completeness is always shown.</li>
  </ul>
  <h2>Privacy by architecture</h2>
  <p>Screenshots are processed in memory and deleted after extraction. There is no database of checked
  accounts — no stored usernames, no check history, no lookup of who was checked before.
  Rate-limit counters are the only per-visitor data kept, and only briefly.</p>
  <h2>Coming in this product</h2>
  <p>Automatic comment-section watching for YouTube channels you pick (flagging promotion clusters
  without screenshots), a desktop browser extension with inline badges, parent-facing alerts for
  gaming channels kids watch, and creator auto-hold (a creator connects their own channel; Strong
  promotion-pattern comments are held for their review, never auto-rejected or auto-banned).
  Those ship together with this checker at launch, behind the same
  language rules: evidence shown, innocent explanations included, no verdicts, no public lists.</p>
</section>`);
}

function legalPage(title, md) {
  return layout(title, `
<section class="legal">
  <p class="draft-banner"><strong>Draft — pending legal review.</strong> This text is not yet a published policy.</p>
  ${mdToHtml(md)}
</section>`);
}

module.exports = { landingPage, checkPage, howItWorksPage, legalPage, mdToHtml, esc, layout,
  termsPage: () => legalPage('Terms of Service', TERMS_MD),
  privacyPage: () => legalPage('Privacy Policy', PRIVACY_MD) };
