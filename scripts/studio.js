// Renderer: turns the story plan into frames with headless Chrome (studio/stage.html) and mixes the sound with FFmpeg.
// No npm packages: Chrome is driven over its own DevTools socket. Works on the laptop and on GitHub's runners.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const FPS = 30, COVER_T = 1.3;
const PALETTES = {
  bulletin: [{ a: '#ffd21a', g1: '#4a0a10', g2: '#0a0306', grade: '#3a1420' }, { a: '#ffd21a', g1: '#0d2450', g2: '#04070f', grade: '#16305e' }],
  news: [{ a: '#ff3b30', g1: '#3a0d10', g2: '#08080c', grade: '#20304a' }, { a: '#ffcf1a', g1: '#10233f', g2: '#05070d', grade: '#1c2f52' }],
  history: [{ a: '#f5b83d', g1: '#43280c', g2: '#0c0805', grade: '#7a4a18' }, { a: '#ff8a1f', g1: '#3b1509', g2: '#0a0504', grade: '#6b2f12' }],
  facts: [{ a: '#3ddcff', g1: '#0b2c48', g2: '#04070f', grade: '#123a5e' }, { a: '#7dff8a', g1: '#0b3324', g2: '#040a08', grade: '#134b38' }],
  viral: [{ a: '#ffe11a', g1: '#2c1144', g2: '#08040f', grade: '#3c1f63' }, { a: '#ff5f8f', g1: '#3b0f2a', g2: '#0b040a', grade: '#4c1a3c' }],
};
const MAPS = { sea1: '#16202c', sea2: '#070b11', land0: '#263140', land1: '#46526a' };
// four looks, one after the other, so no two reels in a row share a template (owner's rule, 2026-12-22); styles are in stage.html
const TEMPLATES = ['cinema', 'news', 'paper', 'glow'];
const nextTemplate = (last) => TEMPLATES[(TEMPLATES.indexOf(last) + 1) % TEMPLATES.length];
const LOOK = { // colours a template needs whatever the subject is
  paper: { a: '#c4281c', g1: '#f4ecd9', g2: '#dccdab', grade: '#8a6a34', sea1: '#cfc4a6', sea2: '#b9ab88', land0: '#e6dcc2', land1: '#fbf5e4' },
  glow: { g3: '#5b2bd8', g4: '#0a86b8', grade: '#2b1f6e', sea1: '#141030', sea2: '#07060f', land0: '#2a2456', land1: '#4b3f96' },
};
// the owner's chosen war-suspense track (2026-12-27); add more names here for a rotation; value = second where the track is in full swing
const MUSIC = { 'Shadows of Conflict': 58 };
// thumbnail colours, one set after the other so two thumbnails in a row never look alike (owner's rule, 2026-12-27)
// b = brush stroke, k = keyword, d = its 3D edge, t = other lines + strip, h = highlighted word on the strip
const COVERS = [
  { b: ['#ff3b2f', '#b30012'], k: ['#fffbe0', '#ffe11a', '#ffb300'], d: '#6d000b', t: '#0b1326', h: '#ffd21f' },
  { b: ['#1f7bff', '#0a2f9e'], k: ['#ffffff', '#ffffff', '#cfe4ff'], d: '#04174f', t: '#7a0714', h: '#ffd21f' },
  { b: ['#ffe329', '#ffae00'], k: ['#ff4a3a', '#e30a17', '#a80010'], d: '#ffffff', t: '#0b1326', h: '#ff9d2e' },
  { b: ['#12a150', '#04582b'], k: ['#fdffd6', '#e4ff2e', '#a6e800'], d: '#02321a', t: '#04301b', h: '#e4ff2e' },
  { b: ['#8a2be8', '#43108f'], k: ['#fff0dc', '#ffb52e', '#ff7a00'], d: '#24074f', t: '#24074f', h: '#ffb52e' },
  { b: ['#ff8a1c', '#d94800'], k: ['#ffffff', '#ffffff', '#ffe9cf'], d: '#5c1c00', t: '#0a2a5e', h: '#ffb04a' },
];
const norm = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

// words of the script get their real spoken times; the voice service may split or join a word, so match by letters
function alignWords(scriptWords, timed, dur) {
  if (timed.length === scriptWords.length) return scriptWords.map((w, i) => ({ w, s: timed[i].s, e: timed[i].e }));
  const len = (w) => Math.max(1, norm(w).length), tot = scriptWords.reduce((a, w) => a + len(w), 0), tt = timed.reduce((a, w) => a + len(w.w), 0) || 1;
  const at = (frac) => { let c = 0; for (const w of timed) { const l = len(w.w) / tt; if (c + l >= frac - 1e-9) return w.s + (w.e - w.s) * Math.min(1, Math.max(0, (frac - c) / l)); c += l; } return timed.length ? timed[timed.length - 1].e : frac * dur; };
  let c = 0;
  return scriptWords.map((w) => { const s = at(c / tot + 1e-6); c += len(w); return { w, s, e: at(c / tot) }; });
}

function buildPlan(story, timed, dur, { category, seed, logo, dir, previous = {}, coverArt = null }) {
  const all = story.beats.flatMap((b) => b.text.split(/\s+/).filter(Boolean));
  const words = alignWords(all, timed, dur);
  let k = 0;
  const pals = PALETTES[category] || PALETTES.news, tpl = nextTemplate(previous.tpl), pal = { ...pals[seed % pals.length], ...MAPS, ...LOOK[tpl] };
  const rnd = (n) => { const x = Math.sin((seed + n) * 91.7) * 43758.5; return x - Math.floor(x); };
  const TR = ['whip', 'zoom', 'cut', 'flash', 'zoom', 'cut', 'rise'];
  const beats = story.beats.map((b, i) => {
    const n = b.text.split(/\s+/).filter(Boolean).length, ws = words.slice(k, k + n).map((w) => ({ ...w })); k += n;
    const keys = (b.key || []).flatMap((x) => x.split(/\s+/)).map(norm).filter((x) => x.length > 1);
    ws.forEach((w) => { w.k = keys.includes(norm(w.w)); });
    return { num: b.num, of: b.of, type: ['broll', 'scene'].includes(b.visual.type) ? 'photo' : b.visual.type, fxKind: b.visual.fx || '', text: b.text, words: ws, label: b.visual.label, sub: /\d/.test(b.visual.sub || '') ? '' : b.visual.sub, stat: b.stat, map: b.map, timeline: b.timeline, quote: b.quote,
      shots: (b.shots || []).map((s) => ({ ...s })), tr: i ? TR[Math.floor(rnd(i) * TR.length)] : 'cut', dir: rnd(i + 50) > 0.5 ? 1 : -1 };
  });
  beats.forEach((b, i) => { b.t0 = i ? Math.max(0, b.words[0].s - 0.1) : 0; });
  beats.forEach((b, i) => { b.t1 = beats[i + 1] ? beats[i + 1].t0 : dur; });
  let lastShot = null;
  beats.forEach((b, i) => {
    // big words never lie on a framed picture: the line then shows the picture with normal subtitles; the goodbye keeps its words (2026-12-28)
    if (b.type === 'text' && b.shots.some((s) => s.whole || tpl === 'paper')) { if (i < beats.length - 1) b.type = 'photo'; else b.shots = []; }
    if (b.shots.length && b.shots.every((s) => s.symbolic)) b.label = b.sub = ''; // a stock picture never carries a person's or place's name
    if (b.type === 'text') { b.tr = i ? 'flash' : 'cut'; }
    if (b.type === 'stat') { const d = b.words.find((w) => /\d/.test(w.w)); b.statAt = d ? Math.max(b.t0 + 0.1, Math.min(d.s - 0.1, b.t1 - 1.2)) : b.t0 + 0.3; }
    // a picture stays 3.5 s at most when a second verified one exists; the first beat starts after the cover
    const from = i ? b.t0 : COVER_T, step = (b.t1 - from) / Math.max(1, b.shots.length);
    if (b.shots.length > 1 && step < 1.3) b.shots.length = 1;
    b.shots.forEach((s, j) => { const d = (b.t1 - from) / b.shots.length; s.t0 = from + j * d; s.t1 = from + (j + 1) * d; if (!i && !j) s.t0 = 0; s.k = j; s.r = rnd(i * 7 + j + 3); s.m = s.face ? (j + i) % 2 : Math.floor(rnd(i * 5 + j + 21) * 4); s.credit = s.licence && /CC BY|GODL|attribution/i.test(s.licence) ? `${s.by} · ${s.licence}` : ''; });
    if (story.back?.length) lastShot = story.back[i % story.back.length];
    b.under = lastShot; const still = b.shots.filter((s) => !s.video && !s.whole).pop(); if (still) lastShot = still;
  });
  const firstStill = beats.flatMap((b) => b.shots).find((s) => !s.video && !s.whole);
  beats.forEach((b) => { if (!b.under) b.under = firstStill || null; });
  // subtitles: 2-4 words, broken at punctuation and beats; hidden where the words themselves are the picture
  const caps = [];
  beats.forEach((b) => {
    if (b.type === 'text') return;
    let cur = [];
    const flush = () => { if (cur.length) caps.push({ w: cur, s: cur[0].s, e: 0 }); cur = []; };
    b.words.forEach((w, i) => { cur.push(w); const chars = cur.map((x) => x.w).join(' ').length; const left = b.words.length - i - 1; if ((cur.length >= 4 || chars >= 17 || /[।?!,;:—]$/.test(w.w)) && left !== 1) flush(); });
    flush(); caps[caps.length - 1].limit = b.t1;
  });
  caps.forEach((c, i) => { const n = caps[i + 1]; c.e = Math.min(c.w[c.w.length - 1].e + 0.35, n ? n.s : dur, c.limit || 1e9); if (c.s < COVER_T) c.s = Math.min(COVER_T, c.e); });
  const coverNo = ((previous.cover ?? -1) + 1) % COVERS.length, cover = { ...pickCover({ beats }, story, seed, coverArt), col: COVERS[coverNo] };
  const endT = Math.max(dur - 2.5, beats[beats.length - 1].t0 + 0.4);
  const music = Object.keys(MUSIC).filter((m, i, all) => all.length === 1 || m !== previous.music);
  return { fps: FPS, dur, coverT: COVER_T, endT, seed, tpl, pal, logo: logo ? pathToFileURL(logo).href : '', beats, caps, cover, coverNo, mood: story.mood, musicName: music[seed % music.length], dir };
}

// cover picture = the most striking picture of the REAL subject; one that may not be cropped stands framed over a mood background
function pickCover(plan, story, seed, coverArt = null) {
  const val = (s) => s.score + s.quality * 5 + (s.face ? 12 : 0) - (s.illustration ? 10 : 0) - s.bi;
  const all = plan.beats.flatMap((b, bi) => b.shots.filter((s) => !s.video && !s.symbolic && s.score >= 85).map((s) => ({ ...s, bi }))).sort((a, b) => val(b) - val(a));
  // news summary: the picture must be of the news named on the cover, never of another person in the same reel
  const STOP = 'में और का की के से पर को ने है हैं आज एक साथ'.split(' '), said = (t) => String(t || '').split(/\s+/).map(norm).filter((w) => w.length > 1 && !STOP.includes(w));
  if (plan.beats.some((b) => b.num)) {
    const end = said(story.cover.end), hit = plan.beats.map((b) => { const t = said(b.text); return end.filter((w) => t.includes(w)).length; }), top = Math.max(0, ...hit);
    if (top) all.splice(0, all.length, ...all.filter((s) => hit[s.bi] === top));
  }
  const back = [...(story.back || [])].sort((a, b) => b.score + b.quality * 5 - a.score - a.quality * 5)[0];
  const full = all.find((s) => !s.whole), framed = all.find((s) => s.whole);
  const h = full || (framed ? back : coverArt || back) || { file: '', x: 0.5, y: 0.4 };
  const f = !full && framed ? { file: framed.file, credit: `${framed.by} · ${framed.licence}` } : null;
  return { ...story.cover, file: h.file, x: h.x, y: h.y, face: !!h.face, frame: f };
}

// ---------- Chrome ----------
function chromePath() {
  const c = [process.env.CHROME_PATH, '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'];
  const p = c.find((x) => x && fs.existsSync(x)); if (!p) throw new Error('Chrome not found (set CHROME_PATH)'); return p;
}
async function openPage(plan, tag) {
  const prof = path.join(plan.dir, 'chrome_' + tag); fs.rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); fs.mkdirSync(prof, { recursive: true });
  const ch = spawn(chromePath(), ['--headless=new', '--remote-debugging-port=0', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--allow-file-access-from-files', '--force-device-scale-factor=1', '--window-size=1080,1920', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--user-data-dir=' + prof, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  const pf = path.join(prof, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !(fs.existsSync(pf) && fs.readFileSync(pf, 'utf8').includes('\n')); i++) await new Promise((r) => setTimeout(r, 200));
  const port = fs.readFileSync(pf, 'utf8').split('\n')[0];
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('Chrome socket failed')); });
  let id = 0; const wait = new Map(), errors = [];
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (j.id && wait.has(j.id)) { const [ok, no] = wait.get(j.id); wait.delete(j.id); j.error ? no(new Error(j.error.message)) : ok(j.result); } else if (j.method === 'Runtime.exceptionThrown') errors.push(j.params.exceptionDetails.exception?.description || j.params.exceptionDetails.text); };
  ws.onclose = () => { for (const [, no] of wait.values()) no(new Error('Chrome closed')); wait.clear(); };
  const send = (method, params = {}) => new Promise((ok, no) => { wait.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error('stage: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text).slice(0, 300)); return r.result.value; };
  const close = () => { try { ws.close(); } catch { /* closed */ } ch.kill(); };
  try {
    await send('Page.enable'); await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1920, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: pathToFileURL(path.resolve(__dirname, '..', 'studio', 'stage.html')).href });
    for (let i = 0; i < 100; i++) { if (await evalJs('document.readyState==="complete" && typeof init==="function"').catch(() => false)) break; await new Promise((r) => setTimeout(r, 100)); }
    const url = (f) => pathToFileURL(path.join(plan.dir, f)).href;
    const p = JSON.parse(JSON.stringify({ ...plan, dir: undefined }));
    p.beats.forEach((b) => { b.shots.forEach((s) => { if (s.frames) s.frames = s.frames.map(url); s.file = url(s.file); }); if (b.under) b.under.file = url(b.under.file); });
    if (p.cover.file) p.cover.file = url(p.cover.file); if (p.cover.frame) p.cover.frame.file = url(p.cover.frame.file);
    if (p.beats.some((b) => b.type === 'map')) await evalJs('window.WORLD=' + fs.readFileSync(path.resolve(__dirname, '..', 'assets', 'map', 'world.json'), 'utf8') + ';1');
    await evalJs(`init(${JSON.stringify(p)})`);
  } catch (e) { close(); throw e; }
  const shot = async (t, png) => { await evalJs(`seek(${t.toFixed(4)})`); const r = await send('Page.captureScreenshot', { format: png ? 'png' : 'jpeg', ...(png ? {} : { quality: 93 }), optimizeForSpeed: true }); return Buffer.from(r.data, 'base64'); };
  return { shot, close, errors, evalJs };
}
async function coverImage(plan, file) {
  const pg = await openPage({ ...plan, coverOnly: true }, 'cover');
  try {
    fs.writeFileSync(file, await pg.shot(0, true));
    // the text must be complete on the picture: every row inside the frame
    const bad = await pg.evalJs(`[...document.querySelectorAll('#cover .ln')].filter(e=>{const r=e.getBoundingClientRect();return r.left<20||r.right>1060||r.top<150||r.bottom>1600}).map(e=>e.lastElementChild.textContent).join(', ')`);
    if (bad) throw new Error('cover text outside the picture: ' + bad);
  } finally { pg.close(); }
}
async function stills(plan, times, prefix) {
  const pg = await openPage(plan, 'stills'); const out = [];
  try { for (const [i, t] of times.entries()) { const f = path.join(plan.dir, `${prefix}${i}.jpg`); fs.writeFileSync(f, await pg.shot(t)); out.push(f); } if (pg.errors.length) throw new Error('stage: ' + pg.errors[0].slice(0, 300)); } finally { pg.close(); }
  return out;
}
function prepareClips(plan, run) {
  for (const [i, b] of plan.beats.entries()) for (const [j, s] of b.shots.entries()) {
    if (!s.video) continue;
    const need = s.t1 - s.t0 + 0.4, d = path.join(plan.dir, `clip${i}_${j}`); fs.mkdirSync(d, { recursive: true });
    const r = run('ffmpeg', ['-y', '-v', 'error', '-stream_loop', '3', '-i', s.file, '-t', need.toFixed(2), '-vf', `fps=${FPS},scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=w='min(iw,1500)':h=1920`, '-q:v', '3', path.join(d, '%04d.jpg')], plan.dir);
    const fr = fs.existsSync(d) ? fs.readdirSync(d).sort() : []; if (r.code !== 0 || fr.length < 20) throw new Error('stock clip does not decode: ' + r.stderr.slice(-150));
    s.frames = fr.map((f) => `clip${i}_${j}/${f}`);
  }
}
async function renderFrames(plan, log, workers) {
  const n = Math.round(plan.dur * FPS), fd = path.join(plan.dir, 'frames'); fs.rmSync(fd, { recursive: true, force: true }); fs.mkdirSync(fd);
  const W = workers || Math.max(2, Math.min(4, Math.floor(require('os').cpus().length / 2))), t0 = Date.now(), size = Math.ceil(n / W);
  await Promise.all(Array.from({ length: W }, async (_, w) => {
    const pg = await openPage(plan, 'w' + w);
    try { for (let f = w * size; f < Math.min(n, (w + 1) * size); f++) fs.writeFileSync(path.join(fd, String(f).padStart(5, '0') + '.jpg'), await pg.shot(f / FPS)); if (pg.errors.length) throw new Error('stage: ' + pg.errors[0].slice(0, 300)); } finally { pg.close(); }
  }));
  log(`${n} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s (${W} Chrome windows)`);
  return n;
}
function mixArgs(plan, { voice, music, sfxDir, volume, frames, outFile, encoder }) {
  const D = plan.dur, inp = ['-framerate', String(FPS), '-i', path.join(plan.dir, 'frames', '%05d.jpg'), '-i', voice], g = [], mixIn = ['[va]'];
  g.push('[1:a]aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-14:TP=-1.5:LRA=9,aresample=48000,asplit=2[va][vk]');
  let k = 2;
  if (music) {
    inp.push('-ss', String(MUSIC[plan.musicName] || 0), '-stream_loop', '-1', '-i', music);
    // the voice leads, the music stays audible about 10 dB under it (owner's rule, 2026-12-27): steady level, only a touch of ducking
    g.push(`[${k}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${D.toFixed(3)},loudnorm=I=-24:TP=-5:LRA=9,aresample=48000,volume=${(volume * 2).toFixed(2)},afade=t=in:d=0.3,afade=t=out:st=${(D - 1.2).toFixed(2)}:d=1.2[m]`);
    g.push('[m][vk]sidechaincompress=threshold=0.08:ratio=1.5:attack=60:release=600[md]'); mixIn.push('[md]'); k++;
  } else g.push('[vk]anullsink');
  const ev = [['boom', 0.02, 0.5]];
  plan.beats.forEach((b, i) => {
    if (!i) return;
    if (b.type === 'text') ev.push(['boom', b.t0, 0.55]);
    else if (b.type === 'stat') ev.push(['chime', (b.statAt || b.t0) + 0.9, 0.2]);
    else if (b.type === 'timeline') b.timeline.forEach((_, j) => ev.push(['tick', b.t0 + 0.15 + (j * (b.t1 - b.t0) * 0.75) / b.timeline.length, 0.35]));
    else if (b.type === 'map') ev.push(['whoosh', b.t0 - 0.12, 0.2], ['tick', b.t0 + 0.7, 0.35]);
    else if (['whip', 'zoom', 'rise'].includes(b.tr)) ev.push(['whoosh', b.t0 - 0.12, 0.2]);
  });
  ev.push(['chime', plan.endT + 0.1, 0.22]);
  ev.filter(([, t]) => t < D - 0.3).forEach(([n, t, v]) => { inp.push('-i', path.join(sfxDir, n + '.wav')); g.push(`[${k}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${v},adelay=${Math.max(0, Math.round(t * 1000))}:all=1[s${k}]`); mixIn.push(`[s${k}]`); k++; });
  g.push(`${mixIn.join('')}amix=inputs=${mixIn.length}:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,atrim=0:${D.toFixed(3)}[aout]`);
  return ['-y', '-hide_banner', '-loglevel', 'error', ...inp, '-filter_complex', g.join(';'), '-map', '0:v', '-map', '[aout]', '-t', D.toFixed(3), '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-r', String(FPS), ...encoder,
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', '-f', 'mp4', outFile];
}
module.exports = { TEMPLATES, COVERS, LOOK, PALETTES, MAPS, nextTemplate, pickCover, buildPlan, alignWords, coverImage, stills, prepareClips, renderFrames, mixArgs, FPS, COVER_T };
