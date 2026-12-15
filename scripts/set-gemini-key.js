// Puts a new Gemini key in place: run
//   node scripts/set-gemini-key.js
// and then press Copy next to the key in AI Studio.
// It takes the key from the clipboard, tests it, saves it in .env, updates the GitHub secret ENV_FILE and clears the
// clipboard. The key itself is never printed. Nothing is changed if the test fails.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ENV_PATH = path.resolve(__dirname, '..', '.env');
const REPO = 'storywala108-cmd/infax-reels';
const ps = (cmd) => spawnSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', windowsHide: true });

(async () => {
  const text = fs.readFileSync(ENV_PATH, 'utf8');
  const old = ((text.match(/^GEMINI_API_KEY=(.*)$/m) || [])[1] || '').trim().replace(/^["']|["']$/g, '');
  // start this first, then press Copy: copying this command would otherwise replace the key on the clipboard
  const isNewKey = (k) => /^(AIza|AQ\.)[\w.-]{30,120}$/.test(k) && k !== old;
  let key = '';
  console.log('Waiting for the new key: press Copy next to it in AI Studio (10 minutes)...');
  for (let i = 0; i < 400 && !isNewKey(key); i++) {
    key = (ps('Get-Clipboard -Raw').stdout || '').trim();
    if (!isNewKey(key)) await new Promise((r) => setTimeout(r, 1500));
  }
  if (!isNewKey(key)) throw new Error('No new API key was copied. Nothing was changed.');
  console.log('Key found, testing it...');
  const line = /^GEMINI_API_KEY=.*$/m;
  if (!line.test(text)) throw new Error('GEMINI_API_KEY= line not found in .env');
  const models = ((text.match(/^GEMINI_TEXT_MODELS=(.*)$/m) || [])[1] || 'gemini-3.8-flash').split(',').map((m) => m.trim()).filter(Boolean);

  let ok = 0;
  for (const m of models) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Reply with: ok' }] }] }), signal: AbortSignal.timeout(60000),
    }).catch(() => ({ ok: false, status: 'no answer' }));
    console.log(`${m}: ${r.ok ? 'works' : 'HTTP ' + r.status}`);
    if (r.ok) ok++;
  }
  if (!ok) throw new Error('Google refused this key on every model. Nothing was changed.');

  const next = text.replace(line, () => 'GEMINI_API_KEY=' + key);
  fs.writeFileSync(ENV_PATH, next, 'utf8');
  console.log('.env updated');
  const g = spawnSync('gh', ['secret', 'set', 'ENV_FILE', '-R', REPO], { input: next, encoding: 'utf8', windowsHide: true });
  if (g.status !== 0) throw new Error('.env is updated, but the GitHub secret is not: ' + (g.stderr || g.error || '').toString().trim());
  console.log('GitHub secret updated');
  ps('Set-Clipboard -Value $null');
  console.log('DONE - new Gemini key is live');
})().catch((e) => { console.error('FAILED: ' + e.message); process.exitCode = 1; });
