// Infax Reel Topics — web app used by C:\reel-automation\scripts\reel.js (and the Oracle server)
// action=next            -> first row with a Topic and empty Status; marks it "In progress"
// action=done&row=&fb=&ig=&dry=1 -> marks Posted / Dry run with links
// action=ig&row=&ig=     -> fills the Instagram link later (retry)
// action=fail&row=&note= -> marks Failed (clear the Status cell to use the topic again)
// action=list            -> all rows that have a topic (for the Rahul Studio app)
// action=add&topics=     -> writes topics (one per line) into the first empty Topic cells
const SHEET = 'Topics';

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
          sh.getRange(i + 2, 3, 1, 2).setValues([['In progress ⏳', now]]);
          return json({ ok: true, row: i + 2, topic: topic });
        }
      }
      return json({ ok: false, error: 'no unused topic in the sheet' });
    }
    if (p.action === 'list') {
      const n = Math.max(sh.getLastRow() - 1, 1);
      const vals = sh.getRange(2, 1, n, 7).getDisplayValues();
      const rows = [];
      vals.forEach((v, i) => { if (String(v[1]).trim()) rows.push({ row: i + 2, n: v[0], topic: v[1], status: v[2], used: v[3], fb: v[4], ig: v[5], note: v[6] }); });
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
    const row = parseInt(p.row, 10);
    if (!row || row < 2) return json({ ok: false, error: 'bad row' });
    if (p.action === 'done') {
      sh.getRange(row, 3, 1, 4).setValues([[p.dry === '1' ? 'Dry run 🧪' : 'Posted ✅', now, p.fb || '', p.ig || '']]);
    } else if (p.action === 'ig') {
      sh.getRange(row, 6).setValue(p.ig || '');
    } else if (p.action === 'fail') {
      sh.getRange(row, 3, 1, 2).setValues([['Failed ❌', now]]);
      sh.getRange(row, 7).setValue(String(p.note || '').slice(0, 300));
    } else {
      return json({ ok: false, error: 'unknown action' });
    }
    return json({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// Run once from the editor: builds the table layout
function setup() {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(SHEET) || ss.getSheets()[0].setName(SHEET);
  const head = ['#', 'Topic (yahan likho)', 'Status', 'Used on (IST)', 'Facebook link', 'Instagram link', 'Note'];
  sh.getRange(1, 1, 1, head.length).setValues([head])
    .setFontWeight('bold').setFontColor('#ffffff').setBackground('#b91c1c').setHorizontalAlignment('center');
  const rows = 200;
  if (sh.getMaxRows() < rows + 1) sh.insertRowsAfter(sh.getMaxRows(), rows + 1 - sh.getMaxRows());
  const nums = [];
  for (let i = 1; i <= rows; i++) nums.push(['Topic ' + i]);
  sh.getRange(2, 1, rows, 1).setValues(nums).setFontWeight('bold').setFontColor('#6b7280').setHorizontalAlignment('center');
  sh.setFrozenRows(1);
  [90, 460, 130, 140, 260, 260, 260].forEach((w, i) => sh.setColumnWidth(i + 1, w));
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
