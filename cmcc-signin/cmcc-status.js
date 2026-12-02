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
var tokenTime = read("cmcc_token_time") || "";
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
// 有效期评估：抓包实测 QWHD_SESSION_TOKEN 的 Set-Cookie Max-Age=1800（30分钟滑动续期）
var life = "未知";
if (!hasToken) {
  life = "无会话令牌";
} else if (tokenTime) {
  var ms = Date.now() - new Date(tokenTime.replace(/-/g, "/")).getTime();
  var mins = Math.floor(ms / 60000);
  if (!isNaN(mins)) {
    life = mins < 1 ? "刚签发（<1分钟）" : "已签发 " + mins + " 分钟" +
      (mins > 30 ? " · 理论已过期(30分钟)" : " · 30分钟内有效");
  }
} else {
  life = "无签发时间记录（建议重新捕获）";
}
var title = (hasToken || hasSso) ? "CK 已捕获 ✓" : "CK 未捕获";
var content = "Cookie " + ck.length + " 字符 / " + count + " 项；QWHD_SESSION_TOKEN=" +
  (hasToken ? "有" : "无") + "；cmjsSSOCookie=" + (hasSso ? "有" : "无") +
  "；referer=" + (ref ? "有" : "无") + "；捕获时间=" + (when || "无") +
  "；脚本命中=" + attempts + " 次；最后命中=" + (lastUrl || "无") +
  "；令牌签发=" + (tokenTime || "无") + "；有效期=" + life;
console.log(title + " | " + content);
$notification.post(title, "", content);
$done();
