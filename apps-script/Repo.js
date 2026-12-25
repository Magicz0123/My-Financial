// Sheet-backed store. Pure functions over a Spreadsheet object (ss).
// Shared global scope with Code.js and Setup.js (Apps Script loads all files together).

var TZ = 'Asia/Bangkok';

var FIELDS = {
  settings: ['key', 'value'],
  overrides: ['key', 'value'],
  wallets: ['id', 'name', 'type', 'role', 'bank', 'accountHints', 'openingBalance', 'archived'],
  categories: ['id', 'name', 'parentId', 'emoji', 'color', 'kind', 'archived', 'deductionType'],
  txs: ['id', 'date', 'kind', 'amount', 'walletId', 'toWalletId', 'fee', 'categoryId', 'billId',
    'incomeKind', 'refundOf', 'friendId', 'splits', 'merchant', 'note', 'createdAt', 'deleted'],
  friends: ['id', 'name', 'accountHints', 'remindAfterDays', 'remindEveryDays', 'deleted'],
  bills: ['id', 'month', 'name', 'estimate', 'dueDay', 'categoryId', 'walletId', 'paidTxId', 'deleted'],
  pending: ['id', 'key', 'reason', 'toWalletId', 'fromWalletId', 'amount', 'status', 'txId', 'createdAt'],
  // Stock tables: every number is stored and read back as exact TEXT (never Number), see STOCK_TABLES.
  stock_events: ['id', 'date', 'kind', 'market', 'symbol', 'shares', 'price', 'amount', 'thb', 'usd', 'rate',
    'rateSource', 'commission', 'vat', 'otherFee', 'feeCurrency', 'promoFree', 'gross', 'whtRate', 'wht', 'net',
    'companyTaxRate', 'ratioFrom', 'ratioTo', 'walletId', 'orderRef', 'estimated', 'note', 'createdAt', 'deleted'],
  stock_inbox: ['id', 'createdAt', 'status', 'draft', 'warnings', 'imageHash']
};
var STOCK_TABLES = ['stock_events', 'stock_inbox'];

var LIST_TABLES = ['wallets', 'categories', 'txs', 'friends', 'bills', 'pending', 'stock_events', 'stock_inbox'];
var NUMERIC_FIELDS = ['openingBalance', 'amount', 'fee', 'estimate', 'dueDay', 'remindAfterDays', 'remindEveryDays'];
var BOOL_FIELDS = ['archived', 'deleted', 'promoFree', 'estimated'];
var JSON_FIELDS = ['splits', 'draft', 'warnings'];
var NUMERIC_SETTING_KEYS = ['weeklyCeiling', 'expectedSalary'];
// Settings whose value is an object: stored as JSON text by encodeCell_, parsed back on pull (a bad cell is omitted).
var JSON_SETTING_KEYS = ['deductionCaps'];

function isKeyed_(table) { return table === 'settings' || table === 'overrides'; }
function keyField_(table) { return isKeyed_(table) ? 'key' : 'id'; }
function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]'; }

function isStock_(table) { return STOCK_TABLES.indexOf(table) >= 0; }

// Creates a missing stock tab (plain-text format + header) so a phase-1 sheet works without re-running setup().
// insertSheet can race with a concurrent request that just created the tab: then use that one.
function getOrCreateSheet_(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (sheet) return sheet;
  try {
    return ss.insertSheet(name);
  } catch (e) {
    sheet = ss.getSheetByName(name);
    if (sheet) return sheet;
    throw e;
  }
}

function ensureTable_(ss, table) {
  var sheet = ss.getSheetByName(table);
  if (sheet) return sheet;
  sheet = getOrCreateSheet_(ss, table);
  var n = FIELDS[table].length;
  sheet.getRange(1, 1, sheet.getMaxRows(), n).setNumberFormat('@');
  sheet.getRange(1, 1, 1, n).setValues([FIELDS[table]]);
  return sheet;
}

function getSheet_(ss, table) {
  var sheet = ss.getSheetByName(table);
  if (!sheet && isStock_(table)) return ensureTable_(ss, table);
  if (!sheet) throw new Error('missing sheet: ' + table + ' (run setup())');
  return sheet;
}

// Sheets may auto-convert 'YYYY-MM-DD' / 'YYYY-MM' text to Date cells; convert back.
function decodeCell_(field, v, table) {
  if (v === '' || v === null || v === undefined) return undefined;
  if (isDate_(v)) {
    return Utilities.formatDate(v, TZ, field === 'month' ? 'yyyy-MM' : 'yyyy-MM-dd');
  }
  if (isStock_(table) && JSON_FIELDS.indexOf(field) < 0 && BOOL_FIELDS.indexOf(field) < 0) return String(v);
  if (NUMERIC_FIELDS.indexOf(field) >= 0) return isMoney_(table, field) ? v : toNumber_(v); // money: humanIn_
  if (BOOL_FIELDS.indexOf(field) >= 0) return v === true || String(v).toLowerCase() === 'true';
  if (JSON_FIELDS.indexOf(field) >= 0) {
    if (typeof v !== 'string') return v;
    try { return JSON.parse(v); } catch (e) { return undefined; }
  }
  return v;
}

function encodeCell_(v, table) {
  if (v === undefined || v === null) return '';
  if (isStock_(table) && typeof v === 'number') return String(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

function readTable_(ss, table) {
  var fields = FIELDS[table];
  var values = getSheet_(ss, table).getDataRange().getValues();
  var out = [];
  for (var i = 1; i < values.length; i++) {
    var row = {};
    for (var j = 0; j < fields.length; j++) {
      var v = decodeCell_(fields[j], values[i][j], table);
      if (v !== undefined) v = humanIn_(table, fields[j], v);
      if (v !== undefined) row[fields[j]] = v;
    }
    if (row[keyField_(table)] !== undefined && complete_(table, row)) out.push(row);
  }
  return table === 'categories' ? categoriesIn_(out) : out;
}

function jsonObjectOrUndefined_(v) {
  var o = v;
  if (typeof v === 'string') {
    try { o = JSON.parse(v); } catch (e) { return undefined; }
  }
  return o && typeof o === 'object' && !Array.isArray(o) ? o : undefined;
}

function pullAll(ss) {
  fillMissingIds(ss);
  var data = { settings: {}, overrides: {} };
  readTable_(ss, 'settings').forEach(function (r) {
    if (JSON_SETTING_KEYS.indexOf(r.key) >= 0) {
      var o = jsonObjectOrUndefined_(r.value);
      if (o !== undefined) data.settings[r.key] = o;
      return;
    }
    data.settings[r.key] = settingIn_(r.key, r.value);
  });
  readTable_(ss, 'overrides').forEach(function (r) {
    // a cleared override is stored as an empty value: omit it so it is not read back as 0
    if (r.value === undefined || r.value === '' || r.value === null) return;
    var n = toSatang_(r.value);
    if (!isNaN(n)) data.overrides[r.key] = n;
  });
  LIST_TABLES.forEach(function (t) { data[t] = readTable_(ss, t); });
  resolveNames_(data);
  return data;
}

// Returns an error string or null.
function validateUpsert_(table, rows) {
  if (!FIELDS.hasOwnProperty(table) || !Array.isArray(rows)) return 'bad_request';
  var k = keyField_(table);
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!r || typeof r !== 'object' || typeof r[k] !== 'string' || r[k] === '') return 'bad_request';
  }
  return null;
}

// A tab created by an older version has fewer header cells (e.g. categories before 'deductionType').
// Write only the missing names into BLANK header cells (plain-text format for that column); never touch
// a non-blank header cell or any data row. Returns nothing.
function extendHeader_(sheet, table, header) {
  var fields = FIELDS[table];
  for (var j = 0; j < fields.length; j++) {
    var cur = header[j];
    if (cur !== '' && cur !== undefined && cur !== null) continue;
    sheet.getRange(1, j + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
    sheet.getRange(1, j + 1, 1, 1).setValues([[fields[j]]]);
  }
}

// Caller must hold the script lock. Replaces the whole row for an existing key, appends otherwise.
// Every existing data row keeps its own sheet row (blank rows and rows without a key included), so the
// rewrite of rows 2..N never shifts rows up and never leaves a stale copy of the old last row behind.
// A key already present on several rows (older sheets): the LAST occurrence is updated, the same row the
// app keeps on pull (it stores pulled rows by key, later rows overwrite earlier ones); earlier copies stay.
function upsertRows(ss, table, rows) {
  var fields = FIELDS[table];
  var k = keyField_(table);
  var keyCol = fields.indexOf(k);
  var sheet = getSheet_(ss, table);
  var values = sheet.getDataRange().getValues();
  extendHeader_(sheet, table, values[0] || []);
  // setValues needs exactly fields.length cells per row: pad short rows (older, narrower tab) and drop
  // cells beyond our columns (those columns are not written, so they stay as they are in the sheet).
  var data = values.slice(1).map(function (r) {
    var out = [];
    for (var j = 0; j < fields.length; j++) {
      var v = r ? r[j] : '';
      out.push(v === undefined || v === null ? '' : v);
    }
    return out;
  });
  // blank rows after the last own row (e.g. beside the guide in 'bills') are free: new rows start there
  while (data.length && data[data.length - 1].every(function (v) { return v === ''; })) data.pop();
  var count = rows.length;
  if (table === 'categories') rows = categoriesOut_(data, rows);
  if (isKeyed_(table)) rows = rows.map(function (r) { return keyedOut_(table, r); });
  var index = {};
  data.forEach(function (r, i) {
    if (r[keyCol] !== '') index[String(r[keyCol])] = i;
  });
  rows.forEach(function (row) {
    var cells = fields.map(function (f) { return encodeCell_(humanOut_(table, f, row[f]), table); });
    var key = String(row[k]);
    if (index.hasOwnProperty(key)) data[index[key]] = cells;
    else { index[key] = data.length; data.push(cells); }
  });
  if (data.length) {
    var max = sheet.getMaxRows();
    var needed = data.length + 1 - max;
    if (needed > 0) {
      sheet.insertRowsAfter(max, needed);
      sheet.getRange(max + 1, 1, needed, fields.length).setNumberFormat('@');
    }
    sheet.getRange(2, 1, data.length, fields.length).setValues(data);
    if (table === 'categories') paintDots_(sheet, 2, data.length);
  }
  return count;
}

// ===== What people see in the sheet <-> what the app uses =====
// The sheet is written for people, the app keeps its own shapes. This file is the only translator:
//   money      sheet = baht (45 or 1,250.50)       app = satang (4500)
//   wallets    sheet = Bank / Extra_Income / None   app = bank / extra / (absent)
//   categories sheet = name: main group, parentId: sub name, emoji: a dot in the category's colour
//              app   = one row per main group + sub rows pointing at it by id
// Stock tabs are never translated (exact slip text).

var MONEY_FIELDS = ['openingBalance', 'amount', 'fee', 'estimate'];
var ID_TABLES = ['txs', 'wallets', 'categories', 'bills', 'friends', 'stock_events'];
var ID_PREFIX = { txs: 't-', wallets: 'w-', categories: 'cat-', bills: 'b-', friends: 'f-', stock_events: 'se-' };
// A row typed by hand reaches the app only when these cells are filled.
var NEEDED = { txs: ['date', 'kind', 'amount'], wallets: ['name'], categories: ['name'], bills: ['month', 'name', 'estimate', 'dueDay'], friends: ['name'] };
var DOT = '●';
var MAIN = 'main:'; // id of a main group that has no row of its own: 'main:' + id of its first sub row
var WORDS = {
  type: { cash: 'Cash', bank: 'Bank', ewallet: 'E-Wallet' },
  role: { normal: 'Normal', savings: 'Savings', extra: 'Extra_Income', investment: 'Investment' }
};

function isMoney_(table, field) { return !isStock_(table) && MONEY_FIELDS.indexOf(field) >= 0; }
function toNumber_(v) { return typeof v === 'number' ? v : Number(String(v).replace(/[,฿\s]/g, '')); }
function toSatang_(v) { return Math.round(toNumber_(v) * 100); }
function toBaht_(v) { return typeof v === 'number' && isFinite(v) ? String(v / 100) : v; }

function convertSplits_(v, f) {
  if (!Array.isArray(v)) return v;
  return v.map(function (x) {
    var o = {};
    for (var k in x) o[k] = k === 'amount' ? f(x[k]) : x[k];
    return o;
  });
}

function wordKey_(field, v) {
  var s = String(v).toLowerCase().replace(/[^a-z]/g, '');
  if (field === 'role') return s === 'extraincome' ? 'extra' : s === 'saving' ? 'savings' : s;
  return s;
}

// one decoded cell -> app value
function humanIn_(table, field, v) {
  if (isMoney_(table, field)) return toSatang_(v);
  if (table === 'txs' && field === 'splits') return convertSplits_(v, toSatang_);
  if (table === 'wallets') {
    if (WORDS[field]) return wordKey_(field, v);
    if (field === 'bank') return String(v).toLowerCase() === 'none' ? undefined : v;
  }
  if (field === 'kind' && (table === 'txs' || table === 'categories')) return String(v).trim().toLowerCase();
  return v;
}

// app value -> sheet value (before encodeCell_)
function humanOut_(table, field, v) {
  if (table === 'wallets' && field === 'bank' && !v) return 'None';
  if (v === undefined || v === null) return v;
  if (isMoney_(table, field)) return toBaht_(v);
  if (table === 'txs' && field === 'splits') return convertSplits_(v, function (x) { return x / 100; });
  if (table === 'wallets' && WORDS[field]) return WORDS[field][v] || v;
  if (table === 'categories' && field === 'emoji') return DOT;
  if (table === 'categories' && field === 'kind') return v === 'income' ? 'Income' : v;
  return v;
}

function settingIn_(key, v) { return NUMERIC_SETTING_KEYS.indexOf(key) >= 0 ? toSatang_(v) : v; }
function keyedOut_(table, row) {
  var money = table === 'overrides' || NUMERIC_SETTING_KEYS.indexOf(row.key) >= 0;
  return money ? { key: row.key, value: toBaht_(row.value) } : row;
}

function complete_(table, row) {
  return (NEEDED[table] || []).every(function (f) { return row[f] !== undefined && row[f] === row[f]; }); // NaN fails
}

// ---------- categories ----------
// Sheet rows (id, name = main, parentId = sub) -> app rows. A parentId that is a row id is the app's own older form.
function categoriesIn_(rows) {
  var ids = {}, mains = {}, out = [];
  rows.forEach(function (r) { ids[r.id] = true; });
  rows.forEach(function (r) { if (!r.parentId && !mains[r.name]) mains[r.name] = { id: r.id }; });
  rows.forEach(function (r) {
    var c = {};
    for (var k in r) c[k] = r[k];
    c.emoji = DOT;
    c.color = c.color || '#94A3B8';
    c.kind = c.kind || 'expense';
    if (!r.parentId || ids[r.parentId]) { out.push(c); return; }
    var m = mains[r.name];
    if (!m) {
      m = mains[r.name] = { id: MAIN + r.id, row: { id: MAIN + r.id, name: r.name, emoji: DOT, color: c.color, kind: c.kind, archived: true } };
      out.push(m.row);
    }
    if (m.row && !r.archived) m.row.archived = false;
    if (m.row) { m.types = (m.types || []).concat([r.deductionType || '']); }
    c.name = r.parentId;
    c.parentId = m.id;
    out.push(c);
  });
  for (var n in mains) {
    var t = mains[n].types;
    if (t && t[0] && t.every(function (x) { return x === t[0]; })) mains[n].row.deductionType = t[0]; // shared by the whole group
  }
  return out;
}

// Rewrites app category rows for the sheet. grid = current data rows (cells, FIELDS order); a change of a main
// group without a row of its own is written straight into every row of that group. Returns the rows still to upsert.
function categoriesOut_(grid, rows) {
  var F = FIELDS.categories, at = function (f) { return F.indexOf(f); };
  var nameOf = {};
  grid.forEach(function (r) { if (r[0] !== '') { nameOf[r[0]] = r[1]; nameOf[MAIN + r[0]] = r[1]; } });
  rows.forEach(function (r) { if (!r.parentId && String(r.id).indexOf(MAIN) !== 0) nameOf[r.id] = r.name; });
  var out = [];
  rows.forEach(function (r) {
    if (String(r.id).indexOf(MAIN) === 0) {
      var old = nameOf[r.id];
      if (old === undefined) return;
      var group = grid.filter(function (g) { return g[1] === old; }), A = at('archived'), D = at('deductionType');
      var off = function (g) { return String(g[A]).toLowerCase() === 'true'; };
      var restore = !r.archived && group.every(off), type = group[0][D] || '', shared = group.every(function (g) { return (g[D] || '') === type; }) ? type : '';
      group.forEach(function (g) {
        g[1] = r.name;
        if (r.color) g[at('color')] = r.color;
        if (r.archived) g[A] = true; else if (restore) g[A] = '';
        if ((r.deductionType || '') !== shared) g[D] = r.deductionType || '';
      });
      for (var k in nameOf) if (nameOf[k] === old) nameOf[k] = r.name;
      return;
    }
    var c = {};
    for (var f in r) c[f] = r[f];
    if (r.parentId && nameOf[r.parentId] !== undefined) { c.name = nameOf[r.parentId]; c.parentId = r.name; }
    else if (!r.parentId) {
      // a main group with its own row was renamed: its sub rows follow
      grid.forEach(function (g) { if (g[0] === r.id && !g[2]) { var was = g[1]; grid.forEach(function (x) { if (x[1] === was) x[1] = r.name; }); } });
    }
    out.push(c);
  });
  return out;
}

// The dot takes the category's colour (font colour only; no cell value changes).
function paintDots_(sheet, from, count) {
  if (count < 1) return;
  var F = FIELDS.categories, colors = sheet.getRange(from, F.indexOf('color') + 1, count, 1).getValues();
  sheet.getRange(from, F.indexOf('emoji') + 1, count, 1).setFontColors(colors.map(function (c) {
    return [/^#[0-9a-f]{6}$/i.test(String(c[0])) ? String(c[0]) : '#94A3B8'];
  }));
}

// ---------- names in place of ids (bills and txs typed by hand) ----------
function resolveNames_(data) {
  function index(rows) {
    var ids = {}, names = {};
    rows.forEach(function (r) { ids[r.id] = true; names[String(r.name).trim().toLowerCase()] = r.id; });
    return function (v) { return v === undefined || ids[v] ? v : names[String(v).trim().toLowerCase()] || v; };
  }
  var wallet = index(data.wallets), cat = index(data.categories);
  data.txs.concat(data.bills).forEach(function (r) {
    ['walletId', 'toWalletId'].forEach(function (f) { if (r[f] !== undefined) r[f] = wallet(r[f]); });
    if (r.categoryId !== undefined) r.categoryId = cat(r.categoryId);
  });
}

// ---------- ids for rows typed by hand ----------
// Fills only BLANK id cells of rows with other content (and a blank createdAt / dot). Returns how many ids were made.
function fillIds_(sheet, table, from, count) {
  var F = FIELDS[table], made = 0;
  count = Math.min(count, sheet.getMaxRows() - from + 1);
  if (count < 1) return 0;
  var rows = sheet.getRange(from, 1, count, F.length).getValues();
  rows.forEach(function (r, i) {
    if (!r.some(function (v, j) { return j > 0 && v !== '' && v !== null && v !== undefined; })) return;
    function put(field, value) {
      var j = F.indexOf(field);
      if (j >= 0 && (r[j] === '' || r[j] === undefined || r[j] === null)) { sheet.getRange(from + i, j + 1, 1, 1).setValues([[value]]); return 1; }
      return 0;
    }
    made += put('id', ID_PREFIX[table] + Utilities.getUuid().replace(/-/g, '').slice(0, 12));
    put('createdAt', new Date().toISOString());
    if (table === 'categories') put('emoji', DOT);
  });
  if (table === 'categories') paintDots_(sheet, from, count);
  return made;
}

// Simple trigger: runs by itself after every edit made by a person (computer or phone), no permission needed.
function onEdit(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet(), table = sheet.getName();
  if (ID_TABLES.indexOf(table) < 0 || e.range.getColumn() > FIELDS[table].length) return;
  var from = Math.max(2, e.range.getRow()), last = e.range.getRow() + e.range.getNumRows() - 1;
  if (last >= from) fillIds_(sheet, table, from, last - from + 1);
}

// Safety net on every pull: rows pasted or added by another tool also get an id.
function needsIds_(ss) {
  return ID_TABLES.filter(function (t) {
    var sheet = ss.getSheetByName(t);
    return sheet && sheet.getDataRange().getValues().some(function (r, i) {
      return i > 0 && (r[0] === '' || r[0] === null) && r.slice(1, FIELDS[t].length).some(function (v) { return v !== '' && v !== null && v !== undefined; });
    });
  });
}
function fillMissingIds(ss) {
  if (!needsIds_(ss).length) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) return; // next pull tries again
  try {
    needsIds_(ss).forEach(function (t) { var s = ss.getSheetByName(t); fillIds_(s, t, 2, s.getDataRange().getValues().length - 1); });
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
}
