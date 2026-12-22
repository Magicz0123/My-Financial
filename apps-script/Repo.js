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
  if (NUMERIC_FIELDS.indexOf(field) >= 0) return Number(v);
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
      if (v !== undefined) row[fields[j]] = v;
    }
    if (row[keyField_(table)] !== undefined) out.push(row);
  }
  return out;
}

function jsonObjectOrUndefined_(v) {
  var o = v;
  if (typeof v === 'string') {
    try { o = JSON.parse(v); } catch (e) { return undefined; }
  }
  return o && typeof o === 'object' && !Array.isArray(o) ? o : undefined;
}

function pullAll(ss) {
  var data = { settings: {}, overrides: {} };
  readTable_(ss, 'settings').forEach(function (r) {
    if (JSON_SETTING_KEYS.indexOf(r.key) >= 0) {
      var o = jsonObjectOrUndefined_(r.value);
      if (o !== undefined) data.settings[r.key] = o;
      return;
    }
    data.settings[r.key] = NUMERIC_SETTING_KEYS.indexOf(r.key) >= 0 ? Number(r.value) : r.value;
  });
  readTable_(ss, 'overrides').forEach(function (r) {
    // a cleared override is stored as an empty value: omit it so it is not read back as 0
    if (r.value === undefined || r.value === '' || r.value === null) return;
    var n = Number(r.value);
    if (!isNaN(n)) data.overrides[r.key] = n;
  });
  LIST_TABLES.forEach(function (t) { data[t] = readTable_(ss, t); });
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
  var index = {};
  data.forEach(function (r, i) {
    if (r[keyCol] !== '') index[String(r[keyCol])] = i;
  });
  rows.forEach(function (row) {
    var cells = fields.map(function (f) { return encodeCell_(row[f], table); });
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
  }
  return rows.length;
}
