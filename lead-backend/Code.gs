/**
 * AthenAI lead backend (Google Apps Script, bound to a Google Sheet).
 *
 * Every form submission is (1) saved as a row in the "לידים" sheet and
 * (2) emailed to the business owner from the owner's own Google account.
 *
 * Chat conversations from the site's AI chat are kept in the "שיחות צ'אט" sheet, one row per conversation,
 * and emailed once the visitor has been quiet for CHAT_IDLE_MINUTES. This needs setup() to be run once from the editor.
 *
 * Deploy: Extensions > Apps Script > paste this file > Deploy > New deployment >
 * Web app > Execute as: Me > Who has access: Anyone. Use the /exec URL in the site.
 */

// Leave empty to notify the account that owns this script. Set to send elsewhere.
var NOTIFY_EMAIL = '';
var BUSINESS_NAME = 'AthenAI Technologies';
var SHEET_NAME = 'לידים';
var HEADERS = ['תאריך', 'שם', 'שם העסק', 'טלפון', 'דוא״ל', 'מתעניין/ת ב', 'עמוד', 'מזהה גולש'];
var CHAT_SHEET_NAME = "שיחות צ'אט";
var CHAT_HEADERS = ['התחלה', 'הודעה אחרונה', 'שם', 'טלפון', 'דוא״ל', 'עמוד', 'מקור הגעה', 'מכשיר', 'עיר משוערת', 'ביקור מספר', 'ביקור ראשון', 'עמודים שנצפו', 'מספר הודעות', 'השיחה', 'מייל נשלח', 'מזהה גולש', 'מזהה שיחה'];
var C = { start: 0, last: 1, name: 2, phone: 3, email: 4, page: 5, source: 6, device: 7, city: 8, visits: 9, first: 10, pages: 11, count: 12, text: 13, mailed: 14, visitor: 15, id: 16 };
var CHAT_IDLE_MINUTES = 10;
var MAX_TRANSCRIPT = 45000; // a sheet cell holds up to 50,000 characters

function doPost(e) {
  try {
    var p = (e && e.parameter) || {};
    if (p._honey) return json({ ok: true }); // bot trap: pretend success, save nothing
    if (p.kind === 'chat') return json(saveChatTurn(p));

    var lead = {
      name: clean(p.name, 80),
      business: clean(p.business, 120),
      phone: clean(p.phone, 30),
      email: clean(p.email, 120),
      pkg: clean(p.package, 80),
      page: clean(p.page, 200),
      visitor: clean(p.visitor, 24)
    };
    if (!lead.name || (!lead.phone && !lead.email)) return json({ ok: false, error: 'missing' });

    var lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      var sheet = getSheet();
      sheet.appendRow([new Date(), cell(lead.name), cell(lead.business), asText(lead.phone), cell(lead.email), cell(lead.pkg), cell(lead.page), asText(lead.visitor)]);
    } finally {
      lock.releaseLock();
    }

    // The row is already saved, so a mail failure never loses the lead.
    try { notify(lead); } catch (mailErr) { console.error('mail failed: ' + mailErr); }
    return json({ ok: true });
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: 'server' });
  }
}

function doGet() {
  return json({ ok: true, service: 'lead-backend' });
}

function getSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.setRightToLeft(true);
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  } else if (sheet.getRange(1, HEADERS.length).getValue() === '') {
    // Sheets created before the visitor id was added.
    sheet.getRange(1, HEADERS.length).setValue(HEADERS[HEADERS.length - 1]).setFontWeight('bold');
  }
  return sheet;
}

/** Run once from the editor: creates the chat sheet and the timer that emails finished conversations. */
function setup() {
  getChatSheet();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'mailFinishedChats') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('mailFinishedChats').timeBased().everyMinutes(5).create();
}

function getChatSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(CHAT_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CHAT_SHEET_NAME);
    sheet.setRightToLeft(true);
    sheet.appendRow(CHAT_HEADERS);
    sheet.getRange(1, 1, 1, CHAT_HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// One question and its answer: starts a row for a new conversation or adds to the existing one.
function saveChatTurn(p) {
  var id = clean(p.conversation, 24), question = clean(p.question, 1000);
  if (!/^[a-f0-9]{24}$/.test(id) || !question) return { ok: false, error: 'bad_chat' };
  var turn = 'גולש: ' + question + '\n' + 'בוט: ' + (clean(p.reply, 3000) || '(לא התקבלה תשובה)');
  var now = new Date(), firstMs = Number(p.first);
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = getChatSheet(), rows = sheet.getDataRange().getValues(), at = -1;
    for (var i = rows.length - 1; i > 0; i--) if (rows[i][C.id] === id) { at = i; break; }
    var row = at > 0 ? rows[at] : CHAT_HEADERS.map(function () { return ''; });
    if (at < 0) { row[C.start] = now; row[C.id] = id; row[C.count] = 0; }
    row[C.last] = now;
    row[C.count] = Number(row[C.count]) + 1;
    row[C.text] = (row[C.text] ? row[C.text] + '\n' : '') + turn;
    if (row[C.text].length > MAX_TRANSCRIPT) row[C.text] = row[C.text].slice(0, MAX_TRANSCRIPT);
    row[C.mailed] = '';
    // Later turns only fill in what is known; they never blank out a detail given earlier.
    [[C.name, p.vname, 80], [C.phone, p.vphone, 30], [C.email, p.vemail, 120], [C.page, p.page, 200], [C.source, p.source, 120],
      [C.device, p.device, 20], [C.city, p.city, 80], [C.visits, p.visits, 6], [C.pages, p.pages, 300], [C.visitor, p.visitor, 24]
    ].forEach(function (f) { var v = clean(f[1], f[2]); if (v) row[f[0]] = v; });
    if (firstMs > 0) row[C.first] = new Date(firstMs);
    // Values read back from the sheet lose the leading quote, so every text cell is protected again on each write.
    var textCols = [C.phone, C.visitor, C.id];
    var safe = row.map(function (v, k) { return textCols.indexOf(k) >= 0 ? asText(String(v)) : typeof v === 'string' ? cell(v) : v; });
    sheet.getRange(at > 0 ? at + 1 : sheet.getLastRow() + 1, 1, 1, safe.length).setValues([safe]);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

// Timer: emails every conversation that has been quiet long enough and was not emailed since its last message.
function mailFinishedChats() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    var sheet = getChatSheet(), rows = sheet.getDataRange().getValues(), limit = Date.now() - CHAT_IDLE_MINUTES * 60000;
    for (var i = 1; i < rows.length; i++) {
      if (rows[i][C.mailed] || !rows[i][C.id] || new Date(rows[i][C.last]).getTime() > limit) continue;
      try {
        notifyChat(rows[i], history(rows, i));
        sheet.getRange(i + 1, C.mailed + 1).setValue(new Date());
      } catch (mailErr) {
        console.error('chat mail failed: ' + mailErr); // stays unmarked, so the next run tries again
        return;
      }
    }
  } finally {
    lock.releaseLock();
  }
}

// What is already known about this visitor: earlier conversations, and contact details left in any chat or form.
function history(rows, at) {
  var visitor = rows[at][C.visitor], out = { earlier: [], name: rows[at][C.name], phone: rows[at][C.phone], email: rows[at][C.email] };
  if (!visitor) return out;
  function learn(name, phone, email) { if (!out.name) out.name = name; if (!out.phone) out.phone = phone; if (!out.email) out.email = email; }
  for (var i = rows.length - 1; i > 0; i--) {
    if (i === at || rows[i][C.visitor] !== visitor) continue;
    learn(rows[i][C.name], rows[i][C.phone], rows[i][C.email]);
    if (i < at) out.earlier.push(rows[i]);
  }
  var leads = getSheet().getDataRange().getValues();
  for (var j = leads.length - 1; j > 0; j--) if (leads[j][7] === visitor) learn(leads[j][1], leads[j][3], leads[j][4]);
  return out;
}

// '/lawyers' or a full address of one of the site's pages, in words.
function pageName(p) {
  var path = String(p).replace(/^https?:\/\/[^\/]+/, '').replace(/\.html$/, '');
  return { '/': 'דף הבית', '/index': 'דף הבית', '/lawyers': 'עורכי דין', '/chatbot': "צ'אטבוט", '/privacy': 'מדיניות פרטיות' }[path] || String(p);
}

function notifyChat(r, h) {
  var to = NOTIFY_EMAIL || Session.getEffectiveUser().getEmail(), tz = Session.getScriptTimeZone();
  function when(d) { return d ? Utilities.formatDate(new Date(d), tz, 'dd/MM/yyyy HH:mm') : ''; }
  var visits = Number(r[C.visits]) || 0;
  var who = h.name || h.phone || h.email || (visits > 1 ? 'גולש חוזר' : 'גולש ללא פרטים');
  var rows = [
    ['שם', h.name || 'לא השאיר/ה'],
    ['טלפון', h.phone || 'לא השאיר/ה'],
    ['דוא״ל', h.email],
    ['מתי', when(r[C.start])],
    ['עמוד', pageName(r[C.page])],
    ['הגיע/ה מ', r[C.source]],
    ['מכשיר', r[C.device]],
    ['עיר משוערת', r[C.city]],
    ['ביקור באתר', visits ? 'מספר ' + visits + (visits > 1 && r[C.first] ? ' (הראשון: ' + when(r[C.first]) + ')' : '') : 'לא ידוע (לא אישר/ה עוגייה)'],
    ['עמודים שנצפו', String(r[C.pages]).split(', ').map(pageName).join(' · ')],
    ['שיחות קודמות', h.earlier.length ? h.earlier.length + ' (האחרונה: ' + when(h.earlier[0][C.start]) + ')' : '']
  ].filter(function (x) { return x[1]; });
  var td = 'padding:8px 12px;border-bottom:1px solid #e6e8f0;';
  var html = '<div dir="rtl" style="font-family:Arial,Helvetica,sans-serif;font-size:16px;color:#0e1430;max-width:600px">' +
    '<p style="margin:0 0 14px;font-size:18px;font-weight:bold">שיחה בצ\'אטבוט של האתר</p>' +
    '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;border:1px solid #e6e8f0">' +
    rows.map(function (x) { return '<tr><td style="' + td + 'color:#5a6384;white-space:nowrap">' + esc(x[0]) + '</td><td style="' + td + 'font-weight:bold">' + esc(x[1]) + '</td></tr>'; }).join('') +
    '</table><p style="margin:18px 0 8px;font-weight:bold">השיחה</p>' +
    String(r[C.text]).split('\n').map(function (line) {
      return '<p style="margin:0 0 8px;padding:8px 12px;border-radius:8px;background:' + (line.indexOf('גולש:') === 0 ? '#eef1fb' : '#f6f7fa') + '">' + esc(line) + '</p>';
    }).join('') +
    '<p style="margin:14px 0 0;font-size:13px;color:#5a6384">השיחה נשמרה גם בגיליון, בלשונית "' + esc(CHAT_SHEET_NAME) + '".</p></div>';
  var text = rows.map(function (x) { return x[0] + ': ' + x[1]; }).join('\n') + '\n\n' + r[C.text];
  var mail = { to: to, subject: 'שיחה בצ\'אטבוט: ' + who, body: text, htmlBody: html, name: BUSINESS_NAME };
  if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(h.email)) mail.replyTo = h.email;
  MailApp.sendEmail(mail);
}

function notify(lead) {
  var to = NOTIFY_EMAIL || Session.getEffectiveUser().getEmail();
  var rows = [
    ['שם', lead.name],
    ['שם העסק', lead.business],
    ['טלפון', lead.phone],
    ['דוא״ל', lead.email],
    ['מתעניין/ת ב', lead.pkg]
  ].filter(function (r) { return r[1]; });

  var htmlRows = rows.map(function (r) {
    return '<tr><td style="padding:10px 14px;border-bottom:1px solid #e6e8f0;color:#5a6384;white-space:nowrap">' + esc(r[0]) +
      '</td><td style="padding:10px 14px;border-bottom:1px solid #e6e8f0;font-weight:bold;color:#0e1430">' + esc(r[1]) + '</td></tr>';
  }).join('');

  var html =
    '<div dir="rtl" style="font-family:Arial,Helvetica,sans-serif;font-size:16px;color:#0e1430;max-width:520px">' +
    '<p style="margin:0 0 14px;font-size:18px;font-weight:bold">פנייה חדשה מדף הנחיתה</p>' +
    '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;border:1px solid #e6e8f0;border-radius:8px">' + htmlRows + '</table>' +
    '<p style="margin:14px 0 0;font-size:13px;color:#5a6384">הפנייה נשמרה גם בגיליון הלידים.</p>' +
    '</div>';

  var text = 'פנייה חדשה מדף הנחיתה\n\n' + rows.map(function (r) { return r[0] + ': ' + r[1]; }).join('\n');

  var mail = { to: to, subject: 'פנייה חדשה: ' + lead.name, body: text, htmlBody: html, name: BUSINESS_NAME };
  if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(lead.email)) mail.replyTo = lead.email;
  MailApp.sendEmail(mail);
}

function clean(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

// Stops a value from being run as a spreadsheet formula.
function cell(v) {
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

// Keeps a phone or an id as text: Sheets would otherwise turn 052... into a number and drop the leading zero.
function asText(v) {
  return v === '' ? '' : "'" + v;
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
