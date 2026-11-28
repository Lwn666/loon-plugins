/**
 * 暗夜东京签到 — Cookie 自动捕获（仿 rcopy-capture.js 标准写法）
 * 触发：request if ${url} ~= /^https:\/\/(域名)\/.+/i
 * 作用：把站点请求的 Cookie 写入 $persistentStore，供签到脚本读取。
 */
function main() {
  var h = $request.headers || {};
  var cookie = h["Cookie"] || h["cookie"] || h["COOKIE"] || "";
  if (!cookie) { console.log("[Satomi捕获] 无 Cookie，跳过 " + ($request.url||"").split("?")[0]); $done({}); return; }
  var K = "satomi_cookie";
  var old = $persistentStore.read(K) || "";
  if (old === cookie) { $done({}); return; }
  $persistentStore.write(cookie, K);
  console.log("[Satomi捕获] Cookie 已保存，长度 " + cookie.length);
  try { $notification.post("Satomi 签到", "凭证已更新 ✓", "打开站点即可刷新 Cookie"); } catch(e) {}
  $done({});
}
try { main(); } catch(e) { console.log("[Satomi捕获] 异常 " + e); $done({}); }
