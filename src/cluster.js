// Read the Signals — YouTube comment-cluster rubric (Milestone 2, v2 spec §3).
//
// Deterministic code. No model in this path at all in the MVP: promoted
// entities are extracted with deterministic heuristics + pattern packs, and
// the tier is set by gating rules, never by a model. (The spec allows a
// bounded model assist for C2/C9 labels later; deterministic-first is the
// launch posture and degrades gracefully — there is nothing to degrade.)
//
// Language invariants (v1 §5, v2 §4.2): pattern language only, qualitative
// tiers (Watch / Likely promotion cluster / Strong promotion pattern), no
// percentages, no identity or origin claims, evidence + innocent
// explanations in every alert, banned-claim validation on generated text.

const { validateText, classifyComment } = require('./engine');

const WEIGHTS = { C1: 2, C2: 3, C3: 2.5, C4: 3, C5: 1, C6: 2, C7: 1.5, C8: 0.5, C9: 2.5, C10: 2.5, C11: 1.5, C12: 1 };
const WEAK = new Set(['C5', 'C8']); // can never lift a tier by themselves
const TIERS = { watch: 'Watch', likely: 'Likely promotion cluster', strong: 'Strong promotion pattern' };

// ---------- gaming / lure pattern packs (v2 spec §11.2) ----------
// Deterministic phrase packs feeding C2/C9. Keys are entity keys so repeat
// lures group into clusters exactly like repeated token names.
const LURE_PACKS = [
  { key: 'free-currency-lure', label: 'free in-game currency lure',
    re: /\bfree\s+(robux|v-?bucks|minecoins?|gems|coins|skins)\b|\b(robux|v-?bucks|minecoins?)\s+(generator|hack|glitch|free)\b/i },
  { key: 'off-platform-migration', label: 'off-platform "DM me" lure',
    re: /\b(dm|message|msg)\s+me\b|\b(add|join)\s+(me\s+on\s+)?(discord|telegram|whatsapp)\b|discord\.gg\/|t\.me\//i },
  { key: 'fake-giveaway-mechanic', label: 'giveaway-by-DM mechanic',
    re: /\b(winner|won|giveaway)\b[^.]{0,60}\b(dm|message|check your)\b|\bcomment\b[^.]{0,40}\b(to enter|for a chance)\b[^.]{0,40}\b(dm|winner)\b/i },
  { key: 'account-selling', label: 'account selling/trading',
    re: /\b(selling|sell|buying|trading)\b[^.]{0,40}\b(og\s+)?account\b|\bog account\b/i },
  { key: 'profile-link-lure', label: '"link in my profile" lure',
    re: /\blink in (my|the) (profile|bio|channel)\b|\bcheck (out )?my channel\b/i },
];

// Capitalized coined names that are ordinary words, not promoted entities.
const ENTITY_STOP = new Set(('the this that everyone holding tired drop call youtube google monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december english america american god jesus christmas thank thanks please watch video channel subscribe comment comments like share part episode season chapter update news today tomorrow yesterday really actually literally basically probably maybe never always people thing things stuff way ways lot lots bit kind sort type').split(' '));

const norm = s => String(s || '').toLowerCase();
const wordTokens = s => norm(s).replace(/[^a-z0-9$ ]/g, ' ').split(/\s+/).filter(Boolean);

// Baseline = what the video itself discusses (creator-context suppression).
function baselineWords(video) {
  const text = [video.title, video.description, (video.tags || []).join(' '),
    video.channelTitle, video.pinnedText].filter(Boolean).join(' ');
  return new Set(wordTokens(text));
}

// Extract promoted-entity mentions per comment.
// Returns Map entityKey -> { key, label, commentIds:Set, accounts:Set, suppressed }
function extractEntities(comments, video) {
  const baseline = baselineWords(video);
  const entities = new Map();
  const add = (key, label, comment) => {
    if (!entities.has(key)) entities.set(key, {
      key, label, commentIds: new Set(), accounts: new Set(),
      suppressed: baseline.has(key) || baseline.has(key.replace(/-/g, ' ')),
    });
    const e = entities.get(key);
    e.commentIds.add(comment.id);
    e.accounts.add(comment.authorChannelId || comment.authorHandle);
  };

  // Pass 1: which capitalized tokens appear in non-sentence-initial position
  // anywhere in the corpus (a coined name mid-sentence is an entity signal;
  // a sentence-initial capital is usually just grammar).
  const midSentence = new Set();
  const capRe = /\b[A-Z][a-z]{2,}(?:[A-Z][a-z]+)*\b/g;
  for (const c of comments) {
    let m;
    capRe.lastIndex = 0;
    while ((m = capRe.exec(c.text || ''))) {
      const before = (c.text || '').slice(0, m.index).trimEnd();
      const sentenceInitial = before === '' || /[.!?…]$/.test(before);
      if (!sentenceInitial) midSentence.add(m[0].toLowerCase());
    }
  }

  for (const c of comments) {
    const text = c.text || '';
    for (const pack of LURE_PACKS) if (pack.re.test(text)) add(pack.key, pack.label, c);
    // $TICKER mentions
    for (const m of text.matchAll(/\$([A-Z]{2,8})\b/g)) add('$' + m[1].toLowerCase(), '$' + m[1], c);
    // Coined capitalized names seen mid-sentence somewhere in the corpus
    let m; capRe.lastIndex = 0;
    const seen = new Set();
    while ((m = capRe.exec(text))) {
      const key = m[0].toLowerCase();
      if (ENTITY_STOP.has(key) || !midSentence.has(key) || seen.has(key)) continue;
      seen.add(key);
      add(key, m[0], c);
    }
  }
  return entities;
}

// Template similarity: normalized 3-word shingles, entity names masked so
// "load X" / "load Y" templates still match. Jaccard over shingle sets.
function shingles(text, entityKeys) {
  let t = ' ' + norm(text).replace(/[^a-z0-9 ]/g, ' ') + ' ';
  for (const k of entityKeys) t = t.split(' ' + k.replace(/^\$/, '') + ' ').join(' ENTITY ');
  const words = t.split(/\s+/).filter(Boolean);
  const out = new Set();
  for (let i = 0; i + 2 < words.length; i++) out.add(words.slice(i, i + 3).join(' '));
  if (words.length && words.length < 3) out.add(words.join(' '));
  return out;
}
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}
// Connected components of comments linked by template similarity.
function templateGroups(comments, entityKeys) {
  const sh = comments.map(c => shingles(c.text, entityKeys));
  const parent = comments.map((_, i) => i);
  const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  let maxSim = 0;
  for (let i = 0; i < comments.length; i++) for (let j = i + 1; j < comments.length; j++) {
    const sim = jaccard(sh[i], sh[j]);
    if (sim >= 0.45) { parent[find(i)] = find(j); if (sim > maxSim) maxSim = sim; }
  }
  const groups = new Map();
  comments.forEach((c, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(c);
  });
  return [...groups.values()].filter(g => g.length >= 2).map(g => ({ comments: g, maxSim }));
}

const MARKUP_LEAK = /&(quot|amp|lt|gt|apos|#\d+);|<\/?(br|p|a|b|i|strong|em)\b|\{(name|link|username)\}|\[link\]/i;
const GENERATED_HANDLE = /^@?[A-Z][a-z]{3,}[A-Z][a-z]{3,}$/; // FirstnameLastname, no digits/separators
const median = arr => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const DAY = 86400000;

function signal(id, name, fired, observed, explanation, innocent) {
  return { id, name, weight: WEIGHTS[id], fired: !!fired,
    observed: fired ? observed : null, explanation, innocent: innocent || [] };
}

// Score one candidate cluster.
// ctx: { video, allComments (window), stats: Map channelId->{createdAt,subscriberCount,videoCount},
//        history: [{entityKey, videoId, at}], now: Date }
function scoreCluster(clusterComments, entity, ctx) {
  const { video, allComments, stats, history, now } = ctx;
  const accounts = new Set(clusterComments.map(c => c.authorChannelId || c.authorHandle));
  const times = clusterComments.map(c => new Date(c.publishedAt).getTime()).sort((a, b) => a - b);
  const signals = [];

  // C1 burst timing: >=3 cluster comments inside 30 minutes
  let burst = false, burstSpanMin = null;
  for (let i = 0; i + 2 < times.length; i++) {
    const span = (times[i + 2] - times[i]) / 60000;
    if (span <= 30) { burst = true; burstSpanMin = Math.max(1, Math.round(span)); break; }
  }
  signals.push(signal('C1', 'Burst timing', burst,
    burst ? `Three or more of these comments landed within about ${burstSpanMin} minutes of each other.` : null,
    'Promotion clusters front-run a new video so every later viewer sees them. Organic comments usually trickle in over hours.',
    ['A premiere or live audience arriving together', 'The creator pinned a question', 'The video was shared to a community that arrived at once']));

  // C2 repeated promoted entity
  const entityAccounts = entity ? entity.accounts.size : 0;
  const c2 = !!entity && !entity.suppressed && entityAccounts >= 3;
  signals.push(signal('C2', 'Repeated promoted entity', c2,
    c2 ? `${entityAccounts} different accounts promote “${entity.label}” in this comment section.` : null,
    'The same token, product, or lure pushed by several accounts at once is the core promotion-cluster pattern.',
    ['The video is about that product (checked against title/description/tags)', 'A meme or catchphrase from the video', 'Fans repeating a sponsor the creator mentioned']));

  // C3 template similarity (computed by caller for this cluster's comments)
  const c3 = !!ctx.templateSimilar;
  signals.push(signal('C3', 'Template similarity', c3,
    c3 ? 'Several of these comments share near-identical phrasing.' : null,
    'Templated lines pasted across accounts are a hallmark of coordinated posting.',
    ['Copypasta or meme formats fans repeat for fun', 'Lyrics or quotes from the video', 'A contest entry format the creator specified']));

  // C4 markup/entity leaks
  const leaks = clusterComments.filter(c => MARKUP_LEAK.test(c.text || ''));
  signals.push(signal('C4', 'Markup leak in comment text', leaks.length > 0,
    leaks.length ? `A comment contains raw markup (${(leaks[0].text.match(MARKUP_LEAK) || [''])[0]}) that templated posting tools leave behind.` : null,
    'A person typing produces quotation marks; a templating pipeline produces &quot;. This is the strongest single tell.',
    ['Rare: someone pasting from a badly-encoded source']));

  // C5 generated-name pattern (cluster share only, weak)
  const genShare = clusterComments.filter(c => GENERATED_HANDLE.test(c.authorHandle || '')).length /
    Math.max(1, clusterComments.length);
  signals.push(signal('C5', 'Generated-looking handle pattern', genShare >= 0.6 && accounts.size >= 3,
    genShare >= 0.6 ? 'Most of these handles follow the same FirstnameLastname pattern with no digits or separators.' : null,
    'Generated identity sets often share handle structure. Weak on its own — real people use name handles too.',
    ['Real people use their names as handles', 'Names from other languages can look generated to English eyes']));

  // C6/C7 commenter channel age + zero/low content (enrichment, candidates only)
  const statRows = [...accounts].map(id => stats && stats.get(id)).filter(Boolean);
  const ages = statRows.map(s => s.createdAt ? (now - new Date(s.createdAt)) / DAY : null).filter(x => x != null);
  const youngShare = ages.length ? ages.filter(a => a < 90).length / ages.length : 0;
  const c6 = ages.length >= 2 && youngShare >= 0.5;
  signals.push(signal('C6', 'Recently created commenter channels', c6,
    c6 ? `Most of these commenter channels were created in the last 90 days (median age about ${Math.round(median(ages))} days).` : null,
    'Promotion operations burn through fresh channels; established communities comment from aged ones.',
    ['A video reaching new viewers who just made accounts', 'A young audience demographic']));
  const zeroShare = statRows.length
    ? statRows.filter(s => (s.videoCount ?? 1) === 0 && (s.subscriberCount ?? 99) < 10).length / statRows.length : 0;
  const c7 = statRows.length >= 2 && zeroShare >= 0.5;
  signals.push(signal('C7', 'Zero-content commenter channels', c7,
    c7 ? 'Most of these commenter channels have no videos and almost no subscribers.' : null,
    'Only meaningful stacked with the promotion signals — most real commenters never upload either.',
    ['Most real commenters are lurkers who never upload']));

  // C8 zero-engagement placement (weak, context only)
  const zeroLikeShare = clusterComments.filter(c => (c.likeCount ?? 0) === 0).length / Math.max(1, clusterComments.length);
  const medianAgeMin = median(times.map(t => (now - t) / 60000));
  signals.push(signal('C8', 'No engagement on cluster comments', zeroLikeShare >= 0.8 && medianAgeMin > 20,
    zeroLikeShare >= 0.8 ? 'These comments sit with no likes well after posting.' : null,
    'Context only: fresh comments naturally have no likes.',
    ['New comments naturally have no likes', 'Small channels have low like rates']));

  // C9 topical irrelevance / promotion
  const promoCount = clusterComments.filter(c =>
    ['promotion', 'spam-pitch'].includes(classifyComment(c.text, `${video.title} ${video.description || ''}`).kind)).length;
  const c9 = !!entity && !entity.suppressed && promoCount >= Math.ceil(clusterComments.length / 2);
  signals.push(signal('C9', 'Promotion unrelated to the video topic', c9,
    c9 ? `These comments promote “${entity.label}”, which the video does not discuss.` : null,
    'Off-topic promotion at cluster scale is the pattern; the same comments under a video about that topic would be ordinary discussion.',
    ['Off-topic comments are normal in small numbers', 'Community in-jokes', 'The creator discussed it in a previous video']));

  // C10 cross-video repetition (scoped to one user's watchlist + window)
  const c10 = !!entity && (history || []).some(h => h.entityKey === entity.key && h.videoId !== video.videoId);
  signals.push(signal('C10', 'Same promotion on other watched videos', c10,
    c10 ? `“${entity.label}” promotion has appeared under other videos on your watchlist recently.` : null,
    'The same entity pushed across videos is an operation pattern, not a community moment.',
    ['A real community discussing an ongoing topic across a series', 'A disclosed multi-video sponsorship']));

  // C11 promo share of comment section (denominator always shown)
  const share = allComments.length ? clusterComments.length / allComments.length : 0;
  signals.push(signal('C11', 'Large share of the comment section', share >= 0.25 && allComments.length >= 4,
    share >= 0.25 ? `${clusterComments.length} of the ${allComments.length} newest comments are part of this pattern.` : null,
    'When promotion dominates what a viewer sees first, it shapes what the audience believes is popular.',
    ['Small comment sections swing on a few comments', 'The creator asked about the product']));

  // C12 account reuse within cluster
  const perAccount = {};
  for (const c of clusterComments) { const k = c.authorChannelId || c.authorHandle; perAccount[k] = (perAccount[k] || 0) + 1; }
  const reused = Object.values(perAccount).some(n => n >= 2);
  signals.push(signal('C12', 'Same accounts posting repeatedly', reused,
    reused ? 'The same account(s) posted more than one of these comments.' : null,
    'Reuse inside one cluster suggests a small set of operators rather than a crowd.',
    ['Enthusiastic real fans comment repeatedly', 'Friends replying to each other']));

  const fired = signals.filter(s => s.fired);
  const score = fired.reduce((sum, s) => sum + s.weight, 0);
  const tierScore = fired.filter(s => !WEAK.has(s.id)).reduce((sum, s) => sum + s.weight, 0);
  const hardTell = fired.some(s => s.id === 'C4') ||
    (['C2', 'C9', 'C1'].every(id => fired.some(s => s.id === id))) ||
    fired.some(s => s.id === 'C10');

  // Gating rules (v2 spec §3.1) — these matter more than the arithmetic.
  let tier = null;
  const gateBlocked = [];
  if (accounts.size < 3) gateBlocked.push('fewer than 3 distinct accounts');
  if (!fired.some(s => s.id === 'C2' || s.id === 'C3')) gateBlocked.push('no promoted entity or template');
  if (!gateBlocked.length) {
    if (tierScore >= 9 && hardTell) tier = 'strong';
    else if (tierScore >= 6.5) tier = 'likely';
    else if (tierScore >= 4) tier = 'watch';
  }
  return { signals, score, tierScore, hardTell, tier, gateBlocked, accounts: accounts.size };
}

// Detect clusters in one video's comments.
// input: { video, comments, stats (Map, may be empty), history, now }
// Returns { candidates: [{entity, comments, related, result}], entities }
function detectClusters({ video, comments, stats = new Map(), history = [], now = new Date() }) {
  const entities = extractEntities(comments, video);
  const entityKeys = [...entities.keys()];
  const byId = new Map(comments.map(c => [c.id, c]));
  const candidates = [];
  const seenSignatures = new Set();

  const consider = (clusterComments, entity, templateSimilar) => {
    const accounts = new Set(clusterComments.map(c => c.authorChannelId || c.authorHandle));
    if (accounts.size < 2) return; // pairs logged by caller for C10; never alerted
    const signature = clusterComments.map(c => c.id).sort().join(',') + '|' + (entity ? entity.key : 'template');
    if (seenSignatures.has(signature)) return;
    seenSignatures.add(signature);
    const result = scoreCluster(clusterComments, entity,
      { video, allComments: comments, stats, history, now, templateSimilar });
    // Related promotional comments in the window (other entities) as context.
    const inCluster = new Set(clusterComments.map(c => c.id));
    const related = comments.filter(c => !inCluster.has(c.id) &&
      ['promotion', 'spam-pitch'].includes(classifyComment(c.text, video.title).kind));
    candidates.push({ entity, comments: clusterComments, related, result });
  };

  for (const entity of entities.values()) {
    if (entity.suppressed) continue; // creator-context suppression
    const clusterComments = [...entity.commentIds].map(id => byId.get(id)).filter(Boolean);
    const groups = templateGroups(clusterComments, entityKeys);
    consider(clusterComments, entity, groups.length > 0);
  }
  // Template-only clusters (copypasta promotion with no extracted entity)
  for (const group of templateGroups(comments, entityKeys)) {
    const promo = group.comments.filter(c =>
      ['promotion', 'spam-pitch'].includes(classifyComment(c.text, video.title).kind));
    if (promo.length >= 3) consider(group.comments, null, true);
  }

  candidates.sort((a, b) => b.result.tierScore - a.result.tierScore);
  return { candidates, entities };
}

// ---------- alert report assembly (v2 spec §4) ----------
function buildAlertReport({ video, channel, candidate, detectedAt }) {
  const { entity, comments, related, result } = candidate;
  const tierLabel = TIERS[result.tier] || TIERS.watch;
  const fired = result.signals.filter(s => s.fired);
  const notFired = result.signals.filter(s => !s.fired);
  const entityLabel = entity ? entity.label : 'a repeated promotion';
  const strongest = fired.slice().sort((a, b) => b.weight - a.weight).slice(0, 3)
    .map(s => s.name.toLowerCase()).join(', ');
  const shortVersion =
    `${comments.length} comments from ${result.accounts} accounts promote ${entityLabel} under a video that does not discuss it. ` +
    `The pattern signals are ${strongest}. That combination is consistent with a coordinated promotion cluster. ` +
    `It does not show who posted them, where they are, or whether anyone commissioned the comments.`;
  const evidence = [...comments, ...related].map(c => ({
    commentId: c.id,
    handle: c.authorHandle,
    text: String(c.text || '').slice(0, 280),
    likeCount: c.likeCount ?? 0,
    publishedAt: c.publishedAt,
    deepLink: `https://www.youtube.com/watch?v=${video.videoId}&lc=${c.id}`,
    inCluster: comments.includes(c),
  }));
  const report = {
    header: `${channel?.title || 'Watched channel'} · ${tierLabel}`,
    tier: result.tier, tierLabel,
    videoTitle: video.title, videoId: video.videoId,
    videoLink: `https://www.youtube.com/watch?v=${video.videoId}`,
    entityKey: entity ? entity.key : 'template-cluster',
    entityLabel,
    detectedAt: (detectedAt || new Date()).toISOString(),
    disclosure: 'Pattern analysis by Read the Signals — not from YouTube. Comment and channel data via YouTube.',
    shortVersion,
    evidence,
    signalsFired: fired.map(s => ({ id: s.id, name: s.name, observed: s.observed, explanation: s.explanation, innocent: s.innocent })),
    signalsNotFired: notFired.map(s => ({ id: s.id, name: s.name })),
    normal: [
      'Most comments on most videos are ordinary viewers; this flag is about a pattern among a subset, not the whole comment section.',
      ...notFired.slice(0, 3).map(s => `No sign of: ${s.name.toLowerCase()}.`),
    ],
    unknowable: [
      'Who operates these accounts, and where they are.',
      'Whether the promoted project or anyone else commissioned the comments.',
      'Whether the same pattern is running on other platforms.',
    ],
    actions: [
      'Open a comment on YouTube to see it in context.',
      'If a comment breaks YouTube rules (spam, scams, deceptive practices), report it in YouTube\u2019s own UI. We never report for you.',
      'Dismiss this alert if it looks like a real community — that feedback tunes future alerts for you.',
    ],
    footer: 'Private alert for your watchlist only. We keep no public list of accounts, and this evidence is deleted on the retention schedule (raw data 14 days, evidence summary degraded by 30 days).',
  };
  const allText = [report.header, shortVersion,
    ...report.signalsFired.map(s => s.observed + ' ' + s.explanation)].join('\n');
  report.validation = validateText(allText, { stripQuoted: true });
  return report;
}

module.exports = {
  WEIGHTS, TIERS, LURE_PACKS, extractEntities, templateGroups,
  scoreCluster, detectClusters, buildAlertReport, MARKUP_LEAK,
};
