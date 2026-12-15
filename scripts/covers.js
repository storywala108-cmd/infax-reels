// Cover cards (thumbnail + the reel's first 1.5 s), 1080x1920. Seven styles learned from Rahul's reference posters:
//   punch    stacked huge words, one keyword giant in the accent colour, the call in a pill   ("जनता… मोदी… जुगाड़ में")
//   bubble   title on top with an accent keyword line + thin rule, white speech bubble below  ("सच कब बोलोगे?")
//   poster   cinematic movie poster: big gold serif title at the bottom, letter-spaced taglines ("PM MODI")
//   brush    slogan white + yellow on an accent brush stroke at the bottom                    ("तुम आगे बढ़ो…")
//   tape     expose look: thick black-outlined yellow/white words, caution tape, note box     ("वोट चोरी तो बहाना है")
//   vintage  sepia photo, cream border, title on a cream panel, quote below                   (Azad / Bhagat Singh)
//   polaroid two tilted B&W photo cards with tape and English labels (the first Infax style)
// The big text always comes from the reel title ("question? call!"). Photos are never AI faces of real people.
const fs = require('fs');
const path = require('path');

const W = 1080, H = 1920;
const STYLES = ['punch', 'bubble', 'poster', 'brush', 'tape', 'vintage', 'polaroid'];
// rough width of one Devanagari character per pixel of font size (for fitting lines)
const FONT_WIDTH = { 'Khand': 0.235, 'Mukta ExtraBold': 0.27, 'Poppins Black': 0.3, 'Noto Sans Devanagari Black': 0.2 };
const YEL = '&H0000D2FF&', WHITE = '&H00FFFFFF&';
// every cover word is written in this very bold face (like the Bihar "बाहुबल की सियासत" Short)
const BOLD = 'Noto Sans Devanagari Black';

// English words get Poppins Black (the Devanagari Black face has no Latin, which fell back to a thin font)
// the N of a \N line break is not a Latin word (it printed "{\fnPoppins Black}N" on speech bubbles)
const latinBold = (s) => s.replace(/(?<!\\)([A-Za-z][A-Za-z0-9'&.\-]*(?: [A-Za-z][A-Za-z0-9'&.\-]*)*)/g, '{\\fnPoppins Black}$1{\\fn}');
const clean = (x) => String(x || '').replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim();
const len = (x) => [...x].length;
// greedy word wrap into lines of about maxChars
function wrap(text, maxChars) {
  const lines = [];
  for (const w of clean(text).split(' ').filter(Boolean)) {
    const cur = lines[lines.length - 1];
    if (cur !== undefined && len(cur + ' ' + w) <= maxChars) lines[lines.length - 1] = cur + ' ' + w; else lines.push(w);
  }
  return lines;
}
// balanced wrap into n lines
function wrapN(text, n) {
  const t = clean(text), target = len(t) / n, out = [''];
  for (const w of t.split(' ')) {
    const cur = out[out.length - 1], next = cur ? cur + ' ' + w : w;
    if (cur && len(next) > target * 1.15 && out.length < n) out.push(w); else out[out.length - 1] = next;
  }
  return out;
}
// "question? call!" -> { head, tail }
function splitTitle(title, th) {
  const plain = clean(String(title || '').replace(/[\p{Extended_Pictographic}️‍]/gu, ''));
  const m = plain.match(/^(.*?[?!।|:])\s*(.+)$/);
  const head = plain ? (m ? m[1] : plain) : clean(`${th.title_top || ''} ${th.title_bottom || ''}`);
  let tail = m ? m[2] : (th.tagline || []).join(' ');
  if (tail && !/[!?।.]$/.test(tail)) tail += '!';
  return { head, tail: clean(tail) };
}
// line length for fitSize: English letters and digits are wider than the average Hindi sign (too wide a line wrapped
// by itself and printed over the next one)
const vlen = (x, factor) => [...x].reduce((n, ch) => n + (/[A-Za-z0-9]/.test(ch) ? Math.max(1, 0.5 / factor) : 1), 0);
// font size so a line of `chars` characters fits `width` px (rough per-font width factor)
const fitSize = (chars, width, factor, max) => Math.min(max, Math.floor(width / (factor * Math.max(chars, 1))));

// ---------- ASS helpers ----------
function assDoc(styles, events) {
  return `[Script Info]
ScriptType: v4.00+
WrapStyle: 2
PlayResX: ${W}
PlayResY: ${H}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Draw,Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
${styles.join('\n')}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`;
}
// style line: name, font, size, primary, outline colour, back colour, borderStyle, outline, shadow, spacing, bold
const S = (name, font, size, prim, outl, back, bs, ol, sh, sp = 0, bold = 0) =>
  `Style: ${name},${font},${size},${prim},&H00FFFFFF,${outl},${back},${bold},0,0,0,100,100,${sp},0,${bs},${ol},${sh},5,0,0,0,1`;
const text = (layer, style, x, y, t, extra = '', an = 5) => `Dialogue: ${layer},0:00:00.00,0:00:05.00,${style},,0,0,0,,{\\an${an}\\pos(${x},${y})${extra}}${latinBold(String(t).split('\\N').map(clean).join('\\N'))}`; // keeps \N line breaks
const shape = (layer, x, y, colour, pathStr, extra = '') =>
  `Dialogue: ${layer},0:00:00.00,0:00:05.00,Draw,,0,0,0,,{\\an7\\pos(${x},${y})\\1c${colour}\\bord0\\shad0${extra}\\p1}${pathStr}{\\p0}`;
const rect = (w, h) => `m 0 0 l ${w} 0 ${w} ${h} 0 ${h}`;
function ellipse(cx, cy, rx, ry) {
  const k = 0.5523, ox = rx * k, oy = ry * k, r = Math.round;
  return `m ${r(cx - rx)} ${r(cy)} b ${r(cx - rx)} ${r(cy - oy)} ${r(cx - ox)} ${r(cy - ry)} ${r(cx)} ${r(cy - ry)} ` +
    `b ${r(cx + ox)} ${r(cy - ry)} ${r(cx + rx)} ${r(cy - oy)} ${r(cx + rx)} ${r(cy)} ` +
    `b ${r(cx + rx)} ${r(cy + oy)} ${r(cx + ox)} ${r(cy + ry)} ${r(cx)} ${r(cy + ry)} ` +
    `b ${r(cx - ox)} ${r(cy + ry)} ${r(cx - rx)} ${r(cy + oy)} ${r(cx - rx)} ${r(cy)}`;
}
// rough-edged brush stroke (jagged top/bottom edges)
function brushPath(w, h, seed) {
  let s = seed || 7; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const top = [], bot = [];
  for (let x = 0; x <= w; x += 40) { top.push(`${x} ${Math.round(rnd() * 26)}`); bot.push(`${w - x} ${Math.round(h - rnd() * 26)}`); }
  return `m -30 ${Math.round(h / 2)} l ${top.join(' ')} ${w + 30} ${Math.round(h / 2)} ${bot.join(' ')}`;
}

// ---------- photo looks (FFmpeg) ----------
const GRAIN = 'noise=alls=10:allf=t';
function photo(look, mix, c = {}) {
  const z = c.zoom || 1, w = Math.round(1080 * z / 2) * 2, h = Math.round(1920 * z / 2) * 2;
  const base = `[0:v]${c.flip ? 'hflip,' : ''}scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,` +
    `crop=1080:1920:(iw-1080)*${(c.ox ?? 0.5).toFixed(2)}:(ih-1920)*${(c.oy ?? 0.5).toFixed(2)},`;
  const looks = {
    dark: `eq=brightness=-0.12:contrast=1.12:saturation=0.85,colorchannelmixer=${mix},vignette=PI/3.2,${GRAIN}`,
    tint: `eq=brightness=-0.06:contrast=1.1:saturation=0.9,colorchannelmixer=${mix},vignette=PI/3.5`,
    warm: 'eq=contrast=1.15:saturation=1.05:brightness=-0.04,colorbalance=rs=0.08:gs=0.02:bs=-0.1:rh=0.08:bh=-0.08,vignette=PI/2.8',
    grey: `eq=contrast=1.25:saturation=0.25:brightness=-0.02,${GRAIN}`,
    sepia: `colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131,eq=contrast=1.12:brightness=-0.02,vignette=PI/3,${GRAIN}`,
    blur: `gblur=sigma=7,eq=brightness=-0.22:contrast=1.15:saturation=0.6,colorchannelmixer=${mix},vignette=PI/2.6`,
  };
  return base + looks[look] + ',format=rgba[ph]';
}
// darkening gradients: top (0..topEnd) and bottom (botStart..H)
const shade = (topEnd, topA, botStart, botA) =>
  "color=c=black:s=1080x1920:d=1,format=rgba,geq=r='0':g='0':b='0':" +
  `a='255*clip(if(lt(Y,${topEnd}),${topA}*pow(1-Y/${topEnd},1.3),if(gt(Y,${botStart}),${botA}*pow((Y-${botStart})/${H - botStart},1.3),0)),0,1)'[gr]`;

// ---------- stacked title lines (punch / tape / bubble) ----------
// head -> lines; the keyword (if it is in the title) gets its own giant line
function stackLines(head, keyword, maxChars) {
  const k = clean(keyword);
  const i = k ? head.indexOf(k) : -1;
  if (i < 0) return wrap(head, maxChars).map((t, n, a) => ({ t, big: n === a.length - 1 && a.length > 1 && len(t) <= 9 }));
  return [...wrap(head.slice(0, i), maxChars).map((t) => ({ t })), { t: k, big: true },
    ...wrap(head.slice(i + k.length), maxChars).map((t) => ({ t }))].filter((l) => clean(l.t));
}
function layoutStack(lines, top, bottom, normalMax, bigMax, factor, width = 980) {
  let scale = 1, out;
  for (let tries = 0; tries < 6; tries++) {
    let y = top; out = [];
    for (const l of lines) {
      const fs = Math.round(fitSize(vlen(l.t, factor), width, factor, l.big ? bigMax : normalMax) * scale);
      out.push({ ...l, fs, y: y + fs * 0.5 });
      y += fs * (l.big ? 0.98 : 1.02);
    }
    if (y <= bottom) break;
    scale *= 0.88;
  }
  return out;
}

// ---------- styles ----------
const STYLE_BUILDERS = {
  punch(c) {
    const ev = [], lines = layoutStack(stackLines(c.head, c.th.keyword, 20), 190, 1150, 290, 400, c.fw, c.left ? 880 : 980);
    lines.forEach((l) => ev.push(c.T(2, l.big ? 'Big' : 'Line', Math.round(l.y), l.t, `\\fs${l.fs}`)));
    if (c.tail) ev.push(text(2, 'Pill', 540, 1470, c.tail, `\\fs${fitSize(len(c.tail), 760, 0.3, 92)}`));
    return {
      look: 'dark', shade: shade(1050, 0.85, 1250, 0.8),
      styles: [S('Line', BOLD, 150, WHITE, '&H00101010&', '&HAA000000&', 1, 3, 10, 0, 1),
        S('Big', BOLD, 290, c.ac, WHITE, '&HAA000000&', 1, 6, 12, 0, 1),
        S('Pill', BOLD, 92, WHITE, c.ac, c.ac, 3, 22, 0)],
      events: ev,
    };
  },
  tape(c) {
    const ev = [], lines = layoutStack(stackLines(c.head, c.th.keyword, 20), 270, 1150, 270, 330, c.fw, c.left ? 880 : 980);
    // caution tape behind the words
    ev.push(shape(0, -200, 560, '&H0000D2FF&', rect(1500, 96), '\\frz7'));
    ev.push(text(1, 'TapeTxt', 540, 652, `● ${c.tapeText} ● INFAX ● ${c.tapeText} ● INFAX ●`, '\\frz7'));
    lines.forEach((l, i) => ev.push(c.T(2, i === 0 || l.big ? 'Yel' : 'Wht', Math.round(l.y), l.t, `\\fs${l.fs}`)));
    const note = clean(c.th.note);
    if (note) ev.push(text(2, 'Note', 790, 1520, wrap(note, 22).slice(0, 3).join('\\N')));
    if (c.tail) ev.push(text(2, 'Call', 540, 1260, c.tail, `\\fs${fitSize(len(c.tail), 800, 0.26, 100)}`));
    return {
      look: 'grey', shade: shade(1100, 0.55, 1300, 0.75),
      styles: [S('Yel', BOLD, 160, YEL, '&H00000000&', '&H99000000&', 1, 9, 10, 0, 1),
        S('Wht', BOLD, 160, WHITE, '&H00000000&', '&H99000000&', 1, 9, 10, 0, 1),
        S('TapeTxt', 'Poppins Black', 40, '&H00101010&', '&H00000000&', '&H00000000&', 1, 0, 0, 6),
        S('Note', BOLD, 44, WHITE, '&H00141E8C&', '&H00141E8C&', 3, 16, 0),
        S('Call', BOLD, 100, YEL, '&H00000000&', '&H99000000&', 1, 6, 6)],
      events: ev,
    };
  },
  bubble(c) {
    const ev = [], lines = layoutStack(stackLines(c.head, c.th.keyword, 20), 160, 1000, 250, 300, c.fw, c.left ? 880 : 980);
    lines.forEach((l, i) => ev.push(c.T(2, l.big || (i === 0 && !lines.some((x) => x.big)) ? 'Key' : 'Line', Math.round(l.y), l.t, `\\fs${l.fs}`)));
    const ruleY = Math.round((lines[lines.length - 1]?.y || 700) + (lines[lines.length - 1]?.fs || 140) * 0.62);
    ev.push(shape(1, 250, ruleY, c.ac, rect(580, 7)));
    if (c.tail) ev.push(text(2, 'Sub', 540, ruleY + 60, c.tail));
    const quote = clean(c.th.quote) || c.tail;
    if (quote) {
      ev.push(shape(1, 0, 0, '&H00F5F5F5&', ellipse(330, 1480, 270, 150) + ' m 230 1330 l 300 1215 340 1335', '\\shad6\\4c&H66000000&'));
      ev.push(text(2, 'Bub', 330, 1480, wrapN(quote, len(quote) > 14 ? 2 : 1).join('\\N'), `\\fs${fitSize(Math.min(len(quote), 14), 440, 0.25, 92)}`));
    }
    return {
      look: 'tint', shade: shade(1000, 0.9, 1500, 0.6),
      styles: [S('Line', BOLD, 140, WHITE, '&H00101010&', '&HAA000000&', 1, 3, 8, 0, 1),
        S('Key', BOLD, 190, c.ac, WHITE, '&HAA000000&', 1, 5, 10, 0, 1),
        S('Sub', BOLD, 64, WHITE, '&H00101010&', '&HAA000000&', 1, 3, 4),
        S('Bub', BOLD, 92, '&H00101010&', '&H00F5F5F5&', '&H00000000&', 1, 0, 0, 0, 1)],
      events: ev,
    };
  },
  poster(c) {
    const ev = [], lines = wrapN(c.head, len(c.head) <= 14 ? 1 : len(c.head) <= 30 ? 2 : 3);
    const fs = Math.min(250, ...lines.map((l) => fitSize(vlen(l, c.fw), 990, c.fw, 250)));
    const y0 = 1480 - (lines.length - 1) * fs * 1.05;
    lines.forEach((l, i) => {
      ev.push(text(1, 'Glow', 540, Math.round(y0 + i * fs * 1.05), l, `\\fs${fs}\\blur14`));
      ev.push(text(2, 'Gold', 540, Math.round(y0 + i * fs * 1.05), l, `\\fs${fs}`));
    });
    const kicker = clean(c.th.kicker).toUpperCase();
    if (kicker) ev.push(text(2, 'Kick', 540, Math.round(y0 - fs * 0.85), kicker));
    if (c.tail) ev.push(text(2, 'Tail', 540, Math.round(y0 + lines.length * fs * 1.05 + 10), c.tail));
    return {
      look: 'warm', shade: shade(420, 0.7, 950, 0.95),
      styles: [S('Gold', BOLD, 170, '&H0037AFD4&', '&H00102040&', '&H99000000&', 1, 3, 6),
        S('Glow', BOLD, 170, '&H8037AFD4&', '&HFF000000&', '&HFF000000&', 1, 0, 0),
        S('Kick', 'Poppins Black', 30, '&H00C8E6F0&', '&H00000000&', '&H00000000&', 1, 0, 0, 9),
        S('Tail', BOLD, 58, '&H0037AFD4&', '&H00102040&', '&H00000000&', 1, 2, 0)],
      events: ev,
    };
  },
  brush(c) {
    const ev = [], lines = wrapN(c.head, len(c.head) <= 16 ? 1 : 2);
    const fs = Math.min(225, ...lines.map((l) => fitSize(vlen(l, c.fw), 880, c.fw, 225)));
    const h = Math.round(lines.length * fs * 1.05 + 70), top = 1560 - Math.round(h / 2);
    ev.push(shape(0, 40, top, c.ac, brushPath(1000, h, c.seed), '\\1a&H10&'));
    lines.forEach((l, i) => ev.push(text(2, i === lines.length - 1 && lines.length > 1 ? 'Y' : 'Wb', 540, Math.round(top + 35 + fs * 0.52 + i * fs * 1.05), l, `\\fs${fs}`)));
    if (c.tail) ev.push(text(2, 'Over', 540, top - 70, c.tail));
    return {
      look: 'tint', shade: shade(300, 0.6, 1050, 0.97),
      styles: [S('Wb', BOLD, 150, WHITE, '&H00101010&', '&H99000000&', 1, 2, 5, 0, 1),
        S('Y', BOLD, 150, YEL, '&H00101010&', '&H99000000&', 1, 2, 5, 0, 1),
        S('Over', BOLD, 70, WHITE, '&H00101010&', '&HAA000000&', 1, 3, 5)],
      events: ev,
    };
  },
  vintage(c) {
    const ev = [], lines = wrapN(c.head, len(c.head) <= 14 ? 1 : len(c.head) <= 30 ? 2 : 3);
    const fs = Math.min(210, ...lines.map((l) => fitSize(vlen(l, c.fw), 860, c.fw, 210)));
    const panelH = Math.round(lines.length * fs * 1.05 + 150);
    ev.push(shape(0, 80, 150, '&H00D2E9F3&', rect(920, panelH), '\\1a&H28&'));
    lines.forEach((l, i) => ev.push(text(2, i === lines.length - 1 && lines.length > 1 ? 'VRed' : 'VBrown', 540, Math.round(210 + fs * 0.55 + i * fs * 1.05), l, `\\fs${fs}`)));
    const quote = clean(c.th.quote) || c.tail;
    if (quote) ev.push(text(2, 'Quote', 540, 150 + panelH - 45, `“${quote}”`));
    if (c.tail && quote !== c.tail) ev.push(text(2, 'VTail', 540, 1600, c.tail));
    return {
      look: 'sepia', shade: shade(200, 0.3, 1400, 0.7), frame: true,
      styles: [S('VBrown', BOLD, 140, '&H00203040&', '&H00D2E9F3&', '&H00000000&', 1, 0, 0, 0, 1),
        S('VRed', BOLD, 140, '&H00241C9E&', WHITE, '&H00000000&', 1, 4, 0, 0, 1),
        S('Quote', 'Tiro Devanagari Hindi', 50, '&H00304860&', '&H00D2E9F3&', '&H00000000&', 1, 0, 0),
        S('VTail', BOLD, 80, '&H00D2E9F3&', '&H00203040&', '&H99000000&', 1, 4, 4)],
      events: ev,
    };
  },
};

// polaroid (the first Infax style) keeps its own graph: blurred tinted photo + two tilted cards
function polaroid(c) {
  const tilt = c.tilt, cards = [{ cx: 275, cy: 920, deg: tilt[0] }, { cx: 805, cy: 910, deg: tilt[1] }];
  const ev = [];
  const lines = wrapN(c.head, len(c.head) <= 16 ? 1 : len(c.head) <= 34 ? 2 : 3);
  const fsz = Math.min(250, Math.floor(980 / (c.fw * Math.max(...lines.map(len)))), Math.floor(480 / (lines.length * 1.05)));
  const lh = Math.round(fsz * 1.1), y0 = Math.round(370 - ((lines.length - 1) * lh) / 2);
  lines.forEach((l, i) => ev.push(text(2, lines.length > 1 && i === lines.length - 1 ? 'TBot' : 'TTop', 540, y0 + i * lh, l, `\\fs${fsz}`)));
  (c.th.cards || []).slice(0, 2).forEach((cd, i) => {
    const k = cards[i], a = (k.deg * Math.PI) / 180;
    const at = (d) => [Math.round(k.cx - d * Math.sin(a)), Math.round(k.cy + d * Math.cos(a))];
    const [lx, ly] = at(205), [sx, sy] = at(262);
    ev.push(text(2, 'CLab', lx, ly, String(cd.label).toUpperCase(), `\\frz${-k.deg}\\fscx${Math.min(100, Math.round(100 * 11 / Math.max(11, String(cd.label).length)))}`));
    ev.push(text(2, 'CSub', sx, sy, String(cd.sub).toUpperCase(), `\\frz${-k.deg}`));
  });
  if (c.tail) ev.push(text(2, 'Tag', 540, 1450, c.tail, `\\fs${Math.min(120, Math.round(120 * 12 / Math.max(12, len(c.tail))))}`));
  const card = (i, deg) => `[${i}:v]scale=420:430:force_original_aspect_ratio=increase:flags=lanczos,crop=420:430,` +
    (c.bw ? 'hue=s=0,eq=contrast=1.12,' : 'eq=contrast=1.06:saturation=1.1,') +
    `format=rgba,pad=460:600:20:20:color=0xF1ECE2,drawbox=x=150:y=0:w=160:h=42:color=0x${c.tape}@0.95:t=fill,` +
    `rotate=${deg}*PI/180:ow=rotw(${deg}*PI/180):oh=roth(${deg}*PI/180):c=none,split[c${i}][k${i}];[k${i}]colorchannelmixer=rr=0:gg=0:bb=0:aa=0.6,gblur=sigma=12[s${i}]`;
  return {
    graph: [photo('blur', c.mix).replace('[ph]', '[bg]'), card(1, cards[0].deg), card(2, cards[1].deg),
      `[bg][s1]overlay=x=${cards[0].cx + 14}-w/2:y=${cards[0].cy + 20}-h/2[a1]`, `[a1][c1]overlay=x=${cards[0].cx}-w/2:y=${cards[0].cy}-h/2[b1]`,
      `[b1][s2]overlay=x=${cards[1].cx + 14}-w/2:y=${cards[1].cy + 20}-h/2[a2]`, `[a2][c2]overlay=x=${cards[1].cx}-w/2:y=${cards[1].cy}-h/2[base]`],
    inputs: 3,
    styles: [S('TTop', BOLD, 170, '&H00F4F4F4&', '&H00202020&', '&H99000000&', 1, 5, 9),
      c.titleBox ? S('TBot', BOLD, 170, WHITE, c.ac, c.ac, 3, 14, 0) : S('TBot', BOLD, 170, c.ac, WHITE, '&H99000000&', 1, 6, 9),
      S('CLab', 'Poppins Black', 64, '&H00161616&', '&H00000000&', '&H00000000&', 1, 0, 0),
      S('CSub', 'Poppins Black', 27, c.ac, '&H00000000&', '&H00000000&', 1, 0, 0, 4),
      c.tagBox ? S('Tag', BOLD, 120, '&H00101010&', YEL, YEL, 3, 18, 0) : S('Tag', BOLD, 120, YEL, '&H00000000&', '&H99000000&', 1, 6, 6)],
    events: ev,
  };
}

// opts: { dir, th, imgs[3], outFile, title, style, theme:{mix,accent,tape}, tilt, titleBox, tagBox, bw, logo, fontsDir, run }
function makeCover(o) {
  const { head, tail } = splitTitle(o.title, o.th || {});
  const c = { th: o.th || {}, head, tail, ac: `&H00${o.theme.accent}&`, mix: o.theme.mix, tape: o.theme.tape,
    tilt: o.tilt || [-4, 3], titleBox: o.titleBox, tagBox: o.tagBox, bw: o.bw, seed: o.seed || 11,
    font: BOLD, fw: FONT_WIDTH[BOLD], left: o.align === 'left', flip: o.flip, zoom: o.zoom, ox: o.ox, oy: o.oy,
    tapeText: o.tapeText || 'FACT CHECK' };
  // title line at y: centred, or left-aligned at x=70 (same fit width)
  c.T = (layer, style, y, t, extra = '') => c.left ? text(layer, style, 70, y, t, extra, 4) : text(layer, style, 540, y, t, extra, 5);
  let graph, styles, events, nIn;
  if (o.style === 'polaroid') {
    const p = polaroid(c); graph = p.graph; styles = p.styles; events = p.events; nIn = p.inputs;
  } else {
    const b = STYLE_BUILDERS[o.style](c);
    graph = [photo(b.look, c.mix, c), b.shade, '[ph][gr]overlay=0:0[g0]'];
    if (b.frame) graph.push('[g0]drawbox=x=28:y=28:w=1024:h=1864:color=0xF3E9D2:t=12,drawbox=x=52:y=52:w=976:h=1816:color=0xF3E9D2@0.8:t=3[base]');
    else graph.push('[g0]null[base]');
    styles = b.styles; events = b.events; nIn = 1;
  }
  fs.writeFileSync(path.join(o.dir, 'thumb.ass'), assDoc(styles, events), 'utf8');
  const inputs = [];
  // single-photo styles use the reel's chosen photo; polaroid uses three
  const order = nIn === 1 ? [o.imgs[o.photo || 0] || o.imgs[0]] : o.imgs;
  for (let i = 0; i < nIn; i++) inputs.push('-i', order[i]);
  let last = 'base';
  if (o.logo) { inputs.push('-i', o.logo); graph.push(`[${nIn}:v]scale=130:130:flags=lanczos,format=rgba[lg]`, `[base][lg]overlay=40:40[wl]`); last = 'wl'; }
  graph.push(`[${last}]subtitles=thumb.ass:fontsdir=${path.relative(o.dir, o.fontsDir).replace(/\\/g, '/')},format=rgb24[out]`);
  fs.writeFileSync(path.join(o.dir, 'thumb_graph.txt'), graph.join(';\n'), 'utf8');
  const r = o.run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, '-/filter_complex', 'thumb_graph.txt', '-map', '[out]', '-frames:v', '1', o.outFile], o.dir);
  if (r.code !== 0 || !fs.existsSync(o.outFile)) throw new Error(`cover (${o.style}) render failed: ` + r.stderr.slice(-300));
  return o.outFile;
}

module.exports = { makeCover, STYLES };
