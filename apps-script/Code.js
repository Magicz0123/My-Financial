// Web app entry. Contract (POST, body sent as text/plain to avoid CORS preflight):
//   {token, action:'pull'}                      -> {ok:true, data:{settings, overrides, wallets, categories, txs, friends, bills, pending}}
//   {token, action:'upsert', table, rows:[...]} -> {ok:true, count}
//   {token, action:'prices', symbols, dates}    -> {ok:true, prices, usdThb, daily}      (Prices.js)
//   {token, action:'readSlips', images}         -> {ok:true, items}                      (Gemini.js)
// Errors: {ok:false, error:'unauthorized'|'bad_request'|'busy'|'server_error'|'ai_not_configured'}

var LOCK_WAIT_MS = 10000;

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function tokenOk_(given) {
  var expected = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!expected || typeof given !== 'string' || given.length !== expected.length) return false;
  var diff = 0;
  for (var i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

function handle_(req) {
  if (!req || typeof req !== 'object' || !tokenOk_(req.token)) return { ok: false, error: 'unauthorized' };
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (req.action === 'pull') return { ok: true, data: pullAll(ss) };
  if (req.action === 'upsert') {
    if (validateUpsert_(req.table, req.rows)) return { ok: false, error: 'bad_request' };
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(LOCK_WAIT_MS)) return { ok: false, error: 'busy' };
    try {
      var count = upsertRows(ss, req.table, req.rows);
      SpreadsheetApp.flush(); // commit before the lock is released
      return { ok: true, count: count };
    } finally {
      lock.releaseLock();
    }
  }
  if (req.action === 'prices') return pricesAction_(ss, req);
  if (req.action === 'readSlips') return readSlipsAction_(ss, req);
  return { ok: false, error: 'bad_request' };
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse(e && e.postData && e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad_request' });
  }
  try {
    return json_(handle_(req));
  } catch (err) {
    Logger.log('server_error: ' + err);
    return json_({ ok: false, error: 'server_error' });
  }
}

function doGet() {
  return json_({ ok: false, error: 'use_post' });
}
