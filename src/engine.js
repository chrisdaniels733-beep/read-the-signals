// Deterministic signal rubric engine — Read the Signals, Milestone 1.
// Ported from the validated prototype engine (bot-checker-prototype/engine.js),
// implementing v1-spec.md Section 2 (14 signals), Section 3 report format,
// Section 5.1 banned-claim validation with templated fallback.
// The model never scores: extraction produces `fields`, this code scores them.
//
// Milestone 1 changes (2026-12-17 real-world miss, Tom Bilyeu comment cluster):
//  a. S11: promotional comments (token/product/brand promotion, especially
//     unrelated to the content's topic) score as warning, not coherence.
//     Coherent topical engagement still scores human-leaning; viewpoint is
//     never scored. See classifyComment().
//  b. S5: an explicitly zero post/video count ("This channel doesn't have
//     any content") is extracted as 0 and scored, never treated as missing.
//     See the posts === 0 branch.

const TOTAL_WEIGHT = 21; // sum of S1..S14 weights

function sig(id, name, family, weight, score, observed, explanation, innocent, unknowable) {
  return { id, name, family, weight, score, observed, explanation, innocent: innocent || [], unknowable: unknowable || null };
}
const missing = (id, name, family, weight, why) => sig(id, name, family, weight, null, null, null, [], why);

// ---------- helpers ----------
function vowelRatio(s) {
  const letters = s.toLowerCase().replace(/[^a-z]/g, '');
  if (!letters.length) return 0;
  return (letters.match(/[aeiou]/g) || []).length / letters.length;
}
function maxConsonantRun(s) {
  const runs = s.toLowerCase().replace(/[^a-z]/g, ' ').split(' ');
  let m = 0;
  for (const w of runs) { const r = w.match(/[^aeiou\s]+/g) || []; for (const x of r) m = Math.max(m, x.length); }
  return m;
}
function monthsBetween(ym, now) {
  const [y, m] = ym.split('-').map(Number);
  return (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m);
}
const fmt = n => n == null ? '?' : Number(n).toLocaleString('en-US');

// ---------- S11 comment classification ----------
// Deterministic. Returns { kind, reasons } where kind is one of:
// 'spam-pitch' | 'promotion' | 'generic' | 'specific' | 'ordinary'.
// Promotion detection is about *selling something in the comments*, never
// about viewpoint: praising or criticizing a topic, team, politician, or
// product in a discussion is not promotion. Hype + a thing being pushed
// (token, coin, product, brand, giveaway, off-platform lure) is.
const PROMO_PATTERNS = [
  // investment / token promotion hype
  [/\bdiamond hands\b/i, 'investment hype phrase ("diamond hands")'],
  [/\b(holding|hold|hodl|loading up|load up|loaded up|stacking|accumulating)\b[^.]{0,60}\b(token|coin|crypto|project|presale|\$[a-z]{2,10})\b/i, 'holding/loading a token or project'],
  [/\b(holding|hodl)\s+[A-Z][A-Za-z]{3,}\b/, 'holding a named project'],
  [/\b(load|loading|stack)\s+[A-Z][A-Za-z]{3,}\b/, 'loading a named project'],
  [/\b(presale|pre-sale|token launch|tge|airdrop)\b/i, 'presale/airdrop promotion'],
  [/\b(100x|1000x|to the moon|moonshot|next (sol|solana|btc|bitcoin|eth|ethereum))\b/i, 'investment hype phrase'],
  [/\bearly (sol|solana|btc|bitcoin|eth|ethereum) vibes\b/i, 'investment hype phrase ("early … vibes")'],
  [/\b(buy|grab|get in|load|loading)\b[^.]{0,40}\b(before it|while (it|you) (still )?can|now|the dip)\b/i, 'call to buy'],
  [/\$\s?[A-Z]{2,10}\b.*\b(presale|launch|moon|gem|early)\b/i, 'token ticker promotion'],
  // gaming / kids lures (v2 spec §11.2 pattern pack, shared rubric)
  [/\bfree\s+(robux|v-?bucks|minecoins|gems|coins|skins|nitro)\b/i, 'free in-game currency lure'],
  [/\b(robux|v-?bucks|minecoins)\s+(generator|giveaway|free)\b/i, 'in-game currency lure'],
  // generic selling / off-platform migration
  [/\b(check (out )?(my|the) (bio|profile|link)|link in (my )?bio|use (my )?code|discount code|promo code|shop now|order now|sign up (now|today)|join (my|our) (discord|telegram|group|channel))\b/i, 'selling / off-platform lure'],
  [/\b(giveaway|free followers|earn \$|make money|passive income|dm (me|for)|message me on (whatsapp|telegram))\b/i, 'giveaway/earnings lure'],
];
const SPAM_PATTERNS = [
  /(crypto giveaway|earn \$|free followers|invest now|double your money|click (the )?link|whatsapp|telegram only)/i,
];
function classifyComment(text, context) {
  const t = String(text || '');
  const lower = t.toLowerCase();
  const reasons = [];
  for (const [re, why] of PROMO_PATTERNS) if (re.test(t)) reasons.push(why);
  const spam = SPAM_PATTERNS.some(re => re.test(lower));
  if (spam) return { kind: 'spam-pitch', reasons: reasons.length ? reasons : ['pitch/spam pattern'] };
  if (reasons.length) {
    // Topical overlap can soften a soft promotion (e.g. recommending a product
    // in a thread about that product). Hard investment/gaming lures never soften.
    const hard = reasons.some(r => /diamond|holding|presale|airdrop|hype|lure|token/.test(r));
    const ctx = new Set(String(context || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 3));
    const words = lower.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 3);
    const overlap = words.filter(w => ctx.has(w)).length;
    if (!hard && ctx.size && overlap >= 2) return { kind: 'ordinary', reasons: [] };
    return { kind: 'promotion', reasons };
  }
  const generic = /^(great post|nice|wow|amazing|so true|wake up|this is disgusting|lol|facts|real|fr)[!. ]*$/.test(lower.trim());
  if (generic) return { kind: 'generic', reasons: [] };
  const words = lower.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 3);
  const ctxWords = new Set(String(context || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 3));
  const overlap = words.filter(w => ctxWords.has(w)).length;
  if (words.length >= 5 && (overlap >= 1 || words.length >= 9)) return { kind: 'specific', reasons: [] };
  return { kind: 'ordinary', reasons: [] };
}

// ---------- signals ----------
function scoreSignals(f, now = new Date()) {
  const out = [];
  const c = f.counts || {};

  // S1 photo
  if (!f.photo || f.photo.present == null) out.push(missing('S1','Profile photo','Identity',1,'Profile photo area was not visible in the screenshot.'));
  else if (!f.photo.present) out.push(sig('S1','No profile photo','Identity',1,1,
    'No profile photo is shown.',
    'Missing photos are associated with throwaway and automated accounts.',
    ['Privacy or safety concerns','A lurker or alt account','A new account that was never set up','Simply not caring about profile setup']));
  else if (f.photo.type === 'personal') out.push(sig('S1','Profile photo present','Identity',1,-1,
    'A personal-looking profile photo is shown.','A set-up personal photo is consistent with an ordinary account.',[]));
  else if (f.photo.type === 'stock-or-celebrity') out.push(sig('S1','Profile photo looks like stock or a celebrity','Identity',1,1,
    'The profile photo appears to be a stock image or a famous face.',
    'Borrowed photos are associated with impersonation and inauthentic accounts.',
    ['A fan account using a celebrity photo openly','A meme or joke photo']));
  else out.push(sig('S1','Profile photo present','Identity',1,0,
    'A profile photo is shown (' + (f.photo.type || 'type unclear') + ').',
    'Logos, illustrations, and memes are normal for brands, creators, and privacy-conscious users.',[]));

  // S2 username
  if (!f.username) out.push(missing('S2','Username pattern','Identity',1.5,'Username was not readable in the screenshot.'));
  else {
    const u = f.username.replace(/^@/, '');
    const digits = (u.match(/\d/g) || []).length;
    const vr = vowelRatio(u), run = maxConsonantRun(u);
    const randomish = u.length >= 8 && (vr <= 0.32 || run >= 5);
    if (randomish && digits >= 6) out.push(sig('S2','Random-looking username with a long number tail','Identity',1.5,2,
      `The username "${u}" is a random-looking string with ${digits} digits.`,
      'Generated handles with long digit tails are associated with mass-created accounts.',
      ['A generated handle that was never changed','The name they wanted was taken']));
    else if (randomish) out.push(sig('S2','Random-looking username','Identity',1.5,1,
      `The username "${u}" has no readable name or word structure.`,
      'Random-string handles are a pattern seen in generated accounts.',
      ['The name they wanted was taken','Not wanting to be searchable','A handle they never changed','A name in another language can look random to English eyes']));
    else if (digits > 0 && digits <= 4) out.push(sig('S2','Username pattern','Identity',1.5,0,
      `The username "${u}" looks like a name or word with a short number suffix.`,
      'Name-plus-number handles are extremely common among real users.',[]));
    else out.push(sig('S2','Readable username','Identity',1.5,-1,
      `The username "${u}" reads like a name or word-based handle.`,
      'A readable, chosen handle is consistent with an ordinary account.',[]));
  }

  // S3 bio / display name / links
  const bio = f.bio || {};
  // bio.text === '' means the bio area was visible and empty (scoreable);
  // bio.text == null means the area was not visible in the screenshot (unknowable).
  if (bio.text == null && !f.displayName && !(bio.links && bio.links.length))
    out.push(missing('S3','Bio and display name','Identity',1,'Bio/display-name area was not visible in the screenshot.'));
  else {
    const t = (bio.text || '').toLowerCase();
    const pitch = /(crypto|forex|giveaway|dm (me|for)|earn \$|invest|promo|free followers)/.test(t);
    const shortLink = (bio.links || []).some(l => /(bit\.ly|tinyurl|t\.co|cutt\.ly|rb\.gy)/i.test(l));
    if (pitch && shortLink) out.push(sig('S3','Bio is a pitch with a shortened link','Identity',1,2,
      'The bio pitches an offer and links through a URL shortener.',
      'This is a scam-risk pattern, which is distinct from automation signals.',
      ['A legitimate small business using a short link for tracking']));
    else if (bio.text && bio.text.trim().length >= 25) out.push(sig('S3','Specific bio','Identity',1,-1,
      'The bio contains specific personal detail.',
      'Specific, personal bios are consistent with an ordinary account.',[]));
    else if (!bio.text && !f.displayName) out.push(sig('S3','Empty bio and no display name','Identity',1,1,
      'No bio and no display name are shown.',
      'Completely blank identity fields are associated with throwaway accounts.',
      ['Minimalists and lurkers','New users','People who only use the account to comment']));
    else out.push(sig('S3','Bio / display name','Identity',1,0,
      'Bio/display name are present but generic or brief.',
      'Generic quotes, emoji-only bios, and link-in-bio links are normal creator/user behavior.',[]));
  }

  // S4 follower/following
  if (c.followers == null || c.following == null)
    out.push(missing('S4','Follower / following counts','Network',2,'Follower/following counts were not both visible.'));
  else {
    const ratio = c.followers > 0 ? c.following / c.followers : Infinity;
    if (ratio > 10 && c.following >= 1000) out.push(sig('S4','Following far more than follow back','Network',2,2,
      `${fmt(c.following)} following vs ${fmt(c.followers)} followers.`,
      'Mass-following thousands with few followers is a follow-farm pattern.',
      ['A new account building a feed','Fan accounts','Follow-back community culture','Journalists/researchers who follow broadly']));
    else if (c.followers <= 5 && c.following >= 1000) out.push(sig('S4','Following thousands, almost no followers','Network',2,2,
      `${fmt(c.following)} following vs ${fmt(c.followers)} followers.`,
      'This shape is associated with mass-created follow accounts.',
      ['A brand-new account that followed many accounts first']));
    else if (ratio >= 0.2 && ratio <= 3 && (c.followers + c.following) >= 20) out.push(sig('S4','Ordinary follower/following counts','Network',2,-1,
      `${fmt(c.followers)} followers and ${fmt(c.following)} following — an ordinary ratio for a regular user.`,
      'Accounts built to influence strangers usually chase reach; balanced counts look like someone following accounts they are interested in, with people following back.',[]));
    else if (c.followers < 20 && c.following < 20) out.push(sig('S4','Very small counts','Network',2,0,
      `${fmt(c.followers)} followers and ${fmt(c.following)} following.`,
      'Tiny counts are neutral on their own — new and private personal accounts look like this.',[]));
    else out.push(sig('S4','Follower / following counts','Network',2,0,
      `${fmt(c.followers)} followers and ${fmt(c.following)} following.`,
      'This shape alone does not point either way. A large audience with little following is normal for creators; whether an audience was bought is a separate question from whether this account is automated.',[]));
  }

  // S5 post count vs age
  const posts = c.posts != null ? c.posts : c.videos;
  if (posts == null) out.push(missing('S5','Post count vs account age','History',2,'Post/video count was not visible.'));
  else if (posts === 0) {
    // Milestone 1 fix: explicit zero content ("This channel doesn't have any
    // content", 0 posts/videos) is data, scored — never unknowable.
    const months0 = f.joinDate ? monthsBetween(f.joinDate, now) : null;
    const commenting = !!(f.comment && f.comment.text);
    if (months0 != null && months0 < 1) out.push(sig('S5','No posts or videos yet','History',2,0,
      'The account shows no posts or videos, and it joined within about the last month.',
      'A brand-new account with no content yet is unremarkable on its own.',[]));
    else if (commenting || (months0 != null && months0 >= 24)) out.push(sig('S5','No posts or videos of its own','History',2,1,
      months0 != null
        ? `The account shows no posts or videos over about ${months0} months.`
        : 'The account shows no posts or videos of its own.',
      commenting
        ? 'An account that comments but publishes nothing of its own is a shape seen in accounts created to comment and promote. It is worth noticing in combination, not proof on its own.'
        : 'A long-dormant account with no content can be aged-account stock, and is worth noticing in combination.',
      ['Lurkers who only watch and comment are real and numerous','A new or restarted account','Someone who deleted their old content','A private person who never posts']));
    else out.push(sig('S5','No posts or videos','History',2,0,
      'The account shows no posts or videos.',
      'Zero content alone points neither way — lurkers are real and numerous. It matters more when the account is actively commenting or promoting.',[]));
  }
  else if (!f.joinDate) out.push(sig('S5','Post count','History',2,0,
    `${fmt(posts)} posts/videos. Account age was not in the screenshot, so posting rate cannot be judged.`,
    'The post count itself is unremarkable; the rate is unknowable without a join date.',[]));
  else {
    const months = Math.max(1, monthsBetween(f.joinDate, now));
    const perDay = posts / (months * 30.4);
    if (perDay > 50) out.push(sig('S5','Very high posting rate','History',2,2,
      `${fmt(posts)} posts over about ${months} months — over 50 a day sustained.`,
      'Sustained volume at this level is associated with automation.',
      ['News, sports, or live-event accounts','Scheduled brand accounts','Real power users exist at high volume']));
    else if (perDay > 20) out.push(sig('S5','High posting rate','History',2,1,
      `${fmt(posts)} posts over about ${months} months — roughly ${Math.round(perDay)} a day.`,
      'High sustained volume is worth noticing.',
      ['Heavy real users and scheduled creator/brand accounts live in this range']));
    else if (perDay >= 5) out.push(sig('S5','Posting rate','History',2,0,
      `${fmt(posts)} posts over about ${months} months — roughly ${Math.round(perDay)} a day.`,
      'Heavy real users and scheduled brand accounts live in this range; it points neither way.',[]));
    else if (months >= 24 && posts <= 2) out.push(sig('S5','Old account, almost no posts','History',2,0,
      `${fmt(posts)} posts over about ${months} months.`,
      'Dormant accounts can be aged-account stock, but lurkers are real and numerous, so alone this scores neutral.',[]));
    else out.push(sig('S5','Ordinary posting rate','History',2,-1,
      `${fmt(posts)} posts over about ${months} months.`,
      'This posting rate is consistent with an ordinary account.',[]));
  }

  // S6 account age
  if (!f.joinDate) out.push(missing('S6','Account age','History',1.5,'Join date was not in the screenshot (it lives in the platform transparency panel; TikTok does not show one).'));
  else {
    const months = monthsBetween(f.joinDate, now);
    if (months > 24) out.push(sig('S6','Established account age','History',1.5,-1,
      `Joined ${f.joinDate}, over two years ago.`,'An established account history is consistent with an ordinary account.',[]));
    else if (months >= 6) out.push(sig('S6','Account age','History',1.5,0,
      `Joined ${f.joinDate}.`,'This age range is neutral.',[]));
    else if (months >= 1) out.push(sig('S6','Recently joined','History',1.5,1,
      `Joined ${f.joinDate}, within the last six months.`,
      'New accounts are over-represented among inauthentic accounts, but newness is the weakest standalone signal.',
      ['Everyone was new once','Joined to follow one event, team, or creator','A restarted or alt account']));
    else {
      // Spec S6: brand-new scores +2 only combined with high activity or mass-following.
      const s4 = out.find(s => s.id === 'S4'), s5 = out.find(s => s.id === 'S5');
      const combined = (s4 && s4.score === 2) || (s5 && s5.score >= 1);
      out.push(sig('S6','Brand-new account','History',1.5,combined ? 2 : 1,
        `Joined ${f.joinDate}, within about the last month.`,
        combined
          ? 'A brand-new account already showing high activity or mass-following is a pattern associated with mass-created accounts. Newness alone would prove nothing; the combination is what is worth noticing.'
          : 'Very new accounts are worth a closer look when combined with high activity, but newness alone proves nothing.',
        ['Everyone was new once','Joined for one event or creator','A restarted or alt account']));
    }
  }

  // S7 username changes
  if (f.usernameChanges == null) out.push(missing('S7','Username-change history','History',1,'Former-username count was not in the screenshot (transparency panel).'));
  else if (f.usernameChanges >= 6) out.push(sig('S7','Many username changes','History',1,1,
    `${f.usernameChanges} former usernames.`,
    'Frequent identity changes are worth noticing.',
    ['Rebrands','Name changes, including marriage or transitioning','Growing out of an old handle','Creator pivots']));
  else if (f.usernameChanges <= 2) out.push(sig('S7','Stable username history','History',1,-1,
    `${f.usernameChanges} former username(s).`,'A stable handle history is consistent with an ordinary account.',[]));
  else out.push(sig('S7','Username-change history','History',1,0,
    `${f.usernameChanges} former usernames.`,'This range is neutral.',[]));

  // S8 private/public — never a warning
  if (f.privateAccount == null) out.push(missing('S8','Private vs public','Context',0.5,'Private/public status was not visible.'));
  else if (f.privateAccount) out.push(sig('S8','Private account','Context',0.5,-1,
    'The account is private.',
    'Accounts built to influence strangers generally want reach. Going private is what people do when the account is for their own circle. It also means this read is based on the public surface only.',[]));
  else out.push(sig('S8','Public account','Context',0.5,0,
    'The account is public.','Public is the default for most accounts and points neither way.',[]));

  // S9 verified — absence never scored
  if (!f.verified || f.verified.present == null) out.push(missing('S9','Verified status','Identity',0.5,'Verification badge area was not clearly visible.'));
  else if (f.verified.present && (f.verified.type === 'notable' || f.verified.type === 'organization'))
    out.push(sig('S9','Notable/organization verification','Identity',0.5,-1,
      'The account carries notable/organization verification.','This is consistent with an established identity.',[]));
  else out.push(sig('S9','Verified status','Identity',0.5,0,
    f.verified.present ? 'A paid verification check is shown.' : 'No verification badge is shown.',
    'A paid check verifies payment at most; absence of a badge means nothing — most real people are unverified.',[]));

  // S10 engagement vs audience
  const vp = f.visiblePosts || [];
  const eng = vp.map(p => p.likes != null ? p.likes : p.views).filter(v => v != null);
  if (!eng.length || !c.followers) out.push(missing('S10','Engagement vs audience','Content/behavior',1.5,'Visible per-post engagement was not in the screenshot (private accounts and hidden counts make this unknowable).'));
  else {
    const sorted = [...eng].sort((a,b)=>a-b);
    const median = sorted[Math.floor(sorted.length/2)];
    const r = median / c.followers;
    if (c.followers >= 10000 && r < 0.001) out.push(sig('S10','Large audience, near-zero engagement','Content/behavior',1.5,1,
      `Median visible engagement is about ${fmt(median)} against ${fmt(c.followers)} followers.`,
      'This is associated with a bought or inactive audience — an audience-quality question, not proof the operator is automated.',
      ['Likes hidden by setting','Older posts','Algorithmic reach varies']));
    else if (r >= 0.005 && r <= 2) out.push(sig('S10','Engagement fits audience size','Content/behavior',1.5,-1,
      `Visible engagement is roughly proportional to the ${fmt(c.followers)}-follower audience.`,
      'Proportional engagement is consistent with an ordinary account.',[]));
    else out.push(sig('S10','Engagement vs audience','Content/behavior',1.5,0,
      `Median visible engagement is about ${fmt(median)} against ${fmt(c.followers)} followers.`,
      'Reach varies a lot post to post; this alone points neither way.',[]));
  }

  // S11 comment text — strongest signal; viewpoint never scored.
  // Milestone 1 fix: promotional comments score as warning, not coherence.
  // A grammatically coherent shill line ("Holding X through thick and thin,
  // diamond hands potential") is promotion, not topical engagement.
  const comment = f.comment && f.comment.text;
  if (!comment) out.push(missing('S11','Comment text patterns','Content/behavior',3,'No comment screenshot was provided. What an account says is often the strongest signal.'));
  else {
    const quoted = '"' + (comment.length > 280 ? comment.slice(0, 280) + '\u2026' : comment) + '"';
    const cls = classifyComment(comment, f.comment.context);
    if (cls.kind === 'spam-pitch') out.push(sig('S11','Comment is a pitch or spam pattern','Content/behavior',3,2,
      `The comment you provided reads as a pitch/spam pattern: ${quoted}`,
      'Off-topic pitches and link drops are associated with automated and scam accounts.',
      ['A real person promoting their own thing in the wrong place']));
    else if (cls.kind === 'promotion') out.push(sig('S11','Comment promotes a token, product, or offer','Content/behavior',3,2,
      `The comment you provided promotes something rather than engaging the content (${cls.reasons.join('; ')}): ${quoted}`,
      'Comments that push a token, product, brand, or offer — especially unrelated to what the content is about — are a promotion pattern associated with coordinated and automated accounts. Coherent grammar does not make a sales line into engagement. Viewpoint is never scored; selling is what is scored here.',
      ['A real enthusiast recommending something they genuinely like','A creator or small business promoting their own work','A fan talking up a team, game, or product in a relevant thread']));
    else if (cls.kind === 'generic') out.push(sig('S11','Generic comment','Content/behavior',3,1,
      `The comment you provided is generic enough to fit almost any post: ${quoted}`,
      'Template-like generic comments are an automation pattern.',
      ['Drive-by commenters write generic comments too','Mobile typing produces fragments']));
    else if (cls.kind === 'specific') out.push(sig('S11','Coherent, specific comment','Content/behavior',3,-2,
      `The comment you provided engages the actual topic: ${quoted}`,
      'Specific, topical comments — including sarcasm, disagreement, and typos — are the opposite of the generic/template automation pattern. Viewpoint is never scored.',[]));
    else out.push(sig('S11','Comment text','Content/behavior',3,-1,
      `The comment you provided reads as an ordinary human remark: ${quoted}`,
      'Nothing template-like or promotional is visible in this comment.',[]));
  }

  // S12 origin label — mismatch is a question prompt only, mandatory caveat
  if (!f.originLabel || !f.originLabel.country)
    out.push(missing('S12','Platform-disclosed origin label','Context',1,'No platform country label was visible. Most accounts do not show one, and absence means nothing. Who operates the account and where they are cannot be known from a screenshot.'));
  else {
    const caveat = 'This is the platform\u2019s country-level assessment based on account activity. It can reflect travel, relocation, VPN use, living abroad, or a team/agency in another country. It does not show the person\u2019s nationality or where they are right now.';
    const mismatch = f.originLabel.claimedCountry && f.originLabel.claimedCountry.toLowerCase() !== f.originLabel.country.toLowerCase();
    out.push(sig('S12','Platform country label', 'Context',1, mismatch ? 1 : 0,
      `The platform labels this account as based in ${f.originLabel.country}${mismatch ? `, while the profile claims ${f.originLabel.claimedCountry}` : ''}. ${caveat}`,
      mismatch ? 'A mismatch between a claimed identity and the platform label is a question worth asking about — not a determination of where the operator is.' : 'The label is consistent with what the profile claims, and is quoted only as the platform\u2019s assessment.',
      ['Expats and diaspora','Military stationed abroad','Students and digital nomads','VPN use for safety','Multi-country teams','Platform error']));
  }

  // S13 list composition
  const le = f.listEntries;
  if (!le || !le.visible) out.push(missing('S13','Follower/following list composition','Network',1.5,'No follower/following list screenshot was provided.'));
  else if (le.noPhotoShare >= 0.5 || le.randomNameShare >= 0.5) out.push(sig('S13','List looks manufactured','Network',1.5,1,
    'Most visible list entries have no photo or random-looking names.',
    'This is associated with bought followers — again an audience-quality question. One screenful is a small sample.',
    ['New users cluster together','Follow-back communities','The visible slice may not be representative']));
  else out.push(sig('S13','List looks ordinary','Network',1.5,-1,
    'Visible list entries look like ordinary varied accounts.',
    'A varied, ordinary-looking network is consistent with a real account.',[]));

  // S14 cadence
  const ts = (f.timestamps || []).map(x => new Date(x)).filter(d => !isNaN(d)).sort((a,b)=>a-b);
  if (ts.length < 4) out.push(missing('S14','Posting cadence','Content/behavior',2,'Not enough visible post timestamps to judge cadence.'));
  else {
    const gaps = [];
    for (let i=1;i<ts.length;i++) gaps.push((ts[i]-ts[i-1])/60000);
    const mean = gaps.reduce((a,b)=>a+b,0)/gaps.length;
    const sd = Math.sqrt(gaps.reduce((a,b)=>a+(b-mean)**2,0)/gaps.length);
    const hours = new Set(ts.map(d=>d.getHours()));
    if (mean > 0 && sd/mean < 0.15) out.push(sig('S14','Metronome-regular posting','Content/behavior',2,1,
      'Visible posts are spaced at very regular intervals.',
      'Regular spacing suggests a scheduler.',
      ['Scheduling tools are normal for creators and brands','Global teams post around the clock']));
    else if (hours.size >= 20) out.push(sig('S14','Around-the-clock activity','Content/behavior',2,1,
      'Visible timestamps span nearly all hours with no sleep-shaped gap.',
      'No sleep gap across many timestamps is worth noticing.',
      ['Shift workers','Global teams','Insomnia is real']));
    else out.push(sig('S14','Human-rhythm posting','Content/behavior',2,-1,
      'Visible posting is irregular, with clusters and gaps.',
      'Irregular rhythm is consistent with an ordinary person posting.',[]));
  }

  // Medium-confidence downgrade: +2 -> +1 (uncertainty resolves toward the account)
  const conf = f.confidences || {};
  const confMap = { S1:'photo', S2:'username', S4:'counts', S11:'comment' };
  for (const s of out) {
    const key = confMap[s.id];
    if (key && conf[key] === 'medium' && s.score === 2) { s.score = 1; s.observed += ' (read with some uncertainty)'; }
    else if (key && conf[key] === 'medium' && s.score != null) s.observed += ' (read with some uncertainty)';
    if (key && conf[key] === 'low' && s.score != null) { s.unknowable = 'This field was not legible enough to score.'; s.score = null; }
  }
  return out;
}

function summarize(signals) {
  const scored = signals.filter(s => s.score != null);
  const wSum = scored.reduce((a,s)=>a+s.weight,0);
  const mean = wSum ? scored.reduce((a,s)=>a+s.score*s.weight,0)/wSum : 0;
  let band = mean <= -0.35 ? 'Few warning signs' : mean >= 0.55 ? 'Several warning signs' : 'Mixed signals';
  // Cap rule: any -2 caps at Mixed unless >=3 independent +2 from different families
  const strongHuman = scored.some(s => s.score === -2);
  const plus2Families = new Set(scored.filter(s=>s.score===2).map(s=>s.family));
  if (band === 'Several warning signs' && strongHuman && plus2Families.size < 3) band = 'Mixed signals';
  const completenessPct = wSum / TOTAL_WEIGHT;
  const completeness = completenessPct >= 0.7 ? 'High evidence' : completenessPct >= 0.4 ? 'Medium evidence' : 'Low evidence';
  return { band, completeness, completenessPct, mean, scoredWeight: wSum };
}

// ---------- banned-claim validation ----------
const BANNED = [
  /\bis (a |an )?(bot|fake|scammer|catfish|spam account)\b/i,
  /\bnot a real person\b/i,
  /\bfake account\b/i,
  /\b\d+(\.\d+)?\s*%/,
  /\b\d+(\.\d+)?\s*(percent|probability|likely to be a bot)\b/i,
  /\b(confirmed|proven|definitely|guaranteed)\b[^.]*\b(bot|fake|foreign|inauthentic)\b/i,
  /\bforeign (account|operator|bot)\b/i,
  /\boperated from\b/i,
  /\bcoordinated (campaign|influence operation)\b[^.]*\b(is|part of)\b/i,
  /\bmass[- ]report\b/i,
];
function validateText(text, opts = {}) {
  // opts.stripQuoted: remove double-quoted spans before checking. Used only for the
  // assembled report, where the user's own provided comment is quoted verbatim with
  // attribution — the product quoting evidence is not the product making a claim.
  // Model-generated text never gets this exemption.
  const checked = opts.stripQuoted ? text.replace(/"[^"]*"/g, '""') : text;
  const hits = BANNED.filter(re => re.test(checked)).map(re => re.source);
  return { ok: hits.length === 0, hits };
}

// ---------- report assembly (templated; model text optional + validated) ----------
function templatedShortVersion(signals, summary) {
  const scored = signals.filter(s=>s.score!=null);
  const unusual = scored.filter(s=>s.score>0).sort((a,b)=>b.score*b.weight-a.score*a.weight);
  const normal = scored.filter(s=>s.score<0).sort((a,b)=>a.score*a.weight-b.score*b.weight);
  const u = unusual[0], n = normal[0];
  let s = '';
  if (u && n) s = `The surface has some unusual signs — ${u.name.toLowerCase()} — but other signals point the other way, most strongly: ${n.name.toLowerCase()}. Overall this reads as ${summary.band.toLowerCase()} on ${summary.completeness.toLowerCase()}, and the sections below show each signal with its innocent explanations.`;
  else if (n) s = `Most of what is visible is consistent with an ordinary account, most strongly: ${n.name.toLowerCase()}. This reads as ${summary.band.toLowerCase()} on ${summary.completeness.toLowerCase()}; what cannot be known from the screenshot is listed below.`;
  else if (u) s = `Several visible signals are unusual, most strongly: ${u.name.toLowerCase()}. This reads as ${summary.band.toLowerCase()} on ${summary.completeness.toLowerCase()} — signals are not proof, and each unusual sign below carries its innocent explanations.`;
  else s = `Too little was visible to read this account either way. This is ${summary.band.toLowerCase()} on ${summary.completeness.toLowerCase()}; a fuller profile screenshot would give a stronger read.`;
  return s;
}

function buildReport(f, opts = {}) {
  const signals = scoreSignals(f, opts.now);
  const summary = summarize(signals);
  let shortVersion = opts.modelShortVersion || null;
  let usedFallback = false;
  if (shortVersion) {
    const v = validateText(shortVersion);
    const numbersOk = !(shortVersion.match(/\d[\d,]*/g) || []).some(n => {
      const val = Number(n.replace(/,/g,''));
      const known = Object.values(f.counts||{}).filter(x=>x!=null);
      return val > 31 && !known.includes(val);
    });
    if (!v.ok || !numbersOk || shortVersion.length > 700) { shortVersion = null; usedFallback = true; }
  }
  if (!shortVersion) shortVersion = templatedShortVersion(signals, summary);

  const normal = signals.filter(s=>s.score!=null && s.score<0);
  const unusual = signals.filter(s=>s.score!=null && s.score>0);
  const neutral = signals.filter(s=>s.score===0);
  const unknowable = signals.filter(s=>s.score==null);
  const platform = f.platform || 'Social media';
  const header = `${platform}${f.username ? ' · @'+f.username.replace(/^@/,'') : ''} · ${summary.band} · ${summary.completeness}`;
  const thin = summary.band === 'Several warning signs' && summary.completeness === 'Low evidence'
    ? 'Thin evidence — treat this as a prompt to look closer, not a conclusion.' : null;

  const nextSteps = [];
  if (unknowable.some(s=>['S6','S7','S12'].includes(s.id)))
    nextSteps.push('For a stronger read, open the platform transparency panel (Instagram: profile ⋯ → About this account; X: tap the Joined date) and screenshot the join date and former-username count.');
  if (unknowable.some(s=>s.id==='S11'))
    nextSteps.push('Read a few more of their comments. Specific, varied, topical comments are the strongest human signal; the same line pasted under many posts would point the other way.');
  if (unknowable.some(s=>s.id==='S13'))
    nextSteps.push('Look at who follows them: an ordinary mix of varied accounts points one way; a wall of no-photo random-name accounts points the other.');
  nextSteps.push('If the account is breaking platform rules — spam, impersonation, scams — report that behavior in the platform\u2019s own UI. Report rule-breaking behavior, not a suspicion about identity.');

  const report = {
    header, band: summary.band, completeness: summary.completeness,
    mean: summary.mean, thinEvidenceNote: thin,
    shortVersion, usedFallback,
    normal, unusual, neutral, unknowable,
    unknowableStanding: [
      'Posting and comment history beyond what is visible in the screenshot(s).',
      'Who operates the account and where they are.',
      'Whether the account is connected to any coordinated effort — one profile cannot show that.',
    ],
    nextSteps,
    footer: 'This read is based only on the screenshot(s) you provided. Signals aren\u2019t proof — real people trip warning signs, and sophisticated inauthentic accounts are built to look normal. Screenshots you upload are deleted after analysis; we don\u2019t keep a list of checked accounts.',
    signals,
  };
  // Final validation over all user-facing generated text
  const allText = [header, shortVersion, ...normal.map(s=>s.observed+' '+s.explanation),
    ...unusual.map(s=>s.observed+' '+s.explanation)].join('\n');
  report.validation = validateText(allText, { stripQuoted: true });
  return report;
}

function reportToMarkdown(r) {
  const bullet = s => `- **${s.name}.** ${s.observed} ${s.explanation}` +
    (s.innocent && s.innocent.length ? ` Innocent explanations: ${s.innocent.join('; ').toLowerCase()}.` : '');
  return [
    `## ${r.header}`,
    r.thinEvidenceNote ? `\n_${r.thinEvidenceNote}_` : '',
    `\n**The short version:** ${r.shortVersion}`,
    `\n**What's normal**\n${r.normal.length ? r.normal.map(bullet).join('\n') : '- Nothing scored as clearly normal in what was visible.'}`,
    `\n**What's unusual**\n${r.unusual.length ? r.unusual.map(bullet).join('\n') : '- Nothing scored as unusual in what was visible.'}`,
    r.neutral.length ? `\n**Neutral / no information either way**\n${r.neutral.map(bullet).join('\n')}` : '',
    `\n**What's unknowable from this screenshot**\n${[...r.unknowable.map(s=>`- **${s.name}:** ${s.unknowable}`), ...r.unknowableStanding.map(x=>'- '+x)].join('\n')}`,
    `\n**What to check next**\n${r.nextSteps.map(x=>'- '+x).join('\n')}`,
    `\n_${r.footer}_`,
  ].join('\n');
}

module.exports = { scoreSignals, summarize, buildReport, reportToMarkdown, validateText, templatedShortVersion, classifyComment, TOTAL_WEIGHT };
