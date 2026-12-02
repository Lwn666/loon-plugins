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

function hget(headers, name) {
  if (!headers) return "";
  var want = String(name).toLowerCase();
  for (var k in headers) {
    if (String(k).toLowerCase() === want) {
      var v = headers[k];
      if (Object.prototype.toString.call(v) === "[object Array]") v = v.join("; ");
      return v == null ? "" : String(v);
    }
  }
  return "";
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

  var cookie = hget(($request && $request.headers) || {}, "Cookie");
  if (!cookie) { $done({}); return; }
  if (cookie.indexOf("QWHD_SESSION_TOKEN=") === -1 &&
      cookie.indexOf("cmjsSSOCookie=") === -1) { $done({}); return; }

  var referer = hget(($request && $request.headers) || {}, "Referer") || "";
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
