// Facebook Reel pipeline. Called by n8n (Execute Command) one step at a time:
//   node reel.js init                -> prints {"runId": "..."}
//   node reel.js <step> <runId>      -> step = script | voice | images | render | post | finish
//   node reel.js all                 -> whole pipeline in one go (manual test)
// API keys are read only from the project's .env and are masked in every log line.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// project folder: Desktop\Infax Reels Automation on the laptop, the repo checkout on GitHub Actions
const ROOT = process.env.REEL_ROOT || path.resolve(__dirname, '..');
const DIR = {
  temp: path.join(ROOT, 'temp'), output: path.join(ROOT, 'output'), logs: path.join(ROOT, 'logs'),
  music: path.join(ROOT, 'music'), fonts: path.join(ROOT, 'fonts'),
};
const FPS = 30, W = 1080, H = 1920, N_IMAGES = 5, XFADE = 0.6;
const CF_DAILY_FREE = 10000, CF_SAFETY = 9500;
// Neuron estimates per 1024x1792 image (Cloudflare pricing page, 2026-10-27)
const CF_MODELS = [
  { id: '@cf/black-forest-labs/flux-2-klein-4b', label: 'cloudflare-flux2-klein-4b', neurons: 215, multipart: true },
  { id: '@cf/black-forest-labs/flux-1-schnell', label: 'cloudflare-flux1-schnell', neurons: 120, multipart: false },
];

// ---------- env + logging ----------
function loadEnv() {
  const file = path.join(ROOT, '.env');
  // no .env (GitHub Actions): settings and keys come from environment variables / repository secrets
  if (!fs.existsSync(file)) return Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined));
  const env = {};
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const i = line.indexOf('=');
    env[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
  }
  return env;
}
const ENV = loadEnv();
// DRY_RUN=true (env) always wins over the .env posting switch, for tests and app dry runs
if (/^true$/i.test(process.env.DRY_RUN || '')) ENV.POST_ENABLED = 'false';
const SECRETS = Object.entries(ENV)
  .filter(([k, v]) => /KEY|TOKEN|SECRET|ACCOUNT_ID/i.test(k) && v && v.length > 5).map(([, v]) => v);
const mask = (s) => SECRETS.reduce((t, sec) => t.split(sec).join('***'), String(s));

let CURRENT_RUN = '-';
function log(msg) {
  const line = `${new Date().toISOString()} [${CURRENT_RUN}] ${mask(msg)}`;
  fs.appendFileSync(path.join(DIR.logs, 'reel.log'), line + '\n', 'utf8');
  console.error(line);
}
// stdout = one ASCII-safe JSON line for n8n
const out = (o) => console.log(JSON.stringify(o).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')));

function istStamp(d = new Date()) {
  const t = new Date(d.getTime() + 5.5 * 3600e3).toISOString();
  return { date: t.slice(0, 10), time: t.slice(11, 19), id: t.slice(0, 19).replace(/[-:]/g, '').replace('T', '-') };
}
function csvAppend(file, header, row) {
  const f = path.join(DIR.logs, file);
  if (!fs.existsSync(f)) fs.writeFileSync(f, '\ufeff' + header + '\n', 'utf8');
  fs.appendFileSync(f, row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',') + '\n', 'utf8');
}

// ---------- run state ----------
const runDir = (id) => path.join(DIR.temp, id);
const loadState = (id) => JSON.parse(fs.readFileSync(path.join(runDir(id), 'state.json'), 'utf8'));
const saveState = (s) => fs.writeFileSync(path.join(runDir(s.runId), 'state.json'), JSON.stringify(s, null, 2), 'utf8');
function need(...keys) {
  const missing = keys.filter((k) => !ENV[k]);
  if (missing.length) throw new Error('Missing in .env: ' + missing.join(', '));
}

// logo path may be relative to the project folder (GitHub) or absolute (laptop)
const logoFile = () => { const p = ENV.LOGO_FILE ? path.resolve(ROOT, ENV.LOGO_FILE) : ''; return p && fs.existsSync(p) ? p : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function http(url, opts = {}, timeoutMs = 120000) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
  return res;
}
async function httpJson(url, opts, timeoutMs) {
  const res = await http(url, opts, timeoutMs);
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }
  return { ok: res.ok, status: res.status, body };
}
function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
function ffprobe(file) {
  const r = run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file]);
  if (r.code !== 0) throw new Error('ffprobe failed: ' + r.stderr.slice(-300));
  return JSON.parse(r.stdout);
}

// ---------- step: init ----------
function stepInit() {
  for (const d of Object.values(DIR)) fs.mkdirSync(d, { recursive: true });
  const runId = istStamp().id;
  fs.mkdirSync(runDir(runId), { recursive: true });
  saveState({ runId, status: 'started', startedIst: istStamp().date + ' ' + istStamp().time });
  CURRENT_RUN = runId;
  log('run started');
  return { runId };
}

// ---------- step: script (Gemini) ----------
// I want numbers as 1984, never १९८४ — applied to every text field Gemini returns
function asciiDigits(v) {
  if (typeof v === 'string') return v.replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966));
  if (Array.isArray(v)) return v.map(asciiDigits);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, asciiDigits(x)]));
  return v;
}// Topics from my Google Sheet "Infax Reel Topics" (Apps Script web app); null = sheet not configured or unreachable
async function sheetCall(params) {
  if (!ENV.SHEET_API_URL) return null;
  try {
    const r = await httpJson(ENV.SHEET_API_URL + '?' + new URLSearchParams(params), { redirect: 'follow' }, 60000);
    if (!r.ok) { log(`sheet ${params.action}: HTTP ${r.status}`); return null; }
    return r.body;
  } catch (e) { log(`sheet ${params.action}: ${e.message}`); return null; }
}
// my rule (2026-12-04): never a reel on astrology — राशिफल, ज्योतिष, कुंडली, पंचांग, मुहूर्त, horoscope, tarot…
const BLOCKED_TOPIC = new RegExp([
  'राशिफल', 'राशियों', '(मेष|वृषभ|मिथुन|कर्क|सिंह|कन्या|तुला|वृश्चिक|धनु|मकर|कुंभ|मीन)\\s*राशि', 'ज्योतिष', 'कुंडली', 'कुण्डली',
  'पंचांग', 'मुहूर्त', 'गोचर', 'साढ़े ?साती', 'भविष्यफल', 'लकी (नंबर|कलर|रंग)', 'टैरो', 'अंक ?शास्त्र',
  'horoscope', 'rashi ?fal', 'rashifal', 'zodiac', 'astrolog', 'panchang', 'kundl?i', 'kundali', 'tarot', 'numerolog',
  'muhurat', 'lucky (number|colou?r)', '(sun|moon) sign',
].join('|'), 'i');
const isBlockedTopic = (t) => BLOCKED_TOPIC.test(String(t || ''));
async function sheetTopic() {
  if ((ENV.TOPIC_SOURCE || '').toLowerCase() !== 'sheet') return null;
  let r = await sheetCall({ action: 'next' });
  // no topic left from me: add one of today's top-10 trending topics to the Sheet and use it
  if (r && !r.ok && /no unused topic/i.test(r.error || '') && await addTrendingTopic()) r = await sheetCall({ action: 'next' });
  // an astrology topic in the Sheet is never made: mark it and take the next one
  for (let i = 0; r && r.ok && r.topic && isBlockedTopic(r.topic) && i < 10; i++) {
    log(`sheet: skipped blocked topic (astrology): ${r.topic}`);
    await sheetCall({ action: 'fail', row: r.row, note: '⛔ राशिफल/ज्योतिष topics are not made' });
    r = await sheetCall({ action: 'next' });
    if (r && !r.ok && /no unused topic/i.test(r.error || '') && await addTrendingTopic()) r = await sheetCall({ action: 'next' });
  }
  if (r && r.ok && r.topic) return { topic: r.topic, source: 'google-sheet', row: r.row };
  if (r && r.error) throw new Error('Google Sheet: ' + r.error);
  log('Google Sheet unreachable, falling back to topics.txt');
  return null;
}
function pickTopic() {
  const usedFile = path.join(DIR.logs, 'used-topics.txt');
  const used = new Set(fs.existsSync(usedFile) ? fs.readFileSync(usedFile, 'utf8').split(/\r?\n/).map((s) => s.trim()) : []);
  const mode = (ENV.TOPIC_SOURCE || 'mixed').toLowerCase();
  if (mode !== 'news') {
    const tf = path.join(ROOT, 'topics.txt');
    const topics = fs.existsSync(tf) ? fs.readFileSync(tf, 'utf8').split(/\r?\n/).map((s) => s.trim())
      .filter((s) => s && !s.startsWith('#') && !used.has(s)) : [];
    const ok = topics.filter((t) => !isBlockedTopic(t));
    if (ok.length) return { topic: ok[0], source: 'topics.txt' };
    if (mode === 'file' || mode === 'sheet') throw new Error('No unused topic left (Google Sheet / topics.txt)');
  }
  return null; // caller fetches news
}
// trending topic = one of the TOP 10 only (my rule 2026-12-04): Google Trends India's 10 highest-traffic searches
// (a Hindi headline preferred among those 10), then Google News Hindi's top 10 stories; never astrology
const xmlText = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
async function trendingTopic() {
  const usedFile = path.join(DIR.logs, 'used-topics.txt');
  const used = fs.existsSync(usedFile) ? fs.readFileSync(usedFile, 'utf8') : '';
  try {
    const res = await http('https://trends.google.com/trending/rss?geo=IN', { headers: { 'User-Agent': 'Mozilla/5.0 reel-automation' } }, 30000);
    if (res.ok) {
      const items = [...(await res.text()).matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
        const traffic = parseInt(((m[1].match(/<ht:approx_traffic>([\d,]+)/) || [])[1] || '0').replace(/,/g, ''), 10);
        const heads = [...m[1].matchAll(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/g)].map((x) => xmlText(x[1]));
        // only Hindi or English headlines (the feed also has Kannada, Tamil, Bengali…)
        const head = heads.find((h) => /[\u0900-\u097F]/.test(h)) || heads.find((h) => /^[\x20-\x7E‘’“”–—]+$/.test(h));
        const name = xmlText((m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '');
        return { traffic, head, name, hindi: /[ऀ-ॿ]/.test(head || '') };
      }).sort((a, b) => b.traffic - a.traffic).slice(0, 10) // only the top 10 trending searches
        .filter((x) => x.head && x.head.length > 25 && !used.includes(x.head) && !isBlockedTopic(x.head) && !isBlockedTopic(x.name))
        .sort((a, b) => (b.hindi - a.hindi) || (b.traffic - a.traffic)); // Hindi headlines first (my page is Hindi)
      if (items.length) return { topic: items[0].head, source: 'google-trends' };
    } else log('Google Trends RSS HTTP ' + res.status);
  } catch (e) { log('Google Trends: ' + e.message); }
  return newsTopic();
}
async function addTrendingTopic() {
  try {
    const t = await trendingTopic();
    const r = await sheetCall({ action: 'add', topics: t.topic });
    if (r && r.ok && r.added) { log(`sheet: added trending topic (${t.source}): ${t.topic}`); return true; }
  } catch (e) { log('trending topic: ' + e.message); }
  return false;
}
// after a run: if I left no unused topic in the Sheet, queue a trending one for the next reel (I can still edit it)
async function ensureNextTopic() {
  if ((ENV.TOPIC_SOURCE || '').toLowerCase() !== 'sheet') return;
  const l = await sheetCall({ action: 'list' });
  if (l && l.ok && !l.rows.some((r) => !String(r.status || '').trim())) await addTrendingTopic();
}
async function newsTopic() {
  const usedFile = path.join(DIR.logs, 'used-topics.txt');
  const used = fs.existsSync(usedFile) ? fs.readFileSync(usedFile, 'utf8') : '';
  const res = await http('https://news.google.com/rss?hl=hi&gl=IN&ceid=IN:hi', { headers: { 'User-Agent': 'Mozilla/5.0 reel-automation' } }, 30000);
  if (!res.ok) throw new Error('Google News RSS HTTP ' + res.status);
  const xml = await res.text();
  const titles = [...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>/g)]
    .map((m) => m[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim())
    .slice(0, 10) // only the top 10 stories
    .filter((t) => t && !used.includes(t) && !isBlockedTopic(t));
  if (!titles.length) throw new Error('No usable topic in the top 10 trending headlines');
  return { topic: titles[0], source: 'google-news' };
}

const SCRIPT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' }, script: { type: 'STRING' },
    thumbnail: {
      type: 'OBJECT',
      properties: {
        styles: { type: 'ARRAY', items: { type: 'STRING' } },
        keyword: { type: 'STRING' }, kicker: { type: 'STRING' }, quote: { type: 'STRING' }, note: { type: 'STRING' },
        cards: { type: 'ARRAY', items: { type: 'OBJECT', properties: { label: { type: 'STRING' }, sub: { type: 'STRING' } }, required: ['label', 'sub'] } },
      },
      required: ['styles', 'keyword', 'kicker', 'quote', 'note', 'cards'],
    },
    caption: { type: 'STRING' }, hashtags: { type: 'ARRAY', items: { type: 'STRING' } },
    image_prompts: { type: 'ARRAY', items: { type: 'STRING' } },
    stock_keywords: { type: 'ARRAY', items: { type: 'STRING' } },
    abroad: { type: 'BOOLEAN' },
  },
  required: ['title', 'thumbnail', 'script', 'caption', 'hashtags', 'image_prompts', 'stock_keywords'],
};
// the last few titles, so a new reel never repeats their hook, ending call or shape
const RECENT_FILE = () => path.join(DIR.logs, 'recent-titles.json');
function recentTitles() {
  try { return JSON.parse(fs.readFileSync(RECENT_FILE(), 'utf8')); } catch { return []; }
}
function rememberTitle(title) {
  if (title) fs.writeFileSync(RECENT_FILE(), JSON.stringify([title, ...recentTitles()].slice(0, 8), null, 1), 'utf8');
}
function scriptPrompt(t) {
  const news = t.source === 'google-news';
  const recent = recentTitles();
  return `You are a real Indian Facebook/Instagram creator (page style: ${ENV.PAGE_STYLE || 'general facts'}) writing your own reel by hand.
Topic${news ? ' (today\'s trending news headline)' : ''}: "${t.topic}"
It must feel 100% human-made, never templated or AI-written: talk like a real person, vary the hook type (question, shocking number, story moment, opinion, "suniye…"), vary sentence length, add one honest personal opinion line, and avoid stock phrases such as "आइए जानते हैं", "क्या आप जानते हैं", "दिलचस्प", "रोचक तथ्य", "तो दोस्तों". Do not reuse the hook, ending call or shape of these recent titles of the page:
${recent.length ? recent.map((r) => '  - ' + r).join('\n') : '  (none yet)'}
Return JSON only. Language rule for title, thumbnail and caption: Hindi words in Devanagari, but English words and abbreviations stay in English letters (PM, CM, ASI, BJP, Myth, Facts — never पीएम/सीएम). Always write numbers with 0-9 digits (1984, not १९८४) everywhere, including the script.
- title: catchy Facebook Reel title, max 80 characters: a question or bold claim ending in ? or !, then a short call of your own (2-4 words — vary it every time, e.g. "पूरा सच यहाँ!", "हैरान रह जाएंगे!", "अंत ज़रूर देखें!", "कोई नहीं बताएगा!", "जानिए सच!"), then one fitting emoji. The cover text is taken from this title, so it must state the real point. Hindi in Devanagari; only genuinely English words stay in Latin script. Never Hindi in Roman letters.
- thumbnail: extra text for the cover card.
  - styles: the 3 best cover styles for this topic, best first, from: "punch" (bold stacked words — political claims, controversy), "tape" (expose, scam, breaking), "bubble" (questions to leaders, public anger), "brush" (social issues, youth, slogans), "poster" (pride, achievements, big personalities — movie poster), "vintage" (history, freedom fighters, old events — sepia), "polaroid" (mysteries, myths, two pieces of evidence).
  - keyword: the single most powerful word or name of the title's question, copied exactly as written in the title (shown giant).
  - kicker: 3-6 English words in CAPS for a small tagline, e.g. "LEADER · VISIONARY · NATION BUILDER" or "INDIAN POLITICS · FACT CHECK".
  - quote: 2-5 Hindi words for a speech bubble, like a voice from the public, e.g. "देश जानना चाहता है...".
  - note: one short Hindi line (max 9 words) adding one hard fact, for a small note box.
  - cards: exactly 2 photo cards for image_prompts #2 and #3: label = 1-3 ENGLISH words in CAPS naming what that photo shows; sub = 2-3 English words of context in CAPS (e.g. "AGRA · 1653").
- script: a 112-125 word voiceover (it is spoken at 1.1x speed and must stay under 43 seconds; Instagram rejects longer API reels) in natural spoken Hinglish, written fully in Devanagari script (English words also in Devanagari, e.g. वीडियो, मोबाइल). The first sentence is a strong hook (max 8 words) that grabs attention in the first 3 seconds. Sounds like you are talking to a friend, ends with a natural ask to follow the page (different wording every time). No emojis, no stage directions, no hashtags.
- caption: Facebook caption, 2-3 short lines in Hindi written in Devanagari, in your own casual voice; only genuinely English words stay in English letters; never Hindi in Roman letters. Include one question to drive comments. No hashtags inside.
- hashtags: 5-8 relevant hashtags (vary the number), each starting with #, no spaces.
- image_prompts: exactly 5 detailed English prompts for realistic VERTICAL 9:16 photos, one for each part of the script in order. Mix the looks like a human picture editor would (e.g. documentary photo, old news photo, phone snapshot, dramatic night shot, archival print) instead of the same glossy cinematic style every time. Describe subject, setting, lighting, camera angle, mood. Unless the topic itself is about another country, every person must look Indian (Indian faces, Indian clothes) and every place must look like India: write "Indian" and the Indian setting in each prompt. Absolutely no text, numbers, digits, letters, scoreboards, screens, signs, banners, jerseys with numbers, logos or watermarks anywhere in the image (AI images write wrong numbers) — show scores and facts only through people, places and objects. Never depict real identifiable people (no celebrities, politicians, named persons); use anonymous people, objects, places or symbolic scenes instead. If the topic is about real people, prompt #1 (often used as the cover) must show NO human face at all: use a place, object, document, newspaper, silhouette from behind or symbolic scene.
- stock_keywords: exactly 3 different, simple English stock-photo search keywords (1-2 words each) for things a camera can see in India (e.g. "farmer", "wheat field", "village woman", "rupee notes", "parliament"); never abstract words such as "registration" or "scheme".
- abroad: true only if the topic itself happens outside India; otherwise false.
${news ? 'Only state facts that are in the headline or widely known; never invent numbers, names or quotes; say "रिपोर्ट्स के मुताबिक" for news claims.' : 'Only use well-established facts; never invent numbers or quotes.'}
Never claim that we, the page or "हमने" checked, investigated, called or visited anything (no "हमने जांच की", "हमारी पड़ताल में"): nobody did. If you are not sure a claim is true or false, say that it is not confirmed and tell viewers to check the official website.`;
}
async function gemini(model, body) {
  return httpJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': ENV.GEMINI_API_KEY }, body: JSON.stringify(body),
  }, 90000).catch((e) => ({ ok: false, status: 0, body: { error: e.message } })); // a hung model just counts as failed
}
// ---------- own recorded voice (instead of Cartesia) ----------
// Studio clean-up: cut rumble/hiss, reduce noise, shorten long pauses, voice EQ, compression, level. Speed is never changed.
const VOICE_CHAIN = [
  'highpass=f=75', 'lowpass=f=13000',
  'afftdn=nr=16:nf=-38:tn=1',
  'silenceremove=start_periods=1:start_duration=0.05:start_threshold=-40dB:stop_periods=-1:stop_duration=0.35:stop_threshold=-40dB:stop_silence=0.15:detection=rms',
  'equalizer=f=180:t=q:w=1.2:g=-2', 'equalizer=f=3200:t=q:w=1.4:g=2.5', 'equalizer=f=9000:t=h:w=2000:g=1.5',
  'acompressor=threshold=-21dB:ratio=3:attack=8:release=120:makeup=4',
  'loudnorm=I=-16:TP=-1.5:LRA=7',
].join(',');
async function prepareOwnVoice(s, url) {
  const rd = runDir(s.runId);
  if (/^https?:/i.test(url)) {
    const res = await http(url, {}, 120000);
    if (!res.ok) throw new Error('voice download HTTP ' + res.status);
    fs.writeFileSync(path.join(rd, 'raw_voice'), Buffer.from(await res.arrayBuffer()));
  } else fs.copyFileSync(url, path.join(rd, 'raw_voice')); // a file on this PC (testing)
  const before = parseFloat(ffprobe(path.join(rd, 'raw_voice')).format.duration);
  const r = run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', 'raw_voice', '-af', VOICE_CHAIN,
    '-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le', 'voice.wav'], rd);
  if (r.code !== 0) throw new Error('voice clean-up failed: ' + r.stderr.slice(-300));
  const dur = parseFloat(ffprobe(path.join(rd, 'voice.wav')).format.duration);
  if (!(dur >= 5 && dur <= MAX_S)) throw new Error(`cleaned voice is ${dur.toFixed(1)} s; it must be 5-${MAX_S} s (Shorts end at 3 minutes)`);
  // transcription input: 16 kHz mono WAV, as my Hindi transcription rule says
  run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', 'voice.wav', '-ar', '16000', '-ac', '1', 'voice16.wav'], rd);
  const tr = run(process.platform === 'win32' ? 'python' : 'python3', [path.join(__dirname, 'transcribe.py'), 'voice16.wav', 'words.json'], rd);
  if (tr.code !== 0) throw new Error('transcription failed: ' + tr.stderr.slice(-300));
  const words = JSON.parse(fs.readFileSync(path.join(rd, 'words.json'), 'utf8')).map((w) => ({ ...w, w: asciiDigits(w.w) }));
  if (!words.length) throw new Error('no speech found in the recording');
  log(`own voice: ${before.toFixed(1)} s recorded -> ${dur.toFixed(1)} s after clean-up (pauses removed), ${words.length} words`);
  return { text: words.map((w) => w.w).join(' '), words, dur };
}
function voicePrompt(t, v) {
  return scriptPrompt(t).replace(/^- script: .*$/m,
    `- script: the transcript below with ONLY spelling fixes (matras, nuqta, words misheard by speech recognition, numbers as 0-9; English words also in Devanagari, e.g. वीडियो, एपिसोड) — exactly ${v.words.length} space-separated words in the same order, one output word per input word; never add, drop or merge words.`) +
    `\n\nThis reel uses Rahul's own recorded voice. Base the title, caption, hashtags, cover text and image prompts on what he actually says.\nTRANSCRIPT: ${v.text}`;
}async function stepScript(s) {
  need('GEMINI_API_KEY');
  // a topic typed when starting a run by hand wins and leaves the Sheet untouched
  const manual = (process.env.TOPIC_OVERRIDE || '').trim();
  const voiceUrl = (process.env.VOICE_URL || '').trim();
  const voice = voiceUrl ? await prepareOwnVoice(s, voiceUrl) : null;
  const t = voice ? { topic: manual || voice.text.split(' ').slice(0, 12).join(' '), source: 'own-voice' }
    : manual ? { topic: manual, source: 'manual' } : await sheetTopic() || pickTopic() || await newsTopic();
  if (t.row) s.sheetRow = t.row;
  log(`topic (${t.source}): ${t.topic}`);
  const models = (ENV.GEMINI_TEXT_MODELS || 'gemini-3.8-flash').split(',').map((m) => m.trim()).filter(Boolean);
  let data = null, lastErr = '';
  for (let attempt = 0; attempt < 3 && !data; attempt++) {
    for (const model of models) {
      const r = await gemini(model, {
        contents: [{ role: 'user', parts: [{ text: voice ? voicePrompt(t, voice) : scriptPrompt(t) }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: SCRIPT_SCHEMA, temperature: 0.9 },
      });
      if (!r.ok) { lastErr = `${model} HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`; log('gemini: ' + lastErr); continue; }
      try {
        const j = JSON.parse(r.body.candidates[0].content.parts.map((p) => p.text || '').join(''));
        const words = j.script.trim().split(/\s+/).length;
        if (!voice && (words < 100 || words > 132)) { lastErr = `script ${words} words`; log('gemini: ' + lastErr + ', retrying'); break; }
        if (j.image_prompts.length < N_IMAGES) { lastErr = 'too few image prompts'; break; }
        j.model = model; j.words = words; data = asciiDigits(j); break;
      } catch (e) { lastErr = 'bad JSON from ' + model; log('gemini: ' + lastErr); }
    }
  }
  if (!data) throw new Error('Gemini script failed: ' + lastErr);
  if (voice) {
    // Gemini's spelling fixes replace the recognised words only if the word count still matches the timings
    const fixed = data.script.trim().split(/\s+/);
    if (fixed.length === voice.words.length) voice.words.forEach((w, i) => { w.w = fixed[i]; });
    else { log(`transcript fixes skipped (${fixed.length} vs ${voice.words.length} words)`); data.script = voice.text; }
    Object.assign(s, { ownVoice: true, voiceDur: voice.dur, words: voice.words, cartesiaAccount: 'own voice' });
    if (!manual) t.topic = String(data.title || t.topic).replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').trim();
  }
  Object.assign(s, { topic: t.topic, topicSource: t.source, gen: data });
  fs.writeFileSync(path.join(runDir(s.runId), 'script.txt'), data.script, 'utf8');
  log(`script ok (${data.model}, ${data.words} words)`);
}

// ---------- step: voice (Cartesia, multi-account) ----------
function cartesiaAccounts() {
  const list = [];
  for (let i = 1; i <= 9; i++) {
    const sfx = i === 1 ? '' : '_' + i;
    if (ENV['CARTESIA_API_KEY' + sfx] && ENV['CARTESIA_VOICE_ID' + sfx]) list.push({ n: i, key: ENV['CARTESIA_API_KEY' + sfx], voice: ENV['CARTESIA_VOICE_ID' + sfx] });
  }
  if (!list.length) throw new Error('Missing in .env: CARTESIA_API_KEY / CARTESIA_VOICE_ID');
  const sf = path.join(DIR.logs, 'cartesia-account.json');
  const last = fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8')).n : 1;
  const i = Math.max(0, list.findIndex((a) => a.n === last));
  return list.slice(i).concat(list.slice(0, i)); // last working account first
}
function wavHeader(dataLen, rate) {
  const b = Buffer.alloc(44);
  b.write('RIFF', 0); b.writeUInt32LE(36 + dataLen, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(dataLen, 40);
  return b;
}
// ---------- numbers are spoken in English (my rule): 2020 -> "two thousand twenty", T20 -> "T twenty" ----------
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
// numbers are spoken in Hindi (my rule 2026-10-31): 2020 -> "दो हज़ार बीस", 1996 -> "उन्नीस सौ छियानवे"
const HI = ('शून्य एक दो तीन चार पांच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस ' +
  'इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस ' +
  'इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरेपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ ' +
  'इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी ' +
  'इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पंचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे').split(' ');
function hiInt(n) {
  if (n < 100) return HI[n];
  const parts = [];
  for (const [v, w] of [[1e7, 'करोड़'], [1e5, 'लाख'], [1e3, 'हज़ार'], [100, 'सौ']]) {
    if (n >= v) { parts.push(hiInt(Math.floor(n / v)) + ' ' + w); n %= v; }
  }
  if (n) parts.push(HI[n]);
  return parts.join(' ');
}
function hiNumber(raw) {
  const s = raw.replace(/,/g, '');
  if (/^\d+\.\d+$/.test(s)) { const [a, b] = s.split('.'); return hiInt(+a) + ' पॉइंट ' + [...b].map((d) => HI[+d]).join(' '); }
  const n = parseInt(s, 10);
  if (!/^\d+$/.test(s) || !Number.isFinite(n)) return raw;
  if (s.length === 4 && n >= 1100 && n <= 1999) { const lo = n % 100; return HI[Math.floor(n / 100)] + ' सौ' + (lo ? ' ' + HI[lo] : ''); } // years
  return n > 999999999 ? [...s].map((d) => HI[+d]).join(' ') : hiInt(n);
}
const HI_ORD = { 1: ['पहली', 'पहला', 'पहले'], 2: ['दूसरी', 'दूसरा', 'दूसरे'], 3: ['तीसरी', 'तीसरा', 'तीसरे'], 4: ['चौथी', 'चौथा', 'चौथे'], 6: ['छठी', 'छठा', 'छठे'] };
function hiOrdinal(n, suf) {
  const k = suf === 'वीं' ? 0 : suf === 'वें' ? 2 : 1;
  return HI_ORD[n] ? HI_ORD[n][k] : hiInt(n) + suf;
}
function under1000(n) {
  const h = Math.floor(n / 100), r = n % 100, out = [];
  if (h) out.push(ONES[h], 'hundred');
  if (r >= 20) { out.push(TENS[Math.floor(r / 10)]); if (r % 10) out.push(ONES[r % 10]); } else if (r || !h) out.push(ONES[r]);
  return out.join(' ');
}
// Indian grouping (lakh, crore), as people say it in India
function intWords(n) {
  if (n === 0) return 'zero';
  const parts = [];
  for (const [v, w] of [[1e7, 'crore'], [1e5, 'lakh'], [1e3, 'thousand']]) {
    if (n >= v) { parts.push(intWords(Math.floor(n / v)) + ' ' + w); n %= v; }
  }
  if (n) parts.push(under1000(n));
  return parts.join(' ');
}
function numberWords(raw) {
  const s = raw.replace(/,/g, '');
  if (/^\d+\.\d+$/.test(s)) { const [a, b] = s.split('.'); return intWords(+a) + ' point ' + [...b].map((d) => ONES[+d]).join(' '); }
  const n = parseInt(s, 10);
  if (!/^\d+$/.test(s) || !Number.isFinite(n)) return raw;
  if (s.length === 4 && n >= 2000 && n <= 2099) return n === 2000 ? 'two thousand' : 'two thousand ' + intWords(n - 2000); // years
  if (s.length === 4 && n >= 1100 && n <= 1999) {
    const hi = Math.floor(n / 100), lo = n % 100;
    return intWords(hi) + (lo === 0 ? ' hundred' : lo < 10 ? ' oh ' + ONES[lo] : ' ' + intWords(lo));
  }
  return n > 999999999 ? [...s].map((d) => ONES[+d]).join(' ') : intWords(n);
}
function ordinalWords(n) {
  const w = intWords(n), last = w.split(' ').pop();
  const special = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
  const ord = special[last] || (last.endsWith('y') ? last.slice(0, -1) + 'ieth' : last + 'th');
  return w.slice(0, w.length - last.length) + ord;
}
// script -> { tts, tokens:[{orig, n}] }: every token with digits is rewritten in Hindi words for the voice;
// n = how many spoken words it became, so the timestamps can be folded back into the original token for subtitles
function spokenNumbers(script) {
  const tokens = [], spoken = [];
  for (const tok of script.split(/\s+/).filter(Boolean)) {
    let say = tok;
    const ord = tok.match(/^(\d+)(?:वीं|वां|वाँ|वें)([^\d]*)$/); // 10वीं -> tenth
    const ordS = tok.match(/^\d+(वीं|वां|वाँ|वें)/);
    if (/^infax/i.test(tok)) say = tok.replace(/^infax/i, 'इन्फैक्स'); // the channel name, always said the same way
    else if (/^(टी|T)-?20/i.test(tok)) say = tok.replace(/^(टी|T)-?20/i, 'टी ट्वेंटी ').trim(); // cricket format name, said as people say it
    else if (ord) say = hiOrdinal(+ord[1], ordS[1]) + (ord[2] ? ' ' + ord[2] : '');
    else if (/\d/.test(tok)) {
      say = tok.replace(/(\d[\d,]*(?:\.\d+)?)(%?)/g, (m, num, pct) => ' ' + hiNumber(num) + (pct ? ' प्रतिशत' : '') + ' ')
        .replace(/\s+/g, ' ').trim();
    }
    tokens.push({ orig: tok, same: say === tok, n: say.split(' ').filter(Boolean).length });
    spoken.push(say);
  }
  return { tts: spoken.join(' '), tokens };
}
function foldNumberWords(words, tokens) {
  const total = tokens.reduce((a, t) => a + t.n, 0);
  if (!tokens.some((t) => t.n > 1 || t.same === false)) return words;
  if (words.length !== total) { log(`number words: timing count ${words.length} vs ${total}, subtitles keep the spoken words`); return words; }
  const out = []; let i = 0;
  for (const t of tokens) { const grp = words.slice(i, i + t.n); i += t.n; out.push({ w: t.orig, s: grp[0].s, e: grp[grp.length - 1].e }); }
  return out;
}
// Google Gemini TTS (free tier), used only when no Cartesia account has credits left. It returns no word times, so the
// audio is transcribed with faster-whisper and the script's own words get the times of the matching letters.
const letters = (t) => [...String(t).toLowerCase().normalize('NFD').replace(/\u093c/g, '').replace(/ँ/g, 'ं').replace(/ी/g, 'ि').replace(/ू/g, 'ु').replace(/[^\p{L}\p{M}\p{N}]/gu, '')];
function timeWords(scriptWords, heard, dur) {
  const A = [], B = [];
  scriptWords.forEach((w, i) => { const l = letters(w); (l.length ? l : ['·']).forEach((c, k, all) => A.push({ c, i, first: !k, last: k === all.length - 1 })); });
  heard.forEach((w) => { const l = letters(w.w); l.forEach((c, k) => B.push({ c, s: w.s + ((w.e - w.s) * k) / l.length, e: w.s + ((w.e - w.s) * (k + 1)) / l.length })); });
  const n = A.length, m = B.length, W = m + 1, d = new Int32Array((n + 1) * W), from = new Uint8Array((n + 1) * W);
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    if (!i && !j) continue;
    const diag = i && j ? d[(i - 1) * W + j - 1] + (A[i - 1].c === B[j - 1].c ? 3 : -2) : -1e9, up = i ? d[(i - 1) * W + j] - 1 : -1e9, left = j ? d[i * W + j - 1] - 1 : -1e9;
    const best = Math.max(diag, up, left); d[i * W + j] = best; from[i * W + j] = best === diag ? 1 : best === up ? 2 : 3;
  }
  for (let i = n, j = m; i || j;) { const f = from[i * W + j]; if (f === 1) { i--; j--; A[i].t = B[j]; A[i].hit = A[i].c === B[j].c; } else if (f === 2) i--; else j--; }
  const latin = scriptWords.map((w) => /[a-z]/i.test(w)), hindi = A.filter((a) => !latin[a.i]);
  const match = hindi.filter((a) => a.hit).length / Math.max(1, hindi.length);
  // stray single letters do not make a word "heard"
  const heardWell = scriptWords.map((w, i) => { const l = A.filter((a) => a.i === i); return l.filter((a) => a.hit).length >= l.length * 0.4; });
  const out = scriptWords.map((w) => ({ w, s: null, e: null }));
  for (const a of A) if (a.t && heardWell[a.i]) { const o = out[a.i]; if (o.s === null) o.s = a.t.s; o.e = a.t.e; }
  for (let i = 0; i < out.length; i++) if (out[i].s === null) { // a word the listener missed shares the gap between its neighbours
    let j = i; while (j < out.length && out[j].s === null) j++;
    const t0 = i ? out[i - 1].e : 0, t1 = j < out.length ? Math.max(t0, out[j].s) : dur;
    const size = out.slice(i, j).map((o) => letters(o.w).length + 1), step = (t1 - t0) / size.reduce((a, b) => a + b, 0); let c = t0;
    for (let k = i; k < j; k++) { out[k].s = c; c += step * size[k - i]; out[k].e = c; }
  }
  for (let i = 1; i < out.length; i++) { out[i].s = Math.max(out[i].s, out[i - 1].s); out[i].e = Math.max(out[i].e, out[i].s); }
  return { words: out, match };
}
// Gemini often leaves a burst of white noise glued to the very end of a take: it is cut off, with a short fade
function cutEndNoise(pcm, rate) {
  const n = Math.round(rate / 50), f = (k) => { let z = 0, e = 0; for (let i = k * n; i < (k + 1) * n; i++) { const v = pcm.readInt16LE(i * 2); e += v * v; if (i > k * n && (v < 0) !== (pcm.readInt16LE(i * 2 - 2) < 0)) z++; } return { z: z / n, rms: Math.sqrt(e / n) }; };
  let k = Math.floor(pcm.length / 2 / n); const all = k;
  while (k > 0 && all - k < 20 && f(k - 1).z * rate > 5200) k--;
  if (k === all) return pcm;
  const out = Buffer.from(pcm.subarray(0, k * n * 2)), fade = Math.min(k * n, Math.round(rate * 0.015));
  for (let i = 0; i < fade; i++) { const at = out.length - 2 * (i + 1); out.writeInt16LE(Math.round((out.readInt16LE(at) * i) / fade), at); }
  log(`gemini voice: ${((all - k) * 0.02).toFixed(2)} s of noise cut from the end`);
  return out;
}
async function geminiVoice(s, spoken, RATE) {
  need('GEMINI_API_KEY');
  const voice = ENV.GEMINI_VOICE || 'Orus', rd = runDir(s.runId), empty = new Set(); let last = ''; // free tier: 10 requests a day per model
  for (const model of ['gemini-3.8-flash-tts', 'gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-lite-tts']) {
    if (empty.has(model)) continue;
    const r = await httpJson('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': ENV.GEMINI_API_KEY },
      body: JSON.stringify({
        model, response_format: { type: 'audio' }, generation_config: { speech_config: [{ voice }] },
        input: [{ type: 'user_input', content: [{ type: 'text', text: spoken.tts, annotations: [{ type: 'speech_metadata', style: 'energetic, suspenseful, confident, brisk pace' }] }] }],
      }),
    }, 240000).catch((e) => ({ ok: false, status: 0, body: { error: e.message } }));
    const data = r.ok && (r.body.steps || []).flatMap((x) => x.content || []).filter((x) => x.type === 'audio').pop()?.data;
    if (!data) { last = `${model} HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`; log('gemini voice: ' + last); if (r.status === 429) empty.add(model); else await sleep(20000); continue; }
    fs.writeFileSync(path.join(rd, 'gemini.wav'), Buffer.from(data, 'base64'));
    let c = run('ffmpeg', ['-y', '-v', 'error', '-i', 'gemini.wav', '-ar', String(RATE), '-ac', '1', '-f', 's16le', 'gemini.pcm'], rd);
    if (c.code === 0) c = run('ffmpeg', ['-y', '-v', 'error', '-i', 'gemini.wav', '-ar', '16000', '-ac', '1', 'voice16.wav'], rd);
    if (c.code !== 0) { last = 'unreadable audio'; continue; }
    const pcm = cutEndNoise(fs.readFileSync(path.join(rd, 'gemini.pcm')), RATE), py = process.platform === 'win32' ? 'python' : 'python3';
    if (run(py, ['-c', 'import faster_whisper'], rd).code !== 0) run(py, ['-m', 'pip', 'install', '-q', '--break-system-packages', 'faster-whisper'], rd);
    const tr = run(py, [path.join(__dirname, 'transcribe.py'), 'voice16.wav', 'words.json', 'pieces'], rd);
    if (tr.code !== 0) throw new Error('word timing failed: ' + tr.stderr.slice(-200));
    const t = timeWords(spoken.tts.split(/\s+/).filter(Boolean), JSON.parse(fs.readFileSync(path.join(rd, 'words.json'), 'utf8')), pcm.length / 2 / RATE);
    log(`gemini voice: ${model}, ${voice}, ${(pcm.length / 2 / RATE).toFixed(1)} s, ${Math.round(t.match * 100)}% of the script heard back`);
    if (t.match < 0.6) { last = `only ${Math.round(t.match * 100)}% of the script was heard back`; continue; } // cut short or misread
    return { pcm, words: t.words, account: `Gemini ${voice}` };
  }
  throw new Error(last);
}
const MAX_S = 174; // story reels last ~2 minutes since 2026-12-28; YouTube Shorts end at 180 s
async function stepVoice(s) {
  if (s.ownVoice) { log('own voice used: Cartesia skipped'); return; }
  const spoken = spokenNumbers(s.gen.script);
  const RATE = 44100;
  const body = (voice) => JSON.stringify({
    model_id: ENV.CARTESIA_MODEL || 'sonic-3.6', transcript: spoken.tts, voice: { mode: 'id', id: voice }, language: 'hi',
    output_format: { container: 'raw', encoding: 'pcm_s16le', sample_rate: RATE }, add_timestamps: true,
  });
  let result = null, lastErr = '';
  for (const acc of cartesiaAccounts()) {
    const res = await http('https://api.cartesia.ai/tts/sse', {
      method: 'POST', body: body(acc.voice),
      headers: { Authorization: 'Bearer ' + acc.key, 'Cartesia-Version': '2026-08-14', 'Content-Type': 'application/json' },
    }, 240000);
    const text = await res.text();
    if (!res.ok) {
      lastErr = `account ${acc.n} HTTP ${res.status} ${text.slice(0, 200)}`; log('cartesia: ' + lastErr);
      if ([401, 402, 403, 429].includes(res.status)) continue; // switch to next account
      throw new Error('Cartesia: ' + lastErr);
    }
    const chunks = [], words = [];
    let streamErr = '';
    for (const block of text.split(/\r?\n\r?\n/)) {
      const line = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
      if (!line) continue;
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === 'chunk' && ev.data) chunks.push(Buffer.from(ev.data, 'base64'));
      else if (ev.type === 'timestamps' && ev.word_timestamps) {
        const w = ev.word_timestamps;
        w.words.forEach((t, i) => words.push({ w: t, s: w.start[i], e: w.end[i] }));
      } else if (ev.type === 'error') streamErr = JSON.stringify(ev).slice(0, 200);
    }
    if (streamErr || !chunks.length) {
      lastErr = `account ${acc.n} stream error ${streamErr || 'no audio'}`; log('cartesia: ' + lastErr);
      if (/credit|quota|limit|insufficient|payment/i.test(streamErr)) continue;
      throw new Error('Cartesia: ' + lastErr);
    }
    fs.writeFileSync(path.join(DIR.logs, 'cartesia-account.json'), JSON.stringify({ n: acc.n, at: new Date().toISOString() }));
    result = { pcm: Buffer.concat(chunks), words, account: acc.n };
    break;
  }
  if (!result) { // every Cartesia account is out of credits: Google's voice reads the reel instead (owner's rule, 2026-12-27)
    try { result = await geminiVoice(s, spoken, RATE); } catch (e) { throw new Error(`All Cartesia accounts failed: ${lastErr}; Gemini voice failed: ${e.message}`); }
  }
  const rd = runDir(s.runId);
  // my voice at 1.1x (my rule 2026-10-31): atempo keeps the pitch; timestamps are scaled to match
  let speed = Math.min(1.3, Math.max(1, parseFloat(ENV.VOICE_SPEED || '1.1')));
  const raw = result.pcm.length / 2 / RATE; const room = s.kind === 'bulletin' ? 85 : MAX_S - 6; if (raw / speed > room) speed = Math.min(1.3, +(raw / room).toFixed(3)); // a text that is too long is read a little faster
  fs.writeFileSync(path.join(rd, 'voice_raw.wav'), Buffer.concat([wavHeader(result.pcm.length, RATE), result.pcm]));
  run('ffmpeg', ['-y', '-v', 'error', '-i', 'voice_raw.wav', '-af', `atempo=${speed}`, '-ar', String(RATE), '-ac', '1', '-c:a', 'pcm_s16le', 'voice.wav'], rd);
  result.words = result.words.map((w) => ({ ...w, s: w.s / speed, e: w.e / speed }));
  run('ffmpeg', ['-y', '-v', 'error', '-i', 'voice.wav', '-c:a', 'libmp3lame', '-b:a', '192k', 'voice.mp3'], rd);
  const dur = parseFloat(ffprobe(path.join(rd, 'voice.wav')).format.duration);
  if (dur < 5 || dur > MAX_S) throw new Error(`voice length ${dur.toFixed(1)} s is outside 5-${MAX_S} s (Shorts end at 3 minutes)`);
  s.gen.voice = String(result.account).startsWith('Gemini') ? 'gemini' : 'own';
  Object.assign(s, { voiceDur: dur, words: foldNumberWords(result.words, spoken.tokens), cartesiaAccount: result.account });
  log(`voice ok: ${dur.toFixed(2)} s at ${speed}x, ${result.words.length} timed words, voice: ${typeof result.account === 'number' ? 'Cartesia account ' : ''}${result.account}`);
}

// ---------- step: images (Cloudflare FLUX -> Gemini image -> Pixabay) ----------
function cfBudget() {
  const f = path.join(DIR.logs, 'cf-neurons.json');
  const day = new Date().toISOString().slice(0, 10); // Cloudflare resets at 00:00 UTC
  let b = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  if (b.day !== day) b = { day, used: 0, exhausted: false };
  return { b, save: () => fs.writeFileSync(f, JSON.stringify(b)) };
}
async function cloudflareImage(model, prompt, file) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${ENV.CLOUDFLARE_ACCOUNT_ID}/ai/run/${model.id}`;
  const headers = { Authorization: 'Bearer ' + ENV.CLOUDFLARE_API_TOKEN };
  let opts;
  if (model.multipart) {
    const fd = new FormData();
    fd.append('prompt', prompt); fd.append('width', '1024'); fd.append('height', '1792');
    opts = { method: 'POST', headers, body: fd };
  } else {
    opts = { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: prompt + ', vertical composition', steps: 8 }) };
  }
  const r = await httpJson(url, opts, 180000);
  const img = r.body?.result?.image;
  if (!r.ok || !img) {
    const msg = JSON.stringify(r.body?.errors || r.body).slice(0, 250);
    const e = new Error(`HTTP ${r.status} ${msg}`);
    e.exhausted = /4006|daily free allocation|neurons/i.test(msg) || r.status === 429;
    throw e;
  }
  fs.writeFileSync(file, Buffer.from(img, 'base64'));
}
async function geminiImage(prompt, file) {
  const r = await gemini(ENV.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-lite-image', {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '9:16' } },
  });
  const part = r.ok && r.body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
  if (!part) { const e = new Error(`HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`); e.tierBlocked = [400, 403, 429].includes(r.status); throw e; }
  fs.writeFileSync(file, Buffer.from(part.inlineData.data, 'base64'));
}
// my rule (2026-12-15): the people and places in the reels must be Indian. Pixabay's popular photos are mostly foreign,
// so every search asks for India and only photos TAGGED as India are used (unless the topic itself is about abroad).
const INDIA_TAG = /\b(india|indian|bharat|hindu|hinduism|sikh|delhi|mumbai|kolkata|chennai|bangalore|hyderabad|rajasthan|jaipur|udaipur|varanasi|banaras|agra|taj mahal|kerala|punjab|bihar|tamil ?nadu|gujarat|bengal|maharashtra|himachal|kashmir|ladakh|saree|sari|rupees?)\b/i;
const NOT_INDIA = /runner duck|indian corn|paintbrush|native american|american indian|red indian|indian summer|feather headdress|chieftain|tipi|wild west|cowboy|indian motorcycle|indian ocean|indonesia|bali\b|vietnam|thailand|nepal|pakistan|bangladesh|sri lanka|illustration|ai generated/i;
const FESTIVE = /\b(hinduism|cremation|funeral|pyre|ghats?|holi|diwali|festival|wedding|bride|temple|statue|sculpture|tourism)\b/i; // only when the topic asks for it
const ANIMAL = /\b(birds?|heron|duck|peacock|animals?|wildlife|insects?|butterfly|monkey|tiger|elephants?|cows?|cattle|buffalo|dogs?|goats?|camels?|macro)\b/i; // only when asked for
const PEOPLE = /\b(people|person|man|men|woman|women|girls?|boys?|child|children|kids?|farmers?|workers?|labou?r|crowd|doctor|police|constable|students?|vendor|seller|villagers?|family|portrait)\b/i;
const INDIA_FALLBACK = ['village people', 'man', 'woman', 'worker', 'people', 'market'];
const PHOTOS_FILE = () => path.join(DIR.logs, 'recent-photos.json'); // photos of the last reels are not used again
function recentPhotos() { try { return JSON.parse(fs.readFileSync(PHOTOS_FILE(), 'utf8')); } catch { return []; } }
async function pixabaySearch(q) {
  const r = await httpJson(`https://pixabay.com/api/?key=${ENV.PIXABAY_API_KEY}&q=${encodeURIComponent(q)}` +
    '&image_type=photo&orientation=vertical&safesearch=true&order=popular&min_height=1200&per_page=100', {}, 30000);
  if (!r.ok) { log(`pixabay "${q}": HTTP ${r.status}`); return []; }
  return r.body.hits || [];
}
async function pixabayImages(keywords, count, abroad = false) {
  need('PIXABAY_API_KEY');
  const recent = new Set(recentPhotos()), found = [], seen = new Set();
  const fresh = (p) => !recent.has(p.id);
  const list = async (kw) => {
    if (abroad) return pixabaySearch(kw);
    const words = kw.toLowerCase().replace(/\b(india|indian)\b/g, ' ').split(/\s+/).filter((w) => w.length > 2);
    const hits = [];
    for (const q of [`indian ${words.join(' ')}`, `india ${words.join(' ')}`]) hits.push(...await pixabaySearch(q.trim()));
    const score = (p) => words.filter((w) => p.tags.toLowerCase().includes(w.replace(/s$/, ''))).length;
    return hits.filter((p) => INDIA_TAG.test(p.tags) && !NOT_INDIA.test(p.tags) && (FESTIVE.test(kw) || !FESTIVE.test(p.tags)))
      .filter((p) => ANIMAL.test(kw) || !ANIMAL.test(p.tags))
      .filter((p) => !words.length || score(p) === words.length) // every word of the search must be in the tags
      .sort((x, y) => PEOPLE.test(y.tags) - PEOPLE.test(x.tags)); // photos with Indian people first
  };
  // take photos round-robin across keywords so the reel isn't 5 shots of one thing
  const take = (lists) => {
    for (let k = 0; found.length < count && lists.some((l) => l.length > k); k++) {
      for (const l of lists) { const p = l[k]; if (p && !seen.has(p.id) && found.length < count) { seen.add(p.id); found.push(p); } }
    }
  };
  const main = [];
  for (const kw of keywords) {
    let l = await list(kw);
    if (!abroad && l.length < 2 && kw.trim().includes(' ')) l = [...l, ...await list(kw.trim().split(/\s+/).pop())]; // "protest crowd" -> "crowd"
    main.push(l);
  }
  // Indian people first, then Indian people from the general searches, then places and things
  const withPeople = (l) => l.filter((p) => fresh(p) && (abroad || PEOPLE.test(p.tags)));
  take(main.map(withPeople));
  if (found.length < count && !abroad) {
    const extra = [];
    for (const kw of INDIA_FALLBACK) extra.push(await list(kw));
    take(extra.map(withPeople));
    take(main.map((l) => l.filter(fresh)));
    take(extra);
  }
  take(main);
  return found;
}
async function stepImages(s) {
  const rd = runDir(s.runId);
  const prompts = s.gen.image_prompts.slice(0, N_IMAGES);
  const sources = new Array(N_IMAGES).fill(null);
  const credits = [];
  const hasCF = ENV.CLOUDFLARE_ACCOUNT_ID && ENV.CLOUDFLARE_API_TOKEN;
  const { b, save } = cfBudget();
  let geminiOk = /^true$/i.test(ENV.GEMINI_IMAGE_ENABLED || '');
  for (let i = 0; i < N_IMAGES; i++) {
    const file = path.join(rd, `img${i}.png`);
    const prompt = prompts[i] + ', photorealistic, highly detailed, vertical 9:16, no text, no numbers, no digits, no letters, no scoreboard, no signs, no watermark';
    if (hasCF && !b.exhausted) {
      for (const m of CF_MODELS) {
        if (b.used + m.neurons > CF_SAFETY) { log(`cloudflare: skipping ${m.label}, daily neurons ~${b.used}/${CF_DAILY_FREE}`); continue; }
        try {
          await cloudflareImage(m, prompt, file);
          b.used += m.neurons; save(); sources[i] = m.label; break;
        } catch (e) {
          log(`cloudflare ${m.label} image ${i + 1}: ${e.message}`);
          if (e.exhausted) { b.exhausted = true; save(); break; }
        }
      }
    }
    if (!sources[i] && geminiOk) {
      try { await geminiImage(prompt, file); sources[i] = 'gemini-image'; } catch (e) {
        log(`gemini image ${i + 1}: ${e.message}`);
        if (e.tierBlocked) { geminiOk = false; log('gemini image not allowed on this key tier, skipping it'); }
      }
    }
  }
  const missing = sources.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
  if (missing.length) {
    const photos = await pixabayImages(s.gen.stock_keywords, missing.length + 4, s.gen.abroad === true);
    if (photos.length < missing.length) throw new Error(`Only ${N_IMAGES - missing.length + photos.length}/${N_IMAGES} images available`);
    for (let k = 0; k < missing.length; k++) {
      const i = missing[k];
      // Pixabay rate-limits bursts (HTTP 429): space downloads out and back off on 429
      // a photo that still cannot be downloaded is replaced by the next spare one
      let res = null, p = null;
      while (!res?.ok && photos.length) {
       p = photos.shift();
       for (let attempt = 0; attempt < 4; attempt++) {
        await sleep(attempt === 0 ? 1500 : 10000 * attempt);
        res = await http(p.largeImageURL, { headers: { 'User-Agent': 'reel-automation/1.0 (personal Facebook page)' } }, 60000);
        if (res.status !== 429) break;
        log(`pixabay download 429, retrying (${attempt + 1}/3)`);
       }
      }
      if (!res?.ok) throw new Error('Pixabay download HTTP ' + (res ? res.status : '-'));
      fs.writeFileSync(path.join(rd, `img${i}.png`), Buffer.from(await res.arrayBuffer()));
      sources[i] = 'pixabay';
      fs.writeFileSync(PHOTOS_FILE(), JSON.stringify([p.id, ...recentPhotos()].slice(0, 150)), 'utf8');
      credits.push(`Pixabay photo ${p.id} by ${p.user} — ${p.pageURL} (Pixabay Content License)`);
    }
  }
  // sanity: every image decodes
  for (let i = 0; i < N_IMAGES; i++) {
    const v = ffprobe(path.join(rd, `img${i}.png`)).streams.find((x) => x.codec_type === 'video');
    if (!v || v.width < 300) throw new Error(`image ${i + 1} is broken`);
  }
  Object.assign(s, { imageSources: sources, imageCredits: credits });
  log('images ok: ' + sources.join(', ') + (b.used ? ` (Cloudflare neurons today ~${b.used})` : ''));
}

// ---------- step: render (FFmpeg) ----------
const assTime = (t) => {
  t = Math.max(0, t); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return `${h}:${String(m).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}`;
};
function wordsFallback(script, dur) {
  // no timestamps returned: spread words over the audio by length
  const ws = script.split(/\s+/).filter(Boolean), total = ws.reduce((a, w) => a + w.length + 1, 0);
  let t = 0.1; const span = dur - 0.2;
  return ws.map((w) => { const d = span * (w.length + 1) / total; const o = { w, s: t, e: t + d }; t += d; return o; });
}
function buildAss(s) {
  const words = (s.words && s.words.length) ? s.words : wordsFallback(s.gen.script, s.voiceDur);
  const clean = (x) => String(x).replace(/[{}\\]/g, '').trim();
  const chunks = []; let cur = [];
  for (const w of words) {
    if (!clean(w.w)) continue;
    cur.push(w);
    const chars = cur.map((x) => x.w).join(' ').length;
    if (cur.length >= (s.chunkWords || 3) || chars >= 16 || /[।,.?!]$/.test(w.w)) { chunks.push(cur); cur = []; }
  }
  if (cur.length) chunks.push(cur);
  // a lone short word (e.g. "है,") joins the previous line instead of flashing alone
  for (let i = chunks.length - 1; i > 0; i--) {
    if (chunks[i].length === 1 && chunks[i][0].w.length <= 5 && chunks[i - 1].length <= 3) chunks.splice(i - 1, 2, chunks[i - 1].concat(chunks[i]));
  }
  const YEL = s.subHi || '&H000AD6FF&', WHT = '&H00FFFFFF&';
  const lines = [];
  chunks.forEach((c, ci) => {
    const next = chunks[ci + 1];
    const chunkEnd = Math.min(c[c.length - 1].e + 0.25, next ? next[0].s : s.voiceDur);
    c.forEach((w, wi) => {
      const st = wi === 0 ? w.s : w.s, en = wi < c.length - 1 ? c[wi + 1].s : chunkEnd;
      const txt = c.map((x, xi) => (xi === wi ? `{\\c${YEL}}${clean(x.w)}{\\c${WHT}}` : clean(x.w))).join(' ');
      const pop = wi === 0 ? '{\\fscx92\\fscy92\\t(0,90,\\fscx100\\fscy100)}' : '';
      lines.push(`Dialogue: 0,${assTime(st)},${assTime(Math.max(en, st + 0.05))},Sub,,0,0,0,,${pop}${txt}`);
    });
  });
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,${s.subFont || 'Mukta ExtraBold'},104,&H00FFFFFF,&H00FFFFFF,&H00000000,&H90000000,0,0,0,0,100,100,0,0,1,8,4,2,60,60,${s.subMargin || 600},1
Style: Hook,Mukta ExtraBold,140,&H000AD6FF,&H00FFFFFF,&H00000000,&H90000000,0,0,0,0,100,100,0,0,1,10,5,8,60,60,330,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lines.join('\n')}
`;
}
// Cover card (also the reel's first 1.5 s). Every reel gets a different look so the page never looks templated:
// style (Gemini ranks the best for the topic; never one of the last two), colour, font, alignment, photo,
// mirror/zoom/crop and tape wording are all picked per reel. The drawing itself lives in covers.js.
const { makeCover, STYLES } = require('./covers.js');
const COVER_THEMES = [
  { name: 'red', mix: 'rr=0.72:rg=0.18:rb=0.08:gr=0.04:gg=0.16:gb=0.04:br=0.04:bg=0.06:bb=0.16', accent: '2E1DE1', tape: 'E11D2E' },
  { name: 'blue', mix: 'rr=0.12:rg=0.1:rb=0.05:gr=0.1:gg=0.2:gb=0.1:br=0.15:bg=0.25:bb=0.6', accent: 'F59B1E', tape: '1E9BF5' },
  { name: 'teal', mix: 'rr=0.08:rg=0.1:rb=0.05:gr=0.12:gg=0.42:gb=0.12:br=0.1:bg=0.3:bb=0.38', accent: 'A6B814', tape: '14B8A6' },
  { name: 'purple', mix: 'rr=0.4:rg=0.1:rb=0.15:gr=0.05:gg=0.12:gb=0.05:br=0.3:bg=0.1:bb=0.45', accent: 'F755A8', tape: 'A855F7' },
  { name: 'amber', mix: 'rr=0.62:rg=0.25:rb=0.05:gr=0.3:gg=0.25:gb=0.03:br=0.05:bg=0.05:bb=0.08', accent: '1673F9', tape: 'F97316' },
  { name: 'crimson', mix: 'rr=0.6:rg=0.12:rb=0.12:gr=0.02:gg=0.1:gb=0.04:br=0.04:bg=0.04:bb=0.2', accent: '3C14DC', tape: 'DC143C' },
  { name: 'green', mix: 'rr=0.1:rg=0.12:rb=0.04:gr=0.12:gg=0.45:gb=0.1:br=0.05:bg=0.12:bb=0.2', accent: '5EC522', tape: '22C55E' },
  { name: 'magenta', mix: 'rr=0.55:rg=0.1:rb=0.2:gr=0.04:gg=0.1:gb=0.06:br=0.25:bg=0.08:bb=0.4', accent: '9948EC', tape: 'EC4899' },
  { name: 'gold', mix: 'rr=0.6:rg=0.3:rb=0.05:gr=0.4:gg=0.32:gb=0.04:br=0.08:bg=0.08:bb=0.06', accent: '37AFD4', tape: 'D4AF37' },
  { name: 'steel', mix: 'rr=0.3:rg=0.3:rb=0.2:gr=0.28:gg=0.32:gb=0.22:br=0.3:bg=0.34:bb=0.36', accent: 'DA4F25', tape: '254FDA' },
];
const CARD_TILTS = [[-4, 3], [3, -4], [-2, 5], [5, -2], [-5, 2]];
const COVER_FONTS = ['Noto Sans Devanagari Black']; // always the heavy face (my rule); variety comes from layout/colour/photo
const TAPE_WORDS = ['FACT CHECK', 'BREAKING', 'EXPOSED', 'REALITY CHECK', 'TRUTH', 'ALERT', 'INSIDE STORY'];
// highlight colours for the spoken word in subtitles (BGR), one per reel
const SUB_HIGHLIGHTS = ['&H000AD6FF&', '&H0000E5FF&', '&H004DE3FF&', '&H0066F2B7&', '&H00F5D33C&', '&H00FFFFFF&'];
const rnd = (n) => Math.floor(Math.random() * n);
function pickCoverVariant(th) {
  const f = path.join(DIR.logs, 'cover-variant.json');
  let hist = {};
  try { hist = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* first run */ }
  const recent = hist.recentStyles || [];
  const wanted = (th.styles || []).filter((s) => STYLES.includes(s));
  const pool = [...wanted, ...STYLES.filter((s) => !wanted.includes(s)).sort(() => Math.random() - 0.5)];
  const style = pool.find((s) => !recent.slice(0, 2).includes(s)) || pool[0];
  let theme = rnd(COVER_THEMES.length);
  if (theme === hist.theme) theme = (theme + 1 + rnd(COVER_THEMES.length - 1)) % COVER_THEMES.length;
  const v = {
    style, theme, tilt: rnd(CARD_TILTS.length), titleBox: Math.random() < 0.5, tagBox: Math.random() < 0.5, bw: Math.random() < 0.7,
    align: ['poster', 'vintage', 'polaroid'].includes(style) || Math.random() < 0.6 ? 'center' : 'left',
    font: COVER_FONTS[rnd(COVER_FONTS.length)], photo: rnd(3), flip: Math.random() < 0.4,
    zoom: 1 + Math.random() * 0.18, ox: Math.random(), oy: 0.2 + Math.random() * 0.6,
    tapeText: TAPE_WORDS[rnd(TAPE_WORDS.length)], seed: 1 + rnd(9999), subHi: SUB_HIGHLIGHTS[rnd(SUB_HIGHLIGHTS.length)],
  };
  fs.writeFileSync(f, JSON.stringify({ ...v, recentStyles: [style, ...recent].slice(0, 4) }));
  return v;
}
function buildThumbnail(dir, th, imgs, outFile, title, variant) {
  const v = variant || pickCoverVariant(th || {});
  const T = COVER_THEMES[v.theme] || COVER_THEMES[0];
  makeCover({ ...v, dir, th: th || {}, imgs, outFile, title, theme: T, tilt: CARD_TILTS[v.tilt] || CARD_TILTS[0],
    logo: logoFile(), fontsDir: DIR.fonts, run });
  log(`cover: ${v.style}, ${T.name}, ${v.align}, ${v.font}, photo ${v.photo + 1}${v.flip ? ' mirrored' : ''}, zoom ${v.zoom.toFixed(2)}`);
  return outFile;
}
function kenBurns(i, nf) {
  const p = `on/${nf - 1}`;
  const cx = "x='iw/2-(iw/zoom/2)'", cy = "y='ih/2-(ih/zoom/2)'";
  return [
    `z='1+0.16*${p}':${cx}:${cy}`,
    `z='1.16-0.16*${p}':${cx}:${cy}`,
    `z='1.14':x='(iw-iw/zoom)*${p}':${cy}`,
    `z='1.14':${cx}:y='(ih-ih/zoom)*(1-${p})'`,
    `z='1.06+0.12*${p}':x='(iw-iw/zoom)*(1-${p})':${cy}`,
  ][i % 5];
}
function pickMusic() {
  const files = fs.existsSync(DIR.music) ? fs.readdirSync(DIR.music).filter((f) => /\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(f)) : [];
  return files.length ? path.join(DIR.music, files[Math.floor(Math.random() * files.length)]) : null;
}
function stepRender(s) {
  const rd = runDir(s.runId);
  // one look per reel: cover style/colours and the subtitle highlight + font are picked together
  const cv = pickCoverVariant(s.gen.thumbnail || {});
  s.xfade = 0.35 + Math.random() * 0.55; s.subMargin = 520 + Math.floor(Math.random() * 180); s.chunkWords = 2 + Math.floor(Math.random() * 3);
  s.subHi = cv.subHi; s.subFont = ['Mukta ExtraBold', 'Mukta ExtraBold', 'Poppins Black', 'Khand'][Math.floor(Math.random() * 4)];
  fs.writeFileSync(path.join(rd, 'subs.ass'), buildAss(s), 'utf8');
  // a little structural variety per reel (transition length) so reels never look machine-identical
  const XF = s.xfade || XFADE;
  const D = s.voiceDur, L = (D + (N_IMAGES - 1) * XF) / N_IMAGES, nf = Math.ceil(L * FPS) + 2;
  const trans = ['fade', 'smoothleft', 'smoothup', 'circleopen', 'zoomin', 'slideleft', 'dissolve'];
  const music = pickMusic();
  const vol = Math.min(1, Math.max(0, parseFloat(ENV.MUSIC_VOLUME || '0.18')));
  const g = [];
  for (let i = 0; i < N_IMAGES; i++) {
    g.push(`[${i}:v]scale=2160:3840:force_original_aspect_ratio=increase:flags=lanczos,crop=2160:3840,setsar=1,` +
      `zoompan=${kenBurns(i, nf)}:d=${nf}:s=${W}x${H}:fps=${FPS},setsar=1,format=yuv420p,trim=end_frame=${Math.round(L * FPS) + 1},setpts=PTS-STARTPTS[v${i}]`);
  }
  let prev = 'v0';
  for (let i = 1; i < N_IMAGES; i++) {
    const t = trans[Math.floor(Math.random() * trans.length)];
    g.push(`[${prev}][v${i}]xfade=transition=${t}:duration=${XF.toFixed(2)}:offset=${(i * (L - XF)).toFixed(3)}[x${i}]`);
    prev = `x${i}`;
  }
  // channel logo top-left, same spot and size as on the cover card so it doesn't jump when the cover fades
  const logo = logoFile();
  const li = N_IMAGES + (music ? 2 : 1), ls = parseInt(ENV.LOGO_SIZE || '130', 10);
  if (logo) { g.push(`[${li}:v]scale=${ls}:${ls}:flags=lanczos,format=rgba[lg]`); g.push(`[${prev}][lg]overlay=40:40:format=auto[wl]`); prev = 'wl'; }
  g.push(`[${prev}]subtitles=subs.ass:fontsdir=../../fonts[sb]`);
  // cover card (thumbnail) for the first ~1.5 s, so every app picks it as the reel cover
  const thumb = buildThumbnail(rd, s.gen.thumbnail, ['img0.png', 'img1.png', 'img2.png'], path.join(rd, 'thumb.png'), s.gen.title, cv);
  const ti = li + (logo ? 1 : 0), TH = 1.5;
  g.push(`[${ti}:v]format=rgba,fade=t=out:st=${TH - 0.35}:d=0.35:alpha=1,setpts=PTS-STARTPTS[th]`);
  g.push(`[sb][th]overlay=0:0:eof_action=pass:format=auto,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,format=FMT[vout]`);
  const vi = N_IMAGES, mi = N_IMAGES + 1;
  if (music) {
    g.push(`[${vi}:a]aresample=48000,aformat=channel_layouts=stereo,asplit=2[va][vkey]`);
    g.push(`[${mi}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${D.toFixed(3)},volume=${vol},afade=t=in:d=0.8,afade=t=out:st=${Math.max(0, D - 1.5).toFixed(3)}:d=1.5[m]`);
    g.push('[m][vkey]sidechaincompress=threshold=0.03:ratio=8:attack=15:release=350[md]');
    g.push('[va][md]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]');
  } else {
    g.push(`[${vi}:a]aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]`);
    log('music folder is empty: rendering without music');
  }
  const inputs = [];
  for (let i = 0; i < N_IMAGES; i++) inputs.push('-i', `img${i}.png`);
  inputs.push('-i', 'voice.wav');
  if (music) inputs.push('-stream_loop', '-1', '-i', music);
  if (logo) inputs.push('-i', logo);
  inputs.push('-loop', '1', '-framerate', String(FPS), '-t', String(TH), '-i', thumb);
  const encoders = [
    process.platform === 'win32' && { name: 'h264_qsv', fmt: 'nv12', args: ['-c:v', 'h264_qsv', '-preset', 'slower', '-global_quality', '21', '-g', '60', '-profile:v', 'high'] },
    { name: 'libx264', fmt: 'yuv420p', args: ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-profile:v', 'high'] },
  ];
  const tmp = path.join(rd, 'reel.tmp.mp4');
  let used = null;
  for (const enc of encoders.filter(Boolean)) {
    fs.writeFileSync(path.join(rd, 'graph.txt'), g.join(';\n').replace('format=FMT', 'format=' + enc.fmt), 'utf8');
    const args = ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, '-/filter_complex', 'graph.txt',
      '-map', '[vout]', '-map', '[aout]', '-t', D.toFixed(3), '-r', String(FPS), ...enc.args,
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', '-f', 'mp4', tmp];
    const t0 = Date.now();
    const r = run('ffmpeg', args, rd);
    if (r.code === 0 && fs.existsSync(tmp)) { used = enc.name; log(`render ok with ${enc.name} in ${((Date.now() - t0) / 1000).toFixed(0)} s`); break; }
    log(`render with ${enc.name} failed: ${r.stderr.slice(-400)}`);
  }
  if (!used) throw new Error('FFmpeg render failed with both encoders');
  // verify before anything can be posted
  const p = ffprobe(tmp);
  const v = p.streams.find((x) => x.codec_type === 'video'), a = p.streams.find((x) => x.codec_type === 'audio');
  const dur = parseFloat(p.format.duration);
  const problems = [];
  if (!v || v.width !== W || v.height !== H) problems.push('wrong size');
  if (!a || a.codec_name !== 'aac') problems.push('no AAC audio');
  if (Math.abs(dur - D) > 0.25) problems.push(`duration ${dur.toFixed(2)} vs voice ${D.toFixed(2)}`);
  if (dur < 3 || dur > 90) problems.push('duration outside 3-90 s');
  const vd = run('ffmpeg', ['-hide_banner', '-i', tmp, '-af', 'volumedetect', '-vn', '-f', 'null', '-'], rd).stderr;
  const mean = parseFloat((vd.match(/mean_volume:\s*(-?[\d.]+)/) || [])[1]);
  if (!(mean > -40)) problems.push('audio is silent');
  if (problems.length) throw new Error('Rendered reel failed checks: ' + problems.join('; '));
  const final = path.join(DIR.output, `reel_${s.runId}.mp4`);
  fs.renameSync(tmp, final);
  fs.copyFileSync(path.join(rd, 'thumb.png'), final.replace(/\.mp4$/, '_thumb.png'));
  Object.assign(s, { output: final, encoder: used, music: music ? path.basename(music) : '', verified: true, renderDur: dur });
  s.gen.music = s.music; // the caption footer depends on it (AI music tag only for AI tracks)
  log(`reel verified: ${final} (${dur.toFixed(2)} s, music: ${s.music || 'none'})`);
}

// ---------- story engine (2026-12-22): ENGINE=classic in .env switches back to the old script/images/render steps ----------
const engine = require('./engine.js');
const STORY = () => (ENV.ENGINE || 'story').toLowerCase() !== 'classic';
const REJECTED = new Set(); // topics (and their subjects) dropped earlier in this run
// the classic engine still needs its voice first
const MAKE = () => (STORY() ? ['script', 'images', 'voice', 'render'] : ['script', 'voice', 'images', 'render']);
const kit = () => ({ ENV, log, ROOT, DIR, run, ffprobe, runDir, sheetCall, logoFile, cloudflareImage, cfBudget, CF_MODELS, CF_SAFETY, recentTitles });
// my unused topic from the Sheet, or null when I left none (the engine then finds one itself)
async function mySheetTopic() {
  if ((ENV.TOPIC_SOURCE || '').toLowerCase() !== 'sheet') return null;
  for (let i = 0; i < 10; i++) {
    const r = await sheetCall({ action: 'next' });
    if (!r || !r.ok || !r.topic) return null;
    const waste = isBlockedTopic(r.topic) ? 'राशिफल/ज्योतिष' : topicsLib.wasteReason(r.topic);
    if (!waste) return r;
    log(`sheet: skipped blocked topic (${waste}): ${r.topic}`);
    await sheetCall({ action: 'fail', row: r.row, note: `⛔ ${waste}: ऐसे topics पर reel नहीं बनती` });
  }
  return null;
}
const topicsLib = require('./topics.js');
// the owner's topic for one fixed slot: "special:<name>" as topic reads special/<name>.json; the reel waits until its slot (2026-12-28)
function special() {
  const m = (process.env.TOPIC_OVERRIDE || '').trim().match(/^special:([\w-]+)$/);
  return m ? JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'special', m[1] + '.json'), 'utf8')) : null;
}
// a special/<name>.json whose slot comes within 14 hours is made by itself; when it is ready it takes the place of the reel in "replaces"
function pickSpecial() {
  if ((process.env.TOPIC_OVERRIDE || '').trim() || process.env.VOICE_URL) return;
  const dir = path.join(__dirname, '..', 'special'), made = Object.values(stock.info(DIR.logs)).map((x) => x.special);
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^[\w-]+\.json$/.test(x)) : []) {
    const name = f.slice(0, -5), left = Date.parse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).slot) - Date.now();
    if (left > 3600e3 && left < 14 * 3600e3 && !made.includes(name)) { process.env.TOPIC_OVERRIDE = 'special:' + name; log(`special reel for a fixed slot is due: ${name}`); return; }
  }
}
async function storyScript(s) {
  if (!STORY()) return stepScript(s);
  need('GEMINI_API_KEY');
  if (process.env.REEL_KIND === 'bulletin') return engine.bulletinScript(s, kit());
  if (special()) return engine.specialScript(s, kit(), special());
  const manual = (process.env.TOPIC_OVERRIDE || '').trim(), voiceUrl = (process.env.VOICE_URL || '').trim();
  const voice = voiceUrl ? await prepareOwnVoice(s, voiceUrl) : null;
  await engine.script(s, kit(), { manual, voice, sheetTopic: mySheetTopic, isBlocked: (t, entity) => isBlockedTopic(t) || REJECTED.has(t) || REJECTED.has(entity) });
  if (voice) Object.assign(s, { ownVoice: true, voiceDur: voice.dur, words: voice.words, cartesiaAccount: 'own voice' });
}
const storyImages = (s) => (s.engine === 'story' ? engine.images(s, kit()) : stepImages(s));
const storyRender = (s) => (s.engine === 'story' ? engine.render(s, kit()) : stepRender(s));

// ---------- step: post (Facebook Graph API, Reels) ----------
const GRAPH = 'https://graph.facebook.com/v26.0';
// relevant hashtags from Gemini + my fixed ones on every post, without duplicates
function hashtagLine(list) {
  const fixed = (ENV.FIXED_HASHTAGS || '').split(/\s+/).filter(Boolean);
  const seen = new Set(), out = [];
  for (const h of [...(list || []), ...fixed]) {
    const tag = (h.startsWith('#') ? h : '#' + h).replace(/\s+/g, '');
    if (tag.length > 1 && !seen.has(tag.toLowerCase())) { seen.add(tag.toLowerCase()); out.push(tag); }
  }
  return out.join(' ');
}
const POSTS_HEADER = 'date_ist,time_ist,run_id,topic,image_sources,duration_s,video_id,post_url,instagram_url,youtube_url';
const on = (k) => /^true$/i.test(ENV[k] || '');
// The footer's "🎵 Music: made with Google Flow AI" part only when the reel's music is one of my AI (Flow) tracks;
// with human-made music (Mixkit) the music part is dropped and the rest (e.g. "🎙️my own") stays.
function captionFooter(gen) {
  // "my own" voice is said only when it is my voice, not when Gemini reads the reel
  const footer = (ENV.CAPTION_FOOTER || '').split('|').map((p) => p.trim()).filter((p) => p && !(gen.voice === 'gemini' && /my own/i.test(p))).join(' | ');
  const aiTracks = `${ENV.AI_MUSIC_TRACKS || 'Lethal High Speed Force'},The Brink of War,Shadows of Conflict,Lethal Assault Force`.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  const music = String(gen.music || '').toLowerCase();
  if (music && aiTracks.some((a) => music.includes(a))) return footer;
  return footer.split('|').map((p) => p.trim()).filter((p) => p && !/music/i.test(p)).join(' | ');
}function postText(gen) {
  const title = (gen.title || '').trim().slice(0, 100);
  return [title, gen.caption.trim(), captionFooter(gen), hashtagLine(gen.hashtags)].filter(Boolean).join('\n\n');
}
// YouTube gets fewer, chosen uploads than Facebook (YouTube punishes mass-produced channels): scheduled runs upload
// only at the IST hours in YT_HOURS (default 18 = the 6 PM reel); hand-started runs (topic / own voice) always upload.
// YouTube gets 1 reel a day: the 6 PM one. GitHub starts the 6 PM run 50-70 min late (the reel was ready at ~7 PM,
// so the old "is it 6 PM now?" check skipped YouTube every day after 31 Oct). Now: the run that STARTED between
// 5 PM and 11 PM IST is the YouTube run, once per day. The state lives in logs/youtube.json (committed by the workflow).
const RUN_START_IST = new Date(Date.now() + 5.5 * 3600e3);
const YT_STATE = () => path.join(DIR.logs, 'youtube.json');
function ytState() { try { return JSON.parse(fs.readFileSync(YT_STATE(), 'utf8')); } catch { return { lastDate: '', pending: [] }; } }
function saveYtState(st) { fs.writeFileSync(YT_STATE(), JSON.stringify(st, null, 1)); }
const SCHEDULED = () => process.env.GITHUB_EVENT_NAME === 'schedule' || ['post', 'check', 'make', 'bulletin'].includes(process.env.REEL_MODE);
function youtubeSlot() {
  if (process.env.GITHUB_EVENT_NAME && !SCHEDULED()) return true;
  if (STORY()) { // story engine: every finished reel is a good one, at most 3 a day (2 stories + the evening news)
    const st = ytState(), day = RUN_START_IST.toISOString().slice(0, 10);
    return !(st.lastDate === day && (st.count || 1) >= 3);
  }
  const hours = String(ENV.YT_HOURS || '18').split(',').map((h) => parseInt(h, 10));
  const h = RUN_START_IST.getUTCHours(), today = RUN_START_IST.toISOString().slice(0, 10);
  if (!hours.some((x) => h >= x - 1 && h <= x + 4)) { log(`youtube: skipped (only the run that starts around ${hours.join(',')}:00 IST)`); return false; }
  if (ytState().lastDate === today) { log('youtube: skipped (today\'s YouTube reel is already done)'); return false; }
  return true;
}
// remember the day's YouTube reel; a failed upload stays "pending" and is retried by the next runs from the saved copy
function noteYouTube(runId, ok, extra = {}) {
  const st = ytState();
  const day = RUN_START_IST.toISOString().slice(0, 10);
  st.count = st.lastDate === day ? (st.count || 1) + 1 : 1; st.lastDate = day;
  st.pending = (st.pending || []).filter((p) => p.runId !== runId);
  if (!ok) st.pending.push({ runId, ...extra, since: new Date().toISOString() });
  saveYtState(st);
  // the workflow saves this reel to the GitHub release "youtube-reels" (a permanent folder) and fetches it back for retries
  fs.appendFileSync(path.join(DIR.output, 'youtube-save.txt'), runId + '\n');
}
// upload YouTube reels that failed earlier (their MP4 + JSON are fetched from the "youtube-reels" release first)
async function retryYouTube() {
  const st = ytState();
  if (!on('YT_ENABLED') || !(st.pending || []).length) return { retried: 0 };
  const res = [];
  for (const p of [...st.pending]) {
    const file = path.join(DIR.output, `reel_${p.runId}.mp4`), meta = file.replace(/\.mp4$/, '.json');
    if (!fs.existsSync(file) || !fs.existsSync(meta)) { log(`youtube retry: saved reel ${p.runId} not found`); res.push({ runId: p.runId, error: 'file missing' }); continue; }
    const j = JSON.parse(fs.readFileSync(meta, 'utf8'));
    try {
      const yt = await publishYouTube(file, { title: j.title, seo_title: j.seo_title, caption: j.caption, hashtags: j.hashtags, music: j.music, yt: j.yt });
      const now = ytState(); now.pending = now.pending.filter((x) => x.runId !== p.runId); saveYtState(now);
      if (j.sheetRow) await sheetCall({ action: 'yt', row: j.sheetRow, url: yt.url });
      await sheetCall({ action: 'ytlog', topic: j.topic, title: j.title, fb: j.postUrl || '', ig: j.igUrl || '', yt: yt.url });
      log(`youtube retry ok: ${p.runId} -> ${yt.url}`); res.push({ runId: p.runId, ytUrl: yt.url });
    } catch (e) { log(`youtube retry failed for ${p.runId}: ${mask(e.message).slice(0, 150)}`); res.push({ runId: p.runId, error: mask(e.message).slice(0, 120) }); }
  }
  return { retried: res.length, results: res };
}// Facebook first (main page); Instagram and YouTube are extra, so their failures are logged but don't undo the Facebook post
async function postEverywhere(file, gen, done = {}) {
  const r = { fb: done.fb || null, ig: done.ig || null, yt: done.yt || null, igError: null, ytError: null };
  if (!r.fb) try { r.fb = await publishReel(file, gen); } catch (e) {
    if (!/1363128/.test(e.message)) throw e; // "too long" for Facebook (Meta's guide says 90 s): Instagram and YouTube still get the reel
    r.fb = { videoId: '', url: '' }; log('FACEBOOK FAILED (length): ' + mask(e.message).slice(0, 200));
    fs.appendFileSync(path.join(DIR.logs, 'errors.log'), `${new Date().toISOString()} [${CURRENT_RUN}] facebook: ${mask(e.message).slice(0, 200)}\n`, 'utf8');
  }
  if (on('IG_ENABLED') && !r.ig) {
    try { r.ig = await publishInstagram(file, gen); } catch (e) {
      r.igError = mask(e.message); log('INSTAGRAM FAILED: ' + r.igError);
      if (SCHEDULED()) { const q = igPending(); if (!q.includes(CURRENT_RUN)) saveIgPending([...q, CURRENT_RUN]); fs.appendFileSync(path.join(DIR.output, 'youtube-save.txt'), CURRENT_RUN + '\n'); }
      fs.appendFileSync(path.join(DIR.logs, 'errors.log'), `${new Date().toISOString()} [${CURRENT_RUN}] instagram: ${r.igError}\n`, 'utf8');
    }
  }
  const slot = on('YT_ENABLED') && !r.yt && youtubeSlot();
  if (on('YT_ENABLED') && !r.yt && !slot) r.ytNote = '⏭️ not today (YouTube gets 1 reel a day, the 6 PM one)';
  if (slot) {
    try { r.yt = await publishYouTube(file, gen); } catch (e) {
      // one quick retry, then it is saved and retried by the next runs
      log('youtube attempt 1 failed: ' + mask(e.message).slice(0, 120) + ', retrying in 60 s');
      await sleep(60000);
      try { r.yt = await publishYouTube(file, gen); } catch (e2) {
        r.ytError = mask(e2.message); log('YOUTUBE FAILED: ' + r.ytError);
        fs.appendFileSync(path.join(DIR.logs, 'errors.log'), `${new Date().toISOString()} [${CURRENT_RUN}] youtube: ${r.ytError}\n`, 'utf8');
        r.ytNote = '⏳ saved, YouTube upload will be retried';
      }
    }
    if (SCHEDULED() || !process.env.GITHUB_EVENT_NAME) noteYouTube(CURRENT_RUN, !!r.yt);
  }
  return r;
}
async function stepPost(s) {
  if (!on('POST_ENABLED')) { s.posted = false; s.dryRun = true; log('DRY RUN: posting is off (POST_ENABLED=false), reel not posted'); return; }
  if (!s.verified || !s.output || !fs.existsSync(s.output)) throw new Error('No verified reel to post');
  const r = await postEverywhere(s.output, s.gen);
  Object.assign(s, { posted: true, videoId: r.fb.videoId, postUrl: r.fb.url, igUrl: r.ig?.url || '', igError: r.igError, ytUrl: r.yt?.url || '', ytError: r.ytError, ytNote: r.ytNote || '' });
  const t = istStamp();
  csvAppend('posts.csv', POSTS_HEADER,
    [t.date, t.time, s.runId, s.topic, s.imageSources.join('|'), s.renderDur.toFixed(1), r.fb.videoId, r.fb.url, r.ig?.url || (r.igError ? 'FAILED' : ''), r.yt?.url || (r.ytError ? 'FAILED' : '')]);
}
// post a reel that was already made (e.g. an approved dry run): node reel.js post-file <runId>
// already-done platforms are skipped, so it can also add Instagram to a reel that is only on Facebook
async function postFile(runId) {
  const meta = path.join(DIR.output, `reel_${runId}.json`), file = path.join(DIR.output, `reel_${runId}.mp4`);
  if (!fs.existsSync(meta) || !fs.existsSync(file)) throw new Error('reel files not found in output for ' + runId);
  const j = JSON.parse(fs.readFileSync(meta, 'utf8'));
  if (on('IG_ENABLED') && !j.igUrl) { j.igTries = (j.igTries || 0) + 1; fs.writeFileSync(meta, JSON.stringify(j, null, 2), 'utf8'); }
  const r = await postEverywhere(file, j, { fb: j.postUrl ? { url: j.postUrl, videoId: j.videoId || '' } : null, ig: j.igUrl ? { url: j.igUrl } : null, yt: j.ytUrl ? { url: j.ytUrl } : null });
  j.postUrl = r.fb.url; if (r.fb.videoId) j.videoId = r.fb.videoId; if (r.ig) j.igUrl = r.ig.url; if (r.yt) j.ytUrl = r.yt.url;
  if (r.ig && j.sheetRow) await sheetCall({ action: 'ig', row: j.sheetRow, url: r.ig.url });
  if (r.yt && j.sheetRow) await sheetCall({ action: 'yt', row: j.sheetRow, url: r.yt.url });
  fs.writeFileSync(meta, JSON.stringify(j, null, 2), 'utf8');
  const t = istStamp();
  csvAppend('posts.csv', POSTS_HEADER,
    [t.date, t.time, runId, j.topic, (j.imageSources || []).join('|'), parseFloat(ffprobe(file).format.duration).toFixed(1), j.videoId || '', j.postUrl, j.igUrl || (r.igError ? 'FAILED' : ''), j.ytUrl || (r.ytError ? 'FAILED' : '')]);
  if (r.igError) throw new Error('Instagram failed: ' + r.igError);
  return { runId, ok: true, postUrl: j.postUrl, igUrl: j.igUrl || null, ytUrl: j.ytUrl || null };
}
// Instagram sometimes rejects an upload for a while (Meta-side errors): retry reels that are on Facebook but not yet on IG
async function retryInstagram() {
  if (!on('IG_ENABLED')) return { retried: 0 };
  const done = [];
  for (const f of fs.readdirSync(DIR.output).filter((x) => /^reel_.*\.json$/.test(x))) {
    const j = JSON.parse(fs.readFileSync(path.join(DIR.output, f), 'utf8'));
    if (!j.postUrl || j.igUrl || (j.igTries || 0) >= 4) continue;
    const runId = f.replace(/^reel_|\.json$/g, '');
    CURRENT_RUN = runId;
    try { const r = await postFile(runId); done.push({ runId, igUrl: r.igUrl }); } catch (e) { done.push({ runId, error: mask(e.message).slice(0, 120) }); }
  }
  return { retried: done.length, results: done };
}
// YouTube Shorts upload (YouTube Data API v3, OAuth refresh token of my channel, from scripts/yt_auth.js).
// YT_PRIVACY = private | unlisted | public. AI voice/images -> containsSyntheticMedia (YouTube's AI disclosure).
async function youtubeToken() {
  need('YT_CLIENT_ID', 'YT_CLIENT_SECRET', 'YT_REFRESH_TOKEN');
  const r = await httpJson('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: ENV.YT_CLIENT_ID, client_secret: ENV.YT_CLIENT_SECRET, refresh_token: ENV.YT_REFRESH_TOKEN, grant_type: 'refresh_token' }),
  }, 30000);
  if (!r.ok || !r.body.access_token) throw new Error('YouTube token refresh failed: ' + JSON.stringify(r.body).slice(0, 200));
  return r.body.access_token;
}
// YouTube rejects the whole upload ("invalid video keywords", 2026-11-16 reel stuck for weeks) for tags with <>",
// characters, very long tags or > 500 characters in total: clean, dedupe and cap them
function ytTags(list) {
  const out = []; let total = 0;
  for (const h of list || []) {
    const t = String(h).replace(/^#+/, '').replace(/[<>",#]/g, '').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 30 || out.some((x) => x.toLowerCase() === t.toLowerCase())) continue;
    const cost = t.length + (t.includes(' ') ? 2 : 0) + 1;
    if (total + cost > 450 || out.length >= 15) break;
    out.push(t); total += cost;
  }
  return out;
}
// without this YouTube shows a random frame from the middle; for a Short it only works after processing has finished (Google's docs)
async function youtubeThumbnail(id, file, tok) {
  const png = file.replace(/\.mp4$/, '_thumb.png'), jpg = file.replace(/\.mp4$/, '_yt.jpg');
  // a saved reel (YouTube retry) has no picture file: its first second is the cover
  const r = run('ffmpeg', ['-y', '-v', 'error', ...(fs.existsSync(png) ? ['-i', png] : ['-ss', '1.1', '-i', file]), '-frames:v', '1', '-pix_fmt', 'yuvj420p', '-q:v', '3', jpg]);
  if (r.code !== 0) throw new Error('no cover picture: ' + r.stderr.slice(-120));
  let st = '';
  for (let k = 0; k < 40 && st !== 'succeeded'; k++) { // up to ~10 min
    if (k) await sleep(15000);
    st = (await httpJson(`https://www.googleapis.com/youtube/v3/videos?part=processingDetails&id=${id}`, { headers: { Authorization: 'Bearer ' + tok } }, 30000)).body.items?.[0]?.processingDetails?.processingStatus || '';
    if (/failed|terminated/.test(st)) throw new Error('video processing ' + st);
  }
  for (let k = 1; ; k++) {
    const up = await httpJson('https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=' + id, { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'image/jpeg' }, body: fs.readFileSync(jpg) }, 60000);
    if (up.ok) break;
    if (k >= 3) throw new Error(`HTTP ${up.status} ${JSON.stringify(up.body).slice(0, 160)}`);
    await sleep(20000);
  }
  fs.rmSync(jpg, { force: true }); log(`youtube thumbnail set (processing: ${st || 'unknown'})`);
}
async function publishYouTube(file, gen) {
  const tok = await youtubeToken();
  const seo = gen.yt || {}; // researched title, description, tags and 3-5 hashtags (research.js); older reels keep the old way
  const title = String(seo.title || ((gen.seo_title || '').length > 20 && gen.seo_title.length <= 100 ? gen.seo_title : gen.title) || '').replace(/[<>]/g, '').slice(0, 100);
  const credits = (gen.caption.match(/^फोटो: .*$/m) || [''])[0]; // photographers' names always stay
  const description = (seo.description ? [seo.description, credits, captionFooter(gen), seo.hashtags.slice(0, 5).join(' ')] : [gen.caption.trim(), captionFooter(gen), hashtagLine(gen.hashtags), '#Shorts'])
    .filter(Boolean).join('\n\n').replace(/[<>]/g, '').slice(0, 4900);
  const meta = {
    snippet: { title, description, tags: ytTags(seo.tags?.length ? seo.tags : gen.hashtags),
      categoryId: ENV.YT_CATEGORY || '25', defaultLanguage: 'hi', defaultAudioLanguage: 'hi' },
    status: { privacyStatus: ENV.YT_PRIVACY || 'private', selfDeclaredMadeForKids: false, containsSyntheticMedia: true },
  };
  const size = fs.statSync(file).size;
  const init = await http('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST', body: JSON.stringify(meta),
    headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'video/mp4', 'X-Upload-Content-Length': String(size) },
  }, 60000);
  const loc = init.headers.get('location');
  if (!init.ok || !loc) throw new Error(`YouTube upload start failed: HTTP ${init.status} ${(await init.text()).slice(0, 200)}`);
  const up = await httpJson(loc, { method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, body: fs.readFileSync(file) }, 600000);
  if (!up.ok || !up.body.id) throw new Error('YouTube upload failed: ' + JSON.stringify(up.body).slice(0, 200));
  const url = `https://youtube.com/shorts/${up.body.id}`;
  log(`youtube uploaded (${up.body.status?.privacyStatus || meta.status.privacyStatus}): ${url}`);
  try { await youtubeThumbnail(up.body.id, file, tok); } catch (e) { log('YOUTUBE THUMBNAIL FAILED: ' + mask(e.message).slice(0, 200)); fs.appendFileSync(path.join(DIR.logs, 'errors.log'), `${new Date().toISOString()} [${CURRENT_RUN}] youtube thumbnail: ${mask(e.message).slice(0, 200)}\n`, 'utf8'); }
  return { id: up.body.id, url };
}
async function publishInstagram(file, gen) {
  need('FB_PAGE_ACCESS_TOKEN', 'IG_USER_ID');
  // @infaxinsta's API uploads fail above ~45 s (42 s OK, 48 s fails, tested 2026-10-27)
  const secs = parseFloat(ffprobe(file).format.duration);
  // Meta's own limit is 15 minutes (docs, 2026-12-22); a 46 s reel went through on 2026-12-22; ours end at 176 s for YouTube Shorts
  if (secs > 178) throw new Error(`reel is ${secs.toFixed(1)} s; reels are kept under 3 minutes`);
  // Instagram's upload server fails at random ("ProcessingFailedError", seen 2026-10-30/31: the same file failed,
  // then passed minutes later) -> try up to 4 times, each with a fresh container and a longer wait
  for (let attempt = 1; ; attempt++) {
    try { return await instagramOnce(file, gen, attempt > 3); } catch (e) {
      if (attempt >= 6 || !/IG (container|upload|processing)/.test(e.message)) throw e; // never retry after a publish call (no double posts)
      log(`instagram attempt ${attempt} failed (${e.message.slice(0, 90)}), retrying in ${Math.min(attempt, 4) * 45} s`);
      await sleep(Math.min(attempt, 4) * 45000);
    }
  }
}
// Instagram's direct upload refuses many longer files (ProcessingFailedError: 55.8 s, 2026-12-22), a link always worked on Rahul Blogs.
// The repo is private, so the file waits as a draft-like release asset and Instagram gets GitHub's signed link, valid for a few minutes.
async function tempLink(file) {
  const tok = process.env.GH_TOKEN, repo = process.env.GITHUB_REPOSITORY; if (!tok || !repo) return null;
  const api = `https://api.github.com/repos/${repo}`, h = { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json', 'User-Agent': 'reel-automation' };
  let rel = await httpJson(`${api}/releases/tags/ig-temp`, { headers: h }, 30000);
  if (!rel.ok) rel = await httpJson(`${api}/releases`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ tag_name: 'ig-temp', name: 'Instagram pick-up', body: 'A reel waits here for a few minutes while Instagram fetches it.', prerelease: true }) }, 30000);
  if (!rel.ok || !rel.body.id) throw new Error('IG upload link: release ' + JSON.stringify(rel.body).slice(0, 150));
  const up = await httpJson(`https://uploads.github.com/repos/${repo}/releases/${rel.body.id}/assets?name=ig_${Date.now()}.mp4`, { method: 'POST', headers: { ...h, 'Content-Type': 'video/mp4' }, body: fs.readFileSync(file) }, 300000);
  if (!up.ok || !up.body.id) throw new Error('IG upload link: asset ' + JSON.stringify(up.body).slice(0, 150));
  const asset = `${api}/releases/assets/${up.body.id}`;
  const drop = async () => { try { await http(asset, { method: 'DELETE', headers: h }, 30000); } catch { /* removed next time */ } };
  const g = await fetch(asset, { headers: { ...h, Accept: 'application/octet-stream' }, redirect: 'manual', signal: AbortSignal.timeout(30000) });
  const url = g.headers.get('location'); if (!url) { await drop(); throw new Error('IG upload link: no signed link (HTTP ' + g.status + ')'); }
  return { url, drop };
}
async function instagramOnce(file, gen, direct = false) {
  const link = direct ? null : await tempLink(file);
  try { return await instagramSend(file, gen, link); } finally { if (link) await link.drop(); }
}
async function instagramSend(file, gen, link) {
  const tok = ENV.FB_PAGE_ACCESS_TOKEN, ig = ENV.IG_USER_ID;
  const c = await httpJson(`${GRAPH}/${ig}/media`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ media_type: 'REELS', ...(link ? { video_url: link.url } : { upload_type: 'resumable' }), caption: postText(gen).slice(0, 2200), share_to_feed: true, thumb_offset: 600, access_token: tok }) }, 60000);
  if (!c.ok || !c.body.id) throw new Error('IG container failed: ' + JSON.stringify(c.body).slice(0, 300));
  const id = c.body.id, size = fs.statSync(file).size;
  if (link) log(`instagram is fetching the reel (container ${id})`);
  else {
  const up = await httpJson(`https://rupload.facebook.com/ig-api-upload/v26.0/${id}`, {
    method: 'POST', body: fs.readFileSync(file), headers: { Authorization: 'OAuth ' + tok, offset: '0', file_size: String(size) },
  }, 600000);
  if (!up.ok || !up.body.success) throw new Error('IG upload failed: ' + JSON.stringify(up.body).slice(0, 300));
  log(`instagram upload ok (container ${id})`);
  }
  let st = '';
  for (let k = 0; k < 40 && st !== 'FINISHED'; k++) { // up to ~10 min
    await sleep(15000);
    st = (await httpJson(`${GRAPH}/${id}?fields=status_code,status&access_token=${encodeURIComponent(tok)}`, {}, 30000)).body.status_code || '';
    if (st === 'ERROR' || st === 'EXPIRED') throw new Error(`IG processing ${st} ${link ? '(link)' : ''}`);
  }
  if (st !== 'FINISHED') throw new Error('IG processing did not finish in 10 min');
  const pub = await httpJson(`${GRAPH}/${ig}/media_publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ creation_id: id, access_token: tok }) }, 120000);
  if (!pub.ok || !pub.body.id) throw new Error('IG publish failed: ' + JSON.stringify(pub.body).slice(0, 300));
  const pl = (await httpJson(`${GRAPH}/${pub.body.id}?fields=permalink&access_token=${encodeURIComponent(tok)}`, {}, 30000)).body.permalink;
  const url = pl || `https://www.instagram.com/${ENV.IG_USERNAME || ''}`;
  log('instagram posted: ' + url);
  return { mediaId: pub.body.id, url };
}
// Meta's guide says 90 s, but the Reels API took a 130 s reel (tested as a draft 2026-12-28; /videos is refused for this Page)
async function publishReel(file, gen) {
  need('FB_PAGE_ID', 'FB_PAGE_ACCESS_TOKEN');
  const tok = ENV.FB_PAGE_ACCESS_TOKEN, page = ENV.FB_PAGE_ID;
  const title = (gen.title || '').trim().slice(0, 100);
  const description = postText(gen);
  const s = { output: file };

  const start = await httpJson(`${GRAPH}/${page}/video_reels`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ upload_phase: 'start', access_token: tok }) }, 60000);
  if (!start.ok || !start.body.video_id) throw new Error('FB start failed: ' + JSON.stringify(start.body).slice(0, 300));
  const videoId = start.body.video_id;
  const size = fs.statSync(s.output).size;
  const up = await httpJson(`https://rupload.facebook.com/video-upload/v26.0/${videoId}`, {
    method: 'POST', body: fs.readFileSync(s.output),
    headers: { Authorization: 'OAuth ' + tok, offset: '0', file_size: String(size), 'Content-Type': 'application/octet-stream' },
  }, 600000);
  if (!up.ok || !up.body.success) throw new Error('FB upload failed: ' + JSON.stringify(up.body).slice(0, 300));
  log(`facebook upload ok (video ${videoId}, ${(size / 1e6).toFixed(1)} MB)`);
  const fin = await httpJson(`${GRAPH}/${page}/video_reels`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ upload_phase: 'finish', video_id: videoId, video_state: 'PUBLISHED', title, description, is_ai_generated: true, access_token: tok }) }, 120000);
  if (!fin.ok || !fin.body.success) throw new Error('FB publish failed: ' + JSON.stringify(fin.body).slice(0, 300));
  let status = null;
  for (let k = 0; k < 60; k++) { // up to ~10 min
    await new Promise((r) => setTimeout(r, 10000));
    const st = await httpJson(`${GRAPH}/${videoId}?fields=status,permalink_url&access_token=${encodeURIComponent(tok)}`, {}, 30000);
    status = st.body.status || {};
    if (status.video_status === 'error' || /fail|expired/.test(status.video_status || '')) throw new Error('FB processing failed: ' + JSON.stringify(status).slice(0, 300));
    if (status.publishing_phase?.status === 'complete' || status.video_status === 'ready') { s.permalink = st.body.permalink_url; break; }
  }
  if (!s.permalink) log('facebook: publish status not confirmed within 10 min, check the page');
  const thumbFile = file.replace(/\.mp4$/, '_thumb.png');
  if (fs.existsSync(thumbFile)) {
    const fd = new FormData();
    fd.append('source', new Blob([fs.readFileSync(thumbFile)], { type: 'image/png' }), 'thumb.png');
    fd.append('is_preferred', 'true'); fd.append('access_token', tok);
    const th = await httpJson(`${GRAPH}/${videoId}/thumbnails`, { method: 'POST', body: fd }, 120000);
    log(th.ok ? 'facebook custom thumbnail set' : 'facebook thumbnail failed: ' + JSON.stringify(th.body).slice(0, 200));
  }
  const url = s.permalink ? (s.permalink.startsWith('http') ? s.permalink : 'https://www.facebook.com' + s.permalink) : `https://www.facebook.com/reel/${videoId}`;
  log('posted: ' + url);
  return { videoId, url };
}

// ---------- step: finish (cleanup + log) ----------
function rmOld(dir, maxAgeMs, filter) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (filter && !filter(f)) continue;
    if (Date.now() - fs.statSync(p).mtimeMs > maxAgeMs) { fs.rmSync(p, { recursive: true, force: true }); n++; }
  }
  return n;
}
async function stepFinish(s) {
  s.status = s.posted ? 'posted' : 'dry-run-ok';
  // a topic counts as used only once its reel was made (posted, or approved as a dry run)
  fs.appendFileSync(path.join(DIR.logs, 'used-topics.txt'), s.topic + '\n', 'utf8');
  rememberTitle(s.gen?.title);
  // every platform gets its own cell in the Sheet: "✅ link", or why it was skipped / failed
  const why = (e) => (/kept under 3 minutes/.test(e || '') ? '⏭️ longer than 3 minutes' : '❌ ' + String(e || '').slice(0, 90));
  if (s.sheetRow) await sheetCall({ action: 'done', row: s.sheetRow, dry: s.posted ? '0' : '1', fb: s.postUrl || '',
    ig: s.igUrl || '', igNote: s.igUrl ? '' : s.igError ? why(s.igError) : on('IG_ENABLED') ? '' : '⏭️ Instagram off',
    yt: s.ytUrl || '', ytNote: s.ytUrl ? '' : s.ytError ? '❌ ' + s.ytError.slice(0, 90) : s.ytNote || (on('YT_ENABLED') ? '' : '⏭️ YouTube off') });
  // the daily 6 PM reel also goes into the Sheet's "YouTube" tab (same reel as Facebook/Instagram)
  if (s.ytUrl) await sheetCall({ action: 'ytlog', topic: s.topic, title: s.gen.title, fb: s.postUrl || '', ig: s.igUrl || '', yt: s.ytUrl });
  // no topic left from me: queue today's trending topic for the next reel
  if (s.posted && s.engine !== 'story') await ensureNextTopic(); // the story engine picks a fresh topic when it makes the reel
  if (s.engine === 'story' && s.posted) engine.remember(s, kit());
  const t = istStamp();
  csvAppend('reels.csv', 'date_ist,time_ist,run_id,status,topic,topic_source,image_sources,cartesia_account,encoder,music,output,post_url,note',
    [t.date, t.time, s.runId, s.status, s.topic, s.topicSource, s.imageSources.join('|'), s.cartesiaAccount, s.encoder, s.music, s.output, s.postUrl || '', s.igError ? 'instagram failed: ' + s.igError : (s.igUrl ? 'instagram: ' + s.igUrl : '')]);
  if (s.imageCredits?.length) fs.appendFileSync(path.join(ROOT, 'CREDITS.md'), `\n## ${s.runId}\n` + s.imageCredits.map((c) => '- ' + c).join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(DIR.output, `reel_${s.runId}.json`), JSON.stringify({ topic: s.topic, title: s.gen.title, seo_title: s.gen.seo_title || "", yt: s.gen.yt || null, caption: s.gen.caption, hashtags: s.gen.hashtags, music: s.music || '', script: s.gen.script, imageSources: s.imageSources, postUrl: s.postUrl || null, videoId: s.videoId || null, igUrl: s.igUrl || null, ytUrl: s.ytUrl || null, sheetRow: s.sheetRow || null }, null, 2), 'utf8');
  fs.rmSync(runDir(s.runId), { recursive: true, force: true });
  const oldReels = rmOld(DIR.output, 7 * 864e5, (f) => /^reel_.*\.(mp4|json|png)$/.test(f));
  const oldTemp = rmOld(DIR.temp, 2 * 864e5); // failed runs kept 2 days for debugging
  log(`finished (${s.status}); temp deleted; removed ${oldReels} old output files, ${oldTemp} old temp runs`);
}

// ---------- main ----------
// pictures come before the voice: a topic without enough pictures must not use up voice credits
const STEPS = { script: storyScript, images: storyImages, voice: stepVoice, render: storyRender, post: stepPost, finish: stepFinish };
async function fail(s, step, e) {
  // a temporary failure before anything was posted (voice credits, AI server busy) must not use up the topic: it goes back
  // in the queue (my rule 2026-11-10). Failures while posting stay "Failed", so a reel is never made twice.
  const temporary = !['post', 'finish', 'post-ready', 'check'].includes(step) && /Cartesia|quota|Gemini script failed|every free model|Chrome|HTTP (429|50[0234])|aborted due to timeout|fetch failed/i.test(e.message);
  if (s && s.sheetRow) await sheetCall(temporary ? { action: 'requeue', row: s.sheetRow } : { action: 'fail', row: s.sheetRow, note: `: `+ mask(e.message) });
  log(`FAILED at ${step}: ${e.message}`);
  if (s) {
    s.status = 'failed'; s.failedStep = step; s.error = mask(e.message); saveState(s);
    const t = istStamp();
    csvAppend('reels.csv', 'date_ist,time_ist,run_id,status,topic,topic_source,image_sources,cartesia_account,encoder,music,output,post_url,note',
      [t.date, t.time, s.runId, 'failed', s.topic || '', s.topicSource || '', (s.imageSources || []).join('|'), s.cartesiaAccount || '', '', '', '', '', `${step}: ${mask(e.message)}`]);
  }
  fs.appendFileSync(path.join(DIR.logs, 'errors.log'), `${new Date().toISOString()} [${CURRENT_RUN}] ${step}: ${mask(e.message)}\n`, 'utf8');
  process.exitCode = 1;
}
async function doStep(step, runId) {
  CURRENT_RUN = runId;
  const s = loadState(runId);
  if (s.status === 'failed') throw Object.assign(new Error(`run already failed at ${s.failedStep}`), { state: s });
  try {
    await STEPS[step](s);
    if (s.status !== 'posted' && s.status !== 'dry-run-ok') { s.status = 'ok:' + step; saveState(s); }
    return s;
  } catch (e) { e.state = s; throw e; }
}
// ---------- made ahead, posted on time ----------
// "make" (2 h before a slot): script -> voice -> images -> render, then the reel waits in logs/ready.json and the
// workflow saves output/ready_<id>.json + reel_<id>.mp4 (+ thumb) to the release "ready-reels".
// "post-ready" (exactly at the slot, started by the Cloudflare timer): posts the oldest ready reel; if none is ready
// it makes one on the spot, so a slot is never missed.
const stock = require('./queue.js');
const HELD = () => path.join(DIR.logs, 'held.json'); // { runId: "not before this time" }: a reel made for one fixed slot
const readyQueue = (at = Date.now()) => stock.queue(at, DIR.logs);
// script -> pictures -> voice -> render; a topic rejected for its pictures is dropped and the next one is tried (3 topics at most)
async function makeReel() {
  const t0 = Date.now();
  for (let go = 1; ; go++) {
    const { runId: id } = stepInit(); let step;
    try { let s; for (step of MAKE()) s = await doStep(step, id); return s; } catch (e) {
      const more = go < 3 && Date.now() - t0 < 45 * 60000 && ['images', 'render'].includes(step) && /topic rejected/.test(e.message) && e.state?.topicSource !== 'manual' && !process.env.VOICE_URL;
      if (!more) { e.step = step; throw e; }
      REJECTED.add(e.state.topic).add(e.state.topicInfo?.entity || e.state.topic); await fail(e.state, step, e); process.exitCode = 0;
      log(`trying the next topic (${go + 1} of 3)`); await sleep(1100);
    }
  }
}
async function makeAhead() {
  // GitHub starts this up to 3 h late, sometimes after its slot; then a reel was already waiting or made on the spot
  pickSpecial();
  const n = readyQueue(Date.now() + 4 * 3600e3).length, own = special() || (process.env.TOPIC_OVERRIDE || '').trim() || process.env.VOICE_URL;
  // news and crime stories age, so they are never stored: the morning and afternoon runs make one for the next slot when the mix asks for it
  const now = new Date(Date.now() + 5.5 * 3600e3), min = now.getUTCHours() * 60 + now.getUTCMinutes(), nextSlot = (min >= 8 * 60 && min <= 10 * 60 + 20) || (min >= 14 * 60 && min <= 16 * 60 + 20);
  const fresh = !own && stock.target() > 1 && nextSlot && !Object.values(stock.info(DIR.logs)).some((x) => x.timely) && ['news', 'viral'].includes(topicsLib.nextGroup(DIR.logs));
  if (!own && !fresh && n >= stock.target()) { log(`${n} finished reels are waiting (stock target ${stock.target()}): nothing to make`); return { status: 'already-ready' }; }
  if (!own && n) { // only for the stock: never in the way of a posting time, and only at full quality
    if ((min > 10 * 60 + 20 && min < 12 * 60 + 5) || (min > 16 * 60 + 20 && min < 20 * 60 + 15)) { log('stock: too close to a posting time'); return { status: 'not-this-hour' }; }
    process.env.STOCK_RUN = '1'; if (!fresh) process.env.TIMELESS = '1';
    log(`${fresh ? 'making a fresh news reel for the next slot' : 'making a timeless reel for the stock'} (${n} of ${stock.target()} ready)`);
  }
  let s;
  try { s = await makeReel(); } catch (e) {
    if (!process.env.STOCK_RUN || !/stock:|out of quota|no topic|every good topic|topic rejected|free limits/i.test(e.message)) throw e;
    // a missed extra reel is no failure: nothing was due, the next run tries again
    log('stock: no reel this time (' + e.message.slice(0, 160) + ')'); process.exitCode = 0; return { status: 'stock-later' };
  }
  const id = s.runId;
  fs.writeFileSync(path.join(DIR.output, `ready_${id}.json`), JSON.stringify(s, null, 1));
  stock.add(id, { timely: s.topicSource !== 'manual' && (!/^true$/i.test(String(s.topicInfo?.evergreen)) || ['news', 'viral'].includes(s.topicInfo?.category)), category: s.topicInfo?.category || '', topic: s.topic, ...(special() ? { special: process.env.TOPIC_OVERRIDE.trim().slice(8) } : {}) }, DIR.logs);
  if (special()) fs.writeFileSync(HELD(), JSON.stringify({ [id]: special().slot }));
  const old = special()?.replaces;
  if (old && stock.all(DIR.logs).includes(old)) { stock.drop(old, DIR.logs); fs.appendFileSync(path.join(DIR.output, 'ready-posted.txt'), old + '\n'); log(`${old} is replaced by ${id}`); }
  topicsLib.reserve(DIR.logs, { runId: id, topic: s.topic, entity: s.topicInfo?.entity || '', category: s.topicInfo?.category || '' }); // the next slot must not pick the same story
  fs.appendFileSync(path.join(DIR.output, 'ready-save.txt'), id + '\n');
  log(`reel made ahead and waiting for its slot: ${id} (${s.renderDur.toFixed(1)} s)`);
  return { runId: id, status: 'ready', output: s.output };
}
async function postReady() {
  for (const id of readyQueue()) {
    const meta = path.join(DIR.output, `ready_${id}.json`), mp4 = path.join(DIR.output, `reel_${id}.mp4`);
    if (!fs.existsSync(meta) || !fs.existsSync(mp4)) { log(`ready reel ${id}: files not found, skipped`); stock.drop(id, DIR.logs); continue; }
    const s = JSON.parse(fs.readFileSync(meta, 'utf8'));
    s.output = mp4; s.status = 'ok:render';
    fs.mkdirSync(runDir(id), { recursive: true });
    saveState(s);
    CURRENT_RUN = id;
    log('posting the reel made ahead: ' + id);
    let st;
    for (const step of ['post', 'finish']) st = await doStep(step, id);
    stock.drop(id, DIR.logs);
    fs.appendFileSync(path.join(DIR.output, 'ready-posted.txt'), id + '\n');
    return { runId: id, status: st.status, output: st.output, postUrl: st.postUrl || null, igUrl: st.igUrl || null, ytUrl: st.ytUrl || null };
  }
  log('no reel was ready: making one now');
  return null;
}
// ---------- check run, 2 hours after every slot (started by the Cloudflare timer) ----------
// Makes sure the slot's reel is really out: retries YouTube / Instagram from the saved copies (release "youtube-reels"),
// posts a made-ahead reel that is still waiting, and if nothing at all was posted in the last 3 hours, makes and posts one.
const IG_PENDING = () => path.join(DIR.logs, 'instagram.json');
function igPending() { try { return JSON.parse(fs.readFileSync(IG_PENDING(), 'utf8')); } catch { return []; } }
function saveIgPending(q) { fs.writeFileSync(IG_PENDING(), JSON.stringify(q, null, 1)); }
async function retryInstagramPending() {
  const res = [];
  for (const id of igPending()) {
    const file = path.join(DIR.output, `reel_${id}.mp4`), meta = file.replace(/\.mp4$/, '.json');
    if (!fs.existsSync(file) || !fs.existsSync(meta)) { res.push({ id, error: 'saved copy not found' }); continue; }
    const j = JSON.parse(fs.readFileSync(meta, 'utf8'));
    try {
      const ig = await publishInstagram(file, { title: j.title, caption: j.caption, hashtags: j.hashtags, music: j.music });
      saveIgPending(igPending().filter((x) => x !== id));
      if (j.sheetRow) await sheetCall({ action: 'ig', row: j.sheetRow, url: ig.url });
      res.push({ id, igUrl: ig.url });
    } catch (e) { res.push({ id, error: mask(e.message).slice(0, 120) }); }
  }
  return res;
}
function hoursSinceLastPost() {
  try {
    const rows = fs.readFileSync(path.join(DIR.logs, 'posts.csv'), 'utf8').trim().split(/\n(?=")/);
    const [d, tm] = rows[rows.length - 1].match(/^"([\d-]+)","([\d:]+)"/).slice(1);
    return (Date.now() - new Date(`${d}T${tm.padStart(8, '0')}+05:30`).getTime()) / 3600e3;
  } catch { return 99; }
}
async function checkRun() {
  const report = { youtube: await retryYouTube(), instagram: await retryInstagramPending() };
  if (readyQueue().length && hoursSinceLastPost() > 3) { log('check: a made-ahead reel was never posted, posting it now'); report.posted = await postReady(); }
  if (!report.posted && hoursSinceLastPost() > 3) { log('check: nothing was posted in the last 3 hours, making and posting a reel now'); report.posted = 'make-now'; }
  else if (!report.posted) log('check: the last slot\'s reel is out');
  log('check: ' + JSON.stringify(report).slice(0, 400));
  return report;
}
module.exports = { youtubeThumbnail, youtubeToken, buildThumbnail, pixabayImages, publishInstagram, publishYouTube, postText, spokenNumbers, trendingTopic, ENV, GRAPH };
if (require.main === module) (async () => {
  const [step, runId] = process.argv.slice(2);
  let s = null, cur = step;
  try {
    if (step === 'init') return out(stepInit());
    if (step === 'post-file') { CURRENT_RUN = runId; return out(await postFile(runId)); }
    if (step === 'retry-ig') return out(await retryInstagram());
    if (step === 'retry-yt') return out(await retryYouTube());
    // two strong story reels a day (12 PM and 6 PM); the timer's old midnight / 6 AM calls end here
    if (STORY() && ['make', 'post-ready', 'check'].includes(step)) {
      const h = new Date(Date.now() + 5.5 * 3600e3).getUTCHours(), ok = step === 'make' ? h < 18 || h >= 20 /* makeAhead keeps stock runs away from the posting times */ : h >= 11 && h < 22;
      if (!ok) { log(`${step}: no story reel at this hour (2 a day: 12 PM and 6 PM)`); return out({ status: 'not-this-hour' }); }
    }
    if (step === 'make') { cur = 'make'; return out(await makeAhead()); }
    let makeNow = false;
    if (step === 'check') { const r = await checkRun(); if (r.posted !== 'make-now') return out(r); makeNow = true; }
    if (step === 'post-ready') {
      try { const ry = await retryYouTube(); if (ry.retried) log('youtube retries: ' + JSON.stringify(ry.results)); } catch (e) { log('youtube retry: ' + e.message); }
      const r = await postReady();
      if (r) return out(r);
    }
    // started at ~6:50 PM: made with the latest news, posted at 7:30 PM sharp (or right away when it is already later)
    if (step === 'bulletin') {
      process.env.REEL_KIND = 'bulletin';
      // two timers may start it (Cloudflare on the minute, GitHub later as a backup): once a day only
      const bf = path.join(DIR.logs, 'bulletin.json'), today = RUN_START_IST.toISOString().slice(0, 10);
      let last = ''; try { last = JSON.parse(fs.readFileSync(bf, 'utf8')).date; } catch { /* first */ }
      if (on('POST_ENABLED') && last === today) { log('bulletin: today\'s is already out'); return out({ status: 'already-done' }); }
      if (on('POST_ENABLED') && SCHEDULED() && (RUN_START_IST.getUTCHours() >= 22 || RUN_START_IST.getUTCHours() < 18)) { log('bulletin: only in the evening (GitHub started this one hours late)'); return out({ status: 'too-late' }); }
      const { runId: id } = stepInit();
      for (cur of MAKE()) s = await doStep(cur, id);
      const n = new Date(Date.now() + 5.5 * 3600e3), wait = (19 * 60 + 30 - n.getUTCHours() * 60 - n.getUTCMinutes()) * 60000;
      if (on('POST_ENABLED') && wait > 0 && wait < 45 * 60000) { log(`bulletin ready, waiting ${Math.round(wait / 60000)} min for 7:30 PM`); await sleep(wait); }
      for (cur of ['post', 'finish']) { s = await doStep(cur, id); if (s.posted) fs.writeFileSync(bf, JSON.stringify({ date: today, runId: id })); }
      return out({ runId: id, status: s.status, output: s.output, postUrl: s.postUrl || null });
    }
    if (step === 'all' || step === 'post-ready' || makeNow) {
      if (step === 'all') try { const ry = await retryYouTube(); if (ry.retried) log('youtube retries: ' + JSON.stringify(ry.results)); } catch (e) { log('youtube retry: ' + e.message); }
      s = await makeReel(); const id = s.runId;
      for (cur of ['post', 'finish']) s = await doStep(cur, id);
      return out({ runId: id, status: s.status, output: s.output, postUrl: s.postUrl || null, igUrl: s.igUrl || null });
    }
    if (!STEPS[step] || !runId) throw new Error('usage: node reel.js init | all | <script|voice|images|render|post|finish> <runId>');
    s = await doStep(step, runId);
    out({ runId, step, ok: true, output: s.output || null, postUrl: s.postUrl || null, imageSources: s.imageSources || null });
  } catch (e) {
    if (e.step) cur = e.step;
    await fail(e.state || s, cur, e);
    out({ runId: runId || CURRENT_RUN, step: cur, ok: false, error: mask(e.message) });
  }
})();
