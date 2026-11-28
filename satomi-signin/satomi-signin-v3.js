/**
 * 暗夜东京自动签到 (Loon Script v2)
 * POS: {AUTO_LOTTERY, DEBUG, source} 与插件一一对应
 */
function POS(n) {
  var a = $argument;
  if (a === undefined || a === null) return "";
  if (Array.isArray(a)) return a[n-1] === undefined ? "" : String(a[n-1]);
  if (typeof a === "object") { var k=Object.keys(a); return k.length>=n ? String(a[k[n-1]]) : ""; }
  var p = String(a).split("|"); return p[n-1]===undefined?"":p[n-1];
}
var DEBUG = String(POS(2)).toLowerCase() === "true";
var AUTO_LOTTERY = String(POS(1)).toLowerCase() === "true";
var K_COOKIE = "satomi_cookie";
var K_LAST = "satomi_signin_last";
function log(m) { if (DEBUG) console.log("[satomi] " + m); }
function notify(t, b) { try { $notification.post(t, "", b); } catch(e) { log("notify err: " + e); } }
function today() { var d=new Date(); return d.getFullYear()+"-"+("0"+(d.getMonth()+1)).slice(-2)+"-"+("0"+d.getDate()).slice(-2); }

function apiCall(path, method, cookie, cb) {
  $httpClient[method === "GET" ? "get" : "post"]({
    url: "https://" + "satomi.cc" + path,
    headers: { "Cookie": cookie, "Accept": "application/json", "X-Requested-With": "XMLHttpRequest",
      "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15" },
    timeout: 20000
  }, function(err, resp, data) {
    if (err) { log("api err: " + err); cb(null); return; }
    try { cb(JSON.parse(data)); } catch(e) { log("json err"); cb(null); }
  });
}
function run() {
  var cookie = $persistentStore.read(K_COOKIE) || "";
  if (!cookie) { notify("暗夜东京签到 失败", "未捕获 Cookie，请先打开站点页面"); $done(); return; }
  apiCall("/api/sign-in/info", "GET", cookie, function(info) {
    if (!info || typeof info.success === "undefined") { notify("暗夜东京签到 失败", "获取状态失败"); $done(); return; }
    var day = today();
    if ($persistentStore.read(K_LAST) === day) { log("already today"); $done(); return; }
    $persistentStore.write(day, K_LAST);
    if (!info.canSignIn) { notify("暗夜东京签到", "今日已签 经验" + (info.exp||0) + " 连续" + (info.consecutiveDays||1) + "天"); $done(); return; }
    apiCall("/api/sign-in", "POST", cookie, function(r) {
      if (r && r.success) notify("暗夜东京签到 成功", "经验+" + (r.expGained||1) + " 连续" + (r.consecutiveDays||info.consecutiveDays||1) + "天");
      else notify("暗夜东京签到 失败", JSON.stringify(r));
      if (AUTO_LOTTERY) apiCall("/api/lottery", "POST", cookie, function(l){ log("lottery " + JSON.stringify(l)); $done(); });
      else $done();
    });
  });
}
try { run(); } catch(e) { log("异常: " + e); notify("暗夜东京签到 异常", String(e)); $done(); }
