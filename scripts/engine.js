// Story engine (2026-12-22): the steps script / images / render of reel.js, rebuilt.
//   script : topic (my Sheet first, else discovery + scoring) -> research -> story in beats -> editor -> fact-check
//   images : a verified picture, animated-film scene, map, number or text card for every single line
//   render : cover, motion design, word-timed subtitles, sound design, then the quality gate
'use strict';
const fs = require('fs');
const path = require('path');
const topics = require('./topics.js');
const { writeStory, factCheck, normalise } = require('./story.js');
const { pickVisuals } = require('./visuals.js');
const { askJson, WEAK } = require('./ai.js');
const studio = require('./studio.js');
const quality = require('./quality.js');
const learn = require('./learn.js');
const research = require('./research.js');

// c = helpers of reel.js: ENV, log, ROOT, DIR, run, ffprobe, runDir, sheetCall, logoFile, cloudflareImage, cfBudget, CF_MODELS, CF_SAFETY, recentTitles
const ART_MAX = 10; // animated scenes per reel: same density as in the 1-minute reels (6 of 15 pictures), now about 28 pictures
function artLeft(c) {
  if (!c.ENV.CLOUDFLARE_ACCOUNT_ID || !c.ENV.CLOUDFLARE_API_TOKEN) return 0;
  const { b } = c.cfBudget(); return b.exhausted ? 0 : Math.max(0, Math.min(ART_MAX, Math.floor((c.CF_SAFETY - b.used) / 240)));
}
// is today's free image allowance still open? (one small test picture; the allowance is shared by the whole Cloudflare account)
async function artCheck(c, dir) {
  if (!artLeft(c)) return 0;
  const ok = await illustrator(c, '')('an old Indian fort at sunrise, wide view', path.join(dir, 'art_test.png'), true);
  return ok ? artLeft(c) : 0;
}
const NOIR = 'frame from a high-end 3D animated crime thriller film, original character design, anonymous people from behind or in silhouette, no blood, no visible wounds, night, rain-wet street, strong rim light, police-light red and blue glow, volumetric fog, cinematic, tense, vertical 9:16 composition with the subject in the upper two thirds, no text, no letters, no numbers, no watermark, no logo';
const FILM = 'frame from a high-end 3D animated family feature film, original character design, expressive faces, softly rounded shapes, detailed cloth and hair, warm cinematic lighting, volumetric light, rich colours, shallow depth of field, vertical 9:16 composition with the subject in the upper two thirds, no text, no letters, no numbers, no watermark, no logo';
const PAINT = 'cinematic concept-art painting, historically accurate, dramatic light, film grain, vertical 9:16, no text, no letters, no numbers, no watermark';
function illustrator(c, hero, noir) {
  return async (prompt, file, film) => {
    const { b, save } = c.cfBudget(); if (b.exhausted) return false;
    const m = c.CF_MODELS[0]; if (b.used + m.neurons > c.CF_SAFETY) return false;
    const full = `${prompt}. ${hero && film ? 'Main character: ' + hero + '. ' : ''}${film ? (noir ? NOIR : FILM) : PAINT}`;
    for (let k = 0; k < 2; k++) {
      try { await c.cloudflareImage(m, full.slice(0, 1900), file); b.used += m.neurons; save(); return true; } catch (e) {
        c.log('illustration: ' + e.message.slice(0, 140));
        if (e.exhausted) { b.exhausted = true; save(); return false; }
      }
    }
    return false;
  };
}

// my own topic (Sheet, typed by hand, own voice) gets the same treatment: what is it really about, where to look it up
async function understand(c, topic) {
  return askJson(c.ENV, c.log, {
    name: 'topic plan', temperature: 0.5,
    check: (j) => { if (Array.isArray(j)) j = j[0]; if (!j || !j.entity || !j.search_queries?.length) throw new Error('entity and search_queries are required'); if (!topics.CATEGORIES[j.category]) j.category = 'viral'; return j; },
    parts: `Topic for a 2-minute Hindi documentary video, given by the channel owner: "${topic}". Today is ${new Date().toISOString().slice(0, 10)}.
Find the best true story in it. Return JSON {"entity":"main person/place/event in English as Wikipedia titles it","category":"${Object.keys(topics.CATEGORIES).join('|')}","angle":"the story in one English sentence incl. the turn","why_watch":"Hindi question that holds the viewer","evergreen":true,"search_queries":["2-3 English web queries"],"news_query":"short news query if it is a recent event, else empty"}`,
  }).then((j) => ({ ...j, topic }));
}

async function script(s, c, { manual, voice, sheetTopic, isBlocked }) {
  const dir = c.runDir(s.runId), logs = c.DIR.logs;
  let learnings = learn.saved(logs);
  if (!process.env.TOPIC_OVERRIDE) learnings = await learn.update(c.ENV, c.log, logs).catch((e) => { c.log('learning: ' + e.message); return learnings; });
  const art = await artCheck(c, dir);
  c.log(`animated scenes possible today: ${art}`);
  const forStock = process.env.STOCK_RUN === '1';
  if (forStock && art < 6) throw new Error('stock: today\'s free pictures are used up');
  // what is trending and working right now; a failed research never stops the reel
  const live = await research.run(c.ENV, c.log, logs).catch((e) => { c.log('research: ' + e.message); return null; });
  learnings += research.advice(live);
  let list = [], source = '';
  if (voice || manual) { list = [await understand(c, manual || voice.text.slice(0, 400))]; source = voice ? 'own-voice' : 'manual'; if (manual) list[0].topic = manual; } else {
    const mine = await sheetTopic();
    if (mine) { s.sheetRow = mine.row; list = [await understand(c, mine.topic)]; source = 'google-sheet'; } else { list = (await topics.discover(c.ENV, c.log, logs, learnings, live, process.env.TIMELESS === '1')).filter((t) => !isBlocked(t.topic, t.entity)); source = 'discovery'; }
  }
  const recent = c.recentTitles(); let why = '';
  for (const t of list.slice(0, 8)) {
    try {
      c.log(`topic (${source}${t.total ? ', score ' + t.total : ''}, ${t.category}): ${t.topic}`);
      const pack = await topics.research(t, c.log);
      if (pack.independent < 2) throw new Error('topic rejected: fewer than two independent sources');
      let story = await writeStory(c.ENV, c.log, t, pack, { recent, learnings, art, voiceText: voice ? voice.text : '' });
      if (forStock && WEAK.test(story._model || '')) throw new Error('stock: the strong writing models have reached today\'s free limits');
      if (!voice) story = await factCheck(c.ENV, c.log, t, story, pack);
      if (source === 'discovery') { // shown in my Sheet like every other topic
        const a = await c.sheetCall({ action: 'add', topics: t.topic }), n = a && a.ok && a.added ? await c.sheetCall({ action: 'next' }) : null;
        if (n && n.ok) { if (n.topic === t.topic) s.sheetRow = n.row; else await c.sheetCall({ action: 'requeue', row: n.row }); }
      }
      story.hook = story.hook_type;
      const caption = [String(story.caption || '').trim(), String(story.question || '').trim()].filter(Boolean).join('\n\n');
      Object.assign(s, { engine: 'story', topic: t.topic, topicSource: source, topicInfo: { ...t, sources: pack.sources.map((x) => x.url) }, story,
        gen: { title: story.title, seo_title: story.seo_title, script: story.script, caption, hashtags: (story.hashtags || []).map((h) => '#' + String(h).replace(/^#+/, '').replace(/\s+/g, '')).slice(0, 7), model: story._model, words: story.words } });
      await addSeo(s, c, live);
      fs.writeFileSync(path.join(dir, 'script.txt'), story.beats.map((b) => b.text).join('\n'), 'utf8');
      c.log(`script ok: ${story.words} words, ${story.beats.length} beats, hook "${story.beats[0].text}"`);
      return;
    } catch (e) {
      why = e.message; c.log('  ✗ ' + why.slice(0, 200));
      if (/^stock:/.test(why)) throw e;
      if (!/topic rejected|words|beat|phrase|sources|cover|title/i.test(why) || list.length === 1) throw e;
    }
  }
  throw new Error('no topic passed research and fact-check: ' + why);
}

// a story written and checked by hand for one slot (special/<name>.json, started with the topic "special:<name>")
async function specialScript(s, c, sp) {
  const live = research.saved(c.DIR.logs), story = normalise(JSON.parse(JSON.stringify(sp.story)));
  Object.assign(s, { engine: 'story', topic: sp.topicInfo.topic, topicSource: 'manual', topicInfo: sp.topicInfo, story,
    gen: { title: story.title, seo_title: story.seo_title, script: story.script, caption: [story.caption, story.question].join('\n\n'), hashtags: story.hashtags.map((h) => '#' + h), model: 'hand-written', words: story.words } });
  await addSeo(s, c, live);
  fs.writeFileSync(path.join(c.runDir(s.runId), 'script.txt'), story.beats.map((b) => b.text).join('\n'), 'utf8');
  c.log(`special script ok: ${story.words} words, ${story.beats.length} beats`);
}

// YouTube title, description, tags and hashtags from real searches; without them the reel keeps the writer's own texts
async function addSeo(s, c, live) {
  try {
    s.gen.yt = await research.seo(c.ENV, c.log, { topic: s.topic, entity: s.topicInfo.entity, title: s.gen.title, script: s.gen.script, caption: s.gen.caption, labels: s.story.beats.map((b) => b.visual?.label).filter(Boolean) }, live);
    s.gen.hashtags = s.gen.yt.hashtags.filter((h) => !/^#shorts$/i.test(h));
  } catch (e) { c.log('seo: ' + e.message.slice(0, 160)); }
}

// the 7:30 PM summary of the day (REEL_KIND=bulletin)
async function bulletinScript(s, c) {
  const { topic, pack, story } = await require('./bulletin.js').writeBulletin(c.ENV, c.log);
  Object.assign(s, { engine: 'story', kind: 'bulletin', topic: topic.topic, topicSource: 'bulletin', topicInfo: { ...topic, sources: pack.sources.map((x) => x.url) }, story,
    gen: { title: story.title, seo_title: story.seo_title, script: story.script, caption: [story.caption, story.question].filter(Boolean).join('\n\n'), hashtags: (story.hashtags || []).map((h) => '#' + String(h).replace(/^#+/, '').replace(/\s+/g, '')).slice(0, 7), model: story._model, words: story.words } });
  await addSeo(s, c, research.saved(c.DIR.logs));
  fs.writeFileSync(path.join(c.runDir(s.runId), 'script.txt'), story.beats.map((b) => b.text).join('\n'), 'utf8');
  c.log(`bulletin ok: ${story.words} words, ${story.beats.filter((b) => b.num).length} news`);
}

async function images(s, c) {
  const dir = c.runDir(s.runId); let recent = [];
  const f = path.join(c.DIR.logs, 'recent-photos.json'); try { recent = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* first run */ }
  if (s.kind === 'bulletin') recent = []; // the same ministers and buildings are in the news every day
  const r = await pickVisuals(c.ENV, c.log, s.topicInfo, s.story, dir, { recent, run: c.run, illustrate: illustrator(c, s.story.hero, s.topicInfo.category === 'viral' && s.story.mood !== 'emotional') });
  s.usedPhotos = r.usedIds; // remembered only when the reel is really finished
  const shots = s.story.beats.flatMap((b) => b.shots || []);
  if (!shots.some((x) => !x.video && !x.whole)) { // the cover needs one picture that may be cropped
    const t = s.story.beats.find((b) => !(b.shots || []).length && b.visual.illustration) || s.story.beats[0], art = path.join(dir, 'cover_art.png');
    if (await illustrator(c, s.story.hero, s.topicInfo.category === 'viral')(t.visual.illustration || s.topicInfo.angle, art, true)) s.coverArt = { file: 'cover_art.png', x: 0.5, y: 0.4, score: 80, quality: 7, illustration: true };
  }
  const covered = s.story.beats.filter((b) => (b.shots || []).length || b.visual.type === 'map').length;
  Object.assign(s, { imageSources: [...new Set(shots.map((x) => x.src))], imageCredits: r.credits.map((x) => x.text) });
  // photographers whose licence asks for a name are named in the caption
  const by = [...new Set(r.credits.map((x) => x.by).filter(Boolean))].slice(0, 6);
  if (by.length) s.gen.caption += `\n\nफोटो: ${by.join(', ')}, via Wikimedia Commons/Openverse`;
  c.log(`pictures: ${shots.length} verified, ${covered}/${s.story.beats.length} lines covered, average score ${Math.round(shots.reduce((a, x) => a + x.score, 0) / Math.max(1, shots.length))}`);
  // news: the opening and the goodbye are always cards, and a clean card is fine for some of the news
  const base = s.kind === 'bulletin' ? s.story.beats.filter((b) => b.num).length * 0.4 : s.story.beats.length * 0.5;
  if (covered < Math.ceil(base)) throw new Error(`topic rejected: verified pictures for only ${covered} of ${s.story.beats.length} lines`);
}

function encoder() { return process.platform === 'win32' ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19'] : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-g', '60', '-profile:v', 'high']; }
async function render(s, c) {
  const dir = c.runDir(s.runId), log = c.log;
  let previous = {}; const pf = path.join(c.DIR.logs, 'last-look.json'); try { previous = JSON.parse(fs.readFileSync(pf, 'utf8')); } catch { /* first */ }
  const seed = s.seed || (s.seed = parseInt(s.runId.replace(/\D/g, '').slice(-6), 10) || 7);
  const words = s.words && s.words.length ? s.words : [];
  const plan = studio.buildPlan(s.story, words, s.voiceDur, { category: s.topicInfo.category, seed, logo: c.logoFile(), dir, previous, coverArt: s.coverArt });
  studio.prepareClips(plan, c.run);
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan), 'utf8');
  const thumb = path.join(dir, 'thumb.png');
  await studio.coverImage(plan, thumb);
  // look at one frame of every line BEFORE the long render; a faulty picture is swapped for a designed card
  const mids = plan.beats.map((b, i) => Math.min(b.t1 - 0.15, Math.max(i ? 0 : studio.COVER_T + 0.3, b.t0 + (b.t1 - b.t0) * 0.62)));
  let v, gone = 0; const total = plan.beats.length;
  for (let look = 1; ; look++) {
    v = await quality.viewer(c.ENV, log, await studio.stills(plan, mids, 'q'), plan, s.story, thumb, c.run);
    // wrong pictures decide; remarks about our own fixed layouts (tested, always the same) are only written to the log
    const noted = v.frames.filter((f) => f.ok === false && plan.beats[f.n - 1]);
    const faulty = noted.filter((f) => f.picture_wrong !== false && plan.beats[f.n - 1].shots.length);
    noted.forEach((f) => log(`  viewer, look ${look}: line ${f.n}: ${f.fault}`.slice(0, 220)));
    if (v.cover_ok === false) log('  viewer: cover: ' + v.cover_fault);
    if (!faulty.length) break;
    const pics = faulty; gone += pics.length;
    if (faulty.length > total / 3 || gone > total / 2) throw new Error(`topic rejected by the final viewer: ${faulty[0].fault}`.slice(0, 200));
    if (look >= 4 || !pics.length) { if (faulty.length > 1) throw new Error('topic rejected by the final viewer: ' + faulty[0].fault.slice(0, 150)); break; }
    // the wrong picture goes out: the line's second verified picture takes over, otherwise a designed card
    for (const f of pics) { const b = plan.beats[f.n - 1]; b.shots = b.shots.length > 1 ? [{ ...b.shots[1], t0: b.shots[0].t0, k: 0 }] : []; if (!b.shots.length) b.type = 'text'; }
    plan.caps = plan.caps.filter((x) => !plan.beats.some((b) => b.type === 'text' && x.s >= b.t0 - 0.05 && x.s < b.t1 - 0.05));
  }
  const cov = studio.pickCover(plan, s.story, seed, s.coverArt);
  if (cov.file !== plan.cover.file || cov.frame?.file !== plan.cover.frame?.file) { plan.cover = { ...cov, col: plan.cover.col }; await studio.coverImage(plan, thumb); }
  if (v.cover_ok === false && /cut|unread|कट|illegible|meaning/i.test(v.cover_fault || '')) throw new Error('cover rejected: ' + v.cover_fault.slice(0, 150));
  const bad = quality.content(plan, s.story); if (bad.length) throw new Error('quality check failed: ' + bad.join('; '));
  await studio.renderFrames(plan, log);
  const music = fs.readdirSync(c.DIR.music).find((f) => f.startsWith(plan.musicName)); const tmp = path.join(dir, 'reel.tmp.mp4');
  const r = c.run('ffmpeg', studio.mixArgs(plan, { voice: path.join(dir, 'voice.wav'), music: music && path.join(c.DIR.music, music), sfxDir: path.join(c.ROOT, 'assets', 'sfx'), volume: Math.min(1, parseFloat(c.ENV.MUSIC_LEVEL || '0.5')), outFile: tmp, encoder: encoder() }), dir);
  if (r.code !== 0) throw new Error('FFmpeg render failed: ' + r.stderr.slice(-300));
  fs.rmSync(path.join(dir, 'frames'), { recursive: true, force: true });
  const q = quality.technical(tmp, plan, c.run, c.ffprobe);
  if (q.bad.length) throw new Error('quality check failed: ' + q.bad.join('; '));
  const final = path.join(c.DIR.output, `reel_${s.runId}.mp4`);
  fs.renameSync(tmp, final); fs.copyFileSync(thumb, final.replace(/\.mp4$/, '_thumb.png'));
  fs.writeFileSync(pf, JSON.stringify({ music: plan.musicName, seed, tpl: plan.tpl, cover: plan.coverNo }));
  const rf = path.join(c.DIR.logs, 'recent-photos.json'); let old = []; try { old = JSON.parse(fs.readFileSync(rf, 'utf8')); } catch { /* first */ }
  fs.writeFileSync(rf, JSON.stringify([...(s.usedPhotos || []), ...old].slice(0, 300)), 'utf8');
  Object.assign(s, { output: final, encoder: 'libx264', music: music || '', verified: true, renderDur: q.dur, viewerScore: v.score });
  s.gen.music = s.music;
  log(`reel verified: ${final} (${q.dur.toFixed(1)} s, ${q.lufs} LUFS, viewer score ${v.score}, music ${plan.musicName}, template ${plan.tpl})`);
}
// after posting: 30-day memory + data for the learning loop
function remember(s, c) {
  const t = new Date(Date.now() + 5.5 * 3600e3);
  topics.remember(c.DIR.logs, { at: new Date().toISOString(), runId: s.runId, topic: s.topic, entity: s.topicInfo?.entity || '', category: s.topicInfo?.category || '', score: s.topicInfo?.total || null, hook: s.story?.hook_type || '', mood: s.story?.mood || '', dur: s.renderDur, hour: t.getUTCHours() + ':00',
    title: s.gen.title, sources: s.topicInfo?.sources || [], pictures: (s.story?.beats || []).flatMap((b) => (b.shots || []).map((x) => ({ line: b.text.slice(0, 40), score: x.score, src: x.src, page: x.page || '' }))), links: { fb: s.postUrl || '', fbId: s.videoId || '', ig: s.igUrl || '', yt: s.ytUrl || '' } });
}
module.exports = { script, specialScript, bulletinScript, images, render, remember, understand };
