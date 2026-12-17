// Read the Signals — extension content script (Milestone 3, v2 spec §10).
//
// Local-only scoring is the design: comments are read from the page the user
// is already viewing and scored in the browser by lib/rubric.js (the exact
// same deterministic C1–C12 code as the watchlist, bundled from src/).
// Nothing about what the user views leaves the device. This script makes no
// network requests of any kind — no fetch, no XHR, no beacons, no profile
// lookups. Signals the DOM can't show (C6/C7 channel age/content, C10
// cross-video history) are labeled not-visible in the panel, never guessed.
//
// It never auto-scrolls, auto-expands, posts, likes, or reports. It reads
// rendered comments, re-scores as the user scrolls, and fails silent (no
// badges) if YouTube's DOM changes under it.
//
// Language rules (v1 §5 / v2 §4.2): pattern tiers only — Watch (no badge),
// Likely promotion cluster (orange), Strong promotion pattern (red). No bot
// verdicts, no percentages, no origin claims. Every badge opens an evidence
// panel with innocent explanations and a "not from YouTube" disclosure.
(function () {
  'use strict';
  if (window.__rtsExtensionLoaded) return;
  window.__rtsExtensionLoaded = true;

  const rubric = window.RTSRubric;
  if (!rubric) return; // fail silent

  const NOT_VISIBLE = new Set(['C6', 'C7', 'C10']);
  let enabled = true;
  let observer = null;
  let scanTimer = null;
  let lastUrl = location.href;
  let panelHost = null;

  // ---------- DOM reading (rendered comments only) ----------
  const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

  function parseRelativeTime(s, now) {
    const m = /(\d+)\s*(second|minute|hour|day|week|month|year)/i.exec(s || '');
    if (!m) return new Date(now).toISOString();
    const mult = { second: 1e3, minute: 6e4, hour: 36e5, day: 864e5,
      week: 6048e5, month: 2592e6, year: 31536e6 }[m[2].toLowerCase()];
    return new Date(now - Number(m[1]) * mult).toISOString();
  }

  function parseLikes(s) {
    const m = /([\d.,]+)\s*([KM])?/i.exec((s || '').trim());
    if (!m) return 0;
    const n = parseFloat(m[1].replace(/,/g, ''));
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * (m[2] ? (m[2].toUpperCase() === 'K' ? 1e3 : 1e6) : 1));
  }

  function hash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  function readVideo() {
    const titleEl = document.querySelector(
      'ytd-watch-metadata h1 yt-formatted-string, h1.ytd-watch-metadata, #title h1');
    const channelEl = document.querySelector(
      'ytd-video-owner-renderer #channel-name a, #owner #channel-name a, ytd-channel-name a');
    const descEl = document.querySelector(
      '#description-inline-expander, ytd-text-inline-expander, #description');
    const videoId = new URLSearchParams(location.search).get('v') || 'watch';
    return {
      videoId,
      title: text(titleEl) || document.title.replace(/\s*-\s*YouTube\s*$/, ''),
      description: text(descEl).slice(0, 2000),
      tags: [],
      channelTitle: text(channelEl),
      pinnedText: '',
    };
  }

  // Returns { comments, elements: Map commentId -> {thread, authorEl} }
  function readComments(video, now) {
    const comments = [];
    const elements = new Map();
    const threads = document.querySelectorAll(
      'ytd-comment-thread-renderer, ytd-comment-renderer');
    threads.forEach((thread, i) => {
      const authorEl = thread.querySelector('#author-text');
      const bodyEl = thread.querySelector('#content-text');
      if (!authorEl || !bodyEl) return;
      const handle = text(authorEl);
      const body = text(bodyEl);
      if (!handle || !body) return;
      // Creator-pinned comment: context for suppression, not a scored comment.
      if (thread.querySelector('ytd-pinned-comment-badge-renderer, #pinned-comment-badge')) {
        video.pinnedText = body;
        return;
      }
      const timeEl = thread.querySelector('#published-time-text');
      const likeEl = thread.querySelector('#vote-count-middle, #vote-count-left');
      const id = 'dom-' + i + '-' + hash(handle + '|' + body);
      comments.push({
        id,
        authorChannelId: handle, // DOM has no channel IDs; handle is the key
        authorHandle: handle,
        text: body,
        likeCount: parseLikes(text(likeEl)),
        publishedAt: parseRelativeTime(text(timeEl), now),
      });
      elements.set(id, { thread, authorEl });
    });
    return { comments, elements };
  }

  // ---------- badges ----------
  function clearBadges() {
    document.querySelectorAll('.rts-badge').forEach(b => b.remove());
  }

  function renderBadges(candidates, elements, video) {
    clearBadges();
    // Highest tier per comment wins when clusters overlap.
    const rank = { strong: 3, likely: 2, watch: 1 };
    const best = new Map();
    for (const cand of candidates) {
      if (!cand.result.tier || cand.result.tier === 'watch') continue; // Watch: no badge
      for (const c of cand.comments) {
        const prev = best.get(c.id);
        if (!prev || rank[cand.result.tier] > rank[prev.result.tier]) best.set(c.id, cand);
      }
    }
    for (const [commentId, cand] of best) {
      const slot = elements.get(commentId);
      if (!slot) continue;
      const tier = cand.result.tier;
      const badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'rts-badge rts-badge-' + tier;
      badge.dataset.rtsTier = tier;
      badge.dataset.rtsEntity = cand.entity ? cand.entity.key : 'template-cluster';
      badge.title = 'Read the Signals: ' + rubric.TIERS[tier] +
        ' — click for the evidence. Pattern read, not a verdict.';
      const dot = document.createElement('span');
      dot.className = 'rts-badge-dot';
      badge.append(dot, document.createTextNode(rubric.TIERS[tier]));
      badge.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        openPanel(cand, video);
      });
      slot.authorEl.after(badge);
    }
    return best.size;
  }

  // ---------- evidence panel (shadow DOM, style-isolated) ----------
  const PANEL_CSS = `
    :host { all: initial; }
    .panel { position: fixed; top: 64px; right: 16px; width: min(400px, calc(100vw - 32px));
      max-height: calc(100vh - 96px); overflow-y: auto; z-index: 2147483647;
      background: #fff; color: #1a1a1a; border: 1px solid #d8d8d8; border-radius: 12px;
      box-shadow: 0 12px 40px rgba(0,0,0,.28); padding: 16px 18px;
      font: 14px/1.5 Roboto, Arial, sans-serif; }
    .tier { display: inline-block; padding: 2px 10px; border-radius: 999px; color: #fff;
      font-weight: 600; font-size: 12.5px; }
    .tier-strong { background: #b3261e; } .tier-likely { background: #e8710a; }
    h2 { font-size: 16px; margin: 10px 0 6px; }
    h3 { font-size: 13px; margin: 16px 0 6px; text-transform: uppercase; letter-spacing: .04em; color: #555; }
    p { margin: 6px 0; } ul { margin: 6px 0; padding-left: 18px; } li { margin: 4px 0; }
    .evidence { border-left: 3px solid #e0e0e0; padding: 4px 0 4px 10px; margin: 8px 0; }
    .evidence .handle { font-weight: 600; } .evidence .meta { color: #666; font-size: 12.5px; }
    .innocent { color: #444; font-size: 13px; }
    .disclosure { margin-top: 16px; padding-top: 10px; border-top: 1px solid #eee;
      color: #555; font-size: 12.5px; }
    .close { float: right; border: 0; background: none; font-size: 18px; cursor: pointer;
      color: #555; padding: 0 2px; }
  `;

  function el(tag, cls, content) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (content != null) n.textContent = content;
    return n;
  }

  function closePanel() {
    if (panelHost) { panelHost.remove(); panelHost = null; }
  }

  function openPanel(cand, video) {
    closePanel();
    const report = rubric.buildAlertReport({
      video, channel: { title: video.channelTitle }, candidate: cand,
    });
    panelHost = document.createElement('div');
    panelHost.id = 'rts-panel-host';
    const root = panelHost.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = PANEL_CSS;
    const panel = el('div', 'panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Read the Signals evidence panel');

    const close = el('button', 'close', '×');
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', closePanel);
    panel.append(close);

    panel.append(el('span', 'tier tier-' + cand.result.tier, report.tierLabel));
    panel.append(el('h2', null, 'What the pattern is'));
    // Banned-claim validation already ran inside buildAlertReport; if it ever
    // trips, fall back to a plain templated sentence rather than showing it.
    panel.append(el('p', null, report.validation.ok ? report.shortVersion :
      'Several comments here promote the same thing in a pattern consistent with coordinated promotion. That does not show who posted them or whether anyone commissioned the comments.'));

    panel.append(el('h3', null, 'Evidence on this page'));
    for (const c of cand.comments) {
      const box = el('div', 'evidence');
      box.append(el('span', 'handle', c.authorHandle),
        el('span', 'meta', ' · ' + (c.likeCount || 0) + ' likes'));
      box.append(el('p', null, '“' + String(c.text).slice(0, 280) + '”'));
      panel.append(box);
    }
    if (cand.related.length) {
      panel.append(el('p', 'innocent',
        'Related promotion also visible here: ' +
        cand.related.map(c => c.authorHandle + ' (“' + String(c.text).slice(0, 90) + '”)').join('; ') + '.'));
    }

    panel.append(el('h3', null, 'Signals that fired'));
    const firedList = el('ul');
    for (const s of report.signalsFired) {
      const li = el('li');
      li.append(el('strong', null, s.name + '. '), document.createTextNode(s.observed + ' '));
      li.append(el('span', 'innocent',
        'Innocent explanations: ' + s.innocent.join('; ').toLowerCase() + '.'));
      firedList.append(li);
    }
    panel.append(firedList);

    panel.append(el('h3', null, 'Signals that did not fire'));
    const notFired = report.signalsNotFired.map(s =>
      s.name + (NOT_VISIBLE.has(s.id) ? ' (not visible from this page — not scored)' : ''));
    panel.append(el('p', 'innocent', notFired.join('; ') + '.'));

    panel.append(el('h3', null, "What can't be known from a comment section"));
    const unk = el('ul');
    for (const u of report.unknowable) unk.append(el('li', null, u));
    panel.append(unk);

    panel.append(el('h3', null, 'What you can do'));
    const acts = el('ul');
    acts.append(el('li', null,
      'Read the comments in context before deciding anything — this is a pattern read, not a verdict about any person.'));
    acts.append(el('li', null,
      'If a comment breaks YouTube\u2019s rules (spam, scams, deceptive practices), report it yourself with that comment\u2019s ⋮ menu in YouTube. Read the Signals never reports for you.'));
    acts.append(el('li', null,
      'Do not click links, DM, or send money based on comment-section promotion.'));
    panel.append(acts);

    panel.append(el('p', 'disclosure',
      'Pattern analysis by Read the Signals — not from YouTube. ' +
      'Scored locally in your browser from the comments on this page; ' +
      'no comment data left this device.'));
    root.append(style, panel);
    document.body.append(panelHost);
  }

  // ---------- scan / observe ----------
  function scan() {
    if (!enabled || !location.pathname.startsWith('/watch')) return;
    try {
      const now = Date.now();
      const video = readVideo();
      const { comments, elements } = readComments(video, now);
      if (comments.length < 3) { clearBadges(); return; }
      const { candidates } = rubric.detectClusters({
        video, comments, stats: new Map(), history: [], now: new Date(now),
      });
      // Rendering badges mutates the DOM; pause the observer so we don't
      // retrigger ourselves.
      if (observer) observer.disconnect();
      renderBadges(candidates, elements, video);
      if (observer && enabled) startObserving();
    } catch (err) {
      // Fail silent: a broken parser shows no badges, never wrong ones.
      clearBadges();
    }
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 600);
  }

  function startObserving() {
    if (!observer) {
      observer = new MutationObserver(mutations => {
        // Ignore our own badge/panel mutations.
        const relevant = mutations.some(m =>
          ![...m.addedNodes, ...m.removedNodes].every(n =>
            n.nodeType === 1 && (n.classList?.contains('rts-badge') || n.id === 'rts-panel-host')));
        if (relevant) scheduleScan();
      });
    }
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function setEnabled(on) {
    enabled = !!on;
    if (!enabled) {
      clearBadges();
      closePanel();
      if (observer) observer.disconnect();
    } else {
      startObserving();
      scheduleScan();
    }
  }

  // SPA navigation: YouTube swaps videos without a page load.
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      closePanel();
      clearBadges();
      scheduleScan();
    }
  }, 1000);
  document.addEventListener('yt-navigate-finish', scheduleScan);

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get({ rtsEnabled: true }, v => setEnabled(v.rtsEnabled));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.rtsEnabled) setEnabled(changes.rtsEnabled.newValue);
    });
  } else {
    setEnabled(true);
  }
})();
