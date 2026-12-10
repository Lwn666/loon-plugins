/**
 * 什么值得买（SMZDM）每日签到 —— Loon 插件脚本
 *
 * 接口：GET https://zhiyou.smzdm.com/user/checkin/jsonp_checkin
 * 鉴权：Cookie 中的 sess（无需 App 端 sign 计算；实测 2026-12-10）
 * 凭证：由 smzdm-capture.js 在打开 App / 网页时自动捕获，也可手动填写
 *
 * 参数（[Argument]）：
 *   cookie      手动 Cookie（可选，自动捕获失效时兜底）
 *   force       已签到也强制再请求一次（默认关）
 *   debug       输出详细日志
 */

var STORE_KEY = "smzdm_cookie";
var LAST_KEY = "smzdm_last_sign";
var CHECKIN_URL = "https://zhiyou.smzdm.com/user/checkin/jsonp_checkin";
var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";
var REFERER = "https://zhiyou.smzdm.com/user/";

function readStore(key) {
  try { return $persistentStore.read(key) || ""; } catch (e) { return ""; }
}
function writeStore(key, val) {
  try { $persistentStore.write(val, key); } catch (e) {}
}
function log(msg) {
  try { console.log("[什么值得买] " + msg); } catch (e) {}
}
function notify(title, subtitle, body) {
  try { $notification.post(title, subtitle, body); } catch (e) {}
  log(subtitle + " | " + String(body).replace(/\n/g, " / "));
}

// ---------- 参数（Loon $argument：对象 {cookie, force, debug} 或位置数组） ----------
function getArg(name) {
  var arg;
  try { arg = typeof $argument === "undefined" ? null : $argument; } catch (e) { arg = null; }
  if (arg === null || arg === undefined || arg === "") return "";
  if (typeof arg === "string") {
    var s = arg.trim();
    if (!s) return "";
    var direct = s.match(new RegExp("(?:^|[&,;])\\s*" + name + "=([^&,;]*)", "i"));
    if (direct) return decodeURIComponent(direct[1]);
    if (s[0] === "{" || s[0] === "[") {
      try { arg = JSON.parse(s); } catch (e) { return ""; }
    } else {
      return name === "cookie" ? s : "";
    }
  }
  if (Array.isArray(arg)) {
    var idx = { cookie: 0, force: 1, debug: 2 };
    if (idx[name] !== undefined && arg[idx[name]] !== undefined) return String(arg[idx[name]]);
    return "";
  }
  if (arg && typeof arg === "object") {
    if (arg[name] !== undefined) return String(arg[name]);
    for (var k in arg) {
      if (String(k).toLowerCase() === name.toLowerCase()) return String(arg[k]);
    }
    // Loon 可能把 {${a}, ${b}} 解析成数字下标对象 {"0":..,"1":..}
    var pos = { cookie: "0", force: "1", debug: "2" };
    if (pos[name] !== undefined && arg[pos[name]] !== undefined) return String(arg[pos[name]]);
  }
  return "";
}
function isOn(v) {
  return /^(1|true|yes|on)$/i.test(String(v || "").trim());
}

function getCookieItem(cookie, name) {
  var m = String(cookie || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)", "i"));
  return m ? m[1].trim() : "";
}

function todayStr() {
  var d = new Date();
  var p = function (n) { return (n < 10 ? "0" : "") + n; };
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

function stripTags(html) {
  return String(html || "").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

function accountKey(cookie) {
  var uid = getCookieItem(cookie, "smzdm_id");
  return uid ? "id:" + uid : "sess:" + getCookieItem(cookie, "sess");
}

function loadAccounts() {
  var list = [];
  var seen = {};
  var manual = getArg("cookie").replace(/\\n/g, "\n");
  [manual, readStore(STORE_KEY)].forEach(function (raw) {
    String(raw || "").split("\n").forEach(function (line) {
      var s = line.trim();
      if (!s) return;
      if (!getCookieItem(s, "sess")) s = "sess=" + s; // 允许只填 sess 值
      var k = accountKey(s);
      if (seen[k]) return;
      seen[k] = true;
      list.push(s);
    });
  });
  return list;
}

function accountLabel(cookie) {
  var uid = getCookieItem(cookie, "smzdm_id");
  return uid ? "账号 " + uid : "账号 " + (getCookieItem(cookie, "sess").slice(0, 6) + "…");
}

function parseBody(body) {
  var text = String(body || "").trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch (e) {}
  var m = text.match(/^[^({]*\(([\s\S]*)\)\s*;?$/); // JSONP 兜底
  if (m) { try { return JSON.parse(m[1]); } catch (e) {} }
  return null;
}

function errMsg(j) {
  var e = j && j.error_msg;
  if (!e) return "未知错误";
  if (typeof e === "string") return e;
  if (typeof e === "object") return e.public || e.msg || JSON.stringify(e);
  return String(e);
}

function signOne(cookie, force, cb) {
  var uid = getCookieItem(cookie, "smzdm_id");
  var last = readStore(LAST_KEY);
  var stamp = todayStr() + "|" + (uid || getCookieItem(cookie, "sess").slice(0, 8));
  if (!force && last.indexOf(stamp) === 0) {
    // 今天已经签过（本机记录），不重复请求
    cb({ ok: true, skipped: true, msg: "今日已签到（本机已记录）" });
    return;
  }

  $httpClient.get({
    url: CHECKIN_URL,
    headers: {
      "User-Agent": UA,
      "Referer": REFERER,
      "Accept": "application/json, text/javascript, */*; q=0.01",
      "Cookie": cookie
    }
  }, function (err, resp, body) {
    if (err) { cb({ ok: false, msg: "网络错误：" + err }); return; }
    var code = resp && resp.status;
    if (code === 302 || code === 301) { cb({ ok: false, msg: "Cookie 已失效（" + code + " 跳登录）" }); return; }
    var j = parseBody(body);
    if (!j) {
      cb({ ok: false, msg: "响应非 JSON（HTTP " + code + "）：" + String(body || "").slice(0, 60) });
      return;
    }
    if (String(j.error_code) !== "0") {
      cb({ ok: false, msg: "签到失败：" + errMsg(j) });
      return;
    }
    var d = j.data || {};
    var slogan = stripTags(d.slogan);
    // 只按文案判断「今日已签」，避免新增签到得 0 分被误判
    var already = /今日已(领|签)/.test(slogan);
    var lines = [];
    if (already) {
      lines.push("今日已签到");
    } else {
      lines.push("+" + d.add_point + " 积分（签到成功）");
    }
    lines.push("连续 " + d.checkin_num + " 天");
    lines.push("碎银 " + d.gold + " · 经验 " + d.exp);
    if (d.cards && d.cards !== "0") lines.push("补签卡 " + d.cards);
    if (slogan) lines.push(slogan);
    writeStore(LAST_KEY, stamp); // 已签也记录，避免当天重复请求
    cb({ ok: true, already: already, msg: lines.join("\n") });
  });
}

function main() {
  var force = isOn(getArg("force"));
  var accounts = loadAccounts();
  if (!accounts.length) {
    notify("什么值得买", "未找到 Cookie", "请先打开一次「什么值得买」App（或网页）完成自动捕获，\n或在本插件参数里手动填写 Cookie。");
    return;
  }
  log("共 " + accounts.length + " 个账号，开始签到" + (force ? "（强制）" : ""));

  var results = [];
  var i = 0;
  var next = function () {
    if (i >= accounts.length) {
      var okCount = results.filter(function (r) { return r.ok; }).length;
      var detail = results.map(function (r) {
        return r.label + (r.ok ? " ✅" : " ❌") + "\n" + r.msg;
      }).join("\n\n");
      notify("什么值得买", okCount + "/" + results.length + " 个账号签到" + (okCount === results.length ? "成功" : "完成（含失败）"), detail);
      return;
    }
    var cookie = accounts[i];
    var label = accountLabel(cookie);
    signOne(cookie, force, function (r) {
      r.label = label;
      results.push(r);
      log(label + " → " + (r.ok ? "OK" : "FAIL") + " " + r.msg.replace(/\n/g, " / "));
      i++;
      setTimeout(next, 1200); // 账号之间稍作间隔
    });
  };
  next();
}

main();
