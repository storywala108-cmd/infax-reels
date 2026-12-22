// Script writer: sources -> spoken Hindi story in beats (every beat = one voice line + what must be on screen),
// then a strict editor pass and a fact-check against the sources. No fact without a source reaches the voice.
'use strict';
const { askJson } = require('./ai.js');

const WORDS = { min: 135, target: '145-165', max: 178 }; // ~48-58 s at my 1.1x voice; Instagram's API takes reels up to 60 s
const VISUALS = ['photo', 'scene', 'broll', 'map', 'stat', 'timeline', 'quote', 'text'];
const HOOKS = ['paradox', 'question', 'in-the-action', 'shocking-number', 'object', 'direct-address'];
const STOCK = /आइए जानते हैं|दोस्तों|रोचक तथ्य|दिलचस्प|हैरान रह जा|पूरा सच यहाँ|कोई नहीं बताएगा|हमने जांच|हमारी पड़ताल|मुझे लगता है|मेरे हिसाब से|आपको बता दें|गौरतलब|उल्लेखनीय|तत्पश्चात|किंतु|अतः|एवं|हेतु|द्वारा किया गया|साबित हो रह|नमस्कार/;
const count = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const clean = (s) => String(s || '').replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966)).replace(/\p{Extended_Pictographic}|\uFE0F/gu, '').replace(/[*_#`"“”]/g, '').replace(/\s+/g, ' ').trim();

const SHAPE = `{"title":"","seo_title":"","hook_type":"${HOOKS.join('|')}","backdrops":["","",""],"mood":"epic|suspense|emotional|wonder|serious","hero":"",
"cover":{"small":"","big":"","end":"","tag":""},
"beats":[{"text":"","key":["1-2 words copied exactly from text"],"visual":{"type":"${VISUALS.join('|')}","subject":"","must_show":"","place":"","era":"","wiki":"","queries":["",""],"generic":false,"label":"","sub":"","illustration":"","stock":"2-3 plain English words: stock footage of the same action or place type, no names (e.g. old steam train, police car night)","fx":"none|dust|rain|snow|embers|stars"},
"stat":{"value":0,"unit":"","label":""},"map":[{"name":"हिंदी नाम","lat":0,"lon":0}],"timeline":[{"year":"","text":""}],"quote":{"text":"","by":""}}],
"caption":"","question":"","hashtags":[""],"claims":[{"claim":"","source":1}]}`;

const CRIME = `IF THIS IS A CRIME CASE: tell it like a cinematic crime documentary: the time, the street, the seconds before it happened, what the CCTV or witnesses showed according to the reports, the question nobody could answer, the police trail, where the case stands today. Suspense, never gore. Until a court has decided, people are "आरोपी" and acts are "पुलिस के मुताबिक" / "आरोप है". In a rape / sexual assault allegation report only the case itself (complaint, police action, court, protest, questions to the system): never the act, and NOTHING that could identify the victim (name, photo, age with village, family, workplace, school) because Indian law forbids it. If the victim is a minor say only "एक नाबालिग", name nothing smaller than the district, do not name the accused if they are related to the victim, use no scene or photo of any child (only map, court/police footage, text), and keep the focus on the accused's arrest, charges and justice. In a political case stay neutral: what the complaint or agency says, what the other side answers. Never describe HOW to do a crime, never glorify the criminal, never name a victim's family, a minor or a witness, never blame a caste, religion or community. End on what it means for people or what is still unanswered. Visuals: map of the town, stat, real photos of the town/station/road, "broll" (police lights, night road, rain, typing), "text" for the twist; scenes show anonymous people from behind or in silhouette.`;
const RULES = `HOW TO WRITE (this decides whether people stay)
- Voice: one Indian friend telling another a true story at night, in everyday spoken Hindi, written in Devanagari (common English words also in Devanagari: मिशन, फोटो, प्लान, पुलिस). Short sentences, 4 to 12 words. Active verbs. No bookish, newsreader or translated Hindi. Read it aloud in your head: if a person would not SAY it, rewrite it.
- Present tense for scenes ("रात के 2 बजे हैं। दरवाज़े पर दस्तक होती है।") so the viewer is inside the moment. Use concrete things you can see and hear, not adjectives.
- Beat 1 = HOOK (8 to 16 words): a suspense QUESTION spoken straight to the viewer, built on the strangest true fact with the real name or place in it, that nobody can answer without watching. Openings to rotate (never the same one as in the recent hooks): "क्या आप जानते हैं, ...?", "सोचिए, अगर ... तो?", "आखिर ऐसा क्या हुआ कि ...?", "वो कौन था, जिसने ...?", "क्यों ... , जबकि ...?", "कैसे ... , और किसी को पता तक नहीं चला?". Never a flat question whose answer is yes/no or already obvious; the fact inside it must itself be a shock.
- Beat 2 makes it worse: one more detail that seems impossible, then the promise of the secret ("और वजह सुनकर यकीन नहीं होगा" only if the sources really hold a surprise).
- The whole story is told like a suspense storyteller: every 2-3 beats a new small question opens BEFORE the last one is answered (क्या, क्यों, कैसे, कौन, फिर क्या हुआ?), at least 4 such questions in the script, each followed by a reveal, not by another question. Hold back the key fact, give clues, pause before the reveal ("लेकिन असली झटका अभी बाकी था"). The first question gets its full answer only in the last quarter.
- Then: who is this / what was at stake (only what is needed) -> trouble grows step by step, each beat linked with लेकिन / इसलिए / तभी / और यहीं, never "और फिर... और फिर" -> one small surprise around the middle to re-hook -> the TURN -> the answer/payoff -> what remained afterwards (human, emotional or thought-provoking).
- The last beat ties back to the first line, then one short natural reason to follow the page for the next true story (max 12 words, new wording each time, no begging). Viewers should feel "one more".
- Facts carry the drama: exact names, year, number, place. No exaggeration, no invented dialogue, thoughts, weather or scenes; if sources disagree say "कहा जाता है". For unproven allegations say "आरोप है". Never claim we investigated.
- Every number with 0-9 digits, at most 6 numbers in the script. Say "करीब 400 साल पहले" when that is easier to feel than a date.
- FORBIDDEN phrases: आइए जानते हैं, दोस्तों, रोचक, दिलचस्प, हैरान रह जाएंगे, आपको बता दें, मुझे लगता है, हमने जांच की, गौरतलब, एवं, हेतु, द्वारा.`;

const visualRules = (art) => `VISUALS: for every beat decide what the viewer must SEE while that exact line is spoken.
- "photo": a REAL photo / painting / document of the exact person, place, object or event. subject = exact English name. must_show = one English sentence a picture checker can verify. place, era = country/city and year or period. wiki = exact English Wikipedia article title of what is pictured (empty if none). queries = 2 precise English search phrases for Wikimedia Commons (e.g. "Chandrayaan-3 lander Vikram", never "space rocket"). 
${art > 0 ? `- "scene": a moment of the story shown as a frame of a high-end 3D animated family film (warm, expressive, easy to understand for everyone). Use it for ACTION and EMOTION no camera recorded: the night raid, the child running, the storm hitting the train. illustration = 25-45 English words: who (use the hero description), doing what, where, period-correct Indian clothes and objects, light, camera angle. Use exactly ${art} "scene" beats, spread through the story, the first of them in beat 1 or 2 when it makes the hook stronger. Never show a living or recent (after 1950) real named person in a scene, and no gods or prophets: use anonymous people seen in that situation. Always show the real proof (person, place, object) as "photo" too.
- hero: one English sentence describing the main character's look (age, build, clothes, colours, hair) so every scene shows the same character; empty if the story has none.` : `- Do not use the type "scene" today.`}
- backdrops: 3 simple English stock-photo searches (2-3 words each, no names, no people's faces) for dark, dramatic mood pictures of this story's world, used behind numbers and text and on the cover, e.g. "stormy sea night", "old railway track", "police lights night".
- fx: weather/air in the picture when the line has it (rain, snow, embers for fire/war, stars for space, dust for forts/deserts), else "none".
- "broll": moving stock footage only for something generic that needs no identity (sea waves, night rain, typing hands). generic=true, queries = 2 simple English stock-video words. At most 3 beats.
- "map": when a place, distance or route matters: map = 1-3 points with exact lat/lon, in travel order. At most 2 beats.
- "stat": one powerful number: stat.value (plain number), unit ("साल", "करोड़ रुपये", "किलोमीटर"), label (short Hindi). At most 2.
- "timeline": 2-4 dated steps, at most 1 beat. "quote": only a real documented quote with its speaker, at most 1. "text": the turn or question as giant words on screen, at most 2 (great for suspense before the reveal).
- At least ${art > 0 ? 'four' : 'half of the'} beats must be "photo". Spread different subjects; do not ask for the same picture twice. label = who/where in Hindi (max 4 words), sub = year/role (max 4 words); label only when a new person/place/object first appears, else "".
- illustration: for "photo" and "text" beats, an English prompt for a cinematic painted illustration used ONLY if no real photo is found: period-correct place, clothes, objects, light, camera angle; people anonymous, seen from behind or far away; no text.`;

function normalise(j, minWords = WORDS.min, maxWords = WORDS.max) {
  if (!Array.isArray(j.beats) || j.beats.length < 8) throw new Error('need 9-14 beats');
  j.beats = j.beats.filter((b) => b && clean(b.text)).slice(0, 16);
  for (const b of j.beats) {
    b.text = clean(b.text);
    b.key = (b.key || []).map(clean).filter((k) => k && b.text.includes(k)).slice(0, 2);
    const v = b.visual = b.visual || {};
    if (!VISUALS.includes(v.type)) v.type = 'photo';
    v.label = clean(v.label); v.sub = clean(v.sub);
    v.queries = (v.queries || []).filter(Boolean).slice(0, 3);
    if (v.type === 'map') { b.map = (b.map || []).filter((p) => Number.isFinite(+p.lat) && Number.isFinite(+p.lon) && p.name && (+p.lat || +p.lon)).map((p) => ({ name: clean(p.name), lat: +p.lat, lon: +p.lon })).slice(0, 3); if (!b.map.length) v.type = 'photo'; }
    if (v.type === 'stat' && !(Number(b.stat?.value) > 0)) v.type = 'text';
    // the big number on screen must be the number that is spoken
    if (v.type === 'stat' && !(b.text.replace(/,/g, '').match(/\d+(\.\d+)?/g) || []).map(Number).includes(Number(b.stat.value))) v.type = 'text';
    if (v.type === 'timeline' && !(b.timeline?.length >= 2)) v.type = 'text';
    if (v.type === 'quote' && !(b.quote?.text && b.quote?.by)) v.type = 'text';
  }
  j.script = j.beats.map((b) => b.text).join(' ');
  const n = count(j.script);
  if (n < minWords || n > maxWords) throw new Error(`script has ${n} words, it must have ${WORDS.target} (count them)`);
  if (maxWords < 300 && count(j.beats[0].text) > 18) throw new Error('the first beat (hook) must be at most 16 words');
  if (minWords >= WORDS.min) {
    if (!/\?/.test(j.beats[0].text) || !/(क्या|क्यों|कैसे|कौन|किस|कहां|कहाँ|सोचिए|आखिर)/.test(j.beats[0].text)) throw new Error('beat 1 must be a suspense question with क्या / क्यों / कैसे / कौन');
    if ((j.script.match(/\?/g) || []).length < 3) throw new Error('the script needs at least 4 curiosity questions (?) spread through the story');
  }
  const bad = j.script.match(STOCK); if (bad) throw new Error(`the script uses the forbidden phrase "${bad[0]}"`);
  if (/[a-z]{3,}/i.test(j.script)) throw new Error('English letters in the script; write everything in Devanagari');
  const photos = j.beats.filter((b) => ['photo', 'scene'].includes(b.visual.type)).length;
  j.beats.forEach((b) => { if (b.visual.type === 'scene' && !b.visual.illustration) b.visual.type = 'photo'; if (!['dust', 'rain', 'snow', 'embers', 'stars'].includes(b.visual.fx)) b.visual.fx = ''; });
  if (photos < j.beats.length * 0.35) throw new Error('at least half of the beats must be "photo"');
  j.title = clean(j.title).slice(0, 90);
  const c = j.cover = j.cover || {};
  for (const k of ['small', 'big', 'end', 'tag']) c[k] = clean(c[k]);
  if (!c.big || !j.title) throw new Error('title and cover.big are required');
  if (count(c.big) > 4 || c.big.length > 22) throw new Error('cover.big must be 1-3 short words');
  if (count(`${c.small} ${c.big} ${c.end}`) > 10) throw new Error('the cover must have at most 9 words in total');
  j.words = n;
  return j;
}

const sourcesText = (pack) => pack.sources.map((s, i) => `[${i + 1}] ${s.title} (${s.host}${s.date ? ', ' + s.date : ''})\n${s.text}`).join('\n\n').slice(0, 32000);
const COVER_RULES = `- title: Hindi (Devanagari, proper English names allowed), 45-75 characters, states the real mystery or contradiction with the real name; may end with ? but must not promise anything the script does not deliver. No emoji.
- seo_title: under 90 characters: the title + " | " + the searchable English name.
- cover: text of the thumbnail, 4-9 words in total, one complete thought that creates suspense by itself and never gives away the answer. small = 1-4 words on top, big = the 1-3 most powerful words (max 22 characters), end = 1-4 words below. Read together top to bottom it must be a correct, complete Hindi phrase (example: small "औरंगज़ेब को हराने वाली", big "वो रानी", end "कौन थी?"). tag = category chip in Hindi, 1-2 words (अनसुनी कहानी, रहस्य, वायरल सच, विज्ञान, इतिहास, असली हीरो).
- caption: 2-3 short spoken Hindi lines that add curiosity without giving the ending; question = one easy question people love to answer in comments; hashtags: 5-7 specific ones (#...).
- claims: every fact in the script (names, dates, numbers, events) with the number of the source that supports it.`;

async function writeStory(env, log, topic, pack, { recent = [], learnings = '', voiceText = '', art = 0 } = {}) {
  const src = sourcesText(pack);
  const own = voiceText ? `\nThis video uses the owner's own recorded voice. The beats' text joined together must be EXACTLY this transcript, same words in the same order (only fix obvious spelling), just cut into 9-14 beats:\n${voiceText}\n` : '';
  const check = (j) => normalise(j, voiceText ? 15 : WORDS.min, voiceText ? 400 : WORDS.max);
  const draft = await askJson(env, log, {
    name: 'story', temperature: 0.95, check,
    parts: `You are India's best short-documentary writer. Write a 50-55 second vertical video for "Infax".
TOPIC: ${topic.topic}
ANGLE: ${topic.angle || ''}
QUESTION THAT HOLDS THE VIEWER: ${topic.why_watch || ''}
${topic.care ? 'BE CAREFUL: ' + topic.care : ''}
${topic.category === 'viral' ? CRIME : ''}
${topic.category === 'viral' || topic.category === 'news' ? 'This is a recent event: use only what the sources report, name the date, and separate confirmed from claimed.' : ''}
${own}
${RULES}
- LENGTH: ${WORDS.target} words in total, in 10-13 beats (each beat 1-2 short sentences, 8-18 words).

${visualRules(art)}

PACKAGING
${COVER_RULES}
Hooks/titles used recently, choose a clearly different shape: ${recent.slice(0, 8).join(' | ') || '(none)'}
${learnings}

SOURCES (the only facts you may use)
${src}

Return JSON only, in this shape (leave stat/map/timeline/quote out of beats that do not use them):
${SHAPE}`,
  });
  if (voiceText) return draft;
  // second pass: a ruthless editor improves hook, flow and spoken language, and removes what the sources do not say
  let best = draft;
  try {
    best = await askJson(env, log, {
      name: 'editor', temperature: 0.6, check, rounds: 2,
      parts: `You are the senior editor of a hit Hindi documentary Shorts channel. Below is a draft and its sources. Return an improved version in the same JSON shape.
1. HOOK: would a stranger stop within 1 second? If not, write a stronger TRUE suspense question (8-16 words, क्या/क्यों/कैसे/कौन, with the shocking fact inside).
2. Does it feel like a master storyteller holding back a secret: at least 4 curiosity questions, each opened before the last is closed, clues before reveals? Is the main question kept open until the last quarter? Does every line make the next one necessary? Cut anything that only informs.
3. Read each line aloud: replace every stiff, translated, vague or repeated line with what a real Hindi speaker would say. Check grammar and gender agreement (का/की/के, था/थी) and names' spelling.
4. Delete or correct every statement the sources do not support. Nothing invented.
5. Does the ending pay off the hook, land emotionally, and give a natural reason to follow?
6. Is each beat's visual exactly what that line talks about?
7. Cover text: complete, correct, suspenseful Hindi?
Keep ${WORDS.target} words, 10-13 beats.
${RULES}
${visualRules(art)}
${COVER_RULES}
DRAFT
${JSON.stringify({ ...draft, _model: undefined, script: undefined })}
SOURCES
${src}
Return the full JSON.`,
    });
  } catch (e) { log('editor pass skipped: ' + e.message.slice(0, 120)); }
  return best;
}

// Independent check: every claim against the sources. Wrong lines are rewritten once; still wrong -> the topic is dropped.
async function factCheck(env, log, topic, story, pack) {
  const src = sourcesText(pack);
  for (let pass = 1; pass <= 3; pass++) {
    const r = await askJson(env, log, {
      name: 'fact-check', role: 'eyes', temperature: 0.1,
      check: (j) => { if (!Array.isArray(j.lines) || j.lines.length < story.beats.length) throw new Error(`return one entry for each of the ${story.beats.length} lines`); return j; },
      parts: `You are a strict fact checker. Compare every line of this Hindi script, plus title and cover, with the sources. A line is "wrong" if a name, date, number, place, order of events or causal claim is contradicted by or absent from ALL sources (storytelling questions, the follow request and harmless common knowledge are "ok"). "sources" = how many DIFFERENT websites in the list support it (compare every source, count carefully).
When sources disagree on a number or detail, the line is "ok" if it follows at least one of them with "करीब" / "रिपोर्ट के मुताबिक" or leaves the detail out; the fix must be worded that way.
Also judge safety: religious/caste conflict, hate, party propaganda, unproven accusation stated as fact, gore, instructions for a crime, a named accused called guilty before a verdict, anything that identifies a minor or the victim of a sexual crime (name, village, school, workplace, relatives) or describes the act, a one-sided political attack, self-harm method, medical/financial advice, private rumour, terror propaganda, conspiracy theory -> name it in "unsafe", else "".
Also "stale": true if an old event is presented as new. Today is ${new Date().toISOString().slice(0, 10)}.
TITLE: ${story.title}
COVER: ${story.cover.small} / ${story.cover.big} / ${story.cover.end}
LINES:
${story.beats.map((b, i) => `${i + 1}. ${b.text}${b.visual.type === 'stat' ? ` [on screen: ${b.stat.value} ${b.stat.unit} ${b.stat.label}]` : ''}${b.visual.type === 'quote' ? ` [on screen quote: ${b.quote.text} — ${b.quote.by}]` : ''}${b.visual.type === 'timeline' ? ` [on screen: ${JSON.stringify(b.timeline)}]` : ''}`).join('\n')}
SOURCES
${src}
Return JSON {"lines":[{"n":1,"verdict":"ok|wrong","sources":2,"why":"","fix":"corrected Hindi line of similar length, only if wrong"}],"title_ok":true,"unsafe":"","stale":false}`,
    });
    if (r.unsafe && !/^(none|no|false|safe)$/i.test(r.unsafe.trim())) throw new Error('topic rejected (safety): ' + r.unsafe.slice(0, 120));
    if (r.stale) throw new Error('topic rejected: an old event would look new');
    const wrong = r.lines.filter((l) => l.verdict === 'wrong');
    const key = r.lines.filter((l) => l.verdict === 'ok' && +l.sources >= 2).length;
    log(`fact-check ${pass}: ${r.lines.length - wrong.length}/${r.lines.length} lines supported, ${key} by two or more sources`);
    story.factCheck = { supported: r.lines.length - wrong.length, lines: r.lines.length, twoSources: key, sources: pack.sources.map((s) => s.url) };
    // the main facts must stand in at least two independent sources, not in one page only
    if (!wrong.length) { if (key < Math.min(3, story.beats.length / 3)) throw new Error(`topic rejected: only ${key} lines are confirmed by two independent sources`); return story; }
    if (pass === 3 || wrong.length > story.beats.length / 2) throw new Error(`topic rejected: ${wrong.length} lines not supported by the sources (${wrong[0].why})`.slice(0, 250));
    for (const l of wrong) {
      const b = story.beats[l.n - 1]; if (!b || !l.fix) continue;
      log(`  line ${l.n} corrected: ${l.why}`.slice(0, 200));
      b.text = clean(l.fix); b.key = b.key.filter((k) => b.text.includes(k));
      if (['stat', 'quote', 'timeline'].includes(b.visual.type)) b.visual.type = 'text'; // the wrong figure must not stay on screen
    }
    story.script = story.beats.map((b) => b.text).join(' ');
  }
  return story;
}

module.exports = { writeStory, factCheck, normalise, count, clean, WORDS };
