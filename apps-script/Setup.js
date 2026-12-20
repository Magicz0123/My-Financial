// Run setup() once from the Apps Script editor (bound to the target spreadsheet). Safe to re-run.

var SEED_COLORS = ['#f97316', '#0ea5e9', '#a855f7', '#14b8a6', '#ef4444', '#eab308', '#64748b', '#84cc16', '#6366f1'];

function seedCategories_() {
  var out = [];
  function exp(id, name, emoji, color, parentId) {
    var c = { id: id, name: name, emoji: emoji, color: color, kind: 'expense' };
    if (parentId) c.parentId = parentId;
    out.push(c);
  }
  function inc(id, name, emoji, color) { out.push({ id: id, name: name, emoji: emoji, color: color, kind: 'income' }); }
  exp('cat-food', 'อาหาร', '🍜', SEED_COLORS[0]);
  exp('cat-food-rice', 'ข้าว', '🍚', SEED_COLORS[0], 'cat-food');
  exp('cat-food-drink', 'เครื่องดื่ม', '🥤', SEED_COLORS[0], 'cat-food');
  exp('cat-food-snack', 'ขนม', '🍪', SEED_COLORS[0], 'cat-food');
  exp('cat-travel', 'เดินทาง', '🚌', SEED_COLORS[1]);
  exp('cat-shopping', 'ช้อปปิ้ง', '🛍️', SEED_COLORS[2]);
  exp('cat-home', 'บ้าน/บิล', '🏠', SEED_COLORS[3]);
  exp('cat-health', 'สุขภาพ', '💊', SEED_COLORS[4]);
  exp('cat-fun', 'บันเทิง', '🎬', SEED_COLORS[5]);
  exp('cat-fee', 'ค่าธรรมเนียม', '💸', SEED_COLORS[6]);
  exp('cat-adjust', 'ปรับปรุงยอด', '⚖️', SEED_COLORS[7]);
  exp('cat-other', 'อื่นๆ', '📦', SEED_COLORS[8]);
  inc('cat-salary', 'เงินเดือน', '💼', SEED_COLORS[3]);
  inc('cat-weekly', 'รายอาทิตย์', '📅', SEED_COLORS[1]);
  inc('cat-extra', 'รายได้พิเศษ', '✨', SEED_COLORS[5]);
  inc('cat-shop-refund', 'ร้านคืนเงิน', '↩️', SEED_COLORS[7]);
  return out;
}

function seedWallets_() {
  return [
    { id: 'w-savings', name: 'เงินออม', type: 'bank', role: 'savings', openingBalance: 0 },
    { id: 'w-extra', name: 'รายได้พิเศษ', type: 'bank', role: 'extra', openingBalance: 0 }
  ];
}

function seedMissing_(ss, table, rows) {
  var have = {};
  readTable_(ss, table).forEach(function (r) { have[r.id] = true; });
  var fresh = rows.filter(function (r) { return !have[r.id]; });
  if (fresh.length) upsertRows(ss, table, fresh);
}

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(FIELDS).forEach(function (table) {
    var sheet = ss.getSheetByName(table) || ss.insertSheet(table);
    var n = FIELDS[table].length;
    // plain text so Sheets does not turn 'YYYY-MM-DD' into dates; reads coerce numbers back
    sheet.getRange(1, 1, sheet.getMaxRows(), n).setNumberFormat('@');
    sheet.getRange(1, 1, 1, n).setValues([FIELDS[table]]);
  });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('busy: try setup() again');
  try {
    seedMissing_(ss, 'categories', seedCategories_());
    seedMissing_(ss, 'wallets', seedWallets_());
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TOKEN')) {
    var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('TOKEN', token);
    Logger.log('TOKEN (paste into the app, keep secret): ' + token);
  } else {
    Logger.log('TOKEN already set in Script Properties (unchanged).');
  }
}
