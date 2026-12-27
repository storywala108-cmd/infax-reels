// Visual matching: for every beat, candidates from Wikipedia, Wikimedia Commons, NASA, Openverse and Pixabay are shown
// to a vision model together with the exact line. Only a picture that scores 75+ for THAT line is used; otherwise an
// illustration marked as such, otherwise a designed text card. A wrong photo is never used to fill a gap.
'use strict';
const fs = require('fs');
const path = require('path');
const { askJson, sleep } = require('./ai.js');
const { UA, text, decode } = require('./topics.js');

const PASS = 75;
// licences that allow commercial, edited use without passing a licence on to the reel (no NC, ND or SA)
const FREE = /^(cc0|cc[- ]?zero|public domain|pd\b|pdm|cc[- ]by[- ]\d(\.\d)?( [a-z]{2,3})?$|cc[- ]by$|by$|godl|no restrictions|attribution$)/i;
const licenceOk = (l) => FREE.test(String(l || '').trim()) && !/\b(nc|nd|sa)\b/i.test(l);
// CC BY-SA (most Indian photos on Commons): only as an unchanged, uncropped, framed picture with the credit on screen
// (a collection, not an adaptation); never cropped, never on the cover
const SHARE = /^cc[- ]by[- ]sa/i;
const wholeOnly = (l) => SHARE.test(String(l || '').trim());
const strip = (h) => decode(String(h || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
// Wikimedia's limits are strict for tools without a login: API calls go one by one with a pause, a "slow down" answer
// stops the whole queue for the time it asks, and when the search engine is busy the story goes on without it
let turn = 0; // pictures: three at a time
const lanes = {}; let searchDown = 0;
const polite = (url, fn) => {
  const h = /(upload|thumb)\.wikimedia/.test(url) ? ['img' + (turn = (turn + 1) % 3), 100] : /wikimedia\.org|wikipedia\.org/.test(url) ? ['api', 900] : /openverse/.test(url) ? ['ov', 900] : null;
  if (!h) return fn();
  const L = lanes[h[0]] = lanes[h[0]] || { p: Promise.resolve(), until: 0 };
  const p = L.p.then(async () => { const w = L.until - Date.now(); if (w > 0) await sleep(w); return fn((s) => { L.until = Date.now() + Math.min(40, s) * 1000; }); });
  L.p = p.catch(() => 0).then(() => sleep(h[1])); return p;
};
const cache = new Map();
function getJson(url, headers = UA) {
  if (!cache.has(url)) { const p = fetchJson(url, headers); cache.set(url, p); p.catch(() => cache.delete(url)); }
  return cache.get(url);
}
async function fetchJson(url, headers) {
  for (let k = 0; ; k++) {
    let status = 0;
    try {
      return await polite(url, async (slow) => {
        const r = await fetch(url, { headers, signal: AbortSignal.timeout(25000) }); status = r.status;
        if (r.status === 429 && /openverse/.test(url)) { ovLeft = 0; throw new Error('daily searches used up'); }
        if (r.status === 429 && slow) slow((parseInt(r.headers.get('retry-after') || '0', 10) || 10) + 1);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json(); if (j.error) { if (/too-busy/.test(j.error.code || '')) { if (k >= 2) searchDown = Date.now(); else if (slow) slow(6 * (k + 1)); throw Object.assign(new Error(j.error.code), { busy: true }); } throw new Error(j.error.code || 'API error'); }
        return j;
      });
    } catch (e) {
      if (/used up/.test(e.message) || !(e.busy || status === 429 || status >= 500 || e.name === 'TimeoutError') || k >= 2) throw e;
      if (status !== 429 && !e.busy) await sleep(2500 * (k + 1));
    }
  }
}

// resized copies come from the fast picture cache; full originals are limited to a few an hour
const bigThumb = (i) => { const u = String(i.thumburl || i.url).split('?')[0], w = [1920, 1280].find((x) => i.width > x); return w ? u.replace(/\/\d+px-/, `/${w}px-`) : u; };
function fromCommons(pages) {
  return Object.values(pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0)).map((p) => {
    const i = p.imageinfo?.[0], m = i?.extmetadata || {};
    if (!i || !/jpe?g|png|webp|tiff/i.test(i.mime || '')) return null;
    const licence = strip(m.LicenseShortName?.value);
    if (!(licenceOk(licence) || wholeOnly(licence)) || Math.min(i.width, i.height) < 480 || /\b(map|logo|flag|coat of arms|seal|diagram|chart|locator|icon|signature|stamp)\b/i.test(p.title)) return null;
    return { id: 'c' + p.pageid, src: 'Wikimedia Commons', w: i.width, h: i.height, url: bigThumb(i), page: i.descriptionurl, licence,
      by: strip(m.Artist?.value).slice(0, 60) || 'Wikimedia', info: `${p.title.replace(/^File:|\.\w+$/g, '')}. ${strip(m.ImageDescription?.value).slice(0, 220)} Date: ${strip(m.DateTimeOriginal?.value).slice(0, 40)}` };
  }).filter(Boolean);
}
const COMMONS = 'https://commons.wikimedia.org/w/api.php?format=json&action=query&prop=imageinfo&iiprop=url|extmetadata|size|mime&iiurlwidth=960&';
const commonsSearch = async (q) => Date.now() - searchDown < 90000 ? [] : fromCommons((await getJson(COMMONS + `generator=search&gsrnamespace=6&gsrlimit=14&gsrsearch=${encodeURIComponent('filetype:bitmap ' + q)}`)).query?.pages);
// all pictures filed under the subject on Commons (needs no search engine)
const inCategory = async (title) => fromCommons((await getJson(COMMONS + `generator=categorymembers&gcmtype=file&gcmlimit=50&gcmtitle=${encodeURIComponent('Category:' + title)}`)).query?.pages);
async function categoryImages(title) {
  const own = await inCategory(title); if (own.length >= 12) return own;
  // small category: also look one level down ("Dhanushkodi" -> "Church ruins in Dhanushkodi")
  const j = await getJson(`https://commons.wikimedia.org/w/api.php?format=json&action=query&list=categorymembers&cmtype=subcat&cmlimit=12&cmtitle=${encodeURIComponent('Category:' + title)}`);
  const subs = (j.query?.categorymembers || []).map((c) => c.title.replace(/^Category:/, '')).filter((t) => !/map|logo|flag|people of|films|text/i.test(t)).slice(0, 4), lists = [];
  for (const t of subs) lists.push(await inCategory(t).catch(() => []));
  for (let k = 0; k < 12 && own.length < 40; k++) for (const l of lists) if (l[k]) own.push(l[k]);
  return own;
}
async function wikiImages(title) {
  const j = await getJson(`https://en.wikipedia.org/w/api.php?format=json&action=query&redirects=1&prop=images|pageimages&piprop=name&imlimit=40&titles=${encodeURIComponent(title)}`);
  const p = Object.values(j.query?.pages || {})[0]; if (!p) return [];
  const names = [...new Set([p.pageimage && 'File:' + p.pageimage, ...(p.images || []).map((i) => i.title)].filter((n) => n && /\.(jpe?g|png|tiff?|webp)$/i.test(n)))].slice(0, 20);
  if (!names.length) return [];
  const got = fromCommons((await getJson(COMMONS + `titles=${encodeURIComponent(names.join('|'))}`)).query?.pages);
  const lead = String(p.pageimage || '').replace(/_/g, ' ').replace(/\.\w+$/, '');
  return got.sort((a, b) => (b.info.startsWith(lead) ? 1 : 0) - (a.info.startsWith(lead) ? 1 : 0));
}
async function nasa(q) {
  const j = await getJson(`https://images-api.nasa.gov/search?media_type=image&q=${encodeURIComponent(q)}`);
  return (j.collection?.items || []).slice(0, 6).map((x) => { const d = x.data?.[0] || {}; const link = x.links?.[0]?.href; return link && { id: 'n' + d.nasa_id, src: 'NASA', w: 1280, h: 960, thumb: link, url: link.replace(/~(thumb|small|medium)\.jpg/, '~large.jpg'), alt: link, page: `https://images.nasa.gov/details/${encodeURIComponent(d.nasa_id)}`, licence: 'NASA (public domain)', by: 'NASA', info: `${d.title}. ${String(d.description || '').slice(0, 220)} ${d.date_created || ''}` }; }).filter(Boolean);
}
async function openverse(q) {
  const j = await getJson(`https://api.openverse.org/v1/images/?license=cc0,pdm,by,by-sa&page_size=16&q=${encodeURIComponent(q)}`);
  return (j.results || []).filter((r) => Math.min(r.width || 0, r.height || 0) >= 480).map((r) => ({ id: 'o' + r.id, src: 'Openverse/' + r.source, w: r.width, h: r.height, url: r.url, thumb: r.thumbnail, page: r.foreign_landing_url, licence: /^by/.test(r.license) ? `CC ${r.license.toUpperCase()} ${r.license_version || ''}`.trim() : r.license === 'cc0' ? 'CC0' : 'Public domain', by: String(r.creator || r.source).slice(0, 60), info: `${r.title}. tags: ${(r.tags || []).map((t) => t.name).slice(0, 12).join(', ')}` }));
}
async function pixabay(env, q, video) {
  if (!env.PIXABAY_API_KEY) return [];
  const j = await getJson(`https://pixabay.com/api/${video ? 'videos/' : ''}?key=${env.PIXABAY_API_KEY}&safesearch=true&per_page=12&q=${encodeURIComponent(q)}${video ? '' : '&image_type=photo'}`);
  return (j.hits || []).slice(0, 8).map((p) => video
    ? { id: 'v' + p.id, src: 'Pixabay video', video: true, dur: p.duration, w: p.videos.medium.width, h: p.videos.medium.height, url: (p.videos.large.width >= 1080 && p.videos.large.size < 60e6 ? p.videos.large : p.videos.medium).url, thumb: p.videos.small.thumbnail || p.videos.medium.thumbnail, page: p.pageURL, licence: 'Pixabay Content License', by: p.user, info: 'stock video, tags: ' + p.tags, ai: /ai generated/i.test(p.tags) }
    : { id: 'p' + p.id, src: 'Pixabay', w: p.imageWidth, h: p.imageHeight, url: p.largeImageURL, thumb: p.webformatURL, page: p.pageURL, licence: 'Pixabay Content License', by: p.user, info: 'stock photo, tags: ' + p.tags, ai: /ai generated/i.test(p.tags) });
}

let ovLeft = 4;
async function candidates(env, log, beat, topic, used) {
  const v = beat.visual, qs = [...new Set([...(v.queries || []), v.subject].filter(Boolean))].slice(0, 3);
  const jobs = [];
  const add = (p, name) => jobs.push(p.catch((e) => { log(`  ${name}: ${e.message}`.slice(0, 120)); return []; }));
  if (v.type === 'broll' || v.generic) { for (const q of qs.slice(0, 2)) { add(pixabay(env, q, true), 'pixabay video'); add(pixabay(env, q, false), 'pixabay'); } } else {
    if (v.wiki) add(wikiImages(v.wiki), 'wikipedia');
    if (v.wiki) add(categoryImages(v.wiki), 'commons category');
    add(commonsSearch(qs[0]), 'commons');
    if (/space|moon|mars|satellite|planet|nasa|isro|chandrayaan|orbit|astronaut|galax|asteroid|earth from/i.test(`${v.subject} ${qs.join(' ')}`)) add(nasa(qs[0]), 'nasa');
    // Openverse gives 10 free searches a day without an account: kept for beats without an article of their own
    if (!v.wiki && ovLeft > 0) { ovLeft--; add(openverse(qs[0]), 'openverse'); }
    // the pictures of the story's main subject are candidates for every line
    if (topic.entity && topic.entity !== v.wiki) { add(wikiImages(topic.entity), 'wikipedia'); add(categoryImages(topic.entity), 'commons category'); }
  }
  const lists = await Promise.all(jobs), out = [], seen = new Set();
  // round-robin over the sources so one of them cannot fill all the places
  for (let k = 0; k < 14 && out.length < 9; k++) for (const l of lists) { const c = l[k]; if (c && !c.ai && !seen.has(c.id) && !used.has(c.id) && out.length < 9) { seen.add(c.id); out.push(c); } }
  return out;
}
const smallUrl = (c) => c.thumb || (/(upload|thumb)\.wikimedia\.org/.test(c.url) ? c.url.replace(/\/\d+px-/, '/500px-') : c.url);
async function bytes(url, ms = 45000) {
  for (let k = 0; ; k++) {
    const [r, buf] = await polite(url, async (slow) => { const x = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) }); const ra = parseInt(x.headers.get('retry-after') || '8', 10); if (x.status === 429 && ra > 60) throw new Error('picture server limit'); if (x.status === 429 && slow) slow(ra + 1); return [x, x.ok ? Buffer.from(await x.arrayBuffer()) : null]; });
    if (r.ok) return { buf, type: (r.headers.get('content-type') || 'image/jpeg').split(';')[0] };
    if (r.status !== 429 || k >= 3) throw new Error('HTTP ' + r.status);
    await sleep(Math.min(20000, (parseInt(r.headers.get('retry-after') || '0', 10) || 4 * (k + 1)) * 1000));
  }
}

// the picture checker: same person? same event? right country, right period? then where to point the camera
// 0-1; models sometimes answer in percent or thousandths, and a face is never at the bottom edge
const part = (v, d) => { v = +v || d; if (v > 1) v /= v > 100 ? 1000 : 100; return Math.min(1, Math.max(0, v)); };
const small = new Map(); // previews are fetched once, also when several lines share a candidate
async function judge(env, log, beat, topic, list, pass = beat.visual.generic || beat.visual.type === 'broll' ? 80 : PASS) {
  const shown = [], parts = [];
  await Promise.all(list.map(async (c) => { try { const u = smallUrl(c); if (!small.has(u)) small.set(u, bytes(u, 20000)); const b = await small.get(u); if (/^image\//.test(b.type) && b.buf.length > 3000 && b.buf.length < 4e6) c._b = b; } catch { /* unreachable picture: not a candidate */ } }));
  for (const c of list) if (c._b) { shown.push(c); parts.push({ text: `PICTURE ${shown.length} — archive caption: ${c.info.slice(0, 330)}` }, { inlineData: { mimeType: c._b.type, data: c._b.buf.toString('base64') } }); delete c._b; }
  if (!shown.length) return [];
  const v = beat.visual;
  const r = await askJson(env, log, {
    name: 'picture check', role: 'eyes', temperature: 0.1, rounds: 2,
    check: (j) => { if (Array.isArray(j)) j = { pictures: j }; if (!Array.isArray(j.pictures) || !j.pictures.length) throw new Error('pictures list missing'); return j; },
    parts: [{ text: `You are the picture editor of a serious Hindi documentary channel. Story: "${topic.topic}" (${topic.angle || topic.entity || ''}).
Voice line: "${beat.text}"
Wanted on screen: ${v.subject}. ${v.must_show || ''} Place: ${v.place || 'any'}. Period: ${v.era || 'any'}.${v.generic || v.type === 'broll' ? ' This is generic mood footage; it must fit the line, and people/places must look Indian unless the story is abroad (Western soldiers, foreign streets, modern factories etc. score below 50).' : ' It must be THE named subject, not something similar.'}
For each picture judge with the caption AND what you see:
score 0-100 = how right it is for THIS line. 90+ exactly the named subject/event; 75-89 clearly the right subject, place and period; below 60 if it is another person/king/country/mission/event, wrong period or clothes, a modern photo standing in for an old event without being the actual place, a re-enactment, a tourist selfie, a sign, a graph, or only vaguely related. If the caption does not confirm the identity of a named person or event, the score is at most 60.
quality 0-10 = sharp, attractive, dramatic full-screen in a vertical video. text = true if there is big text, a watermark, a collage or borders. x,y 0-1 = centre of the main subject (the face for people). face = true if a face is the subject. what = 3-6 words.
Return JSON {"pictures":[{"n":1,"score":0,"quality":0,"text":false,"face":false,"x":0.5,"y":0.4,"what":""}]}` }, ...parts],
  });
  return r.pictures.map((p) => ({ ...shown[p.n - 1], score: +p.score || 0, quality: +p.quality || 0, hasText: !!p.text, face: !!p.face, x: part(p.x, 0.5), y: p.face && part(p.y, 0.3) > 0.7 ? 0.3 : part(p.y, 0.4), what: String(p.what || '') }))
    .filter((c) => c.url && c.score >= pass && c.quality >= 4 && !c.hasText).sort((a, b) => (b.score + b.quality * 3) - (a.score + a.quality * 3));
}

async function pickVisuals(env, log, topic, story, dir, { recent = [], illustrate, run }) {
  const used = new Set(recent), credits = [];
  const save = async (c, name) => {
    const ext = c.video ? 'mp4' : 'img';
    let b; try { b = await bytes(c.url, 90000); } catch (e) { if (!c.alt) throw e; b = await bytes(c.alt, 60000); }
    const raw = path.join(dir, `${name}_raw.${ext}`); fs.writeFileSync(raw, b.buf);
    if (c.video) return raw;
    // one safe format for the renderer; long side at most 2600 px
    const jpg = path.join(dir, `${name}.jpg`);
    const r = run('ffmpeg', ['-y', '-v', 'error', '-i', raw, '-vf', "scale='if(gt(iw,ih),min(2600,iw),-2)':'if(gt(iw,ih),-2,min(2600,ih))':flags=lanczos,format=yuvj420p", '-frames:v', '1', '-q:v', '2', jpg], dir);
    if (r.code !== 0 || !fs.existsSync(jpg)) throw new Error('picture does not decode');
    // a transparent logo turns black on black, and a nearly black photo shows an empty screen: neither is used
    const avg = (src, vf) => parseFloat((run('ffmpeg', ['-hide_banner', '-i', src, '-vf', `${vf}scale=160:-2,signalstats,metadata=print:key=lavfi.signalstats.YAVG`, '-frames:v', '1', '-f', 'null', '-'], dir).stderr.match(/YAVG=([\d.]+)/) || [])[1]);
    const solid = avg(raw, 'format=rgba,alphaextract,');
    if (solid < 225) throw new Error('transparent picture (logo or cut-out)');
    if (avg(jpg, '') < 18) throw new Error('picture is almost black');
    return jpg;
  };
  const take = async (c, name) => {
    const file = await save(c, name); used.add(c.id);
    credits.push({ id: c.id, text: `${c.what || c.info.slice(0, 60)} — ${c.by}, ${c.src}, ${c.licence} — ${c.page}`, by: /CC BY|GODL|attribution/i.test(c.licence) ? `${c.by} (${c.licence})` : '' });
    return { file: path.basename(file), video: !!c.video, x: c.x, y: c.y, face: c.face, score: c.score, quality: c.quality, src: c.src, by: c.by, whole: wholeOnly(c.licence), licence: c.licence, page: c.page, what: c.what };
  };
  // candidate search + check: four beats at a time (kind to the free APIs), downloads one after the other
  const todo = story.beats.map((b, i) => ({ b, i })).filter(({ b }) => ['photo', 'broll', 'quote'].includes(b.visual.type) || (b.visual.type === 'text' && b.visual.subject));
  const ranked = {};
  let next = 0;
  await Promise.all([0, 1, 2, 3].map(async () => {
    while (next < todo.length) {
      const { b, i } = todo[next++];
      try { ranked[i] = await judge(env, log, b, topic, await candidates(env, log, b, topic, used)); } catch (e) {
        if (/out of quota/.test(e.message)) throw e;
        log(`  beat ${i + 1}: ${e.message}`.slice(0, 150)); ranked[i] = [];
      }
    }
  }));
  // animated-film scenes: made for the exact line, checked by the vision model, tried twice, then replaced by a real photo or a card
  for (const [i, b] of story.beats.entries()) {
    if (b.visual.type !== 'scene') continue;
    b.shots = [];
    for (let k = 0; k < 2 && !b.shots.length; k++) {
      const f = path.join(dir, `b${i}_s${k}.png`);
      if (!illustrate || !await illustrate(b.visual.illustration, f, true)) break;
      const ok = await judgeFile(env, log, b, f).catch((e) => { log(`  scene ${i + 1} check: ${e.message}`.slice(0, 120)); return null; });
      if (ok && ok.score >= PASS) b.shots.push({ file: path.basename(f), x: ok.x, y: ok.y, score: ok.score, quality: ok.quality, src: 'AI scene', illustration: true, what: 'animated scene' });
      else log(`  scene ${i + 1}: score ${ok ? ok.score : '-'}, made again`);
    }
    log(`  beat ${i + 1} (scene) ${b.shots.length ? b.shots[0].score + ' animated scene' : 'not available, using a photo or card'}`);
    if (!b.shots.length) { b.visual.type = 'photo'; try { ranked[i] = b.visual.queries.length || b.visual.wiki ? await judge(env, log, b, topic, await candidates(env, log, b, topic, used)) : []; } catch { ranked[i] = []; } todo.push({ b, i }); }
  }
  for (const { b, i } of todo) {
    b.shots = [];
    const list = (ranked[i] || []).filter((c) => !used.has(c.id));
    for (const c of list.slice(0, 4)) {
      if (b.shots.length >= (b.visual.type === 'photo' && b.text.length > 45 ? 2 : 1)) break;
      if (used.has(c.id)) continue;
      try { b.shots.push(await take(c, `b${i}_${b.shots.length}`)); } catch (e) { log(`  beat ${i + 1} download: ${e.message}`.slice(0, 120)); }
    }
    if (!b.shots.length && b.visual.type !== 'quote' && b.visual.illustration && illustrate) {
      const f = path.join(dir, `b${i}_0.png`);
      if (await illustrate(b.visual.illustration, f, false)) {
        // an illustration is checked too: right period, no nonsense, no readable text
        const ok = await judgeFile(env, log, b, f).catch(() => null);
        if (ok && ok.score >= PASS) b.shots.push({ file: path.basename(f), x: ok.x, y: ok.y, score: ok.score, quality: ok.quality, src: 'AI illustration', illustration: true, what: 'illustration' });
      }
    }
    // no verified picture of the real thing: a stock clip that shows exactly the same action, openly marked "सांकेतिक"
    if (!b.shots.length && ['photo', 'broll'].includes(b.visual.type)) {
      let q = b.visual.stock || (b.visual.queries || []).slice(-1)[0];
      if (q) try {
        const like = { text: b.text, visual: { type: 'broll', generic: true, subject: q, must_show: 'The action, object or place type the line talks about; a viewer must feel "yes, that is what the voice says". No recognisable face standing in for a named person.', era: b.visual.era, place: b.visual.place } };
        // the last words of a long search are dropped until the stock library has something
        while (q.split(' ').length > 2 && (await pixabay(env, q, false)).length < 4) q = q.split(' ').slice(0, -1).join(' ');
        const l = (await Promise.all([pixabay(env, q, true), pixabay(env, q, false)])).flatMap((x) => x.slice(0, 5)).filter((c) => !c.ai && !used.has(c.id));
        const ok = await judge(env, log, like, topic, l);
        if (ok[0]) b.shots.push({ ...await take(ok[0], `b${i}_0`), symbolic: true });
      } catch (e) { log(`  beat ${i + 1} symbolic: ${e.message}`.slice(0, 140)); }
    }
    if (!b.shots.length && ['photo', 'broll'].includes(b.visual.type)) { b.visual.wanted = b.visual.type; b.visual.type = 'text'; }
    log(`  beat ${i + 1} (${b.visual.type}) ${b.shots.length ? b.shots.map((s) => `${s.score} ${s.src}: ${s.what}`).join(' + ') : 'designed text card (no verified picture)'} | ${b.visual.subject || ''}`.slice(0, 220));
  }
  // mood pictures behind numbers, text and framed photos (stock, may be cropped); also the cover when no real photo may be cropped
  const back = [];
  await Promise.all((story.backdrops || []).filter(Boolean).slice(0, 3).map(async (q, i) => {
    try {
      // the last words of a long search are dropped until the stock library has something
      let q2 = q; while (q2.split(' ').length > 1 && (await pixabay(env, q2, false)).length < 4) q2 = q2.split(' ').slice(0, -1).join(' ');
      const l = (await pixabay(env, q2, false)).filter((c) => !c.ai && !used.has(c.id) && Math.min(c.w, c.h) > 900).slice(0, 7);
      const ok = await judge(env, log, { text: `${topic.topic}: mood background`, visual: { type: 'broll', generic: true, subject: q, must_show: 'A dark, dramatic picture without a recognisable face, right for the world, country and period of this story.', place: 'fits India unless the story is abroad' } }, topic, l, 45);
      if (ok[0]) back.push(await take(ok[0], `back${i}`));
    } catch (e) { log(`  backdrop "${q}": ${e.message}`.slice(0, 140)); }
  }));
  story.back = back; log(`  ${back.length} mood backgrounds: ${back.map((b) => b.score + ' ' + b.what).join(', ')}`);
  return { credits, usedIds: credits.map((c) => c.id) };
}
async function judgeFile(env, log, beat, file) {
  const r = await askJson(env, log, { name: 'illustration check', role: 'eyes', temperature: 0.1, rounds: 1, parts: [{ text: `Voice line: "${beat.text}". Wanted: ${beat.visual.illustration}. Is this illustration right for the line: correct period, clothes, place, no deformed people, no readable text, no recognisable real person? Return JSON {"score":0-100,"quality":0-10,"x":0-1,"y":0-1}` }, { inlineData: { mimeType: 'image/png', data: fs.readFileSync(file).toString('base64') } }] });
  return { score: +r.score || 0, quality: +r.quality || 5, x: +r.x || 0.5, y: +r.y || 0.45 };
}
module.exports = { openverse, categoryImages, candidates, judge, pickVisuals, licenceOk, PASS, commonsSearch, wikiImages };
