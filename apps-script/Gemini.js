// 'readSlips' action: Dime! slip images -> Gemini -> rows in stock_inbox ONLY (status 'review').
// Nothing here ever writes to stock_events: the user confirms drafts in the app.
var SLIP_MAX_IMAGES = 10;
var SLIP_KINDS = ['buy', 'sell', 'dividend', 'fx_buy', 'fx_sell', 'deposit', 'withdraw'];
var SLIP_NUM_FIELDS = ['shares', 'price', 'amount', 'thb', 'usd', 'rate', 'commission', 'vat', 'otherFee',
  'gross', 'whtRate', 'wht', 'net', 'companyTaxRate'];
var SLIP_TEXT_FIELDS = ['symbol', 'orderRef'];
var SLIP_FEE_FIELDS = ['commission', 'vat', 'otherFee'];
var GEMINI_DEFAULT_MODEL = 'gemini-2.5-flash';

var SLIP_PROMPT = [
  'You read one Dime! brokerage slip image (Thai app). Return ONLY a JSON object matching the schema.',
  'kind is one of: buy, sell, dividend, fx_buy (THB to USD exchange), fx_sell (USD to THB exchange), deposit, withdraw.',
  'Copy every number EXACTLY as printed on the slip with ALL digits, as a string (e.g. "0.0153334"). Do not round, trim, reformat or compute.',
  'If a value is unreadable or not shown, use null (never 0). Never guess; write 0 only if a 0 is printed on the slip.',
  'market is "US" or "TH". symbol exactly as printed (US as exchange:ticker when shown, e.g. NASDAQ:AAPL).',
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
function buildDraft_(raw) {
  var draft = {};
  var warnings = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (SLIP_KINDS.indexOf(raw.kind) >= 0) draft.kind = raw.kind; else warnings.push('kind_unread');
  if (raw.market === 'US' || raw.market === 'TH') draft.market = raw.market;
  if (typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)) draft.date = raw.date;
  if (raw.feeCurrency === 'USD' || raw.feeCurrency === 'THB') draft.feeCurrency = raw.feeCurrency;
  if (typeof raw.promoFree === 'boolean') draft.promoFree = raw.promoFree;
  SLIP_TEXT_FIELDS.forEach(function (f) {
    if (typeof raw[f] === 'string' && raw[f] !== '') draft[f] = raw[f];
  });
  SLIP_NUM_FIELDS.forEach(function (f) {
    var v = raw[f];
    if (v === null || v === undefined || v === '') return;
    if (typeof v === 'number') v = String(v);
    if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.replace(/^\s+|\s+$/g, ''))) draft[f] = v.replace(/^\s+|\s+$/g, '');
    else warnings.push('bad_number:' + f);
  });
  if (draft.kind === 'buy' || draft.kind === 'sell') {
    var missing = SLIP_FEE_FIELDS.some(function (f) { return draft[f] === undefined; });
    if (missing) warnings.push('fee_unread');
    else if (SLIP_FEE_FIELDS.every(function (f) { return Number(draft[f]) === 0; }) && draft.promoFree === undefined) draft.promoFree = true;
  }
  return { draft: draft, warnings: warnings };
}

// Never throws: any failure -> null.
function callGemini_(img, apiKey, model) {
  try {
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    var payload = {
      contents: [{ role: 'user', parts: [{ text: SLIP_PROMPT }, { inline_data: { mime_type: img.mime, data: img.base64 } }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: slipSchema_(), temperature: 0 }
    };
    var res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': apiKey },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) return null;
    var body = JSON.parse(res.getContentText());
    var text = body.candidates[0].content.parts[0].text;
    return buildDraft_(JSON.parse(text));
  } catch (e) {
    return null;
  }
}

function validSlipImages_(images) {
  if (!Array.isArray(images) || images.length < 1 || images.length > SLIP_MAX_IMAGES) return false;
  return images.every(function (im) {
    return im && typeof im === 'object' && typeof im.mime === 'string' && /^image\/[A-Za-z0-9.+-]+$/.test(im.mime) &&
      typeof im.base64 === 'string' && im.base64.length > 0;
  });
}

function readSlipsAction_(ss, req) {
  if (!validSlipImages_(req.images)) return { ok: false, error: 'bad_request' };
  var props = PropertiesService.getScriptProperties();
  var apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey) return { ok: false, error: 'ai_not_configured' };
  var model = props.getProperty('GEMINI_MODEL') || GEMINI_DEFAULT_MODEL;

  var hashes = req.images.map(function (im) { return hexSha256_(Utilities.base64Decode(im.base64)); });
  function liveByHash() {
    var m = {};
    readTable_(ss, 'stock_inbox').forEach(function (it) {
      if (it.status !== 'discarded' && it.imageHash && !m[it.imageHash]) m[it.imageHash] = it;
    });
    return m;
  }

  // Gemini calls happen outside the lock (slow); only distinct, not-yet-known hashes are sent.
  var known = liveByHash();
  var ai = {};
  req.images.forEach(function (im, i) {
    var h = hashes[i];
    if (known[h] || ai.hasOwnProperty(h)) return;
    ai[h] = callGemini_(im, apiKey, model);
  });

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) return { ok: false, error: 'busy' };
  try {
    var live = liveByHash(); // re-read: another request may have inserted meanwhile
    var fresh = [];
    var items = hashes.map(function (h) {
      if (live[h]) return live[h];
      var r = ai[h];
      var item = {
        id: Utilities.getUuid(),
        createdAt: new Date().toISOString(),
        status: 'review',
        draft: r ? r.draft : {},
        warnings: r ? r.warnings : ['ai_failed'],
        imageHash: h
      };
      live[h] = item;
      fresh.push(item);
      return item;
    });
    if (fresh.length) upsertRows(ss, 'stock_inbox', fresh);
    SpreadsheetApp.flush(); // commit before the lock is released
    return { ok: true, items: items };
  } finally {
    lock.releaseLock();
  }
}
