/**
 * AthenAI lead backend (Google Apps Script, bound to a Google Sheet).
 *
 * Every form submission is (1) saved as a row in the "לידים" sheet and
 * (2) emailed to the business owner from the owner's own Google account.
 *
 * Chat conversations from the site's AI chat are kept in the "שיחות צ'אט" sheet, one row per conversation,
 * and emailed once the visitor has been quiet for CHAT_IDLE_MINUTES. This needs setup() to be run once from the editor.
 *
 * "לקוחות" keeps one row per person, updated on every inquiry. Status, deal amount and notes are the owner's own columns
 * and are never overwritten. "פעילות באתר" holds visits, WhatsApp / phone clicks and unfinished forms of visitors who
 * accepted the cookie notice.
 *
 * Deploy: Extensions > Apps Script > paste this file > Deploy > New deployment >
 * Web app > Execute as: Me > Who has access: Anyone. Use the /exec URL in the site.
 */

// Leave empty to notify the account that owns this script. Set to send elsewhere.
var NOTIFY_EMAIL = '';
var BUSINESS_NAME = 'AthenAI Technologies';
var SHEET_NAME = 'לידים';
var HEADERS = ['תאריך', 'שם', 'שם העסק', 'טלפון', 'דוא״ל', 'מתעניין/ת ב', 'עמוד', 'מזהה גולש', 'מקור הגעה', 'מקור ראשון', 'מילת מפתח', 'מודעה', 'מזהה לחיצה'];
var CHAT_SHEET_NAME = "שיחות צ'אט";
var CHAT_HEADERS = ['התחלה', 'הודעה אחרונה', 'שם', 'טלפון', 'דוא״ל', 'עמוד', 'מקור הגעה', 'מכשיר', 'עיר משוערת', 'ביקור מספר', 'ביקור ראשון', 'עמודים שנצפו', 'מספר הודעות', 'השיחה', 'מייל נשלח', 'מזהה גולש', 'מזהה שיחה', 'מילת מפתח'];
var C = { start: 0, last: 1, name: 2, phone: 3, email: 4, page: 5, source: 6, device: 7, city: 8, visits: 9, first: 10, pages: 11, count: 12, text: 13, mailed: 14, visitor: 15, id: 16, keyword: 17 };
var CUSTOMER_SHEET_NAME = 'לקוחות';
var CUSTOMER_HEADERS = ['סטטוס', 'סכום עסקה (₪)', 'הערות', 'שם', 'טלפון', 'דוא״ל', 'שם העסק', 'מתעניין/ת ב', 'מה כתב/ה', 'איך פנה/תה', 'מקור הגעה', 'מקור ראשון', 'מילת מפתח', 'מודעה', 'עמוד', 'פנייה ראשונה', 'פנייה אחרונה', 'מספר פניות', 'מזהה גולש'];
var K = { status: 0, name: 3, phone: 4, email: 5, business: 6, pkg: 7, text: 8, how: 9, source: 10, first: 11, keyword: 12, ad: 13, page: 14, since: 15, last: 16, count: 17, visitor: 18 };
var STATUSES = ['חדש', 'בשיחה', 'נשלחה הצעה', 'נסגרה עסקה', 'לא רלוונטי'];
var EVENT_SHEET_NAME = 'פעילות באתר';
var EVENT_HEADERS = ['מתי', 'פעולה', 'פירוט', 'עמוד', 'מקור הגעה', 'מילת מפתח', 'מכשיר', 'ביקור מספר', 'מזהה גולש', 'מזהה צפייה'];
var EVENTS = { visit: 'ביקור', whatsapp_click: 'לחיצה על וואטסאפ', phone_click: 'לחיצה על טלפון', form_abandon: 'התחיל טופס ולא שלח', lead_form_submit: 'שלח טופס' };
var FIELDS = { name: 'עצר בשדה שם', phone: 'עצר בשדה טלפון', pkg: 'עצר בבחירת השירות', qform: 'טופס מהיר', form: 'טופס תחתון' };
var CHAT_IDLE_MINUTES = 10;
var MAX_TRANSCRIPT = 45000; // a sheet cell holds up to 50,000 characters

function doPost(e) {
  try {
    var p = (e && e.parameter) || {};
    if (p._honey) return json({ ok: true }); // bot trap: pretend success, save nothing
    if (p.kind === 'chat') return json(saveChatTurn(p));
    if (p.kind === 'event') return json(saveEvent(p));

    var lead = {
      name: clean(p.name, 80),
      business: clean(p.business, 120),
      phone: clean(p.phone, 30),
      email: clean(p.email, 120),
      pkg: clean(p.package, 80),
      page: clean(p.page, 200),
      visitor: clean(p.visitor, 24),
      source: clean(p.source, 120),
      firstSource: clean(p.first_source, 120),
      keyword: clean(p.keyword, 60),
      ad: clean(p.ad, 100),
      click: clean(p.click, 120)
    };
    if (!lead.name || (!lead.phone && !lead.email)) return json({ ok: false, error: 'missing' });

    var lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      var sheet = getSheet();
      sheet.appendRow([new Date(), cell(lead.name), cell(lead.business), asText(lead.phone), cell(lead.email), cell(lead.pkg), cell(lead.page), asText(lead.visitor),
        cell(lead.source), cell(lead.firstSource), cell(lead.keyword), cell(lead.ad), asText(lead.click)]);
      // The lead itself is saved; a problem in the customers sheet must not turn it into an error for the visitor.
      try { saveCustomer(lead, new Date()); } catch (custErr) { console.error('customer failed: ' + custErr); }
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

function getSheet() { return openSheet(SHEET_NAME, HEADERS); }
function getChatSheet() { return openSheet(CHAT_SHEET_NAME, CHAT_HEADERS); }
function getEventSheet() { return openSheet(EVENT_SHEET_NAME, EVENT_HEADERS); }
function getCustomerSheet() {
  return openSheet(CUSTOMER_SHEET_NAME, CUSTOMER_HEADERS, function (sheet) {
    var rule = SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).setAllowInvalid(true).build();
    sheet.getRange(2, K.status + 1, sheet.getMaxRows() - 1, 1).setDataValidation(rule);
  });
}

// Opens a sheet, creating it when missing. New columns are only ever added at the end, so an older sheet just gets the missing titles.
function openSheet(name, headers, onCreate) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.setRightToLeft(true);
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    if (onCreate) onCreate(sheet);
    return sheet;
  }
  var titles = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  headers.forEach(function (h, i) { if (titles[i] === '') sheet.getRange(1, i + 1).setValue(h).setFontWeight('bold'); });
  return sheet;
}

/** Run once from the editor (safe to repeat): creates the sheets, fills "לקוחות" from past leads, and starts the timer that emails finished conversations. */
function setup() {
  getChatSheet();
  getEventSheet();
  if (getCustomerSheet().getLastRow() < 2) {
    getSheet().getDataRange().getValues().slice(1).forEach(function (l) {
      if (!l[3] && !l[4]) return;
      // Older rows lost the phone's leading 0.
      saveCustomer({ name: l[1], business: l[2], phone: String(l[3]).replace(/^(?=5\d{8}$)/, '0'), email: l[4], pkg: l[5], page: l[6], visitor: l[7], source: l[8], firstSource: l[9], keyword: l[10], ad: l[11] }, new Date(l[0]));
    });
  }
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'mailFinishedChats') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('mailFinishedChats').timeBased().everyMinutes(5).create();
}

// 052-426-8076, 0524268076 and +972524268076 are the same person.
function phoneKey(v) {
  return String(v || '').replace(/\D/g, '').replace(/^(00)?972/, '').replace(/^0+/, '');
}

// One row per person: found by phone, then email, then the same browser when that row has no conflicting detail.
function saveCustomer(lead, when) {
  var sheet = getCustomerSheet(), rows = sheet.getDataRange().getValues(), at = -1, i;
  var phone = phoneKey(lead.phone), email = String(lead.email || '').toLowerCase();
  function find(test) { for (i = rows.length - 1; i > 0 && at < 0; i--) if (test(rows[i])) at = i; }
  if (phone) find(function (r) { return phoneKey(r[K.phone]) === phone; });
  if (email) find(function (r) { return String(r[K.email]).toLowerCase() === email; });
  if (lead.visitor) find(function (r) { return r[K.visitor] === lead.visitor && !(phone && r[K.phone]) && !(email && r[K.email]); });

  // Chat leads arrive as "צ'אט באתר | summary | address".
  var parts = String(lead.page || '').split(' | '), chat = parts[0] === "צ'אט באתר";
  var how = chat ? "צ'אט" : /#top-form$/.test(lead.page) ? 'טופס מהיר' : 'טופס תחתון';
  var text = chat ? parts.slice(1).filter(function (x) { return !/^https?:/.test(x); }).join(' | ') : '';
  var page = pageName(chat ? parts[parts.length - 1] : String(lead.page || '').replace(/#.*$/, ''));
  if (chat && !/^https?:/.test(parts[parts.length - 1])) page = '';

  if (at < 0) {
    var row = CUSTOMER_HEADERS.map(function () { return ''; });
    row[K.status] = STATUSES[0]; row[K.name] = cell(lead.name); row[K.phone] = asText(lead.phone); row[K.email] = cell(lead.email);
    row[K.business] = cell(lead.business); row[K.pkg] = cell(lead.pkg); row[K.text] = cell(text); row[K.how] = how;
    row[K.source] = cell(lead.source || ''); row[K.first] = cell(lead.firstSource || ''); row[K.keyword] = cell(lead.keyword || ''); row[K.ad] = cell(lead.ad || '');
    row[K.page] = cell(page); row[K.since] = when; row[K.last] = when; row[K.count] = 1; row[K.visitor] = asText(lead.visitor || '');
    sheet.appendRow(row);
    return;
  }
  // Known person: fill what was missing, refresh the latest inquiry, leave status, amount and notes alone.
  var old = rows[at];
  function put(k, v) { sheet.getRange(at + 1, k + 1).setValue(v); }
  [[K.name, cell(lead.name)], [K.phone, asText(lead.phone)], [K.email, cell(lead.email)], [K.business, cell(lead.business)], [K.source, cell(lead.source || '')],
    [K.first, cell(lead.firstSource || '')], [K.keyword, cell(lead.keyword || '')], [K.ad, cell(lead.ad || '')], [K.visitor, asText(lead.visitor || '')]
  ].forEach(function (f) { if (f[1] && old[f[0]] === '') put(f[0], f[1]); });
  if (lead.pkg) put(K.pkg, cell(lead.pkg));
  if (text) put(K.text, cell(text));
  if (String(old[K.how]).split(', ').indexOf(how) < 0) put(K.how, old[K.how] ? old[K.how] + ', ' + how : how);
  put(K.last, when);
  put(K.count, (Number(old[K.count]) || 1) + 1);
}

// A visit, a click or a form that was started. A form has one row per page view, so "started" turns into "sent" if it is sent later.
function saveEvent(p) {
  var name = clean(p.event, 30), view = clean(p.view, 32);
  if (!EVENTS.hasOwnProperty(name) || !/^[a-f0-9]{24}$/.test(clean(p.visitor, 24))) return { ok: false, error: 'bad_event' };
  if (view && !/^[a-f0-9]{24}-q?form$/.test(view)) return { ok: false, error: 'bad_event' };
  var detail = clean(p.detail, 60);
  if (name === 'form_abandon') detail = (FIELDS[view.slice(25)] || '') + ': ' + (FIELDS[detail] || detail);
  else if (name === 'lead_form_submit') detail = FIELDS[detail] || detail;
  else if (detail) detail = /wa-float/.test(detail) ? 'כפתור צף' : /btn/.test(detail) ? 'כפתור בדף' : 'אזור יצירת קשר';
  var row = [new Date(), EVENTS[name], cell(detail), cell(pageName(clean(p.page, 100))), cell(clean(p.source, 120)), cell(clean(p.keyword, 60)),
    cell(clean(p.device, 20)), Number(p.visits) || '', asText(clean(p.visitor, 24)), asText(view)];
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = getEventSheet(), last = sheet.getLastRow(), at = -1;
    if (view && last > 1) {
      var from = Math.max(2, last - 499), seen = sheet.getRange(from, 1, last - from + 1, EVENT_HEADERS.length).getValues();
      for (var i = seen.length - 1; i >= 0; i--) if (seen[i][9] === view) { at = from + i; if (seen[i][1] === EVENTS.lead_form_submit) return { ok: true }; break; }
    }
    sheet.getRange(at > 0 ? at : last + 1, 1, 1, row.length).setValues([row]);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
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
      [C.device, p.device, 20], [C.city, p.city, 80], [C.visits, p.visits, 6], [C.pages, p.pages, 300], [C.visitor, p.visitor, 24], [C.keyword, p.keyword, 60]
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
    ['מילת מפתח', r[C.keyword]],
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
    ['מתעניין/ת ב', lead.pkg],
    ['הגיע/ה מ', lead.source],
    ['מילת מפתח', lead.keyword],
    ['מודעה', lead.ad]
  ].filter(function (r) { return r[1]; });

  var htmlRows = rows.map(function (r) {
    return '<tr><td style="padding:10px 14px;border-bottom:1px solid #e6e8f0;color:#5a6384;white-space:nowrap">' + esc(r[0]) +
      '</td><td style="padding:10px 14px;border-bottom:1px solid #e6e8f0;font-weight:bold;color:#0e1430">' + esc(r[1]) + '</td></tr>';
  }).join('');

  var html =
    '<div dir="rtl" style="font-family:Arial,Helvetica,sans-serif;font-size:16px;color:#0e1430;max-width:520px">' +
    '<p style="margin:0 0 14px;font-size:18px;font-weight:bold">פנייה חדשה מדף הנחיתה</p>' +
    '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;border:1px solid #e6e8f0;border-radius:8px">' + htmlRows + '</table>' +
    '<p style="margin:14px 0 0;font-size:13px;color:#5a6384">הפנייה נשמרה גם בגיליון, ובלשונית "' + esc(CUSTOMER_SHEET_NAME) + '" אפשר לעדכן סטטוס וסכום עסקה.</p>' +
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
