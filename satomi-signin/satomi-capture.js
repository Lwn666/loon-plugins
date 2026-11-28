/*
 * 暗夜东京 - Cookie 抓取脚本（手动版）
 * 1. 从抓包中复制任意 api 请求的 cookie 头完整值
 * 2. 修改下方 MANUAL_COOKIE 常量
 * 3. 在 Loon 中运行一次本脚本，Cookie 即写入持久化存储
 */

var MANUAL_COOKIE = "SESSION=请替换为抓包中的真实SESSION值";

var COOKIE_KEY = "satomi_cookie";
var TIME_KEY = "satomi_capture_time";

var raw = MANUAL_COOKIE;
if (raw.indexOf("请替换") >= 0 || raw.length < 10) {
  $done({ title: "❌ 请先修改脚本", content: "把 MANUAL_COOKIE 改为抓包中的真实 cookie 值（含 SESSION=...）" });
} else {
  if (raw.indexOf("cookie:") === 0) raw = raw.replace(/^cookie:\s*/i, "");
  $persistentStore.write(raw, COOKIE_KEY);
  $persistentStore.write(String(Date.now()), TIME_KEY);
  $done({ title: "✅ Cookie 已保存", content: "现在可以运行签到插件了" });
}
