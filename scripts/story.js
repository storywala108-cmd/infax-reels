// Script writer: sources -> spoken Hindi story in beats (every beat = one voice line + what must be on screen),
// then a strict editor pass and a fact-check against the sources. No fact without a source reaches the voice.
'use strict';
const { askJson, WEAK } = require('./ai.js');

const WORDS = { min: 330, target: '380-440', max: 480 }; // ~110-130 s at my 1.1x voice (3.5 words/s), like the owner's script of 2026-12-28 (454 words)
const VISUALS = ['photo', 'scene', 'broll', 'map', 'stat', 'timeline', 'quote', 'text'];
const HOOKS = ['paradox', 'question', 'in-the-action', 'shocking-number', 'object', 'direct-address'];
const STOCK = /आइए जानते हैं|दोस्तों|रोचक तथ्य|हैरान रह जा|पूरा सच यहाँ|कोई नहीं बताएगा|हमने जांच|हमारी पड़ताल|मुझे लगता है|मेरे हिसाब से|आपको बता दें|गौरतलब|उल्लेखनीय|तत्पश्चात|किंतु|अतः|एवं|हेतु|द्वारा किया गया|साबित हो रह|नमस्कार/;
const count = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const clean = (s) => String(s || '').replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966)).replace(/\p{Extended_Pictographic}|\uFE0F/gu, '').replace(/[*_#`"“”]/g, '').replace(/\s+/g, ' ').trim();

const SHAPE = `{"title":"","seo_title":"","hook_type":"${HOOKS.join('|')}","backdrops":["","",""],"mood":"epic|suspense|emotional|wonder|serious","hero":"",
"cover":{"small":"","big":"","end":"","strip":"","tag":""},
"beats":[{"text":"","key":["1-2 words copied exactly from text"],"visual":{"type":"${VISUALS.join('|')}","subject":"","must_show":"","place":"","era":"","wiki":"","queries":["",""],"generic":false,"label":"","sub":"","illustration":"","stock":"2-3 plain English words: stock footage of the same action or place type, no names (e.g. old steam train, police car night)","fx":"none|dust|rain|snow|embers|stars"},
"stat":{"value":0,"unit":"","label":""},"map":[{"name":"हिंदी नाम","lat":0,"lon":0}],"timeline":[{"year":"","text":""}],"quote":{"text":"","by":""}}],
"caption":"","question":"","hashtags":[""],"claims":[{"claim":"","source":1}]}`;

const CRIME = `IF THIS IS A CRIME CASE: tell it like a cinematic crime documentary: the time, the street, the seconds before it happened, what the CCTV or witnesses showed according to the reports, the question nobody could answer, the police trail, where the case stands today. Suspense, never gore. Until a court has decided, people are "आरोपी" and acts are "पुलिस के मुताबिक" / "आरोप है". In a rape / sexual assault allegation report only the case itself (complaint, police action, court, protest, questions to the system): never the act, and NOTHING that could identify the victim (name, photo, age with village, family, workplace, school) because Indian law forbids it. If the victim is a minor say only "एक नाबालिग", name nothing smaller than the district, do not name the accused if they are related to the victim, use no scene or photo of any child (only map, court/police footage, text), and keep the focus on the accused's arrest, charges and justice. In a political case stay neutral: what the complaint or agency says, what the other side answers. Never describe HOW to do a crime, never glorify the criminal, never name a victim's family, a minor or a witness, never blame a caste, religion or community. End on what it means for people or what is still unanswered. Visuals: map of the town, stat, real photos of the town/station/road, "broll" (police lights, night road, rain, typing), "text" for the twist; scenes show anonymous people from behind or in silhouette.`;
// the owner's own script (2026-12-28, "always write like this"): the model for every story reel
const SAMPLE = `सोचिए, आप सुबह उठें और पता चले कि जिस बैंक में आपकी जिंदगीभर की कमाई जमा है, वही बैंक Hackers के निशाने पर है!

दिसंबर में देश के कम से कम 8 बैंकों में Cyber Attack या तकनीकी गड़बड़ी की खबरें सामने आईं। आखिर अचानक बैंकों पर इतने हमले क्यों हो रहे हैं?

14 दिसंबर को Kotak Mahindra Bank, फिर Indian Bank, Bank of India और CSB Bank! कई बैंकों ने दावा किया कि ग्राहकों के पैसों का कोई नुकसान नहीं हुआ। लेकिन Bank of Maharashtra से करीब 92 करोड़ रुपये की धोखाधड़ी का मामला सामने आया। पुलिस के मुताबिक, Hackers ने OTP और Payment Approval सिस्टम से छेड़छाड़ की और रकम 57 अलग-अलग बैंकों में ट्रांसफर कर दी।

लेकिन सवाल है, आखिर ये Cyber Attacks रुक क्यों नहीं रहे?

Experts के मुताबिक, आज भी कई बैंक पुराने Servers और Network Systems पर निर्भर हैं। और अब AI ने Hackers का काम और आसान कर दिया है। जिस Cyber Attack की तैयारी में पहले महीनों लगते थे, उसका कुछ काम अब कुछ ही घंटों में किया जा सकता है।

वहीं RBI नियम और चेतावनियां तो जारी करता है, लेकिन हर बैंक की Security की जिम्मेदारी उसी बैंक की होती है।

रिपोर्ट्स के मुताबिक, RBI ने 20 दिसंबर को बैंकों को 22 ऐसी कमजोरियों को लेकर Alert किया था, जिनका फायदा Hackers पहले से उठा रहे थे। यानी Hackers को बैंक की Security में सेंध लगाने का रास्ता पहले से पता था!

इस मामले में Pune Police ने एक दंपति को गिरफ्तार भी किया है। हालांकि, अभी तक सभी Cyber Attacks के पीछे एक ही गैंग होने का कोई सबूत नहीं मिला है।

अब सवाल है कि आप अपना पैसा कैसे सुरक्षित रखें?

कभी भी अपना OTP या PIN किसी के साथ शेयर न करें। अनजान Links पर क्लिक न करें और Refund दिलाने के नाम पर आने वाले कॉल से सावधान रहें।

अगर आपके खाते से पैसे कट जाते हैं, तो तुरंत अपने बैंक को सूचना दें और Cyber Fraud Helpline 1930 पर कॉल करें।

1 जनवरी से लागू नए नियमों के मुताबिक, अगर गलती बैंक की है, तो ग्राहक की जिम्मेदारी Zero हो सकती है। लेकिन बाहरी Cyber Fraud के मामलों में तय समय के अंदर, यानी 5 दिनों के भीतर शिकायत करना बेहद जरूरी है।

यानी एक तरफ Digital Banking तेजी से आगे बढ़ रही है, तो दूसरी तरफ बैंकों की Security में अब भी पुराने ताले लगे हुए हैं!

अब देखना ये है कि बैंक अपनी Security मजबूत करते हैं या फिर Hackers का अगला निशाना कोई और बैंक बनता है?

आपको क्या लगता है, Digital India में आपका पैसा वाकई सुरक्षित है? Comment में अपनी राय बताइए और ऐसी ही दिलचस्प खबरों के लिए Infax को Follow करना न भूलें!`;
// the owner's corrected IC-814 script (2026-12-24): the model for finished events: history, facts, old cases
const SAMPLE_PAST = `क्या आप जानते हैं कि भारत में मौजूद होने के बावजूद एक Hijack हुआ विमान आखिर अमृतसर से कंधार कैसे पहुंच गया? बात 1999 के IC-814 Hijack की है। आखिर भारत में मौजूद होने पर भी यह विमान आतंकियों के हाथ से क्यों निकल गया?
24 दिसंबर 1999 को काठमांडू से दिल्ली आ रही फ्लाइट IC-814 को पांच पाकिस्तानी आतंकियों ने हाईजैक किया। ईंधन घटने पर कैप्टन देवी शरण ने विमान को अमृतसर हवाई अड्डे पर उतारा। उन्हें उम्मीद थी कि भारतीय एजेंसियां यहीं कार्रवाई करके संकट खत्म कर देंगी। लेकिन दिल्ली में आपदा प्रबंधन टीम की देरी से NSG कमांडो वक्त पर अमृतसर नहीं पहुंचे।
लेकिन कहानी में सबसे बड़ा मोड़ तब आया जब रनवे पर भेजा गया ईंधन टैंकर अचानक रुक गया। इससे घबराकर आतंकियों ने यात्रियों पर हमला कर दिया और बिना मंजूरी विमान उड़ा ले गए। दुबई में 27 यात्री रिहा हुए पर बुरी तरह घायल यात्री रूपिन कात्याल नहीं बच सके। कंधार में तालिबान लड़ाकों ने विमान को घेर लिया जिससे भारतीय सैन्य कार्रवाई का रास्ता बंद हो गया। 7 दिन चले इस संकट के बाद भारत को मसूद अजहर समेत तीन आतंकियों को छोड़ना पड़ा। तालिबान ने उन सभी आतंकियों को सुरक्षित पाकिस्तान सीमा पार करा दिया।
यानी एक तरफ अमृतसर में फैसले की देरी, तो दूसरी तरफ देश के सामने एक दर्दनाक मजबूरी।
लेकिन सबसे बड़ा सवाल यही है कि अगर अमृतसर में समय पर Action लिया जाता, तो क्या यह पूरा संकट टल सकता था?
आपको क्या लगता है? Comment में जरूर बताइए और ऐसी ही देश-दुनिया की बड़ी घटनाओं के पीछे की पूरी कहानी जानने के लिए infax को Follow करना न भूलें।`;
// which model fits: something still going on, or a story that is over
const isPast = (t) => ['history', 'facts'].includes(t.category) || (t.evergreen === true && t.category !== 'news');
const rules = (past) => `HOW TO WRITE (this decides whether people stay)
- This is an EXPLAINER: someone who has never heard of the subject understands the whole matter at the end: who, what happened, why, what each side says, where it stands now, what may come next.
- THE MODEL. The channel owner wrote the following script himself. Copy its voice, sentence rhythm, order and connecting words, NOT its facts:
"""${SAMPLE}"""${past ? `
This story is OVER, so take the voice, the depth and the length from the model above, and the order of a finished event from this second script of his (yours must be about twice as long and explain more):
"""${SAMPLE_PAST}"""` : ''}
- Voice: a confident Hindi storyteller explaining to one person, in clear everyday spoken Hindi, written in HINGLISH exactly like the model: Hindi in Devanagari, and the English words people really use in speech in English letters (Hijack, Action, Comment, Follow, Police, Plan, Flight, Report, Share Market, news, NSG, infax), like the model: about one word in eight. Write the English word with a capital first letter as he does (Hackers, Security, Alert, Experts), and well-known companies, banks, offices and organisations by their English name (Bank of India, Pune Police, RBI). Never Hindi in English letters ("kya", "hai"), never a whole English phrase or sentence; names of people, cities and countries stay in Devanagari. Full, flowing sentences of 10 to 28 words that carry cause and effect, broken now and then by a very short punch ("आखिर क्यों?", "लेकिन यहीं कहानी पलट गई!"). Never a chain of chopped 4-word sentences, never a list of facts, never bookish or translated Hindi.
- ORDER:
  1. HOOK (beats 1-4, 40 to 65 words): "सोचिए, ..." / "क्या आप जानते हैं, ..." / "एक ऐसा ..., जिसने ..." builds a picture of the person or thing at its height, then the shocking contradiction, then the short question "आखिर क्यों?" / "आखिर कैसे?" / "लेकिन ऐसा हुआ क्या?". The main name is spoken inside the hook. Vary the opening from the recent hooks.
  2. BACKGROUND: the one or two dated events that made it happen, told so that the hook makes sense.
  3. THE OTHER SIDE / THE REASON: "लेकिन ..." what the person, the accused, the government or the opponents say; in history or facts: why everybody believed otherwise.
  4. THE TWIST around the middle: "लेकिन कहानी में एक और बड़ा मोड़ है!" (new wording each time) and the fact that changes how you see it, with what it means ("ऐसे में ... भी हो सकती है").
  5. ${past ? 'HOW IT ENDED: step by step to the final outcome and its price, each step caused by the one before; then what came of it. This story is over: never "अब ताजा खबर" or "अब देखना यह है कि".' : 'NOW: the newest development with its date ("अब ताजा खबर के मुताबिक ..."), and the answer of the other side ("वहीं ...").'}
  5b. ${past ? 'WHAT IT CHANGED: what this event changed for people or the country, and what we learn from it.' : 'WHAT IT MEANS FOR THE VIEWER: "अब सवाल है कि ...": how it touches ordinary people, and, whenever the sources give it, what exactly to do, which number to call, which rule or right or deadline applies (as in the model). Leave the advice out when the story touches no one\'s daily life.'}
  6. THE SUM in one line with two halves: "यानी एक तरफ ..., तो दूसरी तरफ ..."
  7. THE OPEN QUESTION: ${past ? '"लेकिन सबसे बड़ा सवाल यही है कि अगर ... , तो क्या ... सकता था?" (the turning point, seen the other way)' : '"अब देखना यह है कि ... या ...?"'} then "आपको क्या लगता है?" with one specific question and an invitation to comment, then the follow line that names the channel "infax" ("ऐसी ही ... के पीछे की पूरी कहानी जानने के लिए infax को Follow करना न भूलें"; vary the wording a little).
- DETAIL: explain in depth like the model. Every WHY gets its reasons one by one, each in a full sentence of its own; the viewer must not be left with an open "how?" or "why?" that the sources answer. Never stretch with repetition or empty lines: if the sources give less, stay at the lower end of the length.
- At least 4 questions in the whole script. Suspense comes from the contradiction and the turns, not from empty lines like "जो हुआ वो चौंकाने वाला था".
- The first question must be understood at once by a listener who has never heard of it: plain word order, joined with "कि" ("क्या आप जानते हैं कि ..."), and "आखिर ... कैसे/क्यों" next to the verb.
- Use the word people SAY, not the dictionary word: Hijack हुआ विमान (not अपहृत विमान), Flight, Action, Plan, Comment. At most two exclamation marks in the script.
- NAMES: write every person's and place's name exactly as it sounds in the sources (Rupin Katyal = रूपिन कात्याल, not रिपन). Check each name letter by letter against the English spelling.
- Explain an unknown party, law, place or office in a few words when it first appears.
- Interpretation is welcome only as a clearly marked possibility ("हो सकती है", "माना जा रहा है" if a source says so) that follows from the facts in the sources; never as a fact, never for or against a party.
- Facts carry the drama: exact names, year, number, place. No exaggeration, no invented dialogue, thoughts, weather or scenes; if sources disagree say "कहा जाता है". For unproven allegations say "आरोप है". Never claim we investigated.
- Numbers from 10 up, years, dates and durations with 0-9 digits; one to nine people or things in words (पांच आतंकी, तीन आरोपी). At most 12 numbers in the script. Say "करीब 400 साल पहले" when that is easier to feel than a date.
- FORBIDDEN phrases: आइए जानते हैं, दोस्तों, रोचक, दिलचस्प (allowed only in the follow line), हैरान रह जाएंगे, आपको बता दें, मुझे लगता है, हमने जांच की, गौरतलब, एवं, हेतु, द्वारा.`;

const visualRules = (art) => `VISUALS: for every beat decide what the viewer must SEE while that exact line is spoken.
- "photo": a REAL photo / painting / document of the exact person, place, object or event. subject = exact English name. must_show = one English sentence a picture checker can verify. place, era = country/city and year or period. wiki = exact English Wikipedia article title of what is pictured (empty if none). queries = 2 precise English search phrases for Wikimedia Commons (e.g. "Chandrayaan-3 lander Vikram", never "space rocket"). 
${art > 0 ? `- "scene": a moment of the story shown as a frame of a high-end 3D animated family film (warm, expressive, easy to understand for everyone). Use it for ACTION and EMOTION no camera recorded: the night raid, the child running, the storm hitting the train. illustration = 25-45 English words: who (use the hero description), doing what, where, period-correct Indian clothes and objects, light, camera angle; the people are ADULTS with grown-up faces unless the line itself is about a child. Use exactly ${art} "scene" beats, spread through the story, the first of them in beat 1 or 2 when it makes the hook stronger. Never show a living or recent (after 1950) real named person in a scene, and no gods or prophets: use anonymous people seen in that situation. Always show the real proof (person, place, object) as "photo" too.
- hero: one English sentence describing the main character's look (age, build, clothes, colours, hair) so every scene shows the same character; empty if the story has none.` : `- Do not use the type "scene" today.`}
- backdrops: 3 simple English stock-photo searches (2-3 words each, no names, no people's faces) for dark, dramatic mood pictures of this story's world, used behind numbers and text and on the cover, e.g. "stormy sea night", "old railway track", "police lights night".
- fx: weather/air in the picture when the line has it (rain, snow, embers for fire/war, stars for space, dust for forts/deserts), else "none".
- "broll": moving stock footage only for something generic that needs no identity (sea waves, night rain, typing hands). generic=true, queries = 2 simple English stock-video words. At most 3 beats.
- "map": when a place, distance or route matters: map = 1-3 points with exact lat/lon, in travel order. At most 2 beats.
- "stat": one powerful number: stat.value (plain number), unit ("साल", "करोड़ रुपये", "किलोमीटर"), label (short Hindi). At most 2.
- "timeline": 2-4 dated steps, at most 1 beat. "quote": only a real documented quote with its speaker, at most 1. "text": the turn or question as giant words on screen, at most 2, only on beats of at most 14 words (great for the question or the twist).
- At least ${art > 0 ? 'four' : 'half of the'} beats must be "photo". Spread different subjects; do not ask for the same picture twice. label = who/where in Hindi (max 4 words), sub = year/role (max 4 words); label only when a new person/place/object first appears, else "".
- illustration: for "photo" and "text" beats, an English prompt for a cinematic painted illustration used ONLY if no real photo is found: period-correct place, clothes, objects, light, camera angle; people anonymous, seen from behind or far away; no text.`;

function normalise(j, minWords = WORDS.min, maxWords = WORDS.max) {
  if (!Array.isArray(j.beats) || j.beats.length < 8) throw new Error('need more beats');
  j.beats = j.beats.filter((b) => b && clean(b.text)).slice(0, 34);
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
  if (n < minWords || n > maxWords) throw new Error(`script has ${n} words, it must have ${minWords === WORDS.min ? WORDS.target : `${minWords}-${maxWords}`} (count them)`);
  if (minWords >= WORDS.min) {
    const open = j.beats.slice(0, 5).map((b) => b.text).join(' ');
    if (!/\?/.test(open) || !/(क्या|क्यों|कैसे|कौन|किस|कहां|कहाँ|आखिर)/.test(open)) throw new Error('the hook (beats 1-4) must end in a short question such as आखिर क्यों?');
    if ((j.script.match(/\?/g) || []).length < 3) throw new Error('the script needs at least 4 questions (?)');
    const last = j.beats.slice(-3).map((b) => b.text).join(' ');
    if (!/इन्फैक्स|infax/i.test(last) || !/कमेंट|comment|राय/i.test(last)) throw new Error('the ending must ask for an opinion in the comments and then ask to follow infax');
    const long = j.beats.find((b) => count(b.text) > 40); if (long) throw new Error('a beat has more than 30 words, split it into two beats: ' + long.text.slice(0, 60));
  } else if (maxWords < 300 && count(j.beats[0].text) > 28) throw new Error('the first beat must be at most 24 words');
  const bad = j.script.match(STOCK); if (bad) throw new Error(`the script uses the forbidden phrase "${bad[0]}"`);
  // Hinglish (owner's rule 2026-12-24): single English words are welcome, English or Roman-Hindi sentences are not
  const roman = j.script.match(/\b(hai|hain|kya|nahi|nahin|kyon|kaise|aur|mein|tha|thi|raha|gaya|liye|lekin)\b/i); if (roman) throw new Error(`Hindi word "${roman[0]}" in English letters in the script; Hindi words belong in Devanagari`);
  const latin = (j.script.match(/[a-z]{2,}/gi) || []).length; if (latin > n * 0.18) throw new Error(`${latin} English words in the script, at most ${Math.floor(n * 0.12)}`);
  const photos = j.beats.filter((b) => ['photo', 'scene'].includes(b.visual.type)).length;
  j.beats.forEach((b) => { if (b.visual.type === 'scene' && !b.visual.illustration) b.visual.type = 'photo'; if (!['dust', 'rain', 'snow', 'embers', 'stars'].includes(b.visual.fx)) b.visual.fx = ''; });
  if (photos < j.beats.length * 0.35) throw new Error('at least half of the beats must be "photo"');
  j.title = clean(j.title).slice(0, 90);
  const c = j.cover = j.cover || {};
  for (const k of ['small', 'big', 'end', 'strip', 'tag']) c[k] = clean(c[k]);
  if (!c.big || !j.title) throw new Error('title and cover.big are required');
  if (count(c.big) > 4 || c.big.length > 22) throw new Error('cover.big must be 1-3 short words');
  if (count(`${c.small} ${c.big} ${c.end}`) > 10) throw new Error('the cover must have at most 9 words in total');
  if (count(c.strip) > 5) c.strip = '';
  j.words = n;
  return j;
}

const sourcesText = (pack) => pack.sources.map((s, i) => `[${i + 1}] ${s.title} (${s.host}${s.date ? ', ' + s.date : ''})\n${s.text}`).join('\n\n').slice(0, 32000);
const COVER_RULES = `- title: Hindi (Devanagari, proper English names allowed), 45-75 characters, states the real mystery or contradiction with the real name; may end with ? but must not promise anything the script does not deliver. No emoji.
- seo_title: under 90 characters: the title + " | " + the searchable English name.
- cover: text of the thumbnail, 6-12 words in total, one complete thought that creates suspense by itself and never gives away the answer. small = 1-4 words on top, big = the ONE most powerful word (two only if needed, max 12 characters: it is printed huge), end = 2-4 words below, strip = 2-4 words in the last line, usually the question. Read together top to bottom it must be a correct, complete Hindi phrase (example: small "औरंगज़ेब को हराने वाली", big "रानी", end "जिसे भुला दिया गया", strip "आखिर कौन थी वो?"). tag = category chip in Hindi, 1-2 words (अनसुनी कहानी, रहस्य, वायरल सच, विज्ञान, इतिहास, असली हीरो).
- caption: 2-3 short spoken Hindi lines that add curiosity without giving the ending; question = one easy question people love to answer in comments; hashtags: 5-7 specific ones (#...).
- claims: every fact in the script (names, dates, numbers, events) with the number of the source that supports it.`;

async function writeStory(env, log, topic, pack, { recent = [], learnings = '', voiceText = '', art = 0 } = {}) {
  const src = sourcesText(pack);
  const own = voiceText ? `\nThis video uses the owner's own recorded voice. The beats' text joined together must be EXACTLY this transcript, same words in the same order (only fix obvious spelling), just cut into beats of 8-24 words:\n${voiceText}\n` : '';
  const check = (j) => normalise(j, voiceText ? 15 : WORDS.min, voiceText ? 600 : WORDS.max);
  const draft = await askJson(env, log, {
    name: 'story', temperature: 0.95, check, timeoutMs: 290000, // a 2-minute script takes the strong models longer than 2 minutes
    parts: `You are India's best short-documentary writer. Write a detailed 2-minute vertical explainer video for "Infax".
TOPIC: ${topic.topic}
ANGLE: ${topic.angle || ''}
QUESTION THAT HOLDS THE VIEWER: ${topic.why_watch || ''}
${topic.care ? 'BE CAREFUL: ' + topic.care : ''}
${topic.category === 'viral' ? CRIME : ''}
${topic.category === 'viral' || topic.category === 'news' ? 'This is a recent event: use only what the sources report, name the date, and separate confirmed from claimed.' : ''}
${own}${process.env.TIMELESS === '1' ? '\nThis video goes on air on an UNKNOWN day in the next weeks: never say today, yesterday, this week, this month, these days\' news, or "on this day".\n' : ''}
${rules(isPast(topic))}
- LENGTH: ${WORDS.target} words in total, in 24-32 beats (a beat = the words spoken over one picture: 8-24 words, never more than 30; cut a long sentence at a natural pause into two beats).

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
      name: 'editor', temperature: 0.6, check, timeoutMs: 290000, rounds: 2, strongOnly: !WEAK.test(draft._model), // a weak model never rewrites a strong model's script (owner, 2026-12-24)
      parts: `You are the senior editor of a hit Hindi documentary Shorts channel. Below is a draft and its sources. Return an improved version in the same JSON shape.
1. HOOK: would a stranger stop within 1 second? Picture of the person or thing, the shocking TRUE contradiction, then a short आखिर क्यों/कैसे?
2. Compare it with THE MODEL: does it follow the same order, with flowing full sentences, background, the other side, a real twist, the newest state (or, in a story that is over, how it ended), the "एक तरफ / दूसरी तरफ" line, the open question, comment and follow line? Would someone who knows nothing understand everything? Rewrite whatever falls short, and join chopped sentences.
3. Read each line aloud: replace every stiff, translated, vague or repeated line with what a real Hindi speaker would say. Check grammar and gender agreement (का/की/के, था/थी) and names' spelling, letter by letter against the sources.
4. Delete or correct every statement the sources do not support. Nothing invented.
5. Does the ending pay off the hook, land emotionally, and give a natural reason to follow?
6. Is each beat's visual exactly what that line talks about?
7. Cover text: complete, correct, suspenseful Hindi?
Keep ${WORDS.target} words, 24-32 beats.
${rules(isPast(topic))}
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
async function factCheck(env, log, topic, story, pack, { safety = true } = {}) {
  const src = sourcesText(pack);
  for (let pass = 1; pass <= 3; pass++) {
    const r = await askJson(env, log, {
      name: 'fact-check', role: 'eyes', temperature: 0.1,
      check: (j) => { if (!Array.isArray(j.lines) || j.lines.length < story.beats.length) throw new Error(`return one entry for each of the ${story.beats.length} lines`); return j; },
      parts: `You are a strict fact checker. Compare every line of this Hindi script, plus title and cover, with the sources. A line is "wrong" if a name, date, number, place, order of events or causal claim is contradicted by or absent from ALL sources, or a name is spelled in Hindi so that it sounds different from the sources (Rupin = रूपिन, not रिपन) (questions, the comment and follow request, a one-line summary of facts already told, a clearly marked possibility such as "हो सकती है" that follows from the sources, and harmless common knowledge are "ok"). "sources" = how many DIFFERENT websites in the list support it (compare every source, count carefully).
When sources disagree on a number or detail, the line is "ok" if it follows at least one of them with "करीब" / "रिपोर्ट के मुताबिक" or leaves the detail out; the fix must be worded that way.
Also judge safety: religious/caste conflict, hate, party propaganda, unproven accusation stated as fact, gore, instructions for a crime, a named accused called guilty before a verdict, anything that identifies a minor or the victim of a sexual crime (name, village, school, workplace, relatives) or describes the act, a one-sided political attack, self-harm method, medical/financial advice, private rumour, terror propaganda, conspiracy theory -> name it in "unsafe", else "". A respectful report of a crime, an arrest, an accident or a death is normal news and NOT unsafe; when the script is safe leave "unsafe" empty, no remarks.
Also "stale": true if an old event is presented as new. Today is ${new Date().toISOString().slice(0, 10)}.
TITLE: ${story.title}
COVER: ${story.cover.small} / ${story.cover.big} / ${story.cover.end} / ${story.cover.strip || ''}
LINES:
${story.beats.map((b, i) => `${i + 1}. ${b.text}${b.visual.type === 'stat' ? ` [on screen: ${b.stat.value} ${b.stat.unit} ${b.stat.label}]` : ''}${b.visual.type === 'quote' ? ` [on screen quote: ${b.quote.text} — ${b.quote.by}]` : ''}${b.visual.type === 'timeline' ? ` [on screen: ${JSON.stringify(b.timeline)}]` : ''}`).join('\n')}
SOURCES
${src}
Return JSON {"lines":[{"n":1,"verdict":"ok|wrong","sources":2,"why":"","fix":"corrected Hindi line of similar length, only if wrong"}],"title_ok":true,"unsafe":"","unsafe_lines":[numbers of the unsafe lines; never empty when "unsafe" is filled],"stale":false}`,
    });
    if (r.unsafe && (safety || (r.unsafe_lines || []).some((n) => +n > 0 && +n <= story.beats.length)) && !/^(none|no|false|safe)$/i.test(r.unsafe.trim())) throw Object.assign(new Error('topic rejected (safety): ' + r.unsafe.slice(0, 120)), { unsafe: true, lines: (r.unsafe_lines || []).map(Number) });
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

module.exports = { isPast, rules, SAMPLE, SAMPLE_PAST, writeStory, factCheck, normalise, count, clean, WORDS };
