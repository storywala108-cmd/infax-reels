// Infax Reel Topics — web app used by scripts/reel.js (GitHub Actions and the laptop) and the Rahul Studio app
// Columns: A # | B Topic | C Status | D Used on (IST) | E Facebook | F Instagram | G YouTube | H Note
// action=next            -> first row with a Topic and empty Status; marks it "In progress"
// action=done&row=&fb=&ig=&yt=&igNote=&ytNote=&dry=1 -> Posted / Dry run; each platform cell gets "✅ link" or its note
// action=ig|yt&row=&url= -> fills one platform's link later (retries)
// action=ytlog&topic=&title=&yt=&fb=&ig= -> adds the 6 PM reel to the "YouTube" tab
// action=requeue&row=   -> clears the row so the topic is used again
// action=fail&row=&note= -> marks Failed (clear the Status cell to use the topic again)
// action=list            -> all rows that have a topic (for the Rahul Studio app)
// action=add&topics=     -> writes topics (one per line) into the first empty Topic cells
const SHEET = 'Topics';
const COL = { status: 3, used: 4, fb: 5, ig: 6, yt: 7, note: 8 };

function doGet(e) {
  const p = (e && e.parameter) || {};
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm');
    if (p.action === 'next') {
      const n = Math.max(sh.getLastRow() - 1, 1);
      const vals = sh.getRange(2, 2, n, 2).getValues();
      for (let i = 0; i < vals.length; i++) {
        const topic = String(vals[i][0]).trim(), status = String(vals[i][1]).trim();
        if (topic && !status) {
          sh.getRange(i + 2, COL.status, 1, 2).setValues([['In progress ⏳', now]]);
          return json({ ok: true, row: i + 2, topic: topic });
        }
      }
      return json({ ok: false, error: 'no unused topic in the sheet' });
    }
    if (p.action === 'list') {
      const n = Math.max(sh.getLastRow() - 1, 1);
      const vals = sh.getRange(2, 1, n, 8).getDisplayValues();
      const rows = [];
      vals.forEach((v, i) => {
        if (String(v[1]).trim()) rows.push({ row: i + 2, n: v[0], topic: v[1], status: v[2], used: v[3],
          fb: linkOf(v[4]), ig: linkOf(v[5]), yt: linkOf(v[6]), fbCell: v[4], igCell: v[5], ytCell: v[6], note: v[7] });
      });
      return json({ ok: true, rows: rows.slice(-150) });
    }
    if (p.action === 'add') {
      const topics = String(p.topics || '').split(/\r?\n/).map((t) => t.trim()).filter(Boolean).slice(0, 50);
      if (!topics.length) return json({ ok: false, error: 'no topics' });
      const n = Math.max(sh.getMaxRows() - 1, 1);
      const col = sh.getRange(2, 2, n, 1).getValues();
      let added = 0;
      for (let i = 0; i < col.length && added < topics.length; i++) {
        if (!String(col[i][0]).trim()) { sh.getRange(i + 2, 2).setValue(topics[added]); added++; }
      }
      return json({ ok: true, added: added });
    }
    if (p.action === 'ytlog') {
      // "YouTube" tab: one row per 6 PM reel (the same reel that went to Facebook/Instagram)
      const ss = SpreadsheetApp.getActive();
      let yt = ss.getSheetByName('YouTube');
      if (!yt) {
        yt = ss.insertSheet('YouTube');
        yt.getRange(1, 1, 1, 6).setValues([['Date (IST)', 'Topic', 'Title', 'YouTube', 'Facebook', 'Instagram']])
          .setFontWeight('bold').setFontColor('#ffffff').setBackground('#b91c1c').setHorizontalAlignment('center');
        yt.setFrozenRows(1);
        [140, 380, 380, 300, 300, 300].forEach((w, i) => yt.setColumnWidth(i + 1, w));
      }
      const r = yt.getLastRow() + 1;
      yt.getRange(r, 1, 1, 3).setValues([[p.date || now, p.topic || '', p.title || '']]);
      platformCell(yt.getRange(r, 4), p.yt, '');
      platformCell(yt.getRange(r, 5), p.fb, '');
      platformCell(yt.getRange(r, 6), p.ig, '');
      return json({ ok: true, row: r });
    }
    const row = parseInt(p.row, 10);
    if (!row || row < 2) return json({ ok: false, error: 'bad row' });
    if (p.action === 'requeue') {
      // a temporary failure (voice credits, AI server busy): the topic goes back in the queue
      sh.getRange(row, COL.status, 1, 6).clearContent();
      return json({ ok: true });
    }
    if (p.action === 'done') {
      sh.getRange(row, COL.status, 1, 2).setValues([[p.dry === '1' ? 'Dry run 🧪' : 'Posted ✅', now]]);
      platformCell(sh.getRange(row, COL.fb), p.fb, p.dry === '1' ? '🧪 dry run' : '');
      platformCell(sh.getRange(row, COL.ig), p.ig, p.igNote || (p.dry === '1' ? '🧪 dry run' : ''));
      platformCell(sh.getRange(row, COL.yt), p.yt, p.ytNote || (p.dry === '1' ? '🧪 dry run' : ''));
    } else if (p.action === 'ig' || p.action === 'yt') {
      platformCell(sh.getRange(row, p.action === 'ig' ? COL.ig : COL.yt), p.url || p.ig || p.yt, '');
    } else if (p.action === 'fail') {
      sh.getRange(row, COL.status, 1, 2).setValues([['Failed ❌', now]]);
      sh.getRange(row, COL.note).setValue(String(p.note || '').slice(0, 300));
    } else {
      return json({ ok: false, error: 'unknown action' });
    }
    return json({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

// "✅ https://…" with the link clickable, or the note (⏭️ skipped / ❌ failed / 🧪 dry run)
function platformCell(range, url, note) {
  url = String(url || '').trim();
  if (url) {
    const text = '✅ ' + url;
    range.setRichTextValue(SpreadsheetApp.newRichTextValue().setText(text).setLinkUrl(2, text.length, url).build());
  } else if (note) {
    range.setValue(String(note).slice(0, 120));
  }
}
function linkOf(v) {
  const m = String(v || '').match(/https?:\/\/\S+/);
  return m ? m[0] : '';
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// Run once (2026-10-28): adds the YouTube column after Instagram and turns old plain links into "✅ link"
function addYouTubeColumn() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET);
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  if (head.indexOf('YouTube') < 0) {
    sh.insertColumnAfter(6);
    sh.getRange(1, 7).setValue('YouTube').setFontWeight('bold').setFontColor('#ffffff').setBackground('#b91c1c').setHorizontalAlignment('center');
    sh.setColumnWidth(7, 300);
  }
  sh.getRange(1, 5).setValue('Facebook');
  sh.getRange(1, 6).setValue('Instagram');
  const n = Math.max(sh.getLastRow() - 1, 1);
  const vals = sh.getRange(2, 5, n, 3).getValues();
  vals.forEach((r, i) => r.forEach((v, j) => {
    const s = String(v || '').trim();
    if (/^https?:\/\//.test(s)) platformCell(sh.getRange(i + 2, 5 + j), s, '');
  }));
}

// Run once from the editor: builds the table layout
function setup() {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(SHEET) || ss.getSheets()[0].setName(SHEET);
  const head = ['#', 'Topic (yahan likho)', 'Status', 'Used on (IST)', 'Facebook', 'Instagram', 'YouTube', 'Note'];
  sh.getRange(1, 1, 1, head.length).setValues([head])
    .setFontWeight('bold').setFontColor('#ffffff').setBackground('#b91c1c').setHorizontalAlignment('center');
  const rows = 200;
  if (sh.getMaxRows() < rows + 1) sh.insertRowsAfter(sh.getMaxRows(), rows + 1 - sh.getMaxRows());
  const nums = [];
  for (let i = 1; i <= rows; i++) nums.push(['Topic ' + i]);
  sh.getRange(2, 1, rows, 1).setValues(nums).setFontWeight('bold').setFontColor('#6b7280').setHorizontalAlignment('center');
  sh.setFrozenRows(1);
  [90, 460, 130, 140, 300, 300, 300, 260].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  sh.getRange(2, 2, rows, 1).setWrap(true);
  sh.getRange(1, 1, rows + 1, head.length).setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, '#e5e7eb', SpreadsheetApp.BorderStyle.SOLID);
  sh.getRange(2, 1, rows, head.length).applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, false, false);
  const st = sh.getRange(2, 3, rows, 1);
  const rule = (txt, bg) => SpreadsheetApp.newConditionalFormatRule().whenTextStartsWith(txt).setBackground(bg).setRanges([st]).build();
  sh.setConditionalFormatRules([rule('Posted', '#dcfce7'), rule('Failed', '#fee2e2'), rule('In progress', '#fef9c3'), rule('Dry run', '#e0e7ff')]);
  const extra = ss.getSheets().filter((s) => s.getName() !== SHEET);
  extra.forEach((s) => { if (s.getLastRow() === 0) ss.deleteSheet(s); });
}
