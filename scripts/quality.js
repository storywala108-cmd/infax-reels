// Final quality gate: nothing is saved for posting unless every check here passes.
'use strict';
const fs = require('fs');
const { askJson } = require('./ai.js');

function technical(file, plan, run, ffprobe) {
  const p = ffprobe(file), v = p.streams.find((x) => x.codec_type === 'video'), a = p.streams.find((x) => x.codec_type === 'audio'), dur = parseFloat(p.format.duration), bad = [];
  if (!v || v.width !== 1080 || v.height !== 1920) bad.push('wrong size');
  if (!a || a.codec_name !== 'aac') bad.push('no AAC audio');
  if (Math.abs(dur - plan.dur) > 0.25) bad.push(`length ${dur.toFixed(2)} s instead of ${plan.dur.toFixed(2)} s`);
  if (dur < 20 || dur > 176) bad.push(`length ${dur.toFixed(1)} s is outside 20-176 s`); // a YouTube Short may last 3 minutes
  const vid = run('ffmpeg', ['-hide_banner', '-i', file, '-vf', 'scale=270:-2,blackdetect=d=0.3:pix_th=0.06:pic_th=0.98,freezedetect=n=-62dB:d=2.5', '-an', '-f', 'null', '-']).stderr;
  if (/black_start/.test(vid)) bad.push('black frames at ' + (vid.match(/black_start:([\d.]+)/) || [])[1] + ' s');
  if (/freeze_start/.test(vid)) bad.push('frozen picture at ' + (vid.match(/freeze_start: ([\d.]+)/) || [])[1] + ' s');
  const aud = run('ffmpeg', ['-hide_banner', '-i', file, '-af', 'silencedetect=n=-42dB:d=1.6,ebur128=peak=true', '-vn', '-f', 'null', '-']).stderr;
  if (/silence_start/.test(aud)) bad.push('silence in the sound at ' + (aud.match(/silence_start: ([\d.]+)/) || [])[1] + ' s');
  const lufs = parseFloat((aud.match(/I:\s+(-?[\d.]+) LUFS(?![\s\S]*I:\s+-?[\d.]+ LUFS)/) || [])[1]);
  if (!(lufs > -18 && lufs < -11)) bad.push(`loudness ${lufs} LUFS`);
  return { bad, lufs, dur };
}
function content(plan, story) {
  const bad = [];
  plan.beats.forEach((b, i) => { for (const s of b.shots) if (!(s.score >= 75)) bad.push(`beat ${i + 1}: picture score ${s.score}`); });
  if (story.factCheck && story.factCheck.supported < story.factCheck.lines - 1) bad.push('unsupported facts');
  const real = plan.beats.filter((b) => b.shots.length || b.type === 'map').length;
  const news = plan.beats.filter((b) => b.num).length;
  if (real < Math.ceil(news ? news * 0.3 : plan.beats.length * 0.4)) bad.push(`only ${real} of ${plan.beats.length} beats have a verified picture`);
  if (plan.caps.some((c, i) => plan.caps[i + 1] && c.e > plan.caps[i + 1].s + 0.01)) bad.push('subtitles overlap');
  return bad;
}
// a fresh look at the finished frames, like a viewer
async function viewer(env, log, frames, plan, story, coverFile, run) {
  const small = (f) => { const o = f.replace(/\.\w+$/, '_q.jpg'); run('ffmpeg', ['-y', '-v', 'error', '-i', f, '-vf', 'scale=432:-2', '-q:v', '4', o]); return { inlineData: { mimeType: 'image/jpeg', data: fs.readFileSync(o).toString('base64') } }; };
  const parts = [{ text: `You check a Hindi documentary short before publishing. Topic: ${story.title}. First the cover, then one frame per spoken line. Report only REAL faults a viewer would notice:
- cover: Hindi text cut off, unreadable or meaningless.
- frame: a clearly WRONG person/place/period for its line, broken or cut-off Devanagari text, text covering text, an empty or ugly frame, deformed people. Cards with only text, numbers, maps or a blurred background are intended designs. The subtitle at the bottom shows only the 1-4 words spoken at that moment and big text appears word by word: that is intended, never a fault. Offices change hands: never judge from memory who holds an office today, and a normal archive photo of the named person is correct for any news about them. A big number may still be counting up. The subtitles are Hinglish: single English words in English letters are intended. "सांकेतिक" marks a symbolic stock picture and is correct when it fits the action. "AI चित्रण" marks an illustration and is correct.
Return JSON {"cover_ok":true,"cover_fault":"","frames":[{"n":1,"ok":true,"picture_wrong":false,"fault":""}],"score":0-100} (score = would you, as head of the channel, publish it).` }, { text: 'COVER' }, small(coverFile)];
  frames.forEach((f, i) => parts.push({ text: `FRAME ${i + 1}, line: "${plan.beats[i].text}"` }, small(f)));
  return askJson(env, log, { name: 'final viewer', role: 'eyes', temperature: 0.1, parts, check: (j) => { if (!Array.isArray(j.frames)) throw new Error('frames missing'); return j; } });
}
module.exports = { technical, content, viewer };
