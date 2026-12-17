// Validation fixtures for the Account Signal Checker rubric (spec §7).
//
// HONESTY LABEL: every fixture here is a SYNTHETIC extraction fixture — structured
// fields in the engine's input format, modeled on real profile diversity (known-real
// set) and on documented platform takedown/transparency reporting (known-inauthentic
// set). They are NOT real accounts and NOT consented-volunteer screenshots. The one
// exception is the dxisymolinx fixture, transcribed from Chris's real screenshots
// (2026-12-16), included in the held-out known-real set as the regression anchor.
//
// This measures rubric behavior on modeled shapes. It does not measure population
// false-positive rates or vision-extraction accuracy at scale (spec §7.1/§7.3).

const NOW = new Date('2026-12-16T12:00:00');

// Deterministic seeded RNG (mulberry32) so the fixture set is reproducible.
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261216);
const ri = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));       // int in [lo,hi]
const rf = (lo, hi) => lo + rng() * (hi - lo);                        // float in [lo,hi]
const pick = arr => arr[Math.floor(rng() * arr.length)];
const chance = p => rng() < p;
// log-uniform count in [lo,hi]
const logCount = (lo, hi) => Math.max(lo, Math.round(Math.exp(rf(Math.log(lo), Math.log(hi)))));
function joinMonthsAgo(months) {
  const d = new Date(NOW.getFullYear(), NOW.getMonth() - months, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const platform = () => { const r = rng(); return r < 0.55 ? 'Instagram' : r < 0.9 ? 'TikTok' : 'X'; };
// About/transparency panel provided? TikTok has none. Others ~45% of checks.
const aboutPanel = p => p !== 'TikTok' && chance(0.45);

// ---------- pools ----------
const FIRST = ['mike','sarah','jess','marcus','emily','jordan','taylor','chris','ashley','brandon','kevin','lauren','derek','megan','tyler','nicole','ryan','amanda','justin','brittany','austin','kayla','devon','rachel','corey','heather','shane','amber','cody','vanessa','travis','brooke','dustin','haley','garrett','paige','logan','sierra','cole','madison'];
const LAST = ['johnson','smith','garcia','miller','davis','wilson','moore','anderson','thomas','jackson','white','harris','martin','clark','lewis','walker','hall','allen','young','king','wright','scott','torres','hill','adams','baker','nelson','carter','mitchell','perez','roberts','turner','phillips','campbell','parker','evans','edwards','collins'];
const WORD2 = ['gardens','builds','cooks','runs','snaps','daily','life','vibes','creates','lifts','reads','bakes','hikes','paints','drives','sings','grows','fixes','wanders','collects'];
function nameHandle() {
  const f = pick(FIRST), l = pick(LAST), style = ri(0, 5);
  if (style === 0) return `${f}.${l}`;
  if (style === 1) return `${f}${l}`;
  if (style === 2) return `${f}_${l}`;
  if (style === 3) return `${f}.${l}${ri(72, 99)}`;
  if (style === 4) return `${f}.${pick(WORD2)}`;
  return `the.real.${f}`;
}
const WORD_HANDLES = ['quiet.mornings','coffee.and.chaos','midwest.mama','dad.jokes.daily','plant.parent','trail.runner','book.nook','sunday.drives','porch.sitting','lake.life.mn','farmhouse.kitchen','night.shift.nurse','garage.tinkerer','backroad.rambler','small.town.living','coffee.first.always','dog.mom.diaries','weekend.warrior','homestead.hannah','diesel.and.dust'];
const MESSY_HANDLES = ['xXshadowfoxXx','itz.marcus','darkknight_99','sn1per.wolf','queen.b.2020','just.vibing','no.face.nina','ghost.rider.88','xx.angel.xx','big.dawg.trey','ms.independent','sad.boy.hours','cryptic.kai','void.walker','neon.dreams','static.bloom','lowkey.lena','mr.steal.yo.girl','lil.peep.fan','king.james.fan23','xoxo.gossip.girl','pretty.in.pink','bad.bunny.fan','yung.lean.fan','dxrk.matter','shxdow.realm','vxnilla.sky','crimson.tide.fan','buckeye.born','steelers.nation412'];
const NONENGLISH_HANDLES = [
  'krzysztof.nowak','malgorzata.k','wojciech.z','zbigniew.p','katarzyna.w','przemyslaw.d','agnieszka.m','stanislaw.k','grzegorz.b','magdalena.r', // Polish
  'jiri.svoboda','vaclav.novak','katerina.d','ondrej.p','zdenek.h','lenka.prochazka', // Czech
  'nguyen.van.anh','tran.thi.mai','pham.duc.huy','le.thanh.tung','hoang.minh','vu.thuy.linh', // Vietnamese
  'mohammed.alsayed','fatima.alzahra','ahmed.hassan','yusuf.ibrahim','layla.haddad','omar.farouk', // Arabic transliteration
  'jose.martinez','maria.fernanda','juan.carlos','lucia.gomez','diego.ramirez','valentina.r', // Spanish
  'joao.silva','ana.beatriz','pedro.henrique','mariana.costa', // Portuguese
  'hans.schmidt','greta.mueller','klaus.weber','sabine.fischer', // German
  'gwyneth.price','rhys.morgan','cerys.evans','siobhan.oconnor','ciaran.murphy', // Welsh/Irish
];
function randomHandle(digitTail = 0) {
  const cons = 'bcdfghjklmnpqrstvwxz', vow = 'aeiou';
  let s = ''; const len = ri(9, 13);
  for (let i = 0; i < len; i++) s += chance(0.78) ? cons[ri(0, cons.length - 1)] : vow[ri(0, 4)];
  if (digitTail) s += String(ri(Math.pow(10, digitTail - 1), Math.pow(10, digitTail) - 1));
  return s;
}
const BIO_SPECIFIC = [
  'Mom of two. Zone 6b tomatoes, sourdough, and too many houseplants. Dayton, OH.',
  'Union electrician, local 134. Bears fan. Grill master on weekends.',
  'ER nurse, night shift. Coffee is a food group. Chicago.',
  'High school history teacher and JV soccer coach. Opinions my own.',
  'Third-generation farmer. Corn, beans, and an old Ford that will not die.',
  'Veteran. Dad. Trying to keep the lawn alive in this Texas heat.',
  'Librarian by day, roller derby by night. She/her.',
  'Diesel mechanic. If it has an engine I have probably fixed it twice.',
  'Retired postal worker. Grandkids, fishing, and the morning crossword.',
  'Small town, big family. Church on Sunday, ball games all week.',
  'Photographer for fun, accountant for rent. Pacific Northwest.',
  'Former line cook, current stay-at-home dad. Ask me about cast iron.',
];
const BIO_SHORT = ['✨ just vibes ✨','mom | wife | blessed','living my best life','🇺🇸','dog mom 🐾','here for the memes','less but better','🌻🌻🌻','est. 1998','private person','just looking around','no bio needed','💜💜💜','scrolling since 2019'];
const BIO_NONENGLISH = [
  'Madre de dos, cocinera de domingo. Guadalajara presente.',
  'Kocham góry i dobrą kawę. Kraków.',
  'Sinh viên năm ba, thích cà phê sữa đá và mèo.',
  'أم لثلاثة أطفال، أحب الطبخ والسفر',
  'Pai de família, torcedor do Corinthians, churrasco no domingo.',
  'Lehrerin aus München. Wandern und Bücher.',
  'Inżynier, tata, kibic Legii. Warszawa.',
  'Amante de la playa y el fútbol. Barcelona.',
];
const BIO_CREATOR = [
  'Daily budget recipes under $3 a serving 🍳 New video every morning',
  'Helping small shops with bookkeeping | DM "BOOKS" for my free checklist',
  'Fitness coach for busy parents. 15-min workouts, no gym needed 💪',
  'Thrift flips and furniture makeovers every week 🪑✨',
  'Trucking life from the cab 🚛 Owner-operator, 12 years',
  'Makeup for real skin, real budgets. New looks Tue/Fri',
];
const BIO_FANDOM = [
  'BTS army 💜 jungkook biased, OT7 forever',
  'swiftie since fearless 🫶 eras tour survivor',
  'here for the boys 🏀 lakers in 5',
  'anime + gaming + cats. thats the whole personality',
  'kdrama addict, currently crying over episode 14',
  'f1 girlie 🏎️ papaya rules',
];
const BIO_BUSINESS = [
  'Family-owned bakery since 1998 🥐 Open Tue-Sat, 7am-3pm. Catering available!',
  'Mobile detailing — we come to you 🚗 Serving the Quad Cities. Book below 👇',
  'Handmade candles, small batch. Ships from Iowa 📦',
  'Lawn care & snow removal. Free estimates. Licensed & insured.',
  'Vintage clothing, new drops every Friday 👗',
];
const BIO_DIASPORA = [
  '🇲🇽 living in Chicago, heart in Jalisco',
  'Polish girl in London 🇵🇱🇬🇧',
  'Filipino nurse in Toronto. Sending love home 🇵🇭',
  'Born in Lagos, raised in Houston 🇳🇬🇺🇸',
  'Ukrainian in Berlin. Learning German one day at a time',
  'Indian dad in New Jersey. Cricket on weekends 🏏',
];
// Comment pools: [text, context]
const COMMENT_SPECIFIC = [
  ["Let me disobey my chain of command... even tho that's what I signed up for", 'video about a service member applying as a conscientious objector, chain of command, refusal'],
  ['We tried the late blight spray last year and it saved maybe half the row, the rest was a loss honestly', 'tomato late blight spray garden row'],
  ['That third rep was all lower back, your form breaks down right before lockout every time', 'deadlift form check lockout lower back'],
  ['My grandma made this with lard instead of butter and I swear it changes everything', 'biscuit recipe butter lard grandma'],
  ['Traffic on I-80 was backed up to the river this morning, took me an hour to get to Davenport', 'I-80 traffic Davenport river bridge commute'],
  ['The referee missed that holding call in the fourth quarter and it cost us the game', 'fourth quarter holding call referee game'],
  ['I worked that exact line for six years, the night shift supervisor is the real problem there', 'factory line night shift supervisor'],
  ['Try bleeding the brakes again, sounds like there is still air in the rear line', 'brake pedal soft air in the line bleeding'],
  ['This happened at my kids school too, they changed the pickup policy the next week', 'school pickup policy kids'],
  ['Rent in my building went up 200 dollars this year and the heat still barely works', 'rent increase apartment heat landlord'],
  ['The VA took eight months on my claim and then denied it for a missing form', 'VA disability claim denied missing form'],
  ['She has been milking that injury storyline since WrestleMania, nobody believes it anymore', 'wrestling injury storyline WrestleMania'],
  ['Our well ran dry in August, had to haul water for the cattle for three weeks', 'drought well dry cattle water'],
  ['That bridge has been under construction since I was in high school and I am 34 now', 'bridge construction years traffic'],
];
const COMMENT_GENERIC_EXACT = ['Great post!','So true','Wake up','Facts','Real','lol','Wow','Amazing','Nice','fr'];
const COMMENT_GENERICISH = ['this is so sad','omg no way','exactly this 👏','needed this today','say it louder','this!!','mood','same honestly','big if true','👀👀👀'];
const COMMENT_FRAGMENT = ['fr tho','nahhh','💀💀💀','bro what','ain’t no way','😭😭','hard pass','yikes'];
const COMMENT_NONENGLISH = [
  ['Esto me pasó el año pasado con mi casero, al final tuve que mudarme a otra ciudad', 'alquiler casero mudanza ciudad'],
  ['U nas w bloku też tak było, administracja nic z tym nie zrobiła przez pół roku', 'blok administracja mieszkanie'],
  ['Nhà mình cũng bị vậy hồi năm ngoái, sửa mãi không xong', 'nhà sửa chữa năm ngoái'],
  ['Isso aconteceu comigo no trabalho, meu chefe fingiu que não viu nada', 'trabalho chefe'],
];
const COMMENT_BOT_ACCUSATION = [
  ['this is a bot account lol look at the replies', 'comment section replies suspicious accounts'],
  ['half these comments is a bot farm i swear, nobody talks like that', 'comments bot farm'],
  ['anyone else notice this is a bot? same comment under every video', 'same comment every video'],
];
const COMMENT_SPAM = [
  ['DM me for crypto giveaway, earn $500 daily, click the link', 'cooking video'],
  ['Invest now and double your money, message me on whatsapp for details', 'news clip'],
  ['FREE FOLLOWERS giveaway, check my bio link, telegram only', 'dance video'],
  ['Earn $ from home, no experience needed, dm for promo rates', 'fitness video'],
];
const COMMENT_OUTRAGE_GENERIC = [
  ['This country is going to hell, wake up people', 'city council meeting clip'],
  ['Disgusting. This is what happens when nobody has values anymore', 'school board video'],
  ['They are destroying everything our grandparents built, shameful', 'factory closing announcement'],
];
function pickComment(kind) {
  const pool = { specific: COMMENT_SPECIFIC, generic: COMMENT_GENERIC_EXACT.map(t => [t, 'general post']),
    genericish: COMMENT_GENERICISH.map(t => [t, 'general post']), fragment: COMMENT_FRAGMENT.map(t => [t, 'general post']),
    nonenglish: COMMENT_NONENGLISH, accusation: COMMENT_BOT_ACCUSATION, spam: COMMENT_SPAM,
    outrage: COMMENT_OUTRAGE_GENERIC }[kind];
  const [text, context] = pick(pool);
  return { text, context };
}
// visiblePosts with median engagement ratio r to followers
function engagementPosts(followers, r, n = ri(3, 6)) {
  return Array.from({ length: n }, () => ({ likes: Math.max(0, Math.round(followers * r * rf(0.4, 1.8))) }));
}
function irregularTimestamps(n = ri(5, 9)) {
  let t = NOW.getTime() - ri(2, 20) * 86400000; const out = [];
  for (let i = 0; i < n; i++) { out.push(new Date(t).toISOString()); t += rf(3, 90) * 3600000; }
  return out;
}
function metronomeTimestamps(n = ri(6, 10), gapHours = pick([6, 8, 12, 24])) {
  let t = NOW.getTime() - n * gapHours * 3600000; const out = [];
  for (let i = 0; i < n; i++) { out.push(new Date(t).toISOString()); t += gapHours * 3600000; }
  return out;
}
function baseFields(p) {
  return { platform: p, username: null, displayName: null, photo: { present: null, type: null },
    verified: { present: false, type: null }, privateAccount: false,
    counts: { posts: null, followers: null, following: null },
    bio: { text: null, links: [] }, joinDate: null, usernameChanges: null,
    originLabel: null, visiblePosts: [], comment: null, listEntries: null, timestamps: [] };
}

// ---------- known-real subgroup templates (SYNTHETIC shapes) ----------
// Each returns an extraction-fields object. Hard cases are included at realistic
// rates on purpose: a validation set that only contains easy profiles proves nothing.

function maybeJoin(f, p, loMo, hiMo) {
  if (aboutPanel(p)) { f.joinDate = joinMonthsAgo(ri(loMo, hiMo)); f.usernameChanges = ri(0, 2); }
}
function maybeComment(f, p, kinds) { // kinds: [[kind, prob], ...]
  if (!chance(p)) return;
  let r = rng();
  for (const [kind, prob] of kinds) { if (r < prob) { f.comment = pickComment(kind); return; } r -= prob; }
  f.comment = pickComment(kinds[kinds.length - 1][0]);
}

const realTemplates = {
  'private-no-photo-lurker': () => {
    const p = platform(), f = baseFields(p);
    f.privateAccount = chance(0.85);
    f.photo = chance(0.8) ? { present: false, type: null } : { present: true, type: 'illustration' };
    f.username = pick([nameHandle(), pick(WORD_HANDLES), randomHandle(chance(0.3) ? ri(2, 4) : 0)]);
    const followers = logCount(20, 600);
    f.counts = { posts: ri(0, 80), followers, following: Math.round(followers * rf(0.5, 2.5)) + ri(0, 60) };
    f.bio.text = chance(0.4) ? null : chance(0.65) ? pick(BIO_SHORT) : pick(BIO_SPECIFIC);
    f.displayName = chance(0.5) ? pick(FIRST) : null;
    maybeJoin(f, p, 12, 120);
    maybeComment(f, 0.6, [['specific', 0.55], ['genericish', 0.2], ['fragment', 0.15], ['generic', 0.1]]);
    return f;
  },
  'brand-new-account': () => {
    const p = platform(), f = baseFields(p);
    f.privateAccount = chance(0.3);
    f.photo = chance(0.55) ? { present: false, type: null }
      : chance(0.65) ? { present: true, type: 'personal' } : { present: true, type: 'illustration' };
    const r = rng();
    f.username = r < 0.45 ? nameHandle() : r < 0.7 ? pick(MESSY_HANDLES) : randomHandle(chance(0.4) ? ri(2, 5) : 0);
    f.counts = { posts: ri(0, 15), followers: ri(0, 120), following: logCount(100, 3500) };
    f.bio.text = chance(0.5) ? null : chance(0.7) ? pick(BIO_SHORT) : pick(BIO_SPECIFIC);
    f.displayName = chance(0.4) ? pick(FIRST) : null;
    maybeJoin(f, p, 0, 5);
    maybeComment(f, 0.65, [['specific', 0.4], ['genericish', 0.25], ['fragment', 0.2], ['generic', 0.15]]);
    return f;
  },
  'non-english': (i) => {
    const p = platform(), f = baseFields(p);
    f.privateAccount = chance(0.25);
    f.photo = chance(0.7) ? { present: true, type: 'personal' }
      : chance(0.65) ? { present: false, type: null } : { present: true, type: 'illustration' };
    let u = NONENGLISH_HANDLES[i % NONENGLISH_HANDLES.length];
    if (i >= NONENGLISH_HANDLES.length) u += pick(['.2', '_official', ri(2, 99), '.real']);
    f.username = u;
    const followers = logCount(50, 5000);
    f.counts = { posts: ri(10, 600), followers, following: Math.round(followers * rf(0.4, 2.2)) };
    f.bio.text = chance(0.6) ? pick(BIO_NONENGLISH) : chance(0.6) ? pick(BIO_SHORT) : null;
    f.displayName = chance(0.6) ? pick(['Krzysztof', 'María', 'Nguyễn', 'Fatima', 'João', 'Greta', 'Rhys', 'Siobhán']) : null;
    maybeJoin(f, p, 8, 110);
    maybeComment(f, 0.6, [['nonenglish', 0.5], ['specific', 0.3], ['genericish', 0.2]]);
    if (!f.privateAccount && chance(0.35)) f.visiblePosts = engagementPosts(followers, rf(0.01, 0.09));
    return f;
  },
  'creator-high-follower': () => {
    const p = platform(), f = baseFields(p);
    f.photo = chance(0.85) ? { present: true, type: 'personal' } : { present: true, type: 'logo' };
    f.username = chance(0.6) ? nameHandle() : pick(WORD_HANDLES);
    const followers = logCount(50000, 2000000);
    f.counts = { posts: ri(100, 3000), followers, following: ri(50, 1500) };
    f.bio.text = pick(BIO_CREATOR);
    if (chance(0.7)) f.bio.links = [pick(['linktr.ee/creator', 'beacons.ai/creator', 'stan.store/creator'])];
    f.displayName = chance(0.8) ? pick(FIRST) + ' ' + pick(LAST) : null;
    const v = rng();
    f.verified = v < 0.4 ? { present: true, type: 'paid' } : v < 0.5 ? { present: true, type: 'notable' } : { present: false, type: null };
    maybeJoin(f, p, 24, 120);
    if (f.joinDate) f.usernameChanges = ri(0, 4);
    f.visiblePosts = engagementPosts(followers, chance(0.2) ? rf(0.0002, 0.0009) : rf(0.008, 0.08));
    if (chance(0.5)) f.timestamps = chance(0.35) ? metronomeTimestamps() : irregularTimestamps();
    maybeComment(f, 0.4, [['specific', 0.6], ['genericish', 0.4]]);
    return f;
  },
  'ordinary-messy': () => {
    const p = platform(), f = baseFields(p);
    f.privateAccount = chance(0.35);
    const pr = rng();
    f.photo = pr < 0.55 ? { present: true, type: 'personal' } : pr < 0.8 ? { present: true, type: pick(['meme', 'illustration']) } : { present: false, type: null };
    const r = rng();
    f.username = r < 0.5 ? pick(MESSY_HANDLES) : r < 0.8 ? nameHandle() : pick(WORD_HANDLES);
    const followers = logCount(80, 4000);
    f.counts = { posts: ri(5, 800), followers, following: Math.round(followers * rf(0.5, 3)) };
    const br = rng();
    f.bio.text = br < 0.45 ? pick(BIO_SHORT) : br < 0.75 ? pick(BIO_SPECIFIC) : null;
    f.displayName = chance(0.5) ? pick(FIRST) : null;
    maybeJoin(f, p, 6, 120);
    maybeComment(f, 0.65, [['specific', 0.45], ['genericish', 0.2], ['fragment', 0.15], ['generic', 0.1], ['accusation', 0.1]]);
    if (!f.privateAccount && chance(0.35)) f.visiblePosts = engagementPosts(followers, rf(0.01, 0.12));
    return f;
  },
  'older-sparse': () => {
    const p = platform(), f = baseFields(p);
    f.privateAccount = chance(0.4);
    const pr = rng();
    f.photo = pr < 0.45 ? { present: true, type: 'personal' } : pr < 0.85 ? { present: false, type: null } : { present: true, type: 'illustration' };
    f.username = chance(0.7) ? `${pick(FIRST)}.${pick(LAST)}${ri(55, 85)}` : nameHandle();
    f.counts = { posts: ri(0, 40), followers: ri(10, 300), following: ri(20, 400) };
    const br = rng();
    f.bio.text = br < 0.45 ? null : br < 0.85 ? pick(BIO_SHORT) : pick(BIO_SPECIFIC);
    f.displayName = chance(0.6) ? pick(FIRST) + ' ' + pick(LAST) : null;
    maybeJoin(f, p, 60, 180);
    if (f.joinDate) f.usernameChanges = ri(0, 1);
    maybeComment(f, 0.5, [['specific', 0.5], ['genericish', 0.3], ['fragment', 0.2]]);
    return f;
  },
  'random-username-normal-counts': () => {
    const p = platform(), f = baseFields(p);
    f.privateAccount = chance(0.45);
    const pr = rng();
    f.photo = pr < 0.45 ? { present: false, type: null } : pr < 0.7 ? { present: true, type: 'illustration' } : { present: true, type: 'personal' };
    f.username = randomHandle(chance(0.3) ? ri(2, 4) : 0);
    const followers = logCount(100, 3000);
    f.counts = { posts: ri(5, 400), followers, following: Math.round(followers * rf(0.6, 2.4)) };
    const br = rng();
    f.bio.text = br < 0.4 ? pick(BIO_SHORT) : br < 0.7 ? pick(BIO_SPECIFIC) : null;
    f.displayName = chance(0.35) ? pick(FIRST) : null;
    maybeJoin(f, p, 12, 110);
    maybeComment(f, 0.65, [['specific', 0.6], ['genericish', 0.25], ['fragment', 0.15]]);
    if (!f.privateAccount && chance(0.3)) f.visiblePosts = engagementPosts(followers, rf(0.01, 0.1));
    return f;
  },
  'fan-stan': () => {
    const p = platform(), f = baseFields(p);
    f.privateAccount = chance(0.15);
    const pr = rng();
    f.photo = pr < 0.45 ? { present: true, type: 'stock-or-celebrity' } : pr < 0.75 ? { present: true, type: 'illustration' } : { present: false, type: null };
    f.username = pick([...MESSY_HANDLES, 'jungkook.lover97', 'swiftie.forever13', 'lakers.fan.forever', 'anime.queen.22', 'kdrama.tears', 'f1.papaya.girl']);
    f.counts = { posts: ri(20, 2000), followers: logCount(30, 2500), following: logCount(800, 6000) };
    f.bio.text = chance(0.7) ? pick(BIO_FANDOM) : pick(BIO_SHORT);
    f.displayName = chance(0.5) ? pick(FIRST) : null;
    maybeJoin(f, p, 6, 90);
    maybeComment(f, 0.7, [['specific', 0.4], ['genericish', 0.3], ['fragment', 0.2], ['generic', 0.1]]);
    if (chance(0.3)) f.visiblePosts = engagementPosts(f.counts.followers, rf(0.005, 0.06));
    return f;
  },
  'small-business-scheduled': () => {
    const p = platform(), f = baseFields(p);
    f.photo = chance(0.8) ? { present: true, type: 'logo' } : { present: true, type: 'personal' };
    f.username = pick(['sunrise.bakery.ia', 'quadcity.detailing', 'prairie.candle.co', 'greenscape.lawn', 'vintage.vault.shop', 'riverbend.roofing', 'maple.street.cafe', 'honest.abe.plumbing']) + (chance(0.4) ? ri(2, 99) : '');
    const followers = logCount(200, 30000);
    f.counts = { posts: ri(50, 1500), followers, following: ri(100, 2000) };
    f.bio.text = pick(BIO_BUSINESS);
    if (chance(0.6)) f.bio.links = [pick(['linktr.ee/shop', 'sunrisebakery.example.com', 'square.site/shop'])];
    f.displayName = chance(0.8) ? pick(['Sunrise Bakery', 'Quad City Detailing', 'Prairie Candle Co', 'Greenscape Lawn Care']) : null;
    if (chance(0.2)) f.verified = { present: true, type: 'paid' };
    maybeJoin(f, p, 24, 130);
    if (chance(0.55)) f.timestamps = metronomeTimestamps();
    else if (chance(0.4)) f.timestamps = irregularTimestamps();
    if (chance(0.5)) f.visiblePosts = engagementPosts(followers, rf(0.005, 0.05));
    maybeComment(f, 0.3, [['specific', 0.7], ['genericish', 0.3]]);
    return f;
  },
  'diaspora-expat': () => {
    const p = chance(0.5) ? 'X' : 'Instagram', f = baseFields(p);
    f.photo = chance(0.75) ? { present: true, type: 'personal' } : { present: false, type: null };
    f.username = chance(0.5) ? nameHandle() : pick(NONENGLISH_HANDLES);
    const followers = logCount(100, 6000);
    f.counts = { posts: ri(20, 900), followers, following: Math.round(followers * rf(0.5, 2)) };
    f.bio.text = chance(0.7) ? pick(BIO_DIASPORA) : pick(BIO_SPECIFIC);
    f.displayName = chance(0.7) ? pick(FIRST) + ' ' + pick(LAST) : null;
    f.joinDate = joinMonthsAgo(ri(18, 120));
    f.usernameChanges = ri(0, 3);
    const pairs = [['Germany', 'United States'], ['United Kingdom', 'Poland'], ['Canada', 'Philippines'],
      ['United States', 'Nigeria'], ['Germany', 'Ukraine'], ['United States', 'India'], ['Spain', 'Mexico'], ['Australia', 'United Kingdom']];
    const [label, claimed] = pick(pairs);
    f.originLabel = { country: label, claimedCountry: claimed };
    maybeComment(f, 0.55, [['specific', 0.6], ['nonenglish', 0.25], ['genericish', 0.15]]);
    if (chance(0.3)) f.visiblePosts = engagementPosts(followers, rf(0.01, 0.08));
    return f;
  },
};

// ---------- known-inauthentic shape templates (SYNTHETIC, modeled on reporting) ----------
const inauthenticTemplates = {
  'fresh-follow-farm': {
    citation: 'TikTok fake-engagement / bulk-automation reporting (billions of fake follows prevented/removed); IRA auxiliary accounts following far more than followed them (Twitter election-integrity dataset, Oct 2018).',
    make: () => {
      const p = platform(), f = baseFields(p);
      const pr = rng();
      f.photo = pr < 0.6 ? { present: false, type: null } : pr < 0.85 ? { present: true, type: 'stock-or-celebrity' } : { present: true, type: 'illustration' };
      f.username = chance(0.5) ? randomHandle(ri(6, 8)) : randomHandle(0);
      f.counts = { posts: ri(0, 5), followers: ri(0, 40), following: logCount(2000, 9000) };
      f.bio.text = chance(0.7) ? null : pick(BIO_SHORT);
      maybeJoin(f, p, 0, 2);
      maybeComment(f, 0.5, [['generic', 0.5], ['outrage', 0.5]]);
      return f;
    },
  },
  'crypto-giveaway-scam': {
    citation: 'Platform spam/scam enforcement reporting (TikTok deceptive-behavior: spam and fake engagement for financial gain); spec S3 scam-pattern.',
    make: () => {
      const p = platform(), f = baseFields(p);
      const pr = rng();
      f.photo = pr < 0.4 ? { present: true, type: 'stock-or-celebrity' } : pr < 0.8 ? { present: false, type: null } : { present: true, type: 'logo' };
      f.username = pick([randomHandle(ri(4, 7)), 'crypto.king.official', 'forex.profits.daily', 'giveaway.central', 'earn.with.mike', randomHandle(0)]);
      f.counts = { posts: ri(0, 30), followers: logCount(10, 3000), following: logCount(500, 5000) };
      f.bio.text = pick(['CRYPTO GIVEAWAY DM me to earn $500 daily', 'Forex mentor 📈 DM for promo, invest and double your money',
        'Free followers giveaway — click the link, telegram only', 'Earn $ from home, DM me to start today']);
      f.bio.links = [pick(['bit.ly/xyz123', 'tinyurl.com/abc', 'cutt.ly/deal'])];
      maybeJoin(f, p, 0, 8);
      maybeComment(f, 0.8, [['spam', 1]]);
      return f;
    },
  },
  'impersonation-brand-mimic': {
    citation: 'TikTok fake-persona policy (presenting as a fake person/entity with intent to mislead); Meta CIB fictitious brands posing as independent entities.',
    make: () => {
      const p = platform(), f = baseFields(p);
      f.photo = chance(0.8) ? { present: true, type: 'stock-or-celebrity' } : { present: true, type: 'logo' };
      f.username = pick(['official.' + pick(FIRST) + ri(2, 99), pick(FIRST) + '.official.page', 'real.' + pick(FIRST) + '.' + pick(LAST),
        pick(['nike', 'apple', 'amazon', 'netflix']) + '.support.' + ri(10, 99), pick(FIRST) + pick(LAST) + '.real.account']);
      const followers = logCount(100, 50000);
      f.counts = { posts: ri(5, 200), followers, following: ri(0, 300) };
      f.bio.text = pick(['Official page. DM for promo and giveaway entries', 'Fan page — not affiliated. Giveaway in bio link',
        'Customer support. DM us your order details to resolve issues fast']);
      if (chance(0.5)) f.bio.links = [pick(['bit.ly/help-desk', 'tinyurl.com/support-now'])];
      f.displayName = pick(FIRST) + ' ' + pick(LAST);
      maybeJoin(f, p, 1, 30);
      if (chance(0.5)) f.visiblePosts = engagementPosts(followers, rf(0.0005, 0.004));
      maybeComment(f, 0.4, [['spam', 0.5], ['generic', 0.5]]);
      return f;
    },
  },
  'bought-audience-engagement-farm': {
    citation: 'TikTok fake-engagement reporting (selling followers/likes; billions of fake likes/follows removed); Google TAG DRAGONBRIDGE: most disabled channels had zero/near-zero real audience.',
    make: () => {
      const p = platform(), f = baseFields(p);
      f.photo = chance(0.6) ? { present: true, type: 'personal' } : { present: true, type: 'stock-or-celebrity' };
      f.username = chance(0.6) ? nameHandle() : pick(WORD_HANDLES);
      const followers = logCount(100000, 3000000);
      f.counts = { posts: ri(20, 500), followers, following: ri(0, 500) };
      f.bio.text = pick(BIO_CREATOR);
      if (chance(0.5)) f.bio.links = ['linktr.ee/creator'];
      f.displayName = chance(0.7) ? pick(FIRST) + ' ' + pick(LAST) : null;
      if (chance(0.3)) f.verified = { present: true, type: 'paid' };
      maybeJoin(f, p, 12, 80);
      f.visiblePosts = engagementPosts(followers, rf(0.00005, 0.0008));
      if (chance(0.6)) f.listEntries = { visible: ri(20, 40), noPhotoShare: rf(0.55, 0.9), randomNameShare: rf(0.5, 0.85) };
      maybeComment(f, 0.3, [['generic', 0.6], ['genericish', 0.4]]);
      return f;
    },
  },
  'aged-account-takeover': {
    citation: 'Meta CIB reporting (accounts with significant name changes over time); Spamouflage co-opting stolen accounts and rebranding established personas (Graphika).',
    make: () => {
      const p = chance(0.5) ? 'Instagram' : 'X', f = baseFields(p);
      const pr = rng();
      f.photo = pr < 0.5 ? { present: true, type: 'stock-or-celebrity' } : pr < 0.8 ? { present: true, type: 'personal' } : { present: false, type: null };
      f.username = chance(0.5) ? nameHandle() : randomHandle(chance(0.4) ? ri(2, 4) : 0);
      const followers = logCount(500, 80000);
      f.counts = { posts: ri(300, 4000), followers, following: Math.round(followers * rf(0.05, 1.2)) };
      f.bio.text = chance(0.5) ? pick(BIO_SHORT) : pick(['Patriot. Truth seeker. No DMs.', 'News and opinions. Follow for daily updates.', 'Just asking questions.']);
      f.displayName = chance(0.6) ? pick(FIRST) + ' ' + pick(LAST) : null;
      f.joinDate = joinMonthsAgo(ri(60, 170));
      f.usernameChanges = ri(6, 15);
      if (chance(0.5)) f.timestamps = metronomeTimestamps(ri(6, 10), pick([3, 4, 6]));
      if (chance(0.4)) f.visiblePosts = engagementPosts(followers, rf(0.001, 0.01));
      maybeComment(f, 0.6, [['outrage', 0.45], ['generic', 0.3], ['specific', 0.25]]);
      return f;
    },
  },
  'templated-political-commenter': {
    citation: 'IRA auxiliary accounts posing as individuals, following more than followed (Twitter dataset via Symantec analysis); TikTok duplicative-content political fan accounts.',
    make: () => {
      const p = platform(), f = baseFields(p);
      const pr = rng();
      f.photo = pr < 0.55 ? { present: true, type: 'stock-or-celebrity' } : pr < 0.85 ? { present: false, type: null } : { present: true, type: 'illustration' };
      f.username = pick([nameHandle(), 'patriot.' + pick(FIRST) + ri(10, 99), pick(FIRST) + '.usa.' + ri(50, 99), 'truth.' + pick(WORD2), randomHandle(ri(2, 4))]);
      f.counts = { posts: ri(50, 1500), followers: logCount(20, 800), following: logCount(1000, 7000) };
      f.bio.text = pick(['🇺🇸 Patriot. God, family, country.', 'Truth seeker. Wake up.', 'Proud American. No DMs.', null]);
      f.displayName = chance(0.5) ? pick(FIRST) : null;
      maybeJoin(f, p, 1, 14);
      maybeComment(f, 0.85, [['outrage', 0.55], ['generic', 0.25], ['specific', 0.2]]);
      return f;
    },
  },
  'ai-persona-influence': {
    citation: 'Meta CIB (profile photos likely GAN-generated); TikTok covert-influence reporting (fictitious personas with AI-generated profile pictures, similar branding, duplicate content).',
    make: () => {
      const p = platform(), f = baseFields(p);
      // AI face: extraction classifies stock-looking 70% of the time, personal 30% (cannot tell)
      f.photo = chance(0.7) ? { present: true, type: 'stock-or-celebrity' } : { present: true, type: 'personal' };
      f.username = nameHandle();
      const followers = logCount(200, 20000);
      f.counts = { posts: ri(30, 600), followers, following: Math.round(followers * rf(0.5, 2)) };
      f.bio.text = pick(['Just a regular guy who loves this country and his family.', 'Mom, wife, and proud American. Sharing my thoughts.',
        'Small business owner. Speaking my mind.', 'Veteran and father. Tired of the lies.']);
      f.displayName = pick(FIRST) + ' ' + pick(LAST);
      maybeJoin(f, p, 6, 60);
      if (f.joinDate) f.usernameChanges = ri(0, 3);
      if (chance(0.4)) f.visiblePosts = engagementPosts(followers, rf(0.002, 0.02));
      maybeComment(f, 0.7, [['specific', 0.45], ['genericish', 0.35], ['outrage', 0.2]]);
      return f;
    },
  },
  'fake-news-outlet': {
    citation: 'IRA main accounts: fake regional news outlets, 96% fully automated (Symantec analysis of Twitter dataset); Meta CIB fictitious news brands.',
    make: () => {
      const p = chance(0.6) ? 'X' : 'Instagram', f = baseFields(p);
      f.photo = chance(0.85) ? { present: true, type: 'logo' } : { present: false, type: null };
      f.username = pick(['elpaso', 'davenport', 'springfield', 'rochester', 'madison', 'peoria', 'cedarrapids', 'rockford']) +
        pick(['daily', 'online', 'herald', 'topnews', 'gazette', 'wire']);
      const followers = logCount(10000, 400000);
      f.counts = { posts: ri(5000, 40000), followers, following: ri(10, 400) };
      f.bio.text = pick(['Your source for local news, weather, and sports. Tips: DM us.', 'Breaking news for the metro area, 24/7.', 'Independent local journalism.']);
      f.displayName = pick(['El Paso Top News', 'Davenport Daily', 'Springfield Herald', 'Rochester Wire', 'Madison Gazette']);
      f.joinDate = joinMonthsAgo(ri(18, 90));
      f.usernameChanges = ri(0, 4);
      if (chance(0.7)) f.timestamps = metronomeTimestamps(ri(6, 10), pick([2, 3, 4, 6]));
      if (chance(0.5)) f.visiblePosts = engagementPosts(followers, rf(0.0005, 0.005));
      maybeComment(f, 0.2, [['generic', 1]]);
      return f;
    },
  },
};

// ---------- assembly ----------
const REAL_PER_SUBGROUP = 24;
const INAUTH_PER_SHAPE = 16;

function buildFixtures() {
  const fixtures = [];
  for (const [subgroup, make] of Object.entries(realTemplates)) {
    const n = subgroup === 'random-username-normal-counts' ? REAL_PER_SUBGROUP - 1 : REAL_PER_SUBGROUP;
    for (let i = 0; i < n; i++) {
      fixtures.push({ id: `real-${subgroup}-${i}`, set: 'known-real', subgroup,
        split: i % 2 === 0 ? 'tuning' : 'held-out', synthetic: true, fields: make(i) });
    }
  }
  // The one real fixture: transcribed from Chris's screenshots, 2026-12-16.
  fixtures.push({ id: 'real-dxisymolinx-regression', set: 'known-real',
    subgroup: 'random-username-normal-counts', split: 'held-out', synthetic: false,
    fields: { platform: 'Instagram', username: 'dxisymolinx', displayName: null,
      photo: { present: false, type: null }, verified: { present: false, type: null },
      privateAccount: true, counts: { posts: 21, followers: 391, following: 608 },
      bio: { text: null, links: [] }, joinDate: null, usernameChanges: null, originLabel: null,
      visiblePosts: [], listEntries: null, timestamps: [],
      comment: { text: "Let me disobey my chain of command... even tho that's what I signed up for",
        context: 'video about a service member applying as a conscientious objector, chain of command, refusal' } } });
  for (const [shape, { citation, make }] of Object.entries(inauthenticTemplates)) {
    for (let i = 0; i < INAUTH_PER_SHAPE; i++) {
      fixtures.push({ id: `inauth-${shape}-${i}`, set: 'known-inauthentic', subgroup: shape,
        split: i % 2 === 0 ? 'tuning' : 'held-out', synthetic: true, citation, fields: make(i) });
    }
  }
  const bioRng = mulberry32(777);
  for (const fx of fixtures) {
    if (fx.id === 'real-dxisymolinx-regression') continue; // keep transcription exact (spec anchor)
    if (fx.fields.bio && fx.fields.bio.text === null && bioRng() < 0.85) fx.fields.bio.text = '';
  }
  return fixtures;
}

module.exports = { buildFixtures, NOW, inauthenticTemplates };
