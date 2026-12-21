// 'prices' action. The 'prices' tab holds ONLY GOOGLEFINANCE formulas (no data).
// Layout: column A, row 1 = CURRENCY:USDTHB, rows 2.. = one symbol per row (cell shows the price).
//         column D, one block of PRICE_BLOCK_ROWS rows per date: the formula spills [Date, Close] rows to D:E.
var PRICE_MAX_SYMBOLS = 50;
var PRICE_MAX_DATES = 200;
var PRICE_BLOCK_ROWS = 8;
var PRICE_LOOKBACK_DAYS = 5;
var USDTHB = 'CURRENCY:USDTHB';

function symFormula_(sym) { return '=GOOGLEFINANCE("' + sym + '","price")'; }

function dateParts_(s) { return s.split('-').map(Number); }

function dateFormula_(dateStr) {
  var p = dateParts_(dateStr);
  var from = new Date(Date.UTC(p[0], p[1] - 1, p[2] - PRICE_LOOKBACK_DAYS));
  return '=GOOGLEFINANCE("' + USDTHB + '","price",DATE(' + from.getUTCFullYear() + ',' + (from.getUTCMonth() + 1) + ',' +
    from.getUTCDate() + '),DATE(' + p[0] + ',' + p[1] + ',' + p[2] + '))';
}

function dateKeyOfFormula_(f) {
  var m = /^=GOOGLEFINANCE\("CURRENCY:USDTHB","price",DATE\(\d+,\d+,\d+\),DATE\((\d+),(\d+),(\d+)\)\)$/.exec(f);
  if (!m) return null;
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}

// Display text -> exact decimal string or null (#N/A, errors, empty, anything that is not a plain number).
function decOrNull_(display) {
  if (display === undefined || display === null) return null;
  var s = String(display).replace(/,/g, '').replace(/^\s+|\s+$/g, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? s : null;
}

function ensureRows_(sheet, n) {
  var max = sheet.getMaxRows();
  if (n > max) sheet.insertRowsAfter(max, n - max);
}

function validPricesReq_(req) {
  if (!Array.isArray(req.symbols) || !Array.isArray(req.dates)) return false;
  if (req.symbols.length > PRICE_MAX_SYMBOLS || req.dates.length > PRICE_MAX_DATES) return false;
  var i;
  for (i = 0; i < req.symbols.length; i++) {
    if (typeof req.symbols[i] !== 'string' || !/^[A-Za-z0-9:._\-]{1,32}$/.test(req.symbols[i])) return false;
  }
  for (i = 0; i < req.dates.length; i++) {
    if (typeof req.dates[i] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(req.dates[i])) return false;
    var p = dateParts_(req.dates[i]);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    if (d.getUTCMonth() !== p[1] - 1 || d.getUTCDate() !== p[2]) return false;
  }
  return true;
}

function pricesAction_(ss, req) {
  if (!validPricesReq_(req)) return { ok: false, error: 'bad_request' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) return { ok: false, error: 'busy' };
  try {
    var sheet = ss.getSheetByName('prices') || ss.insertSheet('prices');
    var lastRow = Math.max(sheet.getLastRow(), 1);
    ensureRows_(sheet, lastRow);

    // existing symbol rows (column A) and date blocks (column D)
    var symRow = {};
    var nextSymRow = 2;
    var aF = sheet.getRange(1, 1, lastRow, 1).getFormulas();
    for (var r = 0; r < aF.length; r++) {
      var m = /^=GOOGLEFINANCE\("([^"]+)","price"\)$/.exec(aF[r][0]);
      if (m) { symRow[m[1]] = r + 1; if (r + 2 > nextSymRow) nextSymRow = r + 2; }
    }
    var dateRow = {};
    var nextDateRow = 1;
    var dF = sheet.getRange(1, 4, lastRow, 1).getFormulas();
    for (var q = 0; q < dF.length; q++) {
      var k = dateKeyOfFormula_(dF[q][0]);
      if (k) { dateRow[k] = q + 1; if (q + 1 + PRICE_BLOCK_ROWS > nextDateRow) nextDateRow = q + 1 + PRICE_BLOCK_ROWS; }
    }

    // write only what is missing (cache: existing formulas are never rewritten)
    var need = [USDTHB].concat(req.symbols);
    need.forEach(function (sym) {
      if (symRow[sym]) return;
      var row = sym === USDTHB ? 1 : nextSymRow;
      if (sym !== USDTHB) nextSymRow++;
      ensureRows_(sheet, row);
      sheet.getRange(row, 1, 1, 1).setFormulas([[symFormula_(sym)]]);
      symRow[sym] = row;
    });
    req.dates.forEach(function (ds) {
      if (dateRow[ds]) return;
      ensureRows_(sheet, nextDateRow + PRICE_BLOCK_ROWS);
      sheet.getRange(nextDateRow, 4, 1, 1).setFormulas([[dateFormula_(ds)]]);
      dateRow[ds] = nextDateRow;
      nextDateRow += PRICE_BLOCK_ROWS;
    });
    SpreadsheetApp.flush();

    var at = new Date().toISOString();
    var out = { ok: true, prices: {}, usdThb: { now: null, at: at }, daily: {} };
    var showRows = Math.max(nextSymRow, nextDateRow + PRICE_BLOCK_ROWS);
    ensureRows_(sheet, showRows);
    var aD = sheet.getRange(1, 1, showRows, 1).getDisplayValues();
    var deD = sheet.getRange(1, 4, showRows, 2).getDisplayValues();
    out.usdThb.now = decOrNull_(aD[symRow[USDTHB] - 1][0]);
    req.symbols.forEach(function (sym) {
      out.prices[sym] = { price: decOrNull_(aD[symRow[sym] - 1][0]), at: at };
    });
    req.dates.forEach(function (ds) {
      var start = dateRow[ds] - 1; // rows start+1 .. start+7 hold the spill (row start is the header)
      var v = null;
      for (var i = 1; i < PRICE_BLOCK_ROWS; i++) {
        var cell = decOrNull_((deD[start + i] || [])[1]);
        if (cell !== null) v = cell; // last available close in the window
      }
      out.daily[ds] = v;
    });
    return out;
  } finally {
    lock.releaseLock();
  }
}
