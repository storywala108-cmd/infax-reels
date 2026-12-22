// Learning loop: reads views, likes and comments of our posts (and watch time where the token allows it), compares
// groups, hooks, length and hour with the page's own median, and hands the result to the topic picker and the writer.
'use strict';
const fs = require('fs');
const path = require('path');
const G = 'https://graph.facebook.com/v26.0';
const get = async (u, o) => { const r = await fetch(u, { ...o, signal: AbortSignal.timeout(40000) }); const j = await r.json(); if (!r.ok) throw new Error((j.error?.message || 'HTTP ' + r.status).slice(0, 140)); return j; };
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

async function update(env, log, dir) {
  const file = path.join(dir, 'performance.json'), logf = path.join(dir, 'content-log.json');
  let items = []; try { items = JSON.parse(fs.readFileSync(logf, 'utf8')); } catch { return ''; }
  const missing = [], tok = env.FB_PAGE_ACCESS_TOKEN, now = Date.now();
  const live = items.filter((x) => x.runId && x.links && now - Date.parse(x.at) < 45 * 864e5);
  // Facebook: views, likes, comments in one list
  const fb = {};
  try { let u = `${G}/${env.FB_PAGE_ID}/video_reels?fields=id,views,length,created_time,likes.summary(true).limit(0),comments.summary(true).limit(0)&limit=100&access_token=${tok}`; for (let k = 0; k < 2 && u; k++) { const p = await get(u); for (const v of p.data || []) fb[v.id] = { views: v.views || 0, likes: v.likes?.summary?.total_count || 0, comments: v.comments?.summary?.total_count || 0 }; u = p.paging?.next; } } catch (e) { log('learn facebook: ' + e.message); }
  // watch time / reach / shares need the read_insights permission; asked once, skipped when the token does not have it
  let ins = true;
  for (const x of live) { const id = x.links.fbId; if (!fb[id]) continue; x.fb = fb[id]; if (ins) try { const j = await get(`${G}/${id}/video_insights?metric=post_impressions_unique,post_video_avg_time_watched,post_video_view_time,post_video_social_actions&access_token=${tok}`); for (const m of j.data || []) x.fb[m.name] = m.values?.[0]?.value; } catch (e) { ins = false; missing.push('Facebook watch time/reach (read_insights)'); } }
  // YouTube public statistics; retention needs the yt-analytics.readonly scope
  try {
    const ids = live.map((x) => (x.links.yt || '').split('/').pop()).filter(Boolean);
    if (ids.length && env.YT_REFRESH_TOKEN) {
      const t = await get('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: env.YT_CLIENT_ID, client_secret: env.YT_CLIENT_SECRET, refresh_token: env.YT_REFRESH_TOKEN, grant_type: 'refresh_token' }) });
      const H = { headers: { Authorization: 'Bearer ' + t.access_token } };
      const v = await get(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids.slice(0, 50).join(',')}`, H); const m = Object.fromEntries(v.items.map((i) => [i.id, i.statistics]));
      live.forEach((x) => { const s = m[(x.links.yt || '').split('/').pop()]; if (s) x.yt = { ...x.yt, views: +s.viewCount, likes: +s.likeCount || 0, comments: +s.commentCount || 0 }; });
      if (/yt-analytics/.test(t.scope || '')) {
        const d = (n) => new Date(n).toISOString().slice(0, 10);
        const r = await get(`https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE&startDate=${d(now - 45 * 864e5)}&endDate=${d(now)}&metrics=averageViewDuration,averageViewPercentage,subscribersGained,shares&dimensions=video&filters=video==${ids.slice(0, 50).join(',')}`, H);
        (r.rows || []).forEach(([id, avd, pct, subs, sh]) => { const x = live.find((y) => (y.links.yt || '').endsWith(id)); if (x) x.yt = { ...x.yt, avgSeconds: avd, avgPercent: pct, subs, shares: sh }; });
      } else missing.push('YouTube retention/subscribers (yt-analytics.readonly)');
    }
  } catch (e) { log('learn youtube: ' + e.message); }
  // Instagram likes and comments; views and watch time need instagram_manage_insights
  try {
    const p = await get(`${G}/${env.IG_USER_ID}/media?fields=id,permalink,like_count,comments_count&limit=50&access_token=${tok}`); let ok = true;
    for (const m of p.data || []) { const x = live.find((y) => y.links.ig && m.permalink && y.links.ig.replace(/\/$/, '') === m.permalink.replace(/\/$/, '')); if (!x) continue; x.ig = { likes: m.like_count, comments: m.comments_count }; if (ok) try { const j = await get(`${G}/${m.id}/insights?metric=views,reach,shares,saved,ig_reels_avg_watch_time&access_token=${tok}`); j.data.forEach((d) => { x.ig[d.name] = d.values[0].value; }); } catch { ok = false; missing.push('Instagram views/watch time (instagram_manage_insights)'); } }
  } catch (e) { log('learn instagram: ' + e.message); }
  fs.writeFileSync(logf, JSON.stringify(items, null, 1), 'utf8');
  const text = summary(live.filter((x) => now - Date.parse(x.at) > 36 * 3600e3));
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), measured: live.filter((x) => x.fb || x.yt).length, missingPermissions: [...new Set(missing)], summary: text }, null, 1), 'utf8');
  log(`learning: ${live.length} reels measured${missing.length ? '; not available: ' + [...new Set(missing)].join(', ') : ''}`);
  return text;
}
// not views alone: likes+comments per view and, when known, the watched share count as well
function value(x, med) {
  const views = (x.fb?.views || 0) + (x.yt?.views || 0), eng = ((x.fb?.likes || 0) + (x.fb?.comments || 0) * 3 + (x.yt?.likes || 0) + (x.yt?.comments || 0) * 3) / Math.max(50, views);
  return Math.log2((views + 20) / (med + 20)) + Math.min(2, eng * 20) + (x.yt?.avgPercent ? (x.yt.avgPercent - 70) / 30 : 0);
}
function summary(list) {
  if (list.length < 8) return ''; // too little data to conclude anything
  const med = median(list.map((x) => (x.fb?.views || 0) + (x.yt?.views || 0)));
  const by = (name, key) => { const g = {}; list.forEach((x) => { const k = key(x); if (k) (g[k] = g[k] || []).push(value(x, med)); }); const r = Object.entries(g).filter(([, v]) => v.length >= 3).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length, v.length]).sort((a, b) => b[1] - a[1]); return r.length > 1 ? `${name}: best ${r[0][0]} (${r[0][2]} reels), weakest ${r[r.length - 1][0]} (${r[r.length - 1][2]} reels).` : ''; };
  const top = [...list].sort((a, b) => value(b, med) - value(a, med));
  return ['WHAT OUR AUDIENCE SHOWED (lean towards it, keep variety):', by('Group', (x) => x.category), by('Hook', (x) => x.hook), by('Mood', (x) => x.mood), by('Length', (x) => x.dur && (x.dur < 45 ? 'under 45 s' : x.dur < 53 ? '45-52 s' : '53-60 s')), by('Hour', (x) => x.hour),
    `Strongest: ${top.slice(0, 3).map((x) => x.topic).join(' | ')}. Weakest: ${top.slice(-3).map((x) => x.topic).join(' | ')}.`].filter(Boolean).join(' ');
}
const saved = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'performance.json'), 'utf8')).summary || ''; } catch { return ''; } };
module.exports = { update, summary, saved, value };
