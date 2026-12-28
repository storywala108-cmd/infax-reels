// The stock of finished story reels (owner, 2026-12-28: "keep as many explainer reels ready in advance as possible").
// logs/ready.json = [runId, ...] finished reels, files in the release "ready-reels"; logs/ready-info.json = { runId: { at, timely, category, topic } };
// logs/held.json = { runId: time } a reel made for one fixed slot.
// Order at a slot: the reel made for exactly this slot, then news reels (they age), then the oldest from the stock.
'use strict';
const fs = require('fs');
const path = require('path');
const LOGS = path.join(process.env.REEL_ROOT || path.join(__dirname, '..'), 'logs');
const read = (dir, f, d) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return d; } };
const write = (dir, f, v) => fs.writeFileSync(path.join(dir, f), JSON.stringify(v, null, 1), 'utf8');
const all = (dir = LOGS) => read(dir, 'ready.json', []);
const info = (dir = LOGS) => read(dir, 'ready-info.json', {});
const heldTill = (id, dir = LOGS) => Date.parse(read(dir, 'held.json', {})[id]) || 0;
function queue(at = Date.now(), dir = LOGS) {
  const inf = info(dir), rank = (id) => (heldTill(id, dir) ? 0 : inf[id]?.timely ? 1 : 2);
  return all(dir).filter((id) => heldTill(id, dir) <= at).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
}
function add(id, meta, dir = LOGS) { write(dir, 'ready.json', [...all(dir).filter((x) => x !== id), id]); write(dir, 'ready-info.json', { ...info(dir), [id]: { at: new Date().toISOString(), ...meta } }); }
function drop(id, dir = LOGS) { const left = all(dir).filter((x) => x !== id), inf = info(dir); write(dir, 'ready.json', left); write(dir, 'ready-info.json', Object.fromEntries(Object.entries(inf).filter(([k]) => left.includes(k)))); }
// How many finished reels to keep. A private repository has only 2000 free cloud minutes a month (a reel needs ~40): no stock there.
const target = () => (process.env.STOCK_TARGET ? +process.env.STOCK_TARGET : process.env.REPO_PRIVATE === 'true' ? 1 : 14);
module.exports = { all, info, heldTill, queue, add, drop, target };
// "node scripts/queue.js next": the reels the posting run has to fetch (the second one only if the first is damaged)
if (require.main === module && process.argv[2] === 'next') queue().slice(0, 2).forEach((id) => console.log(id));
