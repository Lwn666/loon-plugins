/**
 * 什么值得买 —— Cookie 自动捕获脚本（Loon http-request）
 *
 * 原理：拦截 www / user-api / zhiyou 的请求，从请求头 Cookie 中取 sess + smzdm_id。
 *       实测（2026-12-10 抓包）：网页签到接口 zhiyou.smzdm.com/user/checkin/jsonp_checkin
 *       只需 sess 一个 Cookie 即可通过鉴权，无需 sign 计算。
 *
 * 存储：persistentStore key = smzdm_cookie
 *       单账号：sess=xxx;smzdm_id=yyy
 *       多账号：每条一行（\n 分隔），同 smzdm_id 自动覆盖为最新
 */

var STORE_KEY = "smzdm_cookie";
var MAX_ACCOUNTS = 5;

function readStore(key) {
  try { return $persistentStore.read(key) || ""; } catch (e) { return ""; }
}

function writeStore(key, val) {
  try { return $persistentStore.write(val, key); } catch (e) { return false; }
}

function getCookieItem(cookie, name) {
  var re = new RegExp("(?:^|;\\s*)" + name + "=([^;]*)", "i");
  var m = String(cookie || "").match(re);
  return m ? m[1].trim() : "";
}

function main() {
  var url = ($request && $request.url) || "";
  if (!/^https?:\/\/(www|user-api|zhiyou)\.smzdm\.com\//i.test(url)) { $done({}); return; }

  var headers = ($request && $request.headers) || {};
  var cookie = headers["Cookie"] || headers["cookie"] || "";
  var sess = getCookieItem(cookie, "sess");
  var uid = getCookieItem(cookie, "smzdm_id");

  if (!sess || sess.length < 8) { $done({}); return; }

  var entry = "sess=" + sess + (uid ? ";smzdm_id=" + uid : "");
  var saved = readStore(STORE_KEY);
  var list = String(saved).split("\n").map(function (s) { return s.trim(); }).filter(function (s) { return s; });

  // 同账号（smzdm_id 相同，或没有 id 时按 sess 相同）去重，保留最新
  var keyOf = function (s) {
    var id = getCookieItem(s, "smzdm_id");
    return id ? "id:" + id : "sess:" + getCookieItem(s, "sess");
  };
  var mine = keyOf(entry);
  var next = [entry].concat(list.filter(function (s) { return keyOf(s) !== mine; })).slice(0, MAX_ACCOUNTS);
  var out = next.join("\n");

  if (out !== saved) {
    writeStore(STORE_KEY, out);
    // 记录这套 Cookie 的启用日期（换了新 sess 就重置），用于回答「CK 有效期多久」
    var sinceKey = "smzdm_ck_since";
    var since = {};
    String(readStore(sinceKey)).split("\n").forEach(function (line) {
      var p = line.trim().split("|");
      if (p.length === 2 && p[0]) since[p[0]] = p[1];
    });
    var today = new Date();
    var stamp = today.getFullYear() + "-" + ("0" + (today.getMonth() + 1)).slice(-2) + "-" + ("0" + today.getDate()).slice(-2);
    var keep = {};
    next.forEach(function (s) {
      var k = keyOf(s);
      keep[k] = (k === mine) ? stamp : (since[k] || stamp);
    });
    writeStore(sinceKey, Object.keys(keep).map(function (k) { return k + "|" + keep[k]; }).join("\n"));

    console.log("[什么值得买] Cookie 已更新，账号 " + (uid || "(无 id)") + "，共 " + next.length + " 个");
    try {
      $notification.post("什么值得买", "Cookie 已自动获取 ✓",
        (uid ? "账号 " + uid + "\n" : "") + "之后每天自动签到，也可在 Loon 首页手动触发");
    } catch (e) {}
  }
  $done({});
}

main();
