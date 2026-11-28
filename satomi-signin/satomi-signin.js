/**
 * 暗夜东京自动签到 (Loon Script v2)
 * POS 顺序与 plugin 中 {${CRONEXP}, ${AUTO_LOTTERY}, ${DEBUG}} 一一对应
 * Cookie 从 $persistentStore 读取 (由 satomi-capture.js 自动捕获写入)
 */
function POS(n) {
  var a = $argument;
  if (a === undefined || a === null) return "";
  if (Array.isArray(a)) return a[n - 1] === undefined ? "" : String(a[n - 1]);
  if (typeof a === "object") {
    var k = Object.keys(a);
    if (k.length >= n) return String(a[k[n - 1]]);
    return "";
  }
  var p = String(a).split("|");
  return p[n - 1] === undefined ? "" : p[n - 1];
}
var DEBUG = String(POS(3)).toLowerCase() === "true";
var AUTO_LOTTERY = String(POS(2)).toLowerCase() === "true";
var TITLE = "暗夜东京签到";
function log(s) { if (DEBUG) console.log("[satomi] " + s); }
function notify(t, b) {
  try { $notification.post(t, "", b); }
  catch (e) { console.log("[satomi] 通知失败: " + e); }
}

var K_COOKIE = "satomi_cookie";
var K_LAST = "satomi_signin_last";

function today() {
  var d = new Date();
  return d.getFullYear() + "-" + ("0" + (d.getMonth()+1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
}
function getCookie() { return $persistentStore.read(K_COOKIE) || ""; }
function apiCall(base, path, method, cookie, cb) {
  $httpClient[method === "GET" ? "get" : "post"]({
    url: "https://" + base + path,
    headers: { "Cookie": cookie, "Accept": "application/json", "X-Requested-With": "XMLHttpRequest",
      "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15" },
    timeout: 20000
  }, function(err, resp, data) {
    if (err) { log("err " + err); cb(null); return; }
    try { cb(JSON.parse(data)); } catch(e) { log("bad json"); cb(null); }
  });
}
function run() {
  var host = $persistentStore.read("satomi_host");
  if (!host) { notify(TITLE + " 失败", "未捕获站点域名，请先打开站点页面"); $done(); return; }
  var cookie = getCookie();
  if (!cookie) { notify(TITLE + " 失败", "未捕获 Cookie，请先登录站点"); $done(); return; }
  apiCall(host, "/api/sign-in/info", "GET", cookie, function(info) {
    if (!info || !info.success) { notify(TITLE + " 失败", "获取签到状态失败"); $done(); return; }
    var day = today();
    if ($persistentStore.read(K_LAST) === day) { log("already today"); $done(); return; }
    $persistentStore.write(day, K_LAST);
    if (!info.canSignIn) { notify(TITLE, "今日已签 经验" + info.exp + " 连续" + (info.consecutiveDays||1) + "天"); $done(); return; }
    apiCall(host, "/api/sign-in", "POST", cookie, function(r) {
      if (r && r.success) notify(TITLE + " 成功", "经验+" + (r.expGained||1) + " 连续" + (r.consecutiveDays||info.consecutiveDays||1) + "天");
      else notify(TITLE + " 失败", JSON.stringify(r));
      if (AUTO_LOTTERY) apiCall(host, "/api/lottery", "POST", cookie, function(l){ log("lottery " + JSON.stringify(l)); $done(); });
      else $done();
    });
  });
}
run();
