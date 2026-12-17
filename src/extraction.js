// Vision extraction layer — provider-configurable, model-swappable (launch plan §3).
//
// Providers: 'stub' (local tests, no key), 'openai' (OpenAI-compatible chat
// completions with image input), 'gemini', 'anthropic'. Selected by env:
//   VISION_PROVIDER, VISION_MODEL, VISION_API_KEY, VISION_BASE_URL (optional)
// No provider is called unless configured; the stub is refused unless
// ALLOW_STUB_EXTRACTION=1 so production can never silently fake extraction.
//
// Privacy: image bytes exist only in memory for the duration of the call.
// Nothing here writes to disk, KV, or a database.

const EXTRACTION_PROMPT = `You extract visible fields from screenshots of a social media profile, transparency panel, and/or comment. Transcribe ONLY what is visible. Never guess, autocomplete a cropped value, infer a join date, or identify a person in a photo. Illegible or not visible => null with visible:false.

Return ONLY a JSON object with this shape:
{
 "platform": "Instagram|TikTok|X|YouTube|Facebook|unknown",
 "screenTypes": ["profile"|"transparency_panel"|"comment"|"other"],
 "username": string|null,
 "displayName": string|null,
 "photo": {"present": true|false|null, "type": "personal"|"logo"|"illustration"|"stock-or-celebrity"|"meme"|"unknown"|null},
 "verified": {"present": true|false|null, "type": "notable"|"organization"|"paid"|null},
 "privateAccount": true|false|null,
 "counts": {"posts": number|null, "videos": number|null, "followers": number|null, "following": number|null, "subscribers": number|null, "likes": number|null},
 "bio": {"text": string|null, "links": [string]},
 "joinDate": "YYYY-MM"|null,
 "usernameChanges": number|null,
 "originLabel": {"country": string, "claimedCountry": string|null}|null,
 "comment": {"text": string, "context": string|null}|null,
 "visiblePosts": [{"likes": number|null, "views": number|null}],
 "listEntries": {"visible": number, "noPhotoShare": number, "randomNameShare": number}|null,
 "timestamps": [string],
 "confidences": {"photo":"high|medium|low","username":"high|medium|low","counts":"high|medium|low","comment":"high|medium|low"}
}

Rules:
- Abbreviated counts (12.4K, 1.2M) => expand to numbers (12400, 1200000).
- Bio area visible but empty => bio.text = "" (empty string). Bio area not in frame => bio.text = null. This distinction matters.
- ZERO CONTENT IS DATA: if the screenshot says the channel/account has no content ("This channel doesn't have any content", "No posts yet", an empty grid with a zero count), set counts.videos = 0 and/or counts.posts = 0 as appropriate for the platform. Never return null for an explicitly zero count.
- originLabel: transcribe a platform country label only if literally shown. Never infer country from language, name, or photo.
- comment.context: the topic of the content being commented on, only if visible in the screenshots.
- If no profile fields are visible at all, set screenTypes to ["other"] and all fields null.`;

function b64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(s);
}

async function callOpenAICompatible(env, images) {
  const base = env.VISION_BASE_URL || 'https://api.openai.com/v1';
  const content = [{ type: 'text', text: EXTRACTION_PROMPT }];
  for (const img of images) content.push({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${b64(img.bytes)}` } });
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.VISION_API_KEY}` },
    body: JSON.stringify({ model: env.VISION_MODEL, messages: [{ role: 'user', content }], response_format: { type: 'json_object' }, temperature: 0 }),
  });
  if (!res.ok) throw new Error(`vision provider error ${res.status}`);
  const data = await res.json();
  return data.choices[0].message.content;
}

async function callGemini(env, images) {
  const model = env.VISION_MODEL || 'gemini-2.5-flash-lite';
  const parts = [{ text: EXTRACTION_PROMPT }];
  for (const img of images) parts.push({ inline_data: { mime_type: img.mimeType, data: b64(img.bytes) } });
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.VISION_API_KEY },
    body: JSON.stringify({ contents: [{ parts }], generationConfig: { response_mime_type: 'application/json', temperature: 0 } }),
  });
  if (!res.ok) throw new Error(`vision provider error ${res.status}`);
  const data = await res.json();
  return data.candidates[0].content.parts.map(p => p.text || '').join('');
}

async function callAnthropic(env, images) {
  const content = [];
  for (const img of images) content.push({ type: 'image', source: { type: 'base64', media_type: img.mimeType, data: b64(img.bytes) } });
  content.push({ type: 'text', text: EXTRACTION_PROMPT });
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': env.VISION_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: env.VISION_MODEL, max_tokens: 2000, temperature: 0, messages: [{ role: 'user', content }] }),
  });
  if (!res.ok) throw new Error(`vision provider error ${res.status}`);
  const data = await res.json();
  return data.content.filter(c => c.type === 'text').map(c => c.text).join('');
}

// Stub provider: deterministic scenarios for local dev/tests ONLY.
// Selected by the `stubScenario` form field; requires ALLOW_STUB_EXTRACTION=1.
const STUB_SCENARIOS = {
  dxisymolinx: {
    platform: 'Instagram', screenTypes: ['profile', 'comment'], username: 'dxisymolinx', displayName: null,
    photo: { present: false, type: null }, verified: { present: false, type: null }, privateAccount: true,
    counts: { posts: 21, videos: null, followers: 391, following: 608, subscribers: null, likes: null },
    bio: { text: null, links: [] }, joinDate: null, usernameChanges: null, originLabel: null,
    comment: { text: "Let me disobey my chain of command... even tho that's what I signed up for", context: 'video about a service member applying as a conscientious objector, chain of command, refusal' },
    visiblePosts: [], listEntries: null, timestamps: [],
    confidences: { photo: 'high', username: 'high', counts: 'high', comment: 'high' },
  },
  shrabyabarber: {
    platform: 'YouTube', screenTypes: ['profile', 'comment'], username: 'ShrabyaBarber', displayName: 'Shrabya Barber',
    photo: { present: true, type: 'personal' }, verified: { present: false, type: null }, privateAccount: false,
    // "This channel doesn't have any content" => videos: 0, not null.
    counts: { posts: 0, videos: 0, followers: null, following: null, subscribers: null, likes: null },
    bio: { text: null, links: [] }, joinDate: null, usernameChanges: null, originLabel: null,
    comment: { text: 'Holding Quanturium through thick and thin. This project has diamond hands potential', context: 'video about debt, higher interest rates, the Fed and the economy' },
    visiblePosts: [], listEntries: null, timestamps: [],
    confidences: { photo: 'high', username: 'high', counts: 'high', comment: 'high' },
  },
  generic: {
    platform: 'Instagram', screenTypes: ['profile'], username: 'maria.gardens', displayName: 'Maria G.',
    photo: { present: true, type: 'personal' }, verified: { present: false, type: null }, privateAccount: false,
    counts: { posts: 143, videos: null, followers: 842, following: 611, subscribers: null, likes: null },
    bio: { text: 'Mom of two. Zone 6b tomatoes, sourdough, and too many houseplants. Dayton, OH.', links: [] },
    joinDate: '2019-04', usernameChanges: 1, originLabel: null, comment: null,
    visiblePosts: [{ likes: 64 }, { likes: 41 }, { likes: 88 }], listEntries: null, timestamps: [],
    confidences: { photo: 'high', username: 'high', counts: 'high', comment: 'high' },
  },
};

function parseExtractionJson(text) {
  const cleaned = String(text).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(cleaned);
}

// Normalize provider JSON into engine fields. Zero counts are preserved
// (0 is data); only null/undefined mean "not visible".
function normalizeFields(raw, requestedPlatform) {
  const c = raw.counts || {};
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    platform: (raw.platform && raw.platform !== 'unknown') ? raw.platform : (requestedPlatform && requestedPlatform !== 'Not sure' ? requestedPlatform : 'Social media'),
    screenTypes: raw.screenTypes || [],
    username: raw.username || null,
    displayName: raw.displayName || null,
    photo: raw.photo || { present: null, type: null },
    verified: raw.verified || { present: null, type: null },
    privateAccount: raw.privateAccount ?? null,
    counts: {
      posts: num(c.posts) ?? num(c.videos),
      videos: num(c.videos),
      followers: num(c.followers) ?? num(c.subscribers),
      following: num(c.following),
      likes: num(c.likes),
    },
    bio: { text: raw.bio && 'text' in raw.bio ? raw.bio.text : null, links: (raw.bio && raw.bio.links) || [] },
    joinDate: raw.joinDate || null,
    usernameChanges: num(raw.usernameChanges),
    originLabel: raw.originLabel || null,
    comment: raw.comment && raw.comment.text ? raw.comment : null,
    visiblePosts: raw.visiblePosts || [],
    listEntries: raw.listEntries || null,
    timestamps: raw.timestamps || [],
    confidences: raw.confidences || {},
  };
}

async function extractFields(env, images, { requestedPlatform, stubScenario } = {}) {
  const provider = (env.VISION_PROVIDER || 'stub').toLowerCase();
  if (provider === 'stub') {
    if (env.ALLOW_STUB_EXTRACTION !== '1') {
      const err = new Error('Vision extraction is not configured yet.');
      err.code = 'EXTRACTION_NOT_CONFIGURED';
      throw err;
    }
    const scenario = STUB_SCENARIOS[stubScenario] || STUB_SCENARIOS.generic;
    return { fields: normalizeFields(structuredClone(scenario), requestedPlatform), provider: 'stub', stub: true };
  }
  if (!env.VISION_API_KEY || !env.VISION_MODEL) {
    const err = new Error('Vision extraction is not configured yet.');
    err.code = 'EXTRACTION_NOT_CONFIGURED';
    throw err;
  }
  let text;
  if (provider === 'gemini') text = await callGemini(env, images);
  else if (provider === 'anthropic') text = await callAnthropic(env, images);
  else text = await callOpenAICompatible(env, images); // 'openai' and compatible gateways
  return { fields: normalizeFields(parseExtractionJson(text), requestedPlatform), provider, stub: false };
}

module.exports = { extractFields, normalizeFields, parseExtractionJson, EXTRACTION_PROMPT, STUB_SCENARIOS };
