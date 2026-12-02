/**
 * 中国移动签到 — CK 状态查看（generic 手动脚本）
 * 从 Loon 首页点「查看CK状态」即可看到捕获结果，用来排错"打开了却获取不到"。
 */
function read(k) {
  try { var v = $persistentStore.read(k); return v ? String(v) : ""; } catch (e) { return ""; }
}
var ck = read("cmcc_cookie");
var ref = read("cmcc_referer");
var ts = read("cmcc_capture_time");
var attempts = read("cmcc_capture_attempts") || "0";
var lastUrl = read("cmcc_last_url");
var hasToken = ck.indexOf("QWHD_SESSION_TOKEN=") >= 0;
var hasSso = ck.indexOf("cmjsSSOCookie=") >= 0;
var count = ck ? ck.split(";").length : 0;
var when = "";
if (ts) {
  try {
    var d = new Date(Number(ts));
    when = d.getFullYear() + "-" + (d.getMonth() + 1 < 10 ? "0" : "") + (d.getMonth() + 1) +
      "-" + (d.getDate() < 10 ? "0" : "") + d.getDate() + " " +
      (d.getHours() < 10 ? "0" : "") + d.getHours() + ":" +
      (d.getMinutes() < 10 ? "0" : "") + d.getMinutes();
  } catch (e) { when = ts; }
}
var title = (hasToken || hasSso) ? "CK 已捕获 ✓" : "CK 未捕获";
var content = "Cookie " + ck.length + " 字符 / " + count + " 项；QWHD_SESSION_TOKEN=" +
  (hasToken ? "有" : "无") + "；cmjsSSOCookie=" + (hasSso ? "有" : "无") +
  "；referer=" + (ref ? "有" : "无") + "；捕获时间=" + (when || "无") +
  "；脚本命中=" + attempts + " 次；最后命中=" + (lastUrl || "无");
console.log(title + " | " + content);
$notification.post(title, "", content);
$done();
