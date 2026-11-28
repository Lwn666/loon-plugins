/**
 * Satomi Cookie 自动捕获 (MITM http-request)
 * 打开站点任意页面触发，把 Cookie+域名写入持久化存储
 */
var KEY_COOKIE = "satomi_cookie";
var KEY_HOST = "satomi_host";
function log(m){ console.log("[Satomi捕获] " + m); }
function main(){
  var req = $request;
  if (!req || !req.url) { $done({}); return; }
  var url = String(req.url);
  var m = url.match(/^https?:\/\/([^\/:]+)/i);
  if (!m) { $done({}); return; }
  var host = m[1];
  var headers = req.headers || {};
  var cookie = "";
  for (var k in headers) {
    if (String(k).toLowerCase() === "cookie") { var v=headers[k]; cookie = (Array.isArray(v)?v[0]:String(v||"")); break; }
  }
  if (!cookie) { $done({}); return; }
  if ($persistentStore.read(KEY_COOKIE) === cookie && $persistentStore.read(KEY_HOST) === host) { $done({}); return; }
  $persistentStore.write(cookie, KEY_COOKIE);
  $persistentStore.write(host, KEY_HOST);
  log("凭证已更新: " + host);
  try { $notification.post("Satomi 签到", "凭证已更新", host); } catch(e) {}
  $done({});
}
try { main(); } catch(e) { log("异常: " + e); $done({}); }
