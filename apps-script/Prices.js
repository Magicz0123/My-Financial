// 'prices' action. The 'prices' tab holds ONLY GOOGLEFINANCE formulas (no data).
// Layout: column A, row 1 = CURRENCY:USDTHB, rows 2.. = one symbol per row (cell shows the price).
//         The current rate is =GOOGLEFINANCE("CURRENCY:USDTHB") with no attribute: Google rejects "price" for
//         CURRENCY: pairs (#N/A "parameter 2 is not valid"). A1 in the old "price" form is rewritten in place.
//         column D, one block of PRICE_BLOCK_ROWS rows per date: the formula spills [Date, Close] rows to D:E.
var PRICE_MAX_SYMBOLS = 50;
var PRICE_MAX_DATES = 200;
var PRICE_BLOCK_ROWS = 8;
var PRICE_LOOKBACK_DAYS = 5;
var USDTHB = 'CURRENCY:USDTHB';

function symFormula_(sym) {
  return sym === USDTHB ? '=GOOGLEFINANCE("' + USDTHB + '")' : '=GOOGLEFINANCE("' + sym + '","price")';
}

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
  var s = String(display).replace(/^\s+|\s+$/g, '');
  if (/^\d+,\d{1,2}$/.test(s)) return null; // looks like a comma-decimal locale: do not misread as thousands
  s = s.replace(/,/g, '');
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

// Reads the existing layout. sheet may be null (no tab yet).
function priceLayout_(sheet) {
  // fxOldRow: row of a CURRENCY:USDTHB cell still in the old "price" form (always #N/A), to be rewritten.
  var L = { symRow: {}, nextSymRow: 2, dateRow: {}, nextDateRow: 1, fxOldRow: 0 };
  if (!sheet) return L;
  var lastRow = Math.max(sheet.getLastRow(), 1);
  var aF = sheet.getRange(1, 1, lastRow, 1).getFormulas();
  for (var r = 0; r < aF.length; r++) {
    var m = /^=GOOGLEFINANCE\("([^"]+)"(,"price")?\)$/.exec(aF[r][0]);
    if (m) {
      L.symRow[m[1]] = r + 1;
      if (r + 2 > L.nextSymRow) L.nextSymRow = r + 2;
      if (m[1] === USDTHB && m[2]) L.fxOldRow = r + 1;
    }
  }
  var dF = sheet.getRange(1, 4, lastRow, 1).getFormulas();
  for (var q = 0; q < dF.length; q++) {
    var k = dateKeyOfFormula_(dF[q][0]);
    if (k) { L.dateRow[k] = q + 1; if (q + 1 + PRICE_BLOCK_ROWS > L.nextDateRow) L.nextDateRow = q + 1 + PRICE_BLOCK_ROWS; }
  }
  return L;
}

function priceMissing_(L, req) {
  var syms = [USDTHB].concat(req.symbols).filter(function (s) { return !L.symRow[s]; });
  var dates = req.dates.filter(function (d) { return !L.dateRow[d]; });
  return { syms: syms, dates: dates, heal: L.fxOldRow > 0 };
}

// Caller holds the lock. Writes only what is missing; the one rewrite is healing the old USDTHB "price" form.
function writeMissingPrices_(ss, req) {
  var sheet = getOrCreateSheet_(ss, 'prices');
  ensureRows_(sheet, Math.max(sheet.getLastRow(), 1));
  var L = priceLayout_(sheet);
  var miss = priceMissing_(L, req);
  if (miss.heal) sheet.getRange(L.fxOldRow, 1, 1, 1).setFormulas([[symFormula_(USDTHB)]]);
  miss.syms.forEach(function (sym) {
    var row = sym === USDTHB ? 1 : L.nextSymRow++;
    ensureRows_(sheet, row);
    sheet.getRange(row, 1, 1, 1).setFormulas([[symFormula_(sym)]]);
  });
  miss.dates.forEach(function (ds) {
    ensureRows_(sheet, L.nextDateRow + PRICE_BLOCK_ROWS);
    sheet.getRange(L.nextDateRow, 4, 1, 1).setFormulas([[dateFormula_(ds)]]);
    L.nextDateRow += PRICE_BLOCK_ROWS;
  });
}

function readPrices_(sheet, L, req, at) {
  var showRows = Math.max(L.nextSymRow, L.nextDateRow + PRICE_BLOCK_ROWS);
  ensureRows_(sheet, showRows);
  var aD = sheet.getRange(1, 1, showRows, 1).getDisplayValues();
  var deD = sheet.getRange(1, 4, showRows, 2).getDisplayValues();
  var loading = false;
  function isLoading(v) { return /loading/i.test(String(v === undefined ? '' : v)); }
  var out = { ok: true, prices: {}, usdThb: { now: decOrNull_(aD[L.symRow[USDTHB] - 1][0]), at: at }, daily: {} };
  if (isLoading(aD[L.symRow[USDTHB] - 1][0])) loading = true;
  req.symbols.forEach(function (sym) {
    var v = aD[L.symRow[sym] - 1][0];
    if (isLoading(v)) loading = true;
    out.prices[sym] = { price: decOrNull_(v), at: at };
  });
  req.dates.forEach(function (ds) {
    var start = L.dateRow[ds] - 1; // row start is the spill header; rows start+1.. hold [Date, Close]
    var v = null;
    for (var i = 0; i < PRICE_BLOCK_ROWS; i++) {
      var cells = deD[start + i] || [];
      if (isLoading(cells[0]) || isLoading(cells[1])) loading = true;
      if (i === 0) continue;
      var cell = decOrNull_(cells[1]);
      if (cell !== null) v = cell; // last available close in the window
    }
    out.daily[ds] = v;
  });
  return { out: out, loading: loading };
}

function uniq_(a) { return a.filter(function (v, i) { return a.indexOf(v) === i; }); }

function pricesAction_(ss, req0) {
  if (!validPricesReq_(req0)) return { ok: false, error: 'bad_request' };
  var req = { symbols: uniq_(req0.symbols), dates: uniq_(req0.dates) };
  // Lock only while writing missing formulas; cached reads never wait on it.
  var sheet = ss.getSheetByName('prices');
  var miss = priceMissing_(priceLayout_(sheet), req);
  if (!sheet || miss.syms.length || miss.dates.length || miss.heal) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(LOCK_WAIT_MS)) return { ok: false, error: 'busy' };
    try {
      writeMissingPrices_(ss, req);
      SpreadsheetApp.flush(); // commit before the lock is released
    } finally {
      lock.releaseLock();
    }
    sheet = ss.getSheetByName('prices');
  }
  SpreadsheetApp.flush();
  var L = priceLayout_(sheet);
  var at = new Date().toISOString();
  var res = readPrices_(sheet, L, req, at);
  for (var n = 0; n < 5 && res.loading; n++) {
    Utilities.sleep(1500);
    res = readPrices_(sheet, L, req, at);
  }
  return res.out;
}
