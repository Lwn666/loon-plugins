/**
 * 暗夜东京 (satomi.cc) - 凭证自动捕获 (http-request)
 * 作用: 用户在浏览器打开 satomi.cc 时，自动截获包含 SESSION 的 Cookie 并保存到持久化存储。
 */
var STORE = {
  cookie: "satomi_cookie",
  host: "satomi_host",
  ua: "satomi_user_agent",
  time: "satomi_capture_time"
};

var TARGET_HOST = "satomi.cc";
var TAG = "[Satomi捕获]";

function log(m) { console.log(TAG + " " + m); }

function readStore(k) {
  try { var v = $persistentStore.read(k); return v ? String(v) : ""; } catch (e) { return ""; }
}

function writeStore(k, v) {
  try { return $persistentStore.write(String(v), k); } catch (e) { return false; }
}

function getEnv(name) {
  try {
    if (typeof $argument !== "undefined" && $argument !== null && $argument !== "") {
      var arg = $argument;
      if (typeof arg === "string") {
        try { arg = JSON.parse(arg); } catch (e) {}
      }
      if (arg && typeof arg === "object") {
        if (Array.isArray(arg)) {
          var idxMap = { notice: 0, debug: 1 };
          if (idxMap[name] !== undefined && arg[idxMap[name]] !== undefined) return String(arg[idxMap[name]]);
        } else {
          if (arg[name] !== undefined) return String(arg[name]);
          for (var k in arg) {
            if (String(k).toLowerCase() === String(name).toLowerCase()) return String(arg[k]);
          }
        }
      }
    }
  } catch (e) {}
  return "";
}

function flagOn(name, dflt) {
  var v = getEnv(name);
  if (v === "") return dflt;
  return !(v === "false" || v === "0");
}

function hget(headers, name) {
  if (!headers) return "";
  var want = String(name).toLowerCase();
  for (var k in headers) {
    if (String(k).toLowerCase() === want) {
      var v = headers[k];
      if (Array.isArray(v)) return v.join("; ");
      return v == null ? "" : String(v);
    }
  }
  return "";
}

function cookieVal(cookie, key) {
  var m = new RegExp("(?:^|;[\\s]*)" + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "=([^;]*)").exec(cookie || "");
  return m ? m[1] : "";
}

function notify(title, subtitle, body) {
  try {
    if (typeof $notification !== "undefined" && $notification.post) {
      $notification.post(title, subtitle, body);
    } else if (typeof $notify !== "undefined") {
      $notify(title, subtitle, body);
    }
  } catch (e) {
    log("通知发送异常: " + e);
  }
}

function main() {
  var url = ($request && $request.url) || "";
  if (url.indexOf(TARGET_HOST) === -1) {
    $done({});
    return;
  }

  var h = ($request && $request.headers) || {};
  var cookie = hget(h, "cookie");
  if (!cookie) {
    $done({});
    return;
  }

  // 必须含有 SESSION 才是有效的用户登录态凭证
  var session = cookieVal(cookie, "SESSION");
  if (!session || session.length < 10) {
    // 游客/静态资源/匿名会话，放行且绝不破坏已保存凭证
    $done({});
    return;
  }

  var ua = hget(h, "user-agent");
  var oldCookie = readStore(STORE.cookie);
  var oldSession = cookieVal(oldCookie, "SESSION");

  // SESSION 变化或未捕获过时更新
  if (oldSession !== session || !oldCookie) {
    writeStore(STORE.cookie, cookie);
    writeStore(STORE.host, TARGET_HOST);
    if (ua) writeStore(STORE.ua, ua);
    writeStore(STORE.time, String(Date.now()));

    log("✅ 登录凭证已更新: SESSION=" + session.slice(0, 8) + "… cookie长度=" + cookie.length);

    if (flagOn("notice", true)) {
      notify("暗夜东京签到", "登录凭证已自动更新 ✓", "SESSION: " + session.slice(0, 8) + "…\n之后每天定时自动签到");
    }
  } else {
    if (flagOn("debug", false)) {
      log("凭证无变化 (SESSION=" + session.slice(0, 8) + "…)");
    }
  }

  $done({});
}

try {
  main();
} catch (e) {
  console.log(TAG + " 异常: " + e);
  $done({});
}
