/**
 * 中国移动签到 — Cookie 自动捕获（http-request）
 *
 * 触发：打开中国移动 APP 签到页，wx.10086.cn 的任意请求
 * 存储：cmcc_cookie（累积合并后的整段 Cookie）/ cmcc_referer / cmcc_capture_time
 *
 * 关键：中国移动把登录态拆成 16 行独立的 cookie header。
 * Loon 的 $request.headers 在不同版本里可能只暴露其中一个、或合并成一个字符串，
 * 所以这里按 xiaoheihe capture 的去重合并思路：每次请求把拿到的 cookie 项
 * 合并进已存值（新值覆盖旧值），跨多次请求攒齐，凑齐关键项才算捕获成功。
 */
var STORE = {
  cookie: "cmcc_cookie",
  referer: "cmcc_referer",
  time: "cmcc_capture_time",
  attempts: "cmcc_capture_attempts",
  lastUrl: "cmcc_last_url",
  tokenTime: "cmcc_token_time"
};
var TAG = "[移动捕获]";
var KEYS = ["QWHD_SESSION_TOKEN", "cmjsSSOCookie", "cmtokenid"];

function log(m) { console.log(TAG + " " + m); }
function read(k) { try { var v = $persistentStore.read(k); return v ? String(v) : ""; } catch (e) { return ""; } }
function write(k, v) { try { $persistentStore.write(String(v), k); return true; } catch (e) { return false; } }

function getEnv(name, dflt) {
  try {
    var a = $argument;
    if (typeof a === "string") { try { a = JSON.parse(a); } catch (e) {} }
    if (a && typeof a === "object") {
      if (Array.isArray(a)) {
        var map = { notify: 0, debug: 1 };
        if (map[name] !== undefined && a[map[name]] !== undefined) return String(a[map[name]]);
      } else if (a[name] !== undefined) {
        return String(a[name]);
      } else {
        for (var k in a) if (String(k).toLowerCase() === name.toLowerCase()) return String(a[k]);
      }
    }
  } catch (e) {}
  return dflt === undefined ? "" : dflt;
}
function on(v, dflt) { return v === "" ? dflt : !(v === "false" || v === "0"); }

/* 大小写不敏感取 header（对齐仓库其他插件写法） */
function hget(headers, name) {
  if (!headers) return "";
  var want = String(name).toLowerCase();
  for (var k in headers) {
    if (String(k).toLowerCase() === want) {
      var v = headers[k];
      if (Object.prototype.toString.call(v) === "[object Array]") return v.join("; ");
      return v == null ? "" : String(v);
    }
  }
  return "";
}

/* 把若干 cookie 项合并进 map：新值覆盖旧值 */
function absorb(map, cookieText) {
  if (!cookieText) return;
  var parts = String(cookieText).replace(/\r?\n/g, "; ").split(";");
  for (var i = 0; i < parts.length; i++) {
    var seg = parts[i];
    if (!seg) continue;
    var eq = seg.indexOf("=");
    if (eq <= 0) continue;
    var key = seg.substring(0, eq).trim();
    var val = seg.substring(eq + 1).trim();
    if (key) map[key] = val;
  }
}

/* 从 QWHD_SESSION_TOKEN 里解析签发时间：YYYYMMDDTHHMMSS */
function extractTokenTime(cookieText) {
  var m = String(cookieText || "").match(/QWHD_SESSION_TOKEN=[^;,]*?(\d{8})T(\d{6})/);
  if (!m) return "";
  var ds = m[1], ts = m[2];
  return ds.substring(0,4) + "-" + ds.substring(4,6) + "-" + ds.substring(6,8) + " " +
         ts.substring(0,2) + ":" + ts.substring(2,4) + ":" + ts.substring(4,6);
}
function hasKey(text, key) {
  return new RegExp("(?:^|;\\s*)" + key + "=([^;]*)", "i").test(String(text || ""));
}

function main() {
  var url = ($request && $request.url) || "";
  if (url.indexOf("wx.10086.cn") === -1) { $done({}); return; }

  var debug = on(getEnv("debug"), false);
  var notifyOn = on(getEnv("notify"), true);
  var h = ($request && $request.headers) || {};

  // 诊断计数（区分"脚本没跑" vs "跑了但没登录态"）
  var attempts = Number(read(STORE.attempts) || "0") + 1;
  write(STORE.attempts, String(attempts));
  write(STORE.lastUrl, url.split("?")[0]);

  var cookie = hget(h, "Cookie");
  var referer = hget(h, "Referer");
  if (debug) {
    var keys = [];
    for (var kk in h) keys.push(kk);
    log("命中=" + attempts + " url=" + url.split("?")[0]);
    log("Header keys=" + keys.join(","));
    log("本次 Cookie 长度=" + cookie.length + " 含TOKEN=" + hasKey(cookie, "QWHD_SESSION_TOKEN"));
  }

  if (!cookie) { if (debug) log("本次请求无 Cookie 头，跳过"); $done({}); return; }

  // 累积合并：已存 + 本次
  var map = {};
  absorb(map, read(STORE.cookie));
  absorb(map, cookie);
  var merged = [];
  for (var k in map) merged.push(k + "=" + map[k]);
  var next = merged.join("; ");

  // 解析 QWHD_SESSION_TOKEN 内嵌的签发时间（如 365881D20261203T000146076D5873）
  var ts = extractTokenTime(next);
  if (ts) write(STORE.tokenTime, ts);

  var old = read(STORE.cookie);
  var complete = hasKey(next, "QWHD_SESSION_TOKEN") || hasKey(next, "cmjsSSOCookie");
  if (!complete) {
    if (debug) log("尚未凑齐关键登录项，继续累积（现有 " + merged.length + " 项）");
    // 即使没凑齐也先存下来，等后续请求补齐
    write(STORE.cookie, next);
    $done({}); return;
  }

  var changed = (old !== next) || (referer && read(STORE.referer) !== referer);
  if (changed) {
    write(STORE.cookie, next);
    if (referer) write(STORE.referer, referer);
    write(STORE.time, String(Date.now()));
    log("凭证已更新：Cookie " + merged.length + " 项 / " + next.length + " 字符");
    if (notifyOn) {
      $notification.post("中国移动签到", "Cookie 已自动获取 ✓",
        "共 " + merged.length + " 项已存入本机，后续签到自动使用");
    }
  } else if (debug) {
    log("凭证无变化，跳过写入");
  }
  $done({});
}

try { main(); } catch (e) {
  console.log(TAG + " 异常: " + (e && e.message));
  $done({});
}
