// Sheet-backed store. Pure functions over a Spreadsheet object (ss).
// Shared global scope with Code.js and Setup.js (Apps Script loads all files together).

var TZ = 'Asia/Bangkok';

var FIELDS = {
  settings: ['key', 'value'],
  overrides: ['key', 'value'],
  wallets: ['id', 'name', 'type', 'role', 'bank', 'accountHints', 'openingBalance', 'archived'],
  categories: ['id', 'name', 'parentId', 'emoji', 'color', 'kind', 'archived'],
  txs: ['id', 'date', 'kind', 'amount', 'walletId', 'toWalletId', 'fee', 'categoryId', 'billId',
    'incomeKind', 'refundOf', 'friendId', 'splits', 'merchant', 'note', 'createdAt', 'deleted'],
  friends: ['id', 'name', 'accountHints', 'remindAfterDays', 'remindEveryDays', 'deleted'],
  bills: ['id', 'month', 'name', 'estimate', 'dueDay', 'categoryId', 'walletId', 'paidTxId', 'deleted'],
  pending: ['id', 'key', 'reason', 'toWalletId', 'fromWalletId', 'amount', 'status', 'txId', 'createdAt']
};

var LIST_TABLES = ['wallets', 'categories', 'txs', 'friends', 'bills', 'pending'];
var NUMERIC_FIELDS = ['openingBalance', 'amount', 'fee', 'estimate', 'dueDay', 'remindAfterDays', 'remindEveryDays'];
var BOOL_FIELDS = ['archived', 'deleted'];
var JSON_FIELDS = ['splits'];
var NUMERIC_SETTING_KEYS = ['weeklyCeiling', 'expectedSalary'];

function isKeyed_(table) { return table === 'settings' || table === 'overrides'; }
function keyField_(table) { return isKeyed_(table) ? 'key' : 'id'; }
function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]'; }

function getSheet_(ss, table) {
  var sheet = ss.getSheetByName(table);
  if (!sheet) throw new Error('missing sheet: ' + table + ' (run setup())');
  return sheet;
}

// Sheets may auto-convert 'YYYY-MM-DD' / 'YYYY-MM' text to Date cells; convert back.
function decodeCell_(field, v) {
  if (v === '' || v === null || v === undefined) return undefined;
  if (isDate_(v)) {
    return Utilities.formatDate(v, TZ, field === 'month' ? 'yyyy-MM' : 'yyyy-MM-dd');
  }
  if (NUMERIC_FIELDS.indexOf(field) >= 0) return Number(v);
  if (BOOL_FIELDS.indexOf(field) >= 0) return v === true || String(v).toLowerCase() === 'true';
  if (JSON_FIELDS.indexOf(field) >= 0) {
    if (typeof v !== 'string') return v;
    try { return JSON.parse(v); } catch (e) { return undefined; }
  }
  return v;
}

function encodeCell_(v) {
  if (v === undefined || v === null) return '';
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
      var v = decodeCell_(fields[j], values[i][j]);
      if (v !== undefined) row[fields[j]] = v;
    }
    if (row[keyField_(table)] !== undefined) out.push(row);
  }
  return out;
}

function pullAll(ss) {
  var data = { settings: {}, overrides: {} };
  readTable_(ss, 'settings').forEach(function (r) {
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

// Caller must hold the script lock. Replaces the whole row for an existing key, appends otherwise.
function upsertRows(ss, table, rows) {
  var fields = FIELDS[table];
  var k = keyField_(table);
  var keyCol = fields.indexOf(k);
  var sheet = getSheet_(ss, table);
  var values = sheet.getDataRange().getValues();
  var data = values.slice(1).filter(function (r) { return r[keyCol] !== '' && r[keyCol] !== undefined; });
  var index = {};
  data.forEach(function (r, i) { index[String(r[keyCol])] = i; });
  rows.forEach(function (row) {
    var cells = fields.map(function (f) { return encodeCell_(row[f]); });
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
