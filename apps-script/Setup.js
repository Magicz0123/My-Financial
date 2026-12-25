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
    var sheet = getOrCreateSheet_(ss, table);
    var n = FIELDS[table].length;
    // plain text so Sheets does not turn 'YYYY-MM-DD' into dates; reads coerce numbers back
    sheet.getRange(1, 1, sheet.getMaxRows(), n).setNumberFormat('@');
    sheet.getRange(1, 1, 1, n).setValues([FIELDS[table]]);
  });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('busy: try setup() again');
  try {
    // only for an empty tab: a user's own set of categories never gets the starter ones added back
    if (!readTable_(ss, 'categories').length) upsertRows(ss, 'categories', seedCategories_());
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

// ===== Sheet look & guide (menu "💰 การเงิน"). FORMATTING ONLY: never writes a header value, a data cell or a
// number format on a data tab, never moves rows/columns. Safe to re-run (idempotent). The backend reads tabs only
// by the names in FIELDS (+ 'prices'), so the guide tab below is never read, pulled or written by the app.

var GUIDE_TAB = '📖 คู่มือ';
var THEME = {
  accent: '#2F5E43', onAccent: '#FFFFFF', ink: '#26392C', muted: '#6A6150', bg: '#F5EEDF', surface: '#FBF7EE',
  line: '#E8DDC6', wheat: '#D8C08A', stock: '#C07C2A', system: '#B8AE9C', faded: '#B8AE9C'
};
var FMT_TAG = 'finance-pwa:'; // prefix of the descriptions of protections this code owns
// Tab order after formatting: guide first, then everyday money, then stocks; system tabs go last.
var AREA_TABS = { money: ['txs', 'wallets', 'categories', 'bills', 'friends'], stock: ['stock_events'] };
var SYSTEM_TABS = ['settings', 'overrides', 'pending', 'stock_inbox', 'prices'];
var TAB_TITLES = {
  txs: 'รายการรับ-จ่ายทั้งหมด', wallets: 'กระเป๋าเงิน / บัญชี', categories: 'หมวดรายรับ-รายจ่าย', bills: 'บิลรายเดือน',
  friends: 'เพื่อน (หารเงิน/ทวงเงิน)', stock_events: 'รายการหุ้น (ซื้อ ขาย ปันผล แลกเงิน)',
  settings: 'การตั้งค่าของแอพ (ระบบ)', overrides: 'งบที่ปรับเองรายสัปดาห์/เดือน (ระบบ)', pending: 'รายการรอโอน (ระบบสร้าง)',
  stock_inbox: 'สลิปหุ้นที่ AI อ่านแล้ว รอตรวจในแอพ (ระบบ)', prices: 'สูตรดึงราคาหุ้น/ค่าเงิน (ระบบ ห้ามแก้)'
};
// Columns the app/system manages: header shown in brown-grey ("ระบบใช้ อย่าแก้"). Every column of a system tab counts.
var CAUTION_COLS = {
  wallets: ['id'], categories: ['id', 'emoji', 'deductionType'],
  txs: ['id', 'billId', 'refundOf', 'friendId', 'splits', 'createdAt'],
  friends: ['id'], bills: ['id', 'paidTxId'], stock_events: ['id', 'walletId', 'createdAt']
};
// Technical columns folded into a column group (collapsed once, when the group is first made; "+" shows them again).
var HIDDEN_COLS = {
  txs: ['billId', 'refundOf', 'splits', 'createdAt'], bills: ['paidTxId'], pending: ['txId', 'createdAt'],
  stock_events: ['createdAt'], stock_inbox: ['imageHash']
};
// Rows marked like this are shown faded (conditional format; the cell values are untouched).
var FADE_COL = { txs: 'deleted', friends: 'deleted', bills: 'deleted', stock_events: 'deleted', wallets: 'archived', categories: 'archived' };

var BAHT_NOTE = 'หน่วยบาท: 45 = 45 บาท, 123.45 = 123 บาท 45 สตางค์';
var DEC_NOTE = 'ข้อความตัวเลขตามสลิป ห้ามแปลงเป็นตัวเลข (เก็บเป็นตัวอักษรเพื่อไม่ให้ทศนิยมเพี้ยน) เว้นว่างได้ถ้าสลิปไม่มี';
var FIELD_NOTES = {
  id: 'รหัสประจำแถว ห้ามซ้ำ ห้ามแก้ของเดิม แอพใช้จับคู่แถว แถวใหม่เว้นว่างไว้ ระบบใส่ให้เอง',
  name: 'ชื่อที่แสดงในแอพ แก้ได้',
  date: 'วันที่ รูปแบบ YYYY-MM-DD ปี ค.ศ. เช่น 2026-12-22',
  amount: 'จำนวนเงิน ' + BAHT_NOTE,
  fee: 'ค่าธรรมเนียม ' + BAHT_NOTE,
  openingBalance: 'ยอดเงินตั้งต้นของกระเป๋า ' + BAHT_NOTE,
  estimate: 'ยอดประมาณของบิล ' + BAHT_NOTE,
  archived: 'TRUE = เลิกใช้/ซ่อน (ข้อมูลเก่ายังอยู่) เว้นว่าง หรือ FALSE = ใช้อยู่',
  deleted: 'TRUE = ลบแล้ว (แอพไม่แสดง) วิธีลบที่ปลอดภัยคือใส่ TRUE แทนการลบทั้งแถว เว้นว่าง = ปกติ',
  walletId: 'กระเป๋า: พิมพ์ชื่อกระเป๋าตามคอลัมน์ name ในแท็บ wallets หรือใส่ id ก็ได้',
  toWalletId: 'รหัสกระเป๋าปลายทาง (ใช้กับการโอน) ต้องตรงกับ id ในแท็บ wallets',
  fromWalletId: 'รหัสกระเป๋าต้นทาง',
  categoryId: 'หมวด: พิมพ์ชื่อหมวดย่อยตามแท็บ categories หรือใส่ id ก็ได้',
  billId: 'รหัสบิลที่รายการนี้จ่าย (ระบบใส่ให้)',
  incomeKind: 'ชนิดรายรับ: salary = เงินเดือน, weekly = รายอาทิตย์, extra = รายได้พิเศษ',
  refundOf: 'รหัสรายการเดิมที่ได้เงินคืน (ระบบใส่ให้)',
  friendId: 'รหัสเพื่อน ต้องตรงกับ id ในแท็บ friends',
  splits: 'ข้อมูลการหารกับเพื่อน แบบ JSON (ระบบเขียน) ห้ามแก้ด้วยมือ',
  merchant: 'ชื่อร้าน/ผู้รับเงิน แก้ได้',
  note: 'บันทึกเพิ่มเติม แก้ได้',
  createdAt: 'เวลาที่สร้างแถว (ระบบใส่ให้ เป็นเวลาสากล UTC) ไม่ต้องแก้',
  type: 'ประเภทกระเป๋า: Cash = เงินสด, Bank = บัญชีธนาคาร, E-Wallet = อีวอลเล็ต',
  role: 'หน้าที่: Normal = ใช้จ่ายทั่วไป, Savings = เงินออม, Extra_Income = รายได้เสริม, Investment = ลงทุน',
  bank: 'ชื่อธนาคาร ไม่มีให้ใส่ None',
  accountHints: 'ชื่อ/เลขท้ายบัญชี ใช้ช่วยจับคู่สลิป (ถ้ามี)',
  parentId: 'ชื่อหมวดย่อย เช่น Meals (หมวดที่ไม่มีหมวดย่อยเว้นว่าง)',
  emoji: 'วงกลมสีของหมวด ระบบใส่และเปลี่ยนสีตามช่อง color ให้เอง',
  color: 'สีของหมวด รูปแบบ #RRGGBB',
  deductionType: 'ประเภทลดหย่อนภาษี (ตั้งจากแอพ) เว้นว่างได้',
  remindAfterDays: 'เริ่มเตือนทวงเงินหลังผ่านไปกี่วัน (ตัวเลขจำนวนวัน)',
  remindEveryDays: 'เตือนซ้ำทุกกี่วัน (ตัวเลขจำนวนวัน)',
  month: 'เดือนของบิล รูปแบบ YYYY-MM เช่น 2026-12',
  dueDay: 'วันครบกำหนดในเดือน (1–31)',
  paidTxId: 'รหัสรายการที่จ่ายบิลนี้แล้ว (ระบบใส่ให้) ว่าง = ยังไม่จ่าย',
  reason: 'เหตุผล: savings15 = ออม 15% จากรายได้, extra_rest = ส่วนที่เหลือของรายได้พิเศษ, leftover_week = เงินเหลือรายสัปดาห์, leftover_month = เงินเหลือรายเดือน',
  status: 'สถานะ: pending = รอโอน, done = โอนแล้ว, cancelled = ยกเลิก',
  txId: 'รหัสรายการโอนที่สร้างแล้ว (ระบบใส่ให้)',
  value: 'ค่าของการตั้งค่า (weeklyCeiling และ expectedSalary เป็นบาท) แก้ในแอพหน้าตั้งค่าจะปลอดภัยกว่า',
  // stocks
  market: 'ตลาด: US = หุ้นอเมริกา, TH = หุ้นไทย',
  symbol: 'สัญลักษณ์หุ้น เช่น NASDAQ:AAPL หรือ PTT',
  shares: 'จำนวนหุ้น — ' + DEC_NOTE,
  price: 'ราคาต่อหุ้น (สกุลเงินของตลาดนั้น) — ' + DEC_NOTE,
  thb: 'จำนวนเงินบาท — ' + DEC_NOTE,
  usd: 'จำนวนเงินดอลลาร์ — ' + DEC_NOTE,
  rate: 'อัตราแลกเปลี่ยน บาทต่อ 1 USD — ' + DEC_NOTE,
  rateSource: 'ที่มาของอัตราแลกเปลี่ยน: slip = จากสลิป, daily = อัตรารายวันที่ระบบดึงมา',
  commission: 'ค่าคอมมิชชั่น — ' + DEC_NOTE,
  vat: 'VAT — ' + DEC_NOTE,
  otherFee: 'ค่าธรรมเนียมอื่น — ' + DEC_NOTE,
  feeCurrency: 'สกุลเงินของค่าธรรมเนียม: USD หรือ THB',
  promoFree: 'TRUE = ได้โปรฯ ฟรีค่าธรรมเนียม',
  gross: 'ปันผลก่อนหักภาษี — ' + DEC_NOTE,
  whtRate: 'อัตราภาษีหัก ณ ที่จ่าย เช่น 0.15 = 15% — ' + DEC_NOTE,
  wht: 'ภาษีหัก ณ ที่จ่าย — ' + DEC_NOTE,
  net: 'ปันผลสุทธิหลังหักภาษี — ' + DEC_NOTE,
  companyTaxRate: 'อัตราภาษีเงินได้ของบริษัท (ใช้คิดเครดิตภาษีปันผล) เช่น 0.2 — ' + DEC_NOTE,
  ratioFrom: 'อัตราแตกหุ้น: จำนวนหุ้นเดิม (เช่น 1 ในแตก 1 เป็น 4) — ' + DEC_NOTE,
  ratioTo: 'อัตราแตกหุ้น: จำนวนหุ้นใหม่ (เช่น 4 ในแตก 1 เป็น 4) — ' + DEC_NOTE,
  orderRef: 'เลขที่คำสั่งซื้อขายจากสลิป',
  estimated: 'TRUE = ตัวเลขประมาณ ยังไม่ตรงสลิป',
  draft: 'ข้อมูลที่ AI อ่านจากสลิป แบบ JSON (ระบบเขียน) ตรวจและยืนยันในแอพ',
  warnings: 'คำเตือนจากการอ่านสลิป แบบ JSON (ระบบเขียน)',
  imageHash: 'ลายนิ้วมือของรูปสลิป ใช้กันอัปโหลดซ้ำ (ระบบเขียน)'
};
var TABLE_NOTES = {
  txs: {
    kind: 'ชนิดรายการ (คำภาษาอังกฤษตามระบบ): expense = ค่าใช้จ่าย, income = รายรับ, transfer = โอนระหว่างกระเป๋า, ' +
      'bill = จ่ายบิล, friend_paid = เพื่อนจ่ายให้, settle_in = เพื่อนคืนเงิน, settle_out = คืนเงินเพื่อน, ' +
      'savings_spend = ใช้เงินออม, extra_spend = ใช้เงินรายได้เสริม, topup = เติมเงิน, refund = เงินคืน, adjust = ปรับยอด',
    amount: 'จำนวนเงิน เป็นบวกเสมอ (ยกเว้น adjust) ' + BAHT_NOTE
  },
  categories: { name: 'ชื่อหมวดหลัก เช่น Food (หลายแถวใช้ชื่อเดียวกันได้ = อยู่หมวดหลักเดียวกัน)', kind: 'expense = หมวดรายจ่าย, Income = หมวดรายรับ' },
  stock_events: {
    kind: 'ชนิด: buy = ซื้อ, sell = ขาย, dividend = ปันผล, split = แตกหุ้น, free_share = ได้หุ้นฟรี, ' +
      'fx_buy = แลกบาทเป็น USD, fx_sell = แลก USD เป็นบาท, deposit = ฝากเงินเข้าพอร์ต, withdraw = ถอนเงินจากพอร์ต',
    amount: 'มูลค่าซื้อขายก่อนค่าธรรมเนียม (สกุลเงินของการซื้อขาย) — ' + DEC_NOTE
  },
  pending: { key: 'รหัสกันซ้ำของรายการรอโอน (ระบบสร้าง)', amount: 'ยอดที่ต้องโอน ' + BAHT_NOTE },
  stock_inbox: { status: 'สถานะ: review = รอตรวจ, confirmed = ยืนยันแล้ว, discarded = ทิ้งแล้ว' },
  settings: { key: 'ชื่อการตั้งค่า (ระบบ) ห้ามแก้' },
  overrides: {
    key: 'งบที่ปรับเอง: W:YYYY-MM-DD = สัปดาห์ที่เริ่มวันนั้น, M:YYYY-MM = ทั้งเดือน (ระบบ)',
    value: 'งบที่ปรับ ' + BAHT_NOTE + ' / ช่องว่าง = ไม่ได้ปรับ'
  }
};
var COL_WIDTHS = {
  id: 130, key: 150, name: 170, merchant: 170, note: 220, date: 100, month: 90, kind: 110, amount: 100, fee: 80,
  openingBalance: 120, estimate: 100, splits: 200, createdAt: 170, draft: 260, warnings: 200, imageHash: 140,
  value: 220, symbol: 130, reason: 130, accountHints: 150, emoji: 60, color: 90, deleted: 80, archived: 80
};

function fieldNote_(table, field) {
  var t = TABLE_NOTES[table] || {};
  return t[field] || FIELD_NOTES[field] || '';
}

function colLetter_(n) {
  var s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// Adds a warning-only protection with this description, or moves ours to the given range. range null = whole sheet.
function warnProtect_(sheet, range, tag) {
  var desc = FMT_TAG + tag;
  var type = range ? SpreadsheetApp.ProtectionType.RANGE : SpreadsheetApp.ProtectionType.SHEET;
  var mine = sheet.getProtections(type).filter(function (p) { return p.getDescription() === desc; });
  if (mine.length) {
    if (range) mine[0].setRange(range);
    mine[0].setWarningOnly(true);
    return;
  }
  (range ? range.protect() : sheet.protect()).setDescription(desc).setWarningOnly(true);
}

function fadeFormula_(sheet, table, n) {
  var f = FADE_COL[table];
  var idx = f ? FIELDS[table].indexOf(f) : -1;
  if (idx < 0 || idx >= n) return null;
  return '=LOWER($' + colLetter_(idx + 1) + '2&"")="true"';
}

// Replaces only OUR fade rule (matched by its exact formula); other conditional formats are kept as they are.
function applyFadeRule_(sheet, table, n, rows) {
  var formula = fadeFormula_(sheet, table, n);
  if (!formula || rows < 2) return;
  var keep = sheet.getConditionalFormatRules().filter(function (rule) {
    var c = rule.getBooleanCondition && rule.getBooleanCondition();
    var v = c ? c.getCriteriaValues() : [];
    return !(v && v[0] === formula);
  });
  var mine = SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(formula)
    .setFontColor(THEME.faded).setStrikethrough(FADE_COL[table] === 'deleted')
    .setRanges([sheet.getRange(2, 1, rows - 1, n)]).build();
  sheet.setConditionalFormatRules(keep.concat([mine]));
}

// Groups each run of consecutive hidden columns once (never deepens an existing group) and collapses new groups.
function groupHiddenCols_(sheet, table, n) {
  var cols = (HIDDEN_COLS[table] || []).map(function (f) { return FIELDS[table].indexOf(f) + 1; })
    .filter(function (c) { return c > 0 && c <= n; }).sort(function (a, b) { return a - b; });
  var runs = [];
  cols.forEach(function (c) {
    var last = runs[runs.length - 1];
    if (last && last[1] === c - 1) last[1] = c; else runs.push([c, c]);
  });
  runs.forEach(function (run) {
    for (var c = run[0]; c <= run[1]; c++) if (sheet.getColumnGroupDepth(c) > 0) return;
    sheet.getRange(1, run[0], 1, run[1] - run[0] + 1).shiftColumnGroupDepth(1);
    sheet.getColumnGroup(run[0], 1).collapse();
  });
}

function formatDataTab_(sheet, table, area) {
  var fields = FIELDS[table];
  var n = Math.min(fields.length, sheet.getMaxColumns());
  var rows = sheet.getMaxRows();
  var system = area === 'system';
  var caution = CAUTION_COLS[table] || [];
  var used = fields.slice(0, n);
  var header = sheet.getRange(1, 1, 1, n);
  sheet.setFrozenRows(1);
  header.setBackgrounds([used.map(function (f) { return system || caution.indexOf(f) >= 0 ? THEME.muted : THEME.accent; })])
    .setFontColor(THEME.onAccent).setFontWeight('bold').setVerticalAlignment('middle');
  header.setNotes([used.map(function (f, j) {
    var note = (system || caution.indexOf(f) >= 0 ? '🔒 ระบบใช้ อย่าแก้\n' : '✏️ แก้ได้\n') + fieldNote_(table, f);
    return j === 0 ? 'แท็บนี้: ' + TAB_TITLES[table] + '\n\n' + note : note;
  })]);
  used.forEach(function (f, j) { sheet.setColumnWidth(j + 1, COL_WIDTHS[f] || 110); });
  if (rows > 1) sheet.getRange(2, 1, rows - 1, 1).setFontColor(THEME.muted);
  if (!sheet.getBandings().length) {
    try {
      sheet.getRange(1, 1, rows, n).applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false)
        .setHeaderRowColor(THEME.accent).setFirstRowColor(THEME.surface).setSecondRowColor(THEME.bg);
    } catch (e) {
      Logger.log('banding skipped on ' + table + ': ' + e); // another banding overlaps: leave the user's one
    }
  }
  if (table === 'categories') paintDots_(sheet, 2, sheet.getDataRange().getValues().length - 1);
  applyFadeRule_(sheet, table, n, rows);
  groupHiddenCols_(sheet, table, n);
  sheet.setTabColor(system ? THEME.system : area === 'stock' ? THEME.stock : THEME.accent);
  warnProtect_(sheet, header, 'header');
  if (system) warnProtect_(sheet, null, 'system');
  else if (rows > 1) warnProtect_(sheet, sheet.getRange(2, 1, rows - 1, 1), 'id');
}

// [kind, columnA, columnB]: kind h = heading, p = paragraph, t = two-column row, s = spacer.
function guideRows_() {
  return [
    ['title', '📖 คู่มือชีต "การเงินของฉัน"', ''],
    ['lead', 'แก้ในแอพเป็นหลัก ชีตนี้คือที่เก็บข้อมูลของแอพ เปิดดูได้ทุกเมื่อ แก้ในชีตเฉพาะตอนจำเป็น', ''],
    ['s', '', ''],
    ['h', '1. แต่ละแท็บคืออะไร', ''],
    ['t', 'txs', 'รายการรับ-จ่ายทั้งหมด (1 แถว = 1 รายการ)'],
    ['t', 'wallets', 'กระเป๋าเงิน / บัญชี และยอดตั้งต้น'],
    ['t', 'categories', 'หมวดรายรับ-รายจ่าย (อาหาร เดินทาง เงินเดือน …)'],
    ['t', 'bills', 'บิลรายเดือน'],
    ['t', 'friends', 'เพื่อนที่หารเงิน/ทวงเงิน'],
    ['t', 'stock_events', 'รายการหุ้น: ซื้อ ขาย ปันผล แลกเงิน'],
    ['t', 'settings, overrides, pending, stock_inbox, prices', 'แท็บระบบ (สีเทา อยู่ท้ายสุด) แอพเขียนเอง ไม่ต้องแก้'],
    ['s', '', ''],
    ['h', '2. ช่องไหนแก้ได้', ''],
    ['t', 'หัวคอลัมน์สีเขียว', '✏️ แก้ได้ เช่น ชื่อ วันที่ จำนวนเงิน บันทึก'],
    ['t', 'หัวคอลัมน์สีน้ำตาลเทา', '🔒 ระบบใช้ อย่าแก้ เช่น id และรหัสที่โยงไปแท็บอื่น'],
    ['t', 'แถวที่ 1 (หัวตาราง)', 'ห้ามแก้ ห้ามลบ ห้ามสลับคอลัมน์ แอพหาข้อมูลจากชื่อหัวตาราง'],
    ['t', 'ชี้เมาส์ที่หัวคอลัมน์', 'จะเห็นคำอธิบายภาษาไทยของช่องนั้น'],
    ['t', 'แถวสีจาง / มีขีดฆ่า', 'รายการที่ลบแล้ว หรือเลิกใช้แล้ว'],
    ['s', '', ''],
    ['h', '3. ตัวเลขเก็บแบบไหน', ''],
    ['t', 'เงิน (บาท)', 'ใส่เป็นบาทตามปกติ 45 = 45 บาท, 123.45 = 123 บาท 45 สตางค์'],
    ['t', 'หุ้น', 'เก็บเป็นข้อความตามสลิป เช่น 0.0153334 ห้ามแปลงเป็นตัวเลข'],
    ['t', 'วันที่', 'YYYY-MM-DD ปี ค.ศ. เช่น 2026-12-22'],
    ['s', '', ''],
    ['h', '4. เพิ่มแถวใหม่', ''],
    ['p', 'พิมพ์ต่อท้ายในแถวว่างแถวแรกใต้ข้อมูล (แถวว่างไม่เป็นไร ระบบข้ามให้)', ''],
    ['p', 'ไม่ต้องใส่ id และ createdAt ระบบใส่ให้เองทันทีที่พิมพ์ช่องแรก', ''],
    ['p', 'ตัวอย่าง txs: date = 2026-12-22 | kind = expense | amount = 45 | walletId = เงินสด | categoryId = Meals', ''],
    ['s', '', ''],
    ['h', '5. ลบแถว', ''],
    ['p', 'อย่าลบทั้งแถว ให้ใส่ TRUE ในคอลัมน์ deleted (กระเป๋า/หมวดใช้คอลัมน์ archived)', ''],
    ['s', '', ''],
    ['h', '6. แอพจะเห็นที่แก้เมื่อไร', ''],
    ['p', 'ตอนซิงก์ครั้งถัดไป: เปิดแอพใหม่ หรือ ตั้งค่า › ซิงก์ตอนนี้', ''],
    ['p', 'ถ้าในแอพมีรายการ "รอซิงก์" ของแถวเดียวกัน ค่าจากแอพจะทับที่แก้ในชีต', ''],
    ['s', '', ''],
    ['h', '7. คอลัมน์ที่ซ่อน / แก้พลาด', ''],
    ['p', 'คอลัมน์เทคนิคถูกพับไว้ กดปุ่ม + เหนือหัวคอลัมน์เพื่อเปิดดู', ''],
    ['p', 'แก้พลาด: ไฟล์ › ประวัติเวอร์ชัน › ดูประวัติเวอร์ชัน แล้วกู้คืนเวอร์ชันก่อนหน้า', ''],
    ['p', 'กดเมนู 💰 การเงิน › จัดรูปแบบชีตให้อ่านง่าย ซ้ำได้ทุกเมื่อ ไม่ทำให้ข้อมูลเปลี่ยน', '']
  ];
}

// Creates or refreshes ONLY the guide tab (clears and rewrites that tab, nothing else).
function writeGuide_(ss) {
  var sheet = ss.getSheetByName(GUIDE_TAB) || ss.insertSheet(GUIDE_TAB);
  var rows = guideRows_();
  sheet.clear();
  sheet.getRange(1, 1, rows.length, 2).setValues(rows.map(function (r) { return [r[1], r[2]]; }));
  var all = sheet.getRange(1, 1, rows.length, 2);
  all.setBackground(THEME.bg).setFontColor(THEME.ink).setWrap(true).setVerticalAlignment('middle').setFontSize(11);
  rows.forEach(function (r, i) {
    var line = sheet.getRange(i + 1, 1, 1, 2);
    if (r[0] === 'title') line.setFontSize(18).setFontWeight('bold').setFontColor(THEME.accent);
    else if (r[0] === 'lead') line.setFontWeight('bold').setBackground(THEME.wheat);
    else if (r[0] === 'h') line.setBackground(THEME.accent).setFontColor(THEME.onAccent).setFontWeight('bold').setFontSize(13);
    else if (r[0] === 't') { line.setBackground(THEME.surface); sheet.getRange(i + 1, 1, 1, 1).setFontWeight('bold'); }
  });
  sheet.setColumnWidth(1, 260);
  sheet.setColumnWidth(2, 520);
  sheet.setHiddenGridlines(true);
  sheet.setTabColor(THEME.wheat);
  warnProtect_(sheet, null, 'guide');
  return sheet;
}

function moveTab_(ss, sheet, pos) {
  ss.setActiveSheet(sheet);
  ss.moveActiveSheet(pos);
}

function formatSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('busy: ลองกดจัดรูปแบบอีกครั้ง');
  try {
    var order = [];
    Object.keys(AREA_TABS).forEach(function (area) {
      AREA_TABS[area].forEach(function (t) {
        var sh = ss.getSheetByName(t);
        if (sh) { formatDataTab_(sh, t, area); order.push(sh); }
      });
    });
    var system = [];
    SYSTEM_TABS.forEach(function (t) {
      var sh = ss.getSheetByName(t);
      if (!sh) return;
      if (FIELDS.hasOwnProperty(t)) formatDataTab_(sh, t, 'system');
      else { sh.setTabColor(THEME.system); warnProtect_(sh, null, 'system'); } // prices: formulas left untouched
      system.push(sh);
    });
    var guide = writeGuide_(ss);
    moveTab_(ss, guide, 1);
    order.forEach(function (sh, i) { moveTab_(ss, sh, i + 2); });
    system.forEach(function (sh) { moveTab_(ss, sh, ss.getSheets().length); });
    ss.setActiveSheet(guide);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  ss.toast('จัดรูปแบบเสร็จแล้ว ข้อมูลไม่ถูกเปลี่ยน', '💰 การเงิน', 5);
}

function openGuide() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var guide = ss.getSheetByName(GUIDE_TAB) || writeGuide_(ss);
  ss.setActiveSheet(guide);
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('💰 การเงิน')
    .addItem('จัดรูปแบบชีตให้อ่านง่าย', 'formatSheets')
    .addItem('เปิดคู่มือ', 'openGuide')
    .addToUi();
}
