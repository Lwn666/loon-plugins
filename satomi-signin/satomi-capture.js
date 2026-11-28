/*
 * 暗夜东京 Cookie 捕获 — 插件版 http-request 脚本
 * ------------------------------------------------------------------
 * 在插件的 [Script] 里用 http-request 规则触发：
 *   http-request if ${url} ~= /^https:\/\/satomi\.cc\//i then script("https://raw.githubusercontent.com/Lwn666/loon-plugins/main/satomi-signin/satomi-capture.js", {${DEBUG}}) with tag="捕获Cookie" timeout=10 enable=${CAPTURE_ENABLE}
 * MITM hostname 配 satomi.cc。
 * 触发后从请求头 Cookie 中提取会话字段（SESSION 等），写入持久化存储。
 * ------------------------------------------------------------------
 */

var DEBUG = false;
try {
  var a = $argument;
  if (typeof a === "object" && a && a.DEBUG !== undefined) DEBUG = /^(true|1)$/i.test(String(a.DEBUG));
  else if (typeof a === "string" && /DEBUG=true/i.test(a)) DEBUG = true;
} catch (e) {}

function log(s) { if (DEBUG) console.log("[SATOMI-CAPTURE] " + s); }

var COOKIE_KEY = "satomi_cookie";
var UA_KEY = "satomi_user_agent";
var TIME_KEY = "satomi_capture_time";

function finish() { try { $done({}); } catch (e) {} }

(function () {
  try {
    var url = String($request.url || "");
    if (url.toLowerCase().indexOf("satomi.cc") === -1) return finish();
    if (url.indexOf("/api/") === -1 && url.indexOf("/sign_in") === -1) return finish();

    // Loon http-request 脚本从 $request.headers 读请求头（键名大小写不敏感）
    var hdrs = $request.headers || {};
    var ck = "";
    var k;
    for (k in hdrs) {
      if (k.toLowerCase() === "cookie") { ck = String(hdrs[k]); break; }
    }
    if (!ck) return finish();

    // 只保留站点认证所需的必要 Cookie（过滤 _ga 等统计项）
    var parts = ck.split(";");
    var keep = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      var lower = p.toLowerCase();
      if (lower.indexOf("_ga") === 0 || lower.indexOf("_gid") === 0 || lower.indexOf("_gat") === 0) continue;
      keep.push(p);
    }
    var clean = keep.join("; ");
    if (clean.length < 5) return finish();

    var old = "";
    try { old = $persistentStore.read(COOKIE_KEY) || ""; } catch (e) {}

    if (clean !== old) {
      $persistentStore.write(clean, COOKIE_KEY);
      $persistentStore.write(String(hdrs["User-Agent"] || hdrs["user-agent"] || ""), UA_KEY);
      $persistentStore.write(String(Date.now()), TIME_KEY);
      $notification.post("暗夜东京 Cookie", "凭证已更新 ✅", "已捕获 satomi.cc 会话，签到脚本可正常运行");
      log("Cookie 已更新: " + clean.replace(/(SESSION=)[^;]+/i, "$1***"));
    } else {
      log("Cookie 未变化，跳过写入");
    }
  } catch (e) {
    log("异常: " + (e.message || e));
  }
  finish();
})();
