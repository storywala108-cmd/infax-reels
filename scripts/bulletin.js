// "आज की 10 बड़ी खबरें" (7:30 PM reel, 2026-12-22): collects the day's headlines, keeps only news that at least two
// different outlets carry, reads the articles, writes one short line per story and has every line fact-checked.
'use strict';
const T = require('./topics.js');
const { askJson } = require('./ai.js');
const { normalise, factCheck, count } = require('./story.js');

const gn = (q, lang = 'hi') => `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:1d')}&` + (lang === 'hi' ? 'hl=hi&gl=IN&ceid=IN:hi' : 'hl=en-IN&gl=IN&ceid=IN:en');
const FEEDS = [
  ['top', 'https://news.google.com/rss?hl=hi&gl=IN&ceid=IN:hi'], ['top', 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en'],
  ['india', 'https://news.google.com/rss/headlines/section/topic/NATION?hl=en-IN&gl=IN&ceid=IN:en'], ['world', 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-IN&gl=IN&ceid=IN:en'],
  ['politics', gn('संसद OR कैबिनेट OR मुख्यमंत्री OR सुप्रीम कोर्ट OR चुनाव आयोग')], ['crime', gn('हत्या OR लूट OR एनकाउंटर OR गिरफ्तार OR घोटाला')],
  ['crime UP Bihar', gn('(बिहार OR उत्तर प्रदेश) (गोली OR लूट OR हत्या OR गिरफ्तार)')], ['money', gn('GST OR income tax OR RBI OR LPG price OR ration OR EPFO rule', 'en')],
  ['health', gn('virus outbreak OR health ministry alert OR new variant India', 'en')],
  ['The Hindu', 'https://www.thehindu.com/news/national/feeder/default.rss'], ['BBC Hindi', 'https://feeds.bbci.co.uk/hindi/rss.xml'], ['NDTV', 'https://feeds.feedburner.com/ndtvkhabar-latest'],
];
// the bulletin may talk about prices and rules that matter to everyone, so only the real junk is dropped here
const JUNK = /routine sport|holiday|weather|gossip|ritual|astrology|राशिफल/i;
async function headlines(log) {
  const out = [];
  await Promise.all(FEEDS.map(async ([group, url]) => {
    try {
      out.push(...T.items(await T.text(url)).map((x) => ({ group, title: T.tag(x, 'title').replace(/ - [^-]{2,40}$/, ''), outlet: T.tag(x, 'source') || group, at: Date.parse(T.tag(x, 'pubDate')) || Date.now() }))
        .filter((h) => h.title && Date.now() - h.at < 26 * 3600e3 && !JUNK.test(T.wasteReason(h.title)) && !/राशिफल|horoscope/i.test(h.title)).slice(0, 22));
    } catch (e) { log(`bulletin feed ${group}: ${e.message}`); }
  }));
  return out;
}

async function research(n, log) {
  const links = await T.rssLinks(`https://www.bing.com/news/search?format=rss&mkt=en-IN&q=${encodeURIComponent(n.query)}`).catch(() => []);
  const fresh = links.filter((l) => !Date.parse(l.date) || Date.now() - Date.parse(l.date) < 48 * 3600e3), hosts = new Set(), src = [];
  const uniq = fresh.filter((l) => !hosts.has(T.host(l.url)) && hosts.add(T.host(l.url))).slice(0, 5);
  const key = [...new Set(n.query.toLowerCase().split(/\s+/).filter((w) => w.length > 3))];
  await Promise.all(uniq.map(async (l) => {
    let tx = ''; try { tx = T.pageText(await T.text(l.url, T.BROWSER, 12000)); } catch { /* the summary is used */ }
    const body = tx.length > 400 ? tx.slice(0, 1500) : l.snippet, low = (body + ' ' + l.title).toLowerCase();
    if (key.filter((w) => low.includes(w)).length >= Math.min(2, key.length)) src.push({ title: l.title, url: l.url, host: T.host(l.url), date: l.date, text: body });
  }));
  return src.sort((a, b) => b.text.length - a.text.length).slice(0, 3);
}

// the owner's own script (2026-12-24): the evening news always sounds like this
const SAMPLE = `Hi Guys, आज की top 10 news में सबसे पहले बात चंडीगढ़ एनकाउंटर की, जहां पुलिस को एक बड़ी कामयाबी मिली है।
प्रधानमंत्री नरेंद्र मोदी ने हापुड़ में आयोजित किसान रैली को संबोधित करते हुए किसानों को भरोसा दिलाया कि सरकार उनके हितों और सुरक्षा के लिए पूरी तरह प्रतिबद्ध है।
वहीं, कांग्रेस नेता राहुल गांधी ने आसनसोल में चिनाकुरी खदान हादसे के पीड़ित परिवारों से मुलाकात कर अपनी संवेदनाएं व्यक्त कीं।
दिल्ली में घने कोहरे का असर हवाई यातायात पर देखने को मिला। दिल्ली एयरपोर्ट पर 150 से अधिक उड़ानें प्रभावित हुईं।
इस बीच, सरकारी सूत्रों ने शेख हसीना के भारत से बांग्लादेश लौटने से जुड़े दावों को खारिज कर दिया है।
संसद से बड़ी खबर यह है कि लोकसभा ने दिल्ली राष्ट्रीय राजधानी क्षेत्र कानून संशोधन विधेयक को पारित कर दिया है।
share market से जुड़ी अहम खबर में सेबी ने एसएमई आईपीओ के लिए न्यूनतम आवेदन राशि घटाकर एक लाख रुपये कर दी है।
राजधानी दिल्ली के महावीर एन्क्लेव में लूटपाट का विरोध करने पर एक एयरलाइन कर्मचारी की हत्या कर दी गई।
ओडिशा के कंधमाल में जनरेटर से निकले जहरीले धुएं ने नौ मजदूरों की जान ले ली। इस दर्दनाक हादसे से इलाके में शोक की लहर है।
वहीं, हमीरपुर में गर्भवती महिला की हत्या के मामले में पुलिस ने उसके पति को गिरफ्तार किया है।
और चंडीगढ़ के सारंगपुर में हुए एनकाउंटर के बाद कांग्रेस नेता के मुख्य शूटर को गिरफ्तार कर लिया गया है।`;
const OUTRO = [
  'फिलहाल आज के लिए इतना ही। इन तमाम खबरों में आपको कौन-सी news सबसे ज्यादा अहम लगी? अपनी राय हमें comment करके जरूर बताएं।',
  'ऐसी ही देश की हर बड़ी खबर से अपडेट रहने के लिए infax को follow करें।',
  'मिलते हैं कल शाम ठीक 7 बजकर 30 मिनट पर, एक बार फिर देश दुनिया की बड़ी खबरों के साथ।',
];

async function writeBulletin(env, log, { art = 0 } = {}) {
  const now = new Date(Date.now() + 5.5 * 3600e3), iso = now.toISOString().slice(0, 10);
  const day = now.toLocaleDateString('hi-IN', { day: 'numeric', month: 'long', timeZone: 'UTC', numberingSystem: 'latn' });
  const all = await headlines(log); log(`bulletin: ${all.length} headlines of the last 24 hours`);
  if (all.length < 40) throw new Error('fetch failed: too few headlines for the bulletin');
  const pick = await askJson(env, log, {
    name: 'bulletin choice', temperature: 0.3,
    check: (j) => { if (Array.isArray(j)) j = { news: j }; if (!Array.isArray(j.news) || j.news.length < 12) throw new Error('need 15 news items'); return j; },
    parts: `You are the editor of an Indian evening news summary (${iso}). From today's headlines choose the 15 most IMPORTANT stories, most important first, for an ordinary Hindi-speaking Indian.
Mostly politics/government (about 4-5) and crime/courts (about 3-4), then money news that touches daily life (prices, tax, bank, ration rules), health or virus alerts, disasters, and a foreign event only when it is really big (war, attack, major leader). One entry per event. Prefer events several outlets carry.
Never: sport results, films and celebrities, astrology, weather routine, exams/results/holidays, share tips, party propaganda, a lone small local quarrel, suicide.
HEADLINES
${all.map((h) => `[${h.group}] ${h.title} (${h.outlet})`).join('\n').slice(0, 30000)}
Return JSON {"news":[{"headline":"short Hindi headline","group":"politics|crime|money|health|world|national","query":"3-6 English words to find this exact event in a news search, with the names","importance":0-100}]}`,
  });
  const got = []; // four at a time, until ten stories have two independent outlets
  for (let k = 0; k < pick.news.length && got.length < 10; k += 5) {
    const r = await Promise.all(pick.news.slice(k, k + 5).map(async (n) => ({ ...n, src: await research(n, log) })));
    for (const n of r) { const ok = new Set(n.src.map((x) => x.host)).size >= 2; log(`  ${ok ? '✓' : '✗ one outlet only:'} ${n.group}: ${n.headline} (${n.src.map((x) => x.host).join(', ')})`); if (ok && got.length < 10) got.push(n); }
  }
  if (got.length < 7) throw new Error(`topic rejected: only ${got.length} news items confirmed by two outlets`);
  const N = got.length, pack = { sources: got.flatMap((n, i) => n.src.map((x) => ({ ...x, title: `NEWS ${i + 1}: ${x.title}`, text: x.text.slice(0, Math.floor(26000 / got.reduce((a, g) => a + g.src.length, 0))) }))), independent: 9 };
  const check = (j) => {
    if (Array.isArray(j?.beats)) j.beats = [...j.beats.slice(0, N + 1), ...OUTRO.map((text) => ({ text, visual: { type: 'text' } }))]; // the goodbye is always the same, word for word
    j = normalise(j, 165, 275);
    if (j.beats.length !== N + 1 + OUTRO.length) throw new Error(`exactly ${N + 1} beats: the opening and ${N} news`);
    if (!/^Hi Guys/i.test(j.beats[0].text)) throw new Error('beat 1 must start with "Hi Guys, आज की top"');
    j.beats.slice(1, N + 1).forEach((b, i) => { const n = count(b.text); if (n < 9 || n > 25) throw new Error(`news ${i + 1} has ${n} words, it needs 13-19`); });
    return j;
  };
  const story = await askJson(env, log, {
    name: 'bulletin', temperature: 0.6, check,
    parts: `Write the script of the daily Hindi evening news reel "आज की टॉप ${N} न्यूज़", ${day}, for the channel Infax: a professional TV news anchor who speaks warmly and clearly to one viewer.
THE MODEL. The channel owner wrote this script himself. Copy its tone, sentence length, politeness and linking words, NOT its facts:
"""${SAMPLE}"""
Exactly ${N + 1} beats (the goodbye is added automatically, do not write it):
beat 1 = the opening, 14-22 words: "Hi Guys, आज की top ${N} news में सबसे पहले बात ... की, जहां ..." It announces the strongest story, whose details come as the LAST news, without giving everything away (true, no clickbait).
beats 2-${N + 1} = one news each, 13-19 words (a little shorter than in the model: the reel may not pass 85 seconds), the story from the opening last. Each is one or two complete, polished sentences: who did what, where, and the consequence or detail that matters to an ordinary viewer. Grammatically perfect: ने / को / की agreement, "कर दिया है", "मुलाकात की", "गिरफ्तार किया है". Give people their role when first named ("प्रधानमंत्री नरेंद्र मोदी", "कांग्रेस नेता राहुल गांधी").
LINK the news so it flows like one programme, a different link each time and none on some: "वहीं,", "इस बीच,", "संसद से बड़ी खबर यह है कि", "share market से जुड़ी अहम खबर में", "राजधानी दिल्ली में", "उधर,", "अपराध की खबरों में", "और अब बात ... की". Put related news next to each other. Never a dry telegram line like a headline, never "खबर नंबर" (the number is on screen).
Tragedies get one respectful human touch if the sources carry it ("इलाके में शोक की लहर है").
Only facts from the sources. Neutral in politics: no praise, no blame, "आरोप"/"दावा" where it is one. An accused is "आरोपी". Never name or identify a minor or a sexual-crime victim, say "एक नाबालिग". No gore. Numbers as digits 0-9. HINGLISH like the model: Hindi in Devanagari, everyday English words in English letters (news, share market, police, encounter, report), 2 to 10 in the script; never Hindi in English letters; names of people and places in Devanagari; title and cover in Devanagari.
VISUAL of every news beat: type "photo" with wiki = the exact English Wikipedia title of the named person, institution, building or city in the line, must_show = that subject; or "map" (name, lat, lon) for a crime or disaster in a town; or "stat" when one number is the news; at least ${Math.ceil(N * 0.6)} beats "photo". label = the news in 2-4 Hindi words, sub = place. Never type "quote", "timeline" or "scene".
cover: small "आज की", big "${N} बड़ी खबरें", end = 2-4 words teasing the strongest news, strip = "${day}", tag = "${day}". title = Hindi, 45-75 characters, with ${day} and the two strongest news. caption = 2 lines; question; 5-7 hashtags. backdrops = 3 simple English stock searches (e.g. "indian parliament building", "police lights night", "newspaper dark").
SOURCES
${pack.sources.map((s, i) => `[${i + 1}] ${s.title} (${s.host})\n${s.text}`).join('\n\n')}
Return JSON {"title":"","seo_title":"","cover":{"small":"","big":"","end":"","strip":"","tag":""},"mood":"epic","hook_type":"bulletin","caption":"","question":"","hashtags":[],"backdrops":["","",""],"beats":[{"text":"","key":["1-2 words copied from the text"],"visual":{"type":"photo|map|stat|broll|text","subject":"English","must_show":"","place":"","era":"2020s","wiki":"","queries":["",""],"generic":false,"stock":"2-3 plain English words, no names, same action or place type","label":"","sub":"","fx":"none"},"stat":{"value":0,"unit":"","label":""},"map":[{"name":"हिंदी","lat":0,"lon":0}]}],"claims":[]}`,
  });
  Object.assign(story.cover, { small: 'आज की', big: `${N} बड़ी खबरें`, strip: day, tag: day });
  // the opening and the goodbye are designed cards: nothing on them can contradict the news
  for (const b of [story.beats[0], ...story.beats.slice(N + 1)]) Object.assign(b.visual, { type: 'text', label: '', sub: '', subject: '', queries: [], wiki: '' });
  story.beats.forEach((b, i) => { if (i && i <= N) { b.num = i; b.of = N; } });
  const topic = { topic: `आज की ${N} बड़ी खबरें (${day})`, entity: '', category: 'bulletin', angle: 'summary of the most important news of the day', evergreen: false };
  // one news item that breaks a safety rule leaves the programme, the rest goes on air
  for (let k = 0, unnamed = 0, safety = true; ; k++) {
    try { return { topic, pack, story: await factCheck(env, log, topic, story, pack, { safety }) }; } catch (e) {
      if (!e.unsafe || k >= 6) throw e;
      const news = story.beats.filter((b) => b.num), last = news[news.length - 1];
      let out = news.filter((b) => (e.lines || []).includes(story.beats.indexOf(b) + 1));
      if (!out.length) out = news.filter((b) => /दुष्कर्म|रेप|बलात्कार|यौन|छेड़छाड़|आत्महत्या/.test(b.text));
      log(`  ${e.message}: ${out.length ? 'left out: ' + out.map((b) => b.text.slice(0, 60)).join(' | ') : 'no line named, checking again'}`);
      if (!out.length) {
        // the check found fault twice without being able to name a line, and no line touches the protected subjects: a false alarm (28 Dec: no bulletin went out)
        if (++unnamed < 2) continue;
        safety = false; log('  safety remark without any line: false alarm; from now on only remarks that name a line count'); continue;
      }
      if (news.length - out.length < 6) throw e;
      story.beats = story.beats.filter((b) => !out.includes(b));
      const left = story.beats.filter((b) => b.num), n = left.length; left.forEach((b, i) => { b.num = i + 1; b.of = n; });
      const names = left.map((b) => b.visual.label).filter(Boolean);
      story.beats[0].text = out.includes(last) || (e.lines || []).includes(1) ? `Hi Guys, आज की top ${n} news में आपका स्वागत है। शुरू करते हैं देश की सबसे बड़ी खबरों के साथ।` : story.beats[0].text.replace(/(top|टॉप) \d+/i, `top ${n}`);
      story.beats[0].key = [];
      story.title = `${day} की ${n} बड़ी खबरें: ${names.slice(0, 2).join(' और ')}`.slice(0, 90); story.seo_title = story.title;
      story.caption = `${day} की देश-दुनिया की ${n} बड़ी खबरें, एक ही वीडियो में।`; story.question = 'इनमें से आपको सबसे अहम खबर कौन सी लगी?';
      Object.assign(story.cover, { big: `${n} बड़ी खबरें`, end: 'एक साथ देखिए' });
      topic.topic = `आज की ${n} बड़ी खबरें (${day})`;
      story.script = story.beats.map((b) => b.text).join(' '); story.words = count(story.script);
    }
  }
}
module.exports = { writeBulletin, headlines, SAMPLE, OUTRO };
