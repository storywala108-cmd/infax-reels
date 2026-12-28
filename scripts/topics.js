// Topic discovery for Infax: collects what people are talking about from many free sources, lets Gemini propose
// story angles, scores them out of 100, blocks waste topics in code and keeps the page varied (30-day memory).
'use strict';
const fs = require('fs');
const path = require('path');
const { askJson } = require('./ai.js');

const UA = { 'User-Agent': 'InfaxReels/2.0 (automated video tool)' };
const BROWSER = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' };

// content mix (owner's rule, 2026-12-22): share = part of all reels; the group furthest below its share goes next
const CATEGORIES = {
  news: { share: 0.40, name: 'Trending India news: the big story of these days - government decisions, politics, events, technology, viral issues - explained through its backstory and what it means for people' },
  history: { share: 0.25, name: 'History and untold stories: Indian history, historic events, unheard incidents, old mysteries, checking historical claims' },
  facts: { share: 0.20, name: 'Amazing facts and knowledge: science, space, strange true facts of the world, inventions, unique places, human history' },
  viral: { share: 0.15, name: 'Viral stories, MOSTLY real crime incidents from Uttar Pradesh and Bihar that are viral right now (last 10 days): murder, shooting, bank or jewellery robbery, theft, gang war, encounter, kidnapping, scam and fraud, political cases, rape allegations (as news of the case only), how the police solved it - told like a cinematic crime documentary. Now and then an inspiring person or unusual world event' },
};
// how far every group is behind its share over the last 20 reels (positive = due)
function due(past) {
  const last = past.slice(0, 20), n = last.length + 1;
  return Object.entries(CATEGORIES).map(([id, c]) => ({ id, gap: c.share * n - last.filter((p) => p.category === id).length })).sort((a, b) => b.gap - a.gap);
}

// ---------- waste topics (owner's rules, 2026-12-04 and 2026-12-22): checked in code, on every topic ----------
const WASTE = [
  ['astrology', /राशिफल|राशियों|(मेष|वृषभ|मिथुन|कर्क|सिंह|कन्या|तुला|वृश्चिक|धनु|मकर|कुंभ|मीन)\s*राशि|ज्योतिष|कुंडली|कुण्डली|पंचांग|मुहूर्त|गोचर|साढ़े ?साती|भविष्यफल|टैरो|अंक ?शास्त्र|horoscope|rashi ?fal|zodiac|astrolog|panchang|kundl?i|kundali|tarot|numerolog|muhurat/i],
  ['routine sport', /scorecard|live score|live cricket|playing ?(xi|11)|confirmed line ?ups?|line-?ups?\b|squad\b|\bvs\.?\b|\bodis?\b|t20i?\b|ranji|vijay hazare|syed mushtaq|duleep|premier league|la liga|ligue 1|serie a|bundesliga|champions league|league cup|\bipl\b|\bicc\b|wicket|innings|half[- ]?century|test (match|series)|cricket|football|kabaddi|\bwwe\b|\bnba\b|स्कोर ?कार्ड|लाइव स्कोर|प्लेइंग|क्रिकेट|फुटबॉल|आईपीएल|आईसीसी|विकेट|शतक (जड़|ठोक|लगा)|सेंचुरी (जड़|ठोक)|टेस्ट मैच|वनडे|टी-?20|रणजी|नीलामी|fulham|barcelona|real madrid|arsenal|liverpool|भारतीय कोच|मैच\b|मैच /i],
  ['school holiday / exam / job notice', /school (holiday|closed)|holidays?\b|स्कूल.{0,20}(छुट्टी|बंद|अवकाश)|अवकाश|छुट्टी|admit card|answer key|scorecard|cut-?off|result(s)? (out|declared|date)|एडमिट कार्ड|रिजल्ट|परिणाम जारी|भर्ती|recruitment|vacanc|date ?sheet|prelims/i],
  ['weather', /weather (today|update|forecast|alert|news)|मौसम (आज|का हाल|अपडेट|अलर्ट|विभाग)|कैसा रहेगा मौसम|घने कोहरे|ठिठुरन|शीतलहर|imd alert|rain alert|बारिश का अलर्ट|पछुआ/i],
  ['market tips / rates', /stocks?\b|share (price|market)|sensex|nifty|multibagger|शेयर बाजार|शेयरों|सेंसेक्स|निफ्टी|gold (price|rate)|सोने का भाव|सोना.{0,8}(सस्ता|महंगा)|petrol price|fd (rate|की)|ब्याज दर|lottery|लॉटरी|crypto|bitcoin/i],
  ['scheme instalment notice', /installment|instalment|किस्त|pay commission|वेतन आयोग|da hike/i],
  ['box office / gossip', /box office|collection day|trailer|teaser|ott release|review|बॉक्स ऑफिस|ट्रेलर|कमाई गिरी|लिव[- ]?इन|dating|affair|अफेयर|divorce|तलाक|bigg boss|बिग बॉस/i],
  ['ritual guide', /व्रत कथा|vrat katha|पूजा विधि|puja vidhi|एकादशी|शुभ योग/i],
  ['unsafe', /अवैध संबंध|आत्महत्या|suicide|फांसी लगा|porn|अश्लील|mms\b/i],
];
function wasteReason(t) { const s = String(t || ''); const hit = WASTE.find(([, re]) => re.test(s)); return hit ? hit[0] : ''; }

const decode = (s) => String(s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d)).trim();
const tag = (x, t) => decode((x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || '');
async function text(url, headers = BROWSER, ms = 25000) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(ms), redirect: 'follow' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}
const items = (xml) => [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/g)].map((m) => m[1]);

// ---------- sources ----------
const FEEDS = [
  ['BBC Hindi', 'https://feeds.bbci.co.uk/hindi/rss.xml'], ['NDTV Khabar', 'https://feeds.feedburner.com/ndtvkhabar-latest'],
  ['Aaj Tak', 'https://www.aajtak.in/rssfeeds/?id=home'], ['Amar Ujala', 'https://www.amarujala.com/rss/breaking-news.xml'],
  ['The Hindu', 'https://www.thehindu.com/news/national/feeder/default.rss'], ['PIB (government)', 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=2&Regid=3'],
  ['NASA', 'https://www.nasa.gov/news-release/feed/'], ['ScienceDaily', 'https://www.sciencedaily.com/rss/top/science.xml'],
  ['Viral news', 'https://news.google.com/rss/search?q=' + encodeURIComponent('वायरल वीडियो सच्चाई when:7d') + '&hl=hi&gl=IN&ceid=IN:hi'],
  ['Viral story', 'https://news.google.com/rss/search?q=' + encodeURIComponent('viral story India internet when:7d') + '&hl=en-IN&gl=IN&ceid=IN:en'],
  ['UP crime (viral)', 'https://news.google.com/rss/search?q=' + encodeURIComponent('उत्तर प्रदेश (गोली OR लूट OR एनकाउंटर OR हत्याकांड OR गैंग OR घोटाला OR ठगी) when:7d') + '&hl=hi&gl=IN&ceid=IN:hi'],
  ['Bihar crime (viral)', 'https://news.google.com/rss/search?q=' + encodeURIComponent('बिहार (गोली OR बैंक लूट OR एनकाउंटर OR हत्याकांड OR गैंग OR घोटाला OR ठगी) when:7d') + '&hl=hi&gl=IN&ceid=IN:hi'],
  ['Bank / jewellery robbery', 'https://news.google.com/rss/search?q=' + encodeURIComponent('(बैंक लूट OR ज्वेलरी लूट OR CCTV वायरल) (पटना OR लखनऊ OR कानपुर OR मुजफ्फरपुर OR वाराणसी OR आरा) when:14d') + '&hl=hi&gl=IN&ceid=IN:hi'],
  ['Google News Hindi', 'https://news.google.com/rss?hl=hi&gl=IN&ceid=IN:hi'],
  ['Google News month', 'https://news.google.com/rss/search?q=' + encodeURIComponent('अनोखी कहानी OR हैरान OR रहस्य when:30d') + '&hl=hi&gl=IN&ceid=IN:hi'],
];
async function collect(env, log) {
  const out = { trends: [], headlines: [], onThisDay: [], youtube: [] };
  const jobs = [];
  jobs.push((async () => {
    out.trends = items(await text('https://trends.google.com/trending/rss?geo=IN')).map((x) => ({
      search: tag(x, 'title'), traffic: tag(x, 'ht:approx_traffic'),
      news: [...x.matchAll(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/g)].map((m) => decode(m[1])).slice(0, 2),
    }));
  })().catch((e) => log('trends: ' + e.message)));
  for (const [name, url] of FEEDS) {
    jobs.push((async () => {
      const maxAge = /month/.test(name) ? 31 : 7;
      out.headlines.push(...items(await text(url)).map((x) => ({ from: name, title: tag(x, 'title'), date: tag(x, 'pubDate') }))
        .filter((h) => h.title && !wasteReason(h.title) && (!Date.parse(h.date) || Date.now() - Date.parse(h.date) < maxAge * 864e5)).slice(0, 14));
    })().catch((e) => log(`feed ${name}: ${e.message}`)));
  }
  for (const add of [0, 1]) {
    const d = new Date(Date.now() + 5.5 * 3600e3 + add * 864e5), mm = String(d.getUTCMonth() + 1).padStart(2, '0'), dd = String(d.getUTCDate()).padStart(2, '0');
    jobs.push((async () => {
      const j = JSON.parse(await text(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/all/${mm}/${dd}`, UA));
      out.onThisDay.push(...[...(j.events || []), ...(j.births || []), ...(j.deaths || [])].filter((e) => /India|Delhi|Mughal|Maratha|Bengal|Punjab|Bombay|Calcutta|Madras|Hindu|Sikh|ISRO/i.test(e.text))
        .slice(0, 14).map((e) => `${dd}/${mm}/${e.year}: ${e.text}`));
    })().catch((e) => log('on this day: ' + e.message)));
  }
  jobs.push(youtubeDemand(env).then((v) => { out.youtube = v; }).catch((e) => log('youtube demand: ' + e.message)));
  await Promise.all(jobs);
  log(`topic sources: ${out.trends.length} trends, ${out.headlines.length} headlines, ${out.onThisDay.length} on this day, ${out.youtube.length} popular Shorts`);
  return out;
}
// what Hindi viewers actually watch: Shorts of the last 30 days with the most views a day (official API, ~200 units a run)
const YT_QUERIES = ['इतिहास की अनसुनी कहानी', 'वायरल वीडियो की सच्चाई', 'भारत की सच्ची घटना', 'रहस्यमयी जगह भारत', 'ISRO की कहानी', 'गुमनाम हीरो भारत', 'कंपनी की कहानी हिंदी', 'documentary shorts hindi'];
async function youtubeDemand(env) {
  if (!env.YT_REFRESH_TOKEN) return [];
  const tok = (await (await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: env.YT_CLIENT_ID, client_secret: env.YT_CLIENT_SECRET, refresh_token: env.YT_REFRESH_TOKEN, grant_type: 'refresh_token' }) })).json()).access_token;
  const get = async (p, q) => (await fetch(`https://www.googleapis.com/youtube/v3/${p}?` + new URLSearchParams(q), { headers: { Authorization: 'Bearer ' + tok }, signal: AbortSignal.timeout(30000) })).json();
  const day = Math.floor(Date.now() / 432e5), qs = [0, 1].map((k) => YT_QUERIES[(day * 2 + k) % YT_QUERIES.length]);
  const vids = [];
  for (const q of qs) {
    const s = await get('search', { part: 'snippet', type: 'video', videoDuration: 'short', order: 'viewCount', maxResults: '25', regionCode: 'IN', relevanceLanguage: 'hi', publishedAfter: new Date(Date.now() - 30 * 864e5).toISOString(), q });
    if (!s.items?.length) continue;
    const v = await get('videos', { part: 'snippet,statistics', id: s.items.map((i) => i.id.videoId).join(',') });
    vids.push(...(v.items || []));
  }
  return vids.map((v) => ({ title: v.snippet.title, perDay: Math.round(+v.statistics.viewCount / Math.max(1, (Date.now() - Date.parse(v.snippet.publishedAt)) / 864e5)) }))
    .filter((v) => !wasteReason(v.title)).sort((a, b) => b.perDay - a.perDay).slice(0, 25);
}

// ---------- 30-day memory ----------
const HIST = (dir) => path.join(dir, 'content-log.json');
function history(logsDir) { try { return JSON.parse(fs.readFileSync(HIST(logsDir), 'utf8')); } catch { return []; } }
function remember(logsDir, entry) { fs.writeFileSync(HIST(logsDir), JSON.stringify([entry, ...history(logsDir)].slice(0, 400), null, 1), 'utf8'); }
// topics that are taken but not posted yet: reels waiting for their slot and the owner's topics in special/ (2026-12-28: noon and 6 PM told the same story)
const RESERVED = (dir) => path.join(dir, 'reserved.json');
function reserve(logsDir, entry) { let l = []; try { l = JSON.parse(fs.readFileSync(RESERVED(logsDir), 'utf8')); } catch { /* first */ } fs.writeFileSync(RESERVED(logsDir), JSON.stringify([{ at: new Date().toISOString(), ...entry }, ...l].slice(0, 30), null, 1), 'utf8'); }
function reserved(logsDir, specialDir = path.join(__dirname, '..', 'special')) {
  let l = []; try { l = JSON.parse(fs.readFileSync(RESERVED(logsDir), 'utf8')); } catch { /* none */ }
  try { for (const f of fs.readdirSync(specialDir).filter((x) => x.endsWith('.json'))) { const j = JSON.parse(fs.readFileSync(path.join(specialDir, f), 'utf8')); l.push({ at: j.slot, topic: j.topicInfo.topic, entity: j.topicInfo.entity || '' }); } } catch { /* none */ }
  return l.filter((x) => Date.now() - Date.parse(x.at) < 30 * 864e5);
}
// what the page needs next; reels that wait in the stock count as made
function mix(logsDir, past = history(logsDir).filter((p) => p.category !== 'bulletin')) { return due([...reserved(logsDir).filter((r) => r.category && !past.some((p) => p.topic === r.topic)), ...past]); }
const nextGroup = (logsDir) => mix(logsDir)[0].id;
// the same event under another title shares few words with it, so a model compares the meaning
async function sameStory(env, log, list, past) {
  if (!list.length || !past.length) return list;
  try {
    const r = await askJson(env, log, { name: 'repeat check', role: 'eyes', temperature: 0, rounds: 2,
      check: (j) => { if (Array.isArray(j)) j = { new: j }; if (!Array.isArray(j.new) || j.new.length < list.length) throw new Error(`return one entry for each of the ${list.length} new topics`); return j; },
      parts: `A Hindi video channel must never tell the same story twice. For every NEW topic decide whether one of the OLD videos already covered the same event, person or news matter, even with another title, angle or language (old "भारतीय बैंकों पर लगातार साइबर अटैक", new "6 बैंकों पर साइबर हमला, पैसा सुरक्षित है?" = the same). Two different events in one broad field (two different murders, two different space missions) are NOT the same.
OLD
${past.map((p, i) => `${i + 1}. ${p.topic}${p.entity ? ` (${p.entity})` : ''}`).join('\n')}
NEW
${list.map((t, i) => `${i + 1}. ${t.topic} (${t.entity || ''}): ${t.angle || ''}`).join('\n')}
Return JSON {"new":[{"n":1,"same_as":0}]} with same_as = number of the OLD video, or 0.` });
    const hit = new Map(r.new.map((x) => [+x.n, +x.same_as || 0]));
    return list.filter((t, i) => { const o = past[(hit.get(i + 1) || 0) - 1]; if (o) log(`  ✗ same story as "${o.topic.slice(0, 60)}": ${t.topic}`); return !o; });
  } catch (e) { log('repeat check: ' + e.message.slice(0, 140)); return list; }
}
const words = (t) => new Set(String(t).toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2 && !/^(की|का|के|में|से|और|है|हैं|था|थी|the|and|for|एक|जिस|जिसने|कहानी|भारत|india)$/.test(w)));
function similar(a, b) { const x = words(a), y = words(b); if (!x.size || !y.size) return 0; let n = 0; x.forEach((w) => { if (y.has(w)) n++; }); return n / Math.min(x.size, y.size); }
function usedBefore(cand, past) {
  const key = String(cand.entity || '').toLowerCase().trim();
  return past.find((p) => (key && key.length > 3 && String(p.entity || '').toLowerCase() === key) || similar(`${cand.topic} ${cand.entity || ''}`, `${p.topic} ${p.entity || ''}`) >= 0.6);
}

// ---------- scoring ----------
const LIMITS = { trending: 25, audience: 25, story: 20, information: 15, freshness: 15 };
const total = (s) => Object.entries(LIMITS).reduce((a, [k, max]) => a + Math.max(0, Math.min(max, Number(s?.[k]) || 0)), 0);
const band = (n) => (n >= 85 ? 'very high' : n >= 75 ? 'high' : n >= 65 ? 'if needed' : 'reject');

async function discover(env, log, logsDir, learnings = '', live = null, anytime = false) {
  const src = await collect(env, log);
  if (!src.trends.length && !src.headlines.length) throw new Error('fetch failed: no topic source reachable');
  const past = history(logsDir).filter((p) => p.category !== 'bulletin'), taken = reserved(logsDir), month = [...taken, ...past.filter((p) => Date.now() - Date.parse(p.at) < 30 * 864e5)];
  let old = []; try { old = fs.readFileSync(path.join(logsDir, 'used-topics.txt'), 'utf8').trim().split(/\r?\n/).slice(-120).map((topic) => ({ topic })); } catch { /* none */ }
  // waiting reels count in the mix too; the stock takes only stories that are as good next week as today
  const order = mix(logsDir, past).filter((o) => !anytime || ['history', 'facts'].includes(o.id));
  log('content mix, most due first: ' + order.map((o) => `${o.id} ${o.gap.toFixed(1)}`).join(', '));
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const prompt = `You are the head of content of "Infax", a Hindi knowledge / documentary Shorts channel in India. Today is ${today}.
Viewers must stop scrolling, watch to the end and subscribe for the next story. The channel tells TRUE STORIES like a cinematic mini documentary; it is NOT a news ticker.

Find the 14 best topics for a 55-second story video. Use the signals below for what people care about right now, but turn a signal into a STORY (the person, the secret, the backstory), never a plain headline. Give at least 5 for the group the page needs next: "${order[0].id}", at least 3 for "${order[1].id}", and ${anytime ? 'nothing from other groups: this video goes on air on an unknown day in the next weeks, so only finished, timeless stories (evergreen true), never news, never an anniversary or "this week"' : '2 or more for each other group'}. news = a real big story of the last 7 days from the signals (politics is fine when neutral and factual); viral = at least 3 of 4 must be a UP/Bihar crime case reported by at least two outlets in the last 10 days, with place, date and what the police said; pick cases with a real mystery, a plan, a chase or a twist, not a bare one-line report; history and facts need not be in the signals.

CATEGORIES (id: meaning)
${Object.entries(CATEGORIES).map(([k, v]) => `- ${k}: ${v.name}`).join('\n')}

NEVER propose: any routine sport (cricket, football, scores, squads, rankings, auctions, player praise), school holidays, exams, results, jobs, weather, stock tips, gold/petrol rates, scheme instalments, film box office/trailers/celebrity gossip, astrology, rituals; religious or caste conflict, hate, party-political propaganda or unproven allegations, suicide, any detail of a sexual assault or anything that identifies its victim (a case with a minor is allowed only as a call for legal action: say just "एक नाबालिग"), honour or caste/communal violence, gore, medical or money advice, private-life rumours, terror propaganda, conspiracy theories, fake history. A viral clip qualifies only when reliable outlets reported who/where/what.
A topic must have: one clear main character or object, a conflict or mystery, a surprising turn, a satisfying true ending, facts available in at least two independent reliable sources (Wikipedia, big news outlets, government, NASA/ISRO, museums), and things that can be SHOWN (real people, places, objects with free photos on Wikimedia/NASA are a big plus).

SIGNALS
Google Trends India: ${JSON.stringify(src.trends.filter((t) => !wasteReason(t.search + ' ' + t.news.join(' '))))}
Headlines: ${src.headlines.map((h) => `[${h.from}] ${h.title}`).join(' | ').slice(0, 14000)}
On this day (India): ${src.onThisDay.join(' | ').slice(0, 5000)}
Hindi Shorts people watch most now (views/day): ${src.youtube.map((v) => `${v.perDay} ${v.title}`).join(' | ').slice(0, 3500)}
${live ? require('./research.js').signals(live) + '\nA topic that is strong on several platforms and fits our groups deserves a high trending score.\n' : ''}OUR OWN RESULTS: best ever = Bhagat Singh martyrs' day (61,000 views), "Yanung Jamoh Lego, India's Queen of Herbs" (19,800), Indian armed forces; worst = generic news and scores (240). ${learnings}

ALREADY DONE, do not repeat or resemble: ${month.map((p) => p.topic).join(' | ').slice(0, 4000) || '(none)'}

Score each honestly: trending 0-25 (search/social interest now), audience 0-25 (would an ordinary Hindi viewer stop and finish), story 0-20, information 0-15 (verifiable, visual material), freshness 0-15 (new event, anniversary, or a story almost nobody has told; a famous overtold story gets under 6). Be strict: most ideas deserve 60-80.
Return JSON {"topics":[{"topic":"Hindi working title in Devanagari, specific, with the real name","entity":"main person/place/event in English as Wikipedia titles it","category":"id","angle":"the story in one English sentence incl. the twist","why_watch":"the question that keeps the viewer watching, Hindi","state":"Indian state where it happened, or empty","evergreen":true/false,"event_date":"YYYY-MM-DD or year","search_queries":["2-3 English web search queries"],"news_query":"for recent events: short news search query, else empty","scores":{"trending":0,"audience":0,"story":0,"information":0,"freshness":0},"forbidden":false,"care":"what the writer must be careful about, or empty"}]}`;
  const r = await askJson(env, log, {
    name: 'topics', parts: prompt, temperature: 0.9,
    check: (j) => { if (Array.isArray(j)) j = { topics: j }; if (!Array.isArray(j.topics)) j.topics = Object.values(j).find(Array.isArray); if (!Array.isArray(j.topics) || j.topics.length < 5) throw new Error('need at least 5 topics'); return j; },
  });
  const seen = [];
  const judged = r.topics.map((t) => {
    let score = total(t.scores), note = '';
    const waste = wasteReason(`${t.topic} ${t.entity}`);
    const dup = usedBefore(t, [...month, ...old]);
    if (waste) note = 'blocked: ' + waste;
    else if (t.forbidden === true || t.forbidden === 'true') note = 'blocked: on the forbidden list. ' + String(t.care || '').slice(0, 80);
    else if (!CATEGORIES[t.category]) note = 'unknown category';
    else if (anytime && (!['history', 'facts'].includes(t.category) || !(t.evergreen === true || t.evergreen === 'true'))) note = 'not timeless: no use for the stock';
    else if (dup) note = 'already done: ' + dup.topic.slice(0, 60);
    else if (seen.some((s) => usedBefore(t, [s]))) note = 'duplicate idea';
    seen.push(t);
    return { ...t, total: score, band: band(score), note };
  }).sort((a, b) => b.total - a.total);
  fs.writeFileSync(path.join(logsDir, 'topic-scores.json'), JSON.stringify({ at: new Date().toISOString(), model: r._model, topics: judged.map(({ topic, category, scores, total: t, band: b, note }) => ({ topic, category, scores, total: t, band: b, note })) }, null, 1), 'utf8');
  const good = judged.filter((t) => !t.note && t.total >= 65);
  judged.forEach((t) => log(`  ${t.total} ${t.category} ${t.note ? '✗ ' + t.note : t.band}: ${t.topic}`));
  if (!good.length) throw new Error('no topic scored 65+ today: better no reel than a weak one');
  // strong topics (75+) first, in the order the content mix needs; 65-74 only when nothing better exists
  // among the crime / viral stories a case from UP or Bihar goes first (owner's wish)
  const home = (t) => (t.category === 'viral' && /bihar|uttar pradesh|बिहार|उत्तर प्रदेश|यूपी/i.test(`${t.state} ${t.topic} ${t.angle} ${t.entity}`) ? 1 : 0);
  const rank = (t) => (t.total >= (home(t) ? 68 : 75) ? 0 : 10) - home(t) * 0.5 + order.findIndex((o) => o.id === t.category);
  const fresh = await sameStory(env, log, good.sort((a, b) => rank(a) - rank(b) || b.total - a.total), [...new Map(month.map((p) => [p.topic, p])).values()].slice(0, 70));
  if (!fresh.length) throw new Error('every good topic today repeats an earlier reel');
  return fresh;
}

// ---------- research: full text from at least two independent sources ----------
const SKIP_HOST = /msn\.com|facebook|instagram|youtube|twitter|x\.com|pinterest|quora|reddit|amazon|flipkart|scribd|linkedin|tiktok|bing\.com|baidu|zhihu/i;
const host = (u) => { try { return new URL(u).hostname.replace(/^www\.|^m\./, ''); } catch { return ''; } };
function pageText(html) {
  const body = html.replace(/<(script|style|noscript|nav|header|footer|aside|form|svg)[\s\S]*?<\/\1>/gi, ' ');
  const ps = [...body.matchAll(/<(p|h1|h2|li)[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => decode(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()).filter((t) => t.length > 60);
  return ps.join('\n');
}
async function wikipedia(q, lang = 'en', exact = false) {
  const api = `https://${lang}.wikipedia.org/w/api.php?format=json&redirects=1&`;
  let title = q;
  // the search engine is often "too busy" for free tools; the entity is an exact title anyway
  if (!exact) { const s = JSON.parse(await text(api + `action=query&list=search&srlimit=1&srsearch=${encodeURIComponent(q)}`, UA)); title = s.query ? s.query.search?.[0]?.title : q; }
  if (!title) return null;
  const p = Object.values(JSON.parse(await text(api + `action=query&prop=extracts&explaintext=1&titles=${encodeURIComponent(title)}`, UA)).query.pages)[0];
  return p?.extract?.length > 300 ? { title: p.title, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`, host: `${lang}.wikipedia.org`, text: p.extract } : null;
}
async function rssLinks(url) {
  return items(await text(url)).map((x) => { const l = tag(x, 'link'); const m = l.match(/[?&]url=([^&]+)/); return { url: m ? decodeURIComponent(m[1]) : l, title: tag(x, 'title'), date: tag(x, 'pubDate'), snippet: tag(x, 'description').replace(/<[^>]+>/g, ' ') }; }).filter((l) => l.url && !SKIP_HOST.test(host(l.url)));
}
async function research(t, log) {
  const found = [], links = [];
  const jobs = [wikipedia(t.entity || t.topic).then((w) => w && found.push(w)).catch((e) => log('wikipedia: ' + e.message))];
  if (t.entity) jobs.push(wikipedia(t.topic.replace(/[:|,!?].*$/, ''), 'hi').then((w) => w && found.push(w)).catch(() => {}));
  for (const q of (t.search_queries || [t.topic]).slice(0, 3)) jobs.push(rssLinks(`https://www.bing.com/search?format=rss&q=${encodeURIComponent(q)}`).then((l) => links.push(...l.slice(0, 5))).catch(() => {}));
  if (t.news_query || !t.evergreen) jobs.push(rssLinks(`https://www.bing.com/news/search?format=rss&mkt=en-IN&q=${encodeURIComponent(t.news_query || t.topic)}`).then((l) => links.unshift(...l.slice(0, 7))).catch(() => {}));
  await Promise.all(jobs);
  // the encyclopedia article's own references: real independent sources when the search engine returns nothing useful
  const art = found.find((f) => f.host === 'en.wikipedia.org');
  if (art && t.evergreen) try {
    const p = Object.values(JSON.parse(await text(`https://en.wikipedia.org/w/api.php?format=json&action=query&prop=extlinks&ellimit=200&titles=${encodeURIComponent(art.title)}`, UA)).query.pages)[0];
    const seen = new Set(), refs = (p.extlinks || []).map((l) => String(l['*'] || l.url || '')).map((u) => (u.startsWith('//') ? 'https:' + u : u))
      .filter((u) => /^https?:/.test(u) && !/\.pdf($|\?)|archive\.org|books\.google|doi\.org|worldcat|jstor|wiki|geohack|toolforge|viaf|isni|loc\.gov|d-nb|youtube|facebook|twitter|x\.com|imdb/i.test(u) && !seen.has(host(u)) && seen.add(host(u)));
    links.unshift(...refs.slice(0, 6).map((url) => ({ url, title: art.title, date: '' })));
  } catch (e) { log('references: ' + e.message.slice(0, 80)); }
  const key = [...words(`${t.entity || ''} ${(t.search_queries || []).join(' ')} ${t.news_query || ''}`)].filter((w) => /^[a-z0-9]/i.test(w) && w.length > 3);
  const hosts = new Set(), uniq = links.filter((l) => !/wikipedia\.org/.test(host(l.url)) && !hosts.has(host(l.url)) && hosts.add(host(l.url))).slice(0, 12);
  await Promise.all(uniq.map(async (l) => {
    try {
      const tx = pageText(await text(l.url, BROWSER, 15000));
      const low = (tx + ' ' + l.title).toLowerCase(), hits = key.filter((w) => low.includes(w)).length;
      if (tx.length > 500 && (!key.length || hits >= Math.min(2, key.length))) found.push({ title: l.title, url: l.url, host: host(l.url), date: l.date, text: tx });
    } catch { /* this page is simply not used */ }
  }));
  const pack = found.map((f) => ({ ...f, text: f.text.slice(0, /wikipedia/.test(f.host) ? 9000 : 4500) })).slice(0, 7);
  const independent = new Set(pack.map((p) => p.host.replace(/^\w\w\.wikipedia/, 'wikipedia')));
  log(`research: ${pack.length} sources (${[...independent].join(', ')})`);
  return { sources: pack, independent: independent.size };
}

module.exports = { items, tag, host, pageText, rssLinks, due, discover, research, wasteReason, usedBefore, history, remember, total, band, similar, CATEGORIES, UA, BROWSER, text, decode, reserve, reserved, sameStory, mix, nextGroup };
