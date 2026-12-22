// 'readSlips' action: Dime! slip images -> Gemini -> rows in stock_inbox ONLY (status 'review').
// Nothing here ever writes to stock_events: the user confirms drafts in the app.
var SLIP_MAX_IMAGES = 4;
var SLIP_MAX_BASE64 = 6 * 1024 * 1024; // chars per image
var SLIP_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
var SLIP_KINDS = ['buy', 'sell', 'dividend', 'fx_buy', 'fx_sell', 'deposit', 'withdraw'];
var SLIP_NUM_FIELDS = ['shares', 'price', 'amount', 'thb', 'usd', 'rate', 'commission', 'vat', 'otherFee',
  'gross', 'whtRate', 'wht', 'net', 'companyTaxRate'];
var SLIP_TEXT_FIELDS = ['symbol', 'orderRef'];
var SLIP_FEE_FIELDS = ['commission', 'vat', 'otherFee'];
var SLIP_BUDGET_MS = 300 * 1000;
var GEMINI_DEFAULT_MODEL = 'gemini-2.5-flash';

var SLIP_PROMPT = [
  'You read one Dime! brokerage slip image (Thai app). Return ONLY a JSON object matching the schema.',
  'kind is one of: buy, sell, dividend, fx_buy (THB to USD exchange), fx_sell (USD to THB exchange), deposit, withdraw.',
  'Copy every number EXACTLY as printed on the slip with ALL digits, as a string (e.g. "0.0153334"). Do not round, trim, reformat or compute.',
  'If a value is unreadable or not shown, use null (never 0). Never guess; write 0 only if a 0 is printed on the slip.',
  'market is "US" or "TH". symbol exactly as printed (US as exchange:ticker when shown, e.g. NASDAQ:AAPL).',
  'Buy/sell: shares, price (per share), and amount. amount is the trade value BEFORE fees (shares x price as charged), copied from the slip.',
  'If the slip shows only a total that already includes fees (no separate trade value), leave amount null. Never compute amount yourself.',
  'date is YYYY-MM-DD in the Asia/Bangkok time zone.',
  'orderRef is the order / reference number printed on the slip.',
  'Fee fields: commission, vat, otherFee (strings). feeCurrency is USD or THB. promoFree is true only if the slip says fees are waived.',
  'Dividends: gross, whtRate (e.g. "0.15"), wht, net, companyTaxRate. Exchange: thb, usd, rate (THB per 1 USD). Deposit/withdraw: thb.'
].join('\n');

function slipSchema_() {
  var props = {
    kind: { type: 'STRING', enum: SLIP_KINDS },
    market: { type: 'STRING', enum: ['US', 'TH'], nullable: true },
    date: { type: 'STRING', nullable: true },
    feeCurrency: { type: 'STRING', enum: ['USD', 'THB'], nullable: true },
    promoFree: { type: 'BOOLEAN', nullable: true }
  };
  SLIP_NUM_FIELDS.concat(SLIP_TEXT_FIELDS).forEach(function (f) { props[f] = { type: 'STRING', nullable: true }; });
  return { type: 'OBJECT', properties: props, required: ['kind'] };
}

function hexSha256_(bytes) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes).map(function (b) {
    return ('0' + ((b + 256) % 256).toString(16)).slice(-2);
  }).join('');
}

// Raw model JSON -> {draft, warnings}. Keeps only known fields; null/unreadable stays absent (never 0).
function realDate_(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  var p = v.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
}

// Same rule as the client's parseDec (src/stocks/num.ts): optional sign, digits or 3-digit groups separated by
// comma / space / no-break space, optional '.fraction'. Returns the plain decimal string or null.
function slipDec_(text) {
  var t = String(text).replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\u2212/g, '-').replace(/^\s+|\s+$/g, '');
  var m = /^(-?)(\d+|\d{1,3}(?:[,\s\u00A0]\d{3})+)?(?:\.(\d*))?$/.exec(t);
  if (!m) return null;
  if (m[2] === undefined && !m[3]) return null;
  var int = (m[2] === undefined ? '0' : m[2]).replace(/[,\s\u00A0]/g, '');
  return m[1] + int + (m[3] ? '.' + m[3] : '');
}

function buildDraft_(raw) {
  var draft = {};
  var warnings = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (SLIP_KINDS.indexOf(raw.kind) >= 0) draft.kind = raw.kind; else warnings.push('kind_unread');
  if (raw.market === 'US' || raw.market === 'TH') draft.market = raw.market;
  if (raw.date !== null && raw.date !== undefined && raw.date !== '') {
    if (realDate_(raw.date)) draft.date = raw.date; else warnings.push('bad_date');
  }
  if (raw.feeCurrency === 'USD' || raw.feeCurrency === 'THB') draft.feeCurrency = raw.feeCurrency;
  if (typeof raw.promoFree === 'boolean') draft.promoFree = raw.promoFree;
  if (raw.symbol !== null && raw.symbol !== undefined && raw.symbol !== '') {
    var sym = typeof raw.symbol === 'string' ? raw.symbol.replace(/^\s+|\s+$/g, '').toUpperCase() : null;
    if (sym && sym.length <= 32 && /^[A-Za-z0-9:._-]+$/.test(sym)) draft.symbol = sym;
    else warnings.push('bad_symbol');
  }
  if (raw.orderRef !== null && raw.orderRef !== undefined && raw.orderRef !== '') {
    if (typeof raw.orderRef === 'string' && raw.orderRef.length <= 64 && !/[\x00-\x1F\x7F]/.test(raw.orderRef)) draft.orderRef = raw.orderRef;
    else warnings.push('bad_ref');
  }
  SLIP_NUM_FIELDS.forEach(function (f) {
    var v = raw[f];
    if (v === null || v === undefined || v === '') return;
    if (typeof v === 'number') v = String(v);
    var d = typeof v === 'string' ? slipDec_(v) : null;
    if (d !== null) draft[f] = d;
    else warnings.push('bad_number:' + f);
  });
  if (draft.kind === 'buy' || draft.kind === 'sell') {
    var missing = SLIP_FEE_FIELDS.some(function (f) { return draft[f] === undefined; });
    if (missing) warnings.push('fee_unread');
    else if (SLIP_FEE_FIELDS.every(function (f) { return Number(draft[f]) === 0; }) && draft.promoFree === undefined) draft.promoFree = true;
  }
  return { draft: draft, warnings: warnings };
}

// Never throws: any failure -> null. Retries once on HTTP 429/5xx. Logs only the HTTP code.
function callGemini_(img, apiKey, model) {
  try {
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    var payload = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: SLIP_PROMPT }, { inline_data: { mime_type: img.mime, data: img.base64 } }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: slipSchema_(), temperature: 0 }
    });
    for (var attempt = 0; attempt < 2; attempt++) {
      var res = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-goog-api-key': apiKey },
        payload: payload,
        muteHttpExceptions: true
      });
      var code = res.getResponseCode();
      if (code === 200) {
        var body = JSON.parse(res.getContentText());
        return buildDraft_(JSON.parse(body.candidates[0].content.parts[0].text));
      }
      Logger.log('gemini http ' + code);
      if (attempt === 0 && (code === 429 || code >= 500)) { Utilities.sleep(1000); continue; }
      return null;
    }
    return null;
  } catch (e) {
    return null;
  }
}

function validSlipImages_(images) {
  if (!Array.isArray(images) || images.length < 1 || images.length > SLIP_MAX_IMAGES) return false;
  return images.every(function (im) {
    return im && typeof im === 'object' && SLIP_MIMES.indexOf(im.mime) >= 0 &&
      typeof im.base64 === 'string' && im.base64.length > 0 && im.base64.length <= SLIP_MAX_BASE64;
  });
}

function retryableSlip_(it) {
  return it.status === 'review' && Array.isArray(it.warnings) && it.warnings.indexOf('ai_failed') >= 0 &&
    (!it.draft || Object.keys(it.draft).length === 0);
}

function liveSlipsByHash_(ss) {
  var m = {};
  readTable_(ss, 'stock_inbox').forEach(function (it) {
    if (it.status !== 'discarded' && it.imageHash && !m[it.imageHash]) m[it.imageHash] = it;
  });
  return m;
}

// One image: Gemini outside the lock, then lock + re-check + write ITS row + release, so a later
// timeout keeps every slip that already finished. Returns {item} or {error}.
function processSlip_(ss, im, h, apiKey, model, done) {
  if (done[h]) return { item: done[h] };
  var ex = liveSlipsByHash_(ss)[h];
  if (ex && !retryableSlip_(ex)) return { item: (done[h] = ex) };
  var r = callGemini_(im, apiKey, model);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) return { error: 'busy' };
  try {
    var cur = liveSlipsByHash_(ss)[h]; // re-read: another request may have written meanwhile
    var item;
    if (cur && !retryableSlip_(cur)) item = cur;
    else if (cur && !r) item = cur; // retry failed again: keep the row as is
    else {
      item = {
        id: cur ? cur.id : Utilities.getUuid(), // sticky ai_failed: update that row in place
        createdAt: cur ? cur.createdAt : new Date().toISOString(),
        status: 'review',
        draft: r ? r.draft : {},
        warnings: r ? r.warnings : ['ai_failed'],
        imageHash: h
      };
      upsertRows(ss, 'stock_inbox', [item]);
      SpreadsheetApp.flush(); // commit before the lock is released
    }
    done[h] = item;
    return { item: item };
  } finally {
    lock.releaseLock();
  }
}

function nowMs_() { return Date.now(); }

function readSlipsAction_(ss, req) {
  if (!validSlipImages_(req.images)) return { ok: false, error: 'bad_request' };
  var hashes;
  try {
    hashes = req.images.map(function (im) { return hexSha256_(Utilities.base64Decode(im.base64)); });
  } catch (e) {
    return { ok: false, error: 'bad_request' };
  }
  var props = PropertiesService.getScriptProperties();
  var apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey) return { ok: false, error: 'ai_not_configured' };
  var model = props.getProperty('GEMINI_MODEL') || GEMINI_DEFAULT_MODEL;
  var done = {};
  var items = [];
  var started = nowMs_();
  for (var i = 0; i < req.images.length; i++) {
    if (nowMs_() - started > SLIP_BUDGET_MS) return { ok: true, items: items, partial: true };
    var r = processSlip_(ss, req.images[i], hashes[i], apiKey, model, done);
    if (r.error) return { ok: false, error: r.error };
    items.push(r.item);
  }
  return { ok: true, items: items };
}
