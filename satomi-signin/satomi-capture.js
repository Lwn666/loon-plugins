/**
 * Satomi 签到 — 凭证自动捕获（http-request）
 * 打开站点任意页面即触发，自动保存 Cookie + 域名到持久化存储，供签到脚本读取。
 */
var KEY_COOKIE = "satomi_cookie";
var KEY_HOST = "satomi_host";
var KEY_TIME = "satomi_capture_time";
var TAG = "[Satomi捕获]";

function log(m) { console.log(TAG + " " + m); }
function readStore(k) { try { var v=$persistentStore.read(k); return v?String(v):""; } catch(e){ return ""; } }
function writeStore(k,v) { try { $persistentStore.write(String(v),k); return true; } catch(e){ return false; } }

/* 大小写不敏感取请求头 */
function hget(headers, name) {
  if (!headers) return "";
  var want = String(name).toLowerCase();
  for (var k in headers) {
    if (String(k).toLowerCase() === want) {
      var v = headers[k];
      if (Array.isArray(v)) v = v[0];
      return v == null ? "" : String(v);
    }
  }
  return "";
}
/* 从 URL 取 host */
function hostOf(url) {
  var m = String(url || "").match(/^https?:\/\/([^\/:]+)/i);
  return m ? m[1] : "";
}
/* 从 $argument 取 debug / notice 开关 */
function getEnv(name) {
  try {
    if (typeof $argument !== "undefined" && $argument !== null && $argument !== "") {
      var arg = $argument;
      if (typeof arg === "string") { try { arg = JSON.parse(arg); } catch(e){} }
      if (arg && typeof arg === "object") {
        if (Array.isArray(arg)) {
          var idxMap = { debug: 3, notice: 4 };
          if (idxMap[name] !== undefined && arg[idxMap[name]] !== undefined) return String(arg[idxMap[name]]);
        } else {
          if (arg[name] !== undefined) return String(arg[name]);
          for (var k in arg) if (String(k).toLowerCase() === String(name).toLowerCase()) return String(arg[k]);
        }
      }
    }
  } catch(e){}
  return "";
}

function main() {
  var url = ($request && $request.url) || "";
  var host = hostOf(url);
  if (!host) { $done({}); return; }

  var h = ($request && $request.headers) || {};
  var cookie = hget(h, "cookie");
  if (!cookie) { log("该请求无 Cookie，跳过: " + url.split("?")[0]); $done({}); return; }

  var oldCookie = readStore(KEY_COOKIE);
  var oldHost = readStore(KEY_HOST);
  if (oldCookie === cookie && oldHost === host) { $done({}); return; }

  writeStore(KEY_COOKIE, cookie);
  writeStore(KEY_HOST, host);
  writeStore(KEY_TIME, String(Date.now()));
  log("✅ 凭证已更新: host=" + host + " cookie长度=" + cookie.length);

  var notice = getEnv("notice");
  var noticeOn = notice === "" ? true : !(notice === "false" || notice === "0" || notice.toLowerCase() === "false");
  if (noticeOn) {
    try { $notification.post("Satomi 签到", "凭证已自动更新 ✓", host + "\n打开站点即可随时刷新 Cookie"); }
    catch (e) { log("通知失败: " + e); }
  }
  $done({});
}

try { main(); } catch (e) {
  console.log(TAG + " 异常: " + e);
  console.log(TAG + " 堆栈: " + (e.stack || "无"));
  $done({});
}
