/**
 * 中国移动签到 — Cookie 自动捕获（http-request 脚本）
 *
 * 爸爸打开中国移动 APP 的签到页时，本脚本从请求头里把登录态截下来，
 * 存进 $persistentStore，签到脚本以后直接读，不用再手填 Cookie。
 *
 * 判定登录态：Cookie 必须含 QWHD_SESSION_TOKEN 或 cmjsSSOCookie（游客请求不放行）
 * 变化才写入并通知，避免每次刷新都弹消息。
 */
var KEY_COOKIE = "cmcc_cookie";
var KEY_REFERER = "cmcc_referer";
var KEY_TIME = "cmcc_capture_time";
var TAG = "[移动捕获]";

function log(m) { console.log(TAG + " " + m); }

// Loon 对同名 Header（抓包里每行一个 cookie: xxx）可能合并成数组、合并成 "; " 字符串，
// 少数版本只暴露一个 key —— 统一收集所有同名值，避免漏掉 QWHD_SESSION_TOKEN
function collectHeader(headers, name) {
  var out = [];
  if (!headers) return "";
  var want = String(name).toLowerCase();
  for (var k in headers) {
    if (String(k).toLowerCase() !== want) continue;
    var v = headers[k];
    if (Object.prototype.toString.call(v) === "[object Array]") {
      for (var i = 0; i < v.length; i++) if (v[i]) out.push(String(v[i]));
    } else if (v != null && String(v)) {
      out.push(String(v));
    }
  }
  // Loon 有时把多个同名 Header 合并成一个字符串，用 \n 分隔
  var merged = out.join("; ");
  if (merged.indexOf("\n") >= 0 || merged.indexOf("\r") >= 0) {
    merged = merged.replace(/\r?\n/g, "; ");
  }
  return merged;
}

function notifyOn() {
  var a = $argument;
  if (a && typeof a === "object" && a.notify !== undefined) {
    return a.notify !== false && a.notify !== "false";
  }
  return true;
}

function main() {
  var url = ($request && $request.url) || "";
  if (url.indexOf("wx.10086.cn") === -1) { $done({}); return; }

  var h = ($request && $request.headers) || {};
  var cookie = collectHeader(h, "Cookie");
  var keyList = [];
  for (var kk in h) keyList.push(kk);
  log("命中 wx.10086.cn 请求: " + url.split("?")[0]);
  log("Header keys: " + keyList.join(","));
  log("Cookie 长度=" + cookie.length +
      " QWHD_SESSION_TOKEN=" + (cookie.indexOf("QWHD_SESSION_TOKEN=") >= 0) +
      " cmjsSSOCookie=" + (cookie.indexOf("cmjsSSOCookie=") >= 0));
  if (!cookie) { $done({}); return; }
  if (cookie.indexOf("QWHD_SESSION_TOKEN=") === -1 &&
      cookie.indexOf("cmjsSSOCookie=") === -1) {
    log("未发现登录态 Cookie，跳过（游客请求或 MitM 未生效）");
    $done({}); return;
  }

  var referer = collectHeader(h, "Referer") || "";
  var oldCookie = "";
  var oldReferer = "";
  try {
    oldCookie = String($persistentStore.read(KEY_COOKIE) || "");
    oldReferer = String($persistentStore.read(KEY_REFERER) || "");
  } catch (e) {}
  var changed = (oldCookie !== cookie) || (referer && oldReferer !== referer);

  if (changed) {
    try {
      $persistentStore.write(cookie, KEY_COOKIE);
      if (referer) $persistentStore.write(referer, KEY_REFERER);
      $persistentStore.write(String(Date.now()), KEY_TIME);
      log("登录态已更新: cookie " + cookie.length + " 字符" + (referer ? "，referer 已保存" : ""));
      if (notifyOn()) {
        $notification.post("中国移动签到", "登录态已自动更新 ✓", "之后每天自动签到；Cookie 失效时重新打开一次签到页即可");
      }
    } catch (e) {
      log("写入失败: " + e);
    }
  } else {
    log("登录态无变化");
  }
  $done({});
}

try { main(); } catch (e) {
  console.log(TAG + " 异常: " + e);
  console.log(TAG + " 堆栈: " + (e.stack || ""));
  $done({});
}
