// Sends this run's result (and the reel MP4) to Rahul Studio, so the app's "Auto Reels" tab can show and play it.
// Runs at the end of every GitHub run, also after a failure. Needs STUDIO_URL and REELS_KEY in the settings.
const fs = require('fs');
const path = require('path');
const { ENV } = require('./reel.js');

(async () => {
  if (!ENV.STUDIO_URL || !ENV.REELS_KEY) return console.log('Rahul Studio not configured, skipping');
  const root = process.env.REEL_ROOT || path.resolve(__dirname, '..');
  const out = path.join(root, 'output');
  const files = fs.existsSync(out) ? fs.readdirSync(out) : [];
  const metaFile = files.filter((f) => /^reel_.*\.json$/.test(f)).sort().pop();
  const meta = metaFile ? JSON.parse(fs.readFileSync(path.join(out, metaFile), 'utf8')) : {};
  const mp4 = metaFile ? path.join(out, metaFile.replace(/\.json$/, '.mp4')) : '';
  const logFile = path.join(root, 'logs', 'reel.log');
  const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(-4).join('\n') : '';
  const info = {
    run: process.env.GITHUB_RUN_ID, n: process.env.GITHUB_RUN_NUMBER, ok: Boolean(metaFile),
    dry: /^true$/i.test(process.env.DRY_RUN || ''), ownVoice: Boolean(process.env.VOICE_URL),
    title: meta.title || '', topic: meta.topic || '', postUrl: meta.postUrl || '', igUrl: meta.igUrl || '', ytUrl: meta.ytUrl || '', log: log.slice(-700),
  };
  const body = mp4 && fs.existsSync(mp4) ? fs.readFileSync(mp4) : Buffer.alloc(0);
  const r = await fetch(ENV.STUDIO_URL.replace(/\/$/, '') + '/reels/result', {
    method: 'POST', body,
    headers: { 'x-reels-key': ENV.REELS_KEY, 'x-meta': encodeURIComponent(JSON.stringify(info)), 'content-type': 'video/mp4' },
  });
  console.log('Rahul Studio:', r.status);
  // the "Trends & SEO" card: this run's research (only when it is new) and the SEO pack of this reel
  const R = require('./research.js'), rep = R.saved(path.join(root, 'logs')), fresh = rep && Date.now() - Date.parse(rep.at) < 2 * 3600e3;
  if (fresh || meta.yt) console.log('Trends & SEO:', await R.send(ENV, { research: fresh ? rep : null, seo: meta.yt || null }));
})().catch((e) => console.log('Rahul Studio report failed:', e.message));
