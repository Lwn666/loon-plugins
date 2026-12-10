/**
 * 什么值得买（SMZDM）每日签到 —— Loon 插件脚本
 *
 * 接口：GET https://zhiyou.smzdm.com/user/checkin/jsonp_checkin
 * 鉴权：Cookie 中的 sess（无需 App 端 sign 计算；实测 2026-12-10）
 * 凭证：由 smzdm-capture.js 在打开 App / 网页时自动捕获，也可手动填写
 *
 * 参数（[Argument]）：cookie / force / debug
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
  log(subtitle + " | " + String(body).replace(/\n+/g, " / "));
}

// ---------- 参数（Loon $argument：对象 / 数字下标 / 位置数组 / 查询串） ----------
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
function nowHM() {
  var d = new Date();
  var p = function (n) { return (n < 10 ? "0" : "") + n; };
  return p(d.getHours()) + ":" + p(d.getMinutes());
}

function stripTags(html) {
  return String(html || "").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}
// 「今日已领0积分，再签到2天可领0积分」→「今日已领 0 积分 · 再签 2 天可领 0 积分」
function formatSlogan(slogan) {
  var s = stripTags(slogan);
  if (!s) return "";
  s = s.replace(/(\d+)\s*(积分|天)/g, " $1 $2").replace(/\s+/g, " ").trim().replace(/再签到/g, "再签");
  return s.replace(/[，,]\s*/g, " · ");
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

// 这套 Cookie 已经用了几天（smzdm-capture.js 首次捕获时记的日期）
function ckAgeDays(cookie) {
  var map = {};
  String(readStore("smzdm_ck_since")).split("\n").forEach(function (line) {
    var p = line.trim().split("|");
    if (p.length === 2 && p[0]) map[p[0]] = p[1];
  });
  var since = map[accountKey(cookie)];
  if (!since) return 0;
  var t = new Date(since + "T00:00:00").getTime();
  if (isNaN(t)) return 0;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
}

function accountLabel(cookie) {
  var uid = getCookieItem(cookie, "smzdm_id");
  return uid || ("sess:" + getCookieItem(cookie, "sess").slice(0, 6) + "…");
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
  var stamp = todayStr() + "|" + (uid || getCookieItem(cookie, "sess").slice(0, 8));

  if (!force && readStore(LAST_KEY).indexOf(stamp) === 0) {
    cb({ ok: true, skipped: true });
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
    if (err) { cb({ ok: false, reason: "network", detail: String(err) }); return; }
    var code = resp && resp.status;
    if (code === 301 || code === 302) { cb({ ok: false, reason: "expired", detail: "HTTP " + code }); return; }

    var j = parseBody(body);
    if (!j) {
      cb({ ok: false, reason: "bad_response", detail: "HTTP " + code + " · " + String(body || "").slice(0, 40) });
      return;
    }
    if (String(j.error_code) !== "0") {
      var msg = errMsg(j);
      cb({ ok: false, reason: /登录|login/i.test(msg) ? "expired" : "api", detail: msg });
      return;
    }
    var d = j.data || {};
    var slogan = formatSlogan(d.slogan);
    writeStore(LAST_KEY, stamp); // 已签也记录，避免当天重复请求
    cb({
      ok: true,
      already: /今日已(领|签)/.test(stripTags(d.slogan)),
      point: Number(d.add_point || 0),
      days: d.checkin_num,
      gold: d.gold,
      exp: d.exp,
      cards: d.cards,
      slogan: slogan
    });
  });
}

// ---------- 输出排版 ----------
function accountBlock(r) {
  var head = "账号 " + r.label;
  var lines = [head];

  if (!r.ok) {
    if (r.reason === "expired") {
      lines.push("❌ Cookie 已失效" + (r.detail && r.detail.indexOf("HTTP ") !== 0 ? "（" + r.detail + "）" : ""));
      if (r.age >= 1) lines.push("这套 Cookie 用了 " + r.age + " 天后失效");
      lines.push("打开一次「什么值得买」App 会自动刷新");
    } else if (r.reason === "network") {
      lines.push("❌ 网络错误");
      lines.push(r.detail);
    } else {
      lines.push("❌ 签到失败");
      lines.push(r.detail);
    }
    return lines.join("\n");
  }

  if (r.skipped) {
    lines.push("✅ 今日已签到 · 本机已记录");
    return lines.join("\n");
  }

  var st = r.already ? "✅ 今日已签到" : "✅ 签到成功 " + (r.point > 0 ? "+" + r.point + " 积分" : "+0 积分");
  lines.push(st + (r.days ? " · 连续 " + r.days + " 天" : ""));

  var stats = [];
  if (r.gold !== undefined && r.gold !== "") stats.push("碎银 " + r.gold);
  if (r.exp !== undefined && r.exp !== "") stats.push("经验 " + r.exp);
  if (r.cards && r.cards !== "0") stats.push("补签卡 " + r.cards);
  if (stats.length) lines.push(stats.join(" · "));
  if (r.slogan) lines.push(r.slogan);
  if (r.age >= 1) lines.push("Cookie 已用 " + r.age + " 天");

  return lines.join("\n");
}

function summarize(results) {
  var total = results.length;
  var okList = results.filter(function (r) { return r.ok; });
  var failList = results.filter(function (r) { return !r.ok; });
  var gained = results.reduce(function (s, r) { return s + (r.ok && !r.already && !r.skipped ? r.point : 0); }, 0);
  var anyNew = results.some(function (r) { return r.ok && !r.already && !r.skipped; });

  var subtitle;
  if (failList.length) {
    subtitle = okList.length + "/" + total + " 成功 · " + failList.length + " 个需处理";
  } else if (anyNew) {
    subtitle = "签到成功" + (gained > 0 ? " +" + gained + " 积分" : "") + " · " + total + "/" + total;
  } else {
    subtitle = "今日已签到 · " + total + "/" + total;
  }

  var body = results.map(accountBlock).join("\n\n");
  var detail = failList.length ? failList.map(function (r) { return r.label + " " + (r.reason === "expired" ? "Cookie失效" : "失败"); }).join("，") : "";
  log("汇总 " + subtitle.replace(/ · /g, " | ") + " @ " + nowHM() + (detail ? " | " + detail : "") + (total > 1 ? " | 多账号已逐个处理" : ""));
  return { subtitle: subtitle, body: body };
}

function main() {
  var force = isOn(getArg("force"));
  var accounts = loadAccounts();

  if (!accounts.length) {
    notify("什么值得买", "未找到 Cookie", "请先打开一次「什么值得买」App（任意页面）完成捕获，\n或在插件参数「手动Cookie」里填写。");
    return;
  }
  log("开始签到 · " + accounts.length + " 个账号 · " + nowHM() + (force ? " · 强制" : ""));

  var results = [];
  var i = 0;
  var next = function () {
    if (i >= accounts.length) {
      var out = summarize(results);
      notify("什么值得买", out.subtitle, out.body);
      return;
    }
    var cookie = accounts[i];
    var label = accountLabel(cookie);
    var age = ckAgeDays(cookie);
    signOne(cookie, force, function (r) {
      r.label = label;
      r.age = age;
      results.push(r);
      if (r.ok) {
        log("✅ " + label + " " + (r.skipped ? "本机已记录" : (r.already ? "今日已签到" : "签到成功")) +
          (r.days && !r.skipped ? " · 连续 " + r.days + " 天 · 碎银 " + r.gold + " · 经验 " + r.exp : ""));
      } else {
        log("❌ " + label + " " + r.reason + " · " + r.detail);
      }
      i++;
      setTimeout(next, 1200); // 账号之间稍作间隔
    });
  };
  next();
}

main();
