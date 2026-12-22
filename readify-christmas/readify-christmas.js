/*
 * Readify 圣诞活动（christmas-2026）：自动抽奖 + 彩球兑换（优先圣诞大礼包）
 * ------------------------------------------------------------------
 * 接口（抓包 + H5 bundle 实测 2026-12-23）：
 *   总览：GET  /api/campaigns/christmas/overview
 *   抽奖：POST /api/campaigns/christmas/draws       body {"requestId":"<uuid>","count":1|10}
 *         → data.assetsAfter.coins / balls 为抽后余额
 *   兑换：POST /api/campaigns/christmas/exchanges   body {"requestId","skuCode","quantity","optionCode"?}
 *         skuCode: HD_7D / CLONE_2 / THREE_COLOR_CHOICE / CHRISTMAS_BUNDLE
 *         optionCode: HD_90D | AI_EXPORT_10（仅 THREE_COLOR_CHOICE）
 *   认证：请求头 x-token（JWT）+ x-user-id + x-device-id（与 readify-signin 共用同一批存储 key，
 *         由 readify-capture.js 打开 App 时自动抓取）。
 *
 * 业务错误码：240003 未开始 / 240004 已结束 / 240030 资产不足 / 240032 彩球不足
 *             240033 大礼包已兑 / 240040 抽奖硬币不足
 *
 * 流程：查总览 → 硬币全抽（≥10 十连，否则单抽）→ 刷新总览 → 兑换 → 一条推送。
 *   兑换优先级（GRAND_FIRST 开，抽奖期内且大礼包未兑）：
 *     1) 四色各 1 齐 → 立即兑 CHRISTMAS_BUNDLE（圣诞大礼包）
 *     2) 绿/蓝/红 各有 ≥2 → 兑 THREE_COLOR_CHOICE（留 1 套给大礼包）
 *     3) 多余绿 → HD_7D；多余蓝 → CLONE_2（各留 1 个给大礼包）
 *   大礼包已兑 / 兑奖缓冲期 / GRAND_FIRST 关 → 不再保留，按 三色自选 → 绿 → 蓝 清空。
 *
 * 安全：抽奖/兑换是状态变更请求，POST 不自动重试（requestId 幂等仅作服务端去重）；
 *       网络错误时标记「结果未知」并重新只读查总览对账，不重复提交。
 * ------------------------------------------------------------------
 */

var STORE = {
  token: "readify_token",
  userId: "readify_user_id",
  deviceId: "readify_device_id",
  lang: "readify_lang",
  os: "readify_os",
  tz: "readify_time_zone",
  clientRegion: "readify_client_region",
  sysRegion: "readify_client_sys_region",
  userAgent: "readify_user_agent",
  appName: "readify_app_name"
};

var BASE = "https://readifyapp.voiceclub.cn";
var TITLE = "Readify 圣诞活动";
var TIMEOUT = 15000;   // $httpClient timeout 单位是毫秒

/* ---------- 参数 / 存储读取 ---------- */
var P = null;
try {
  if (typeof $argument === "object" && $argument) P = $argument;
  else if (typeof $argument === "string" && $argument) { try { P = JSON.parse($argument); } catch (e) { P = null; } }
} catch (e) { P = null; }
if (!P) P = {};

var POS = ["DRAW_ENABLE", "EXCHANGE_ENABLE", "GRAND_FIRST", "THREE_COLOR_OPTION", "DEBUG", "NOTICE"];

function arg(k) {
  if (P && typeof P === "object") {
    if (Object.prototype.toString.call(P) === "[object Array]") {
      var i = POS.indexOf(k);
      if (i >= 0 && P[i] !== undefined && P[i] !== null && String(P[i]) !== "") return String(P[i]).trim();
    } else if (P[k] !== undefined && P[k] !== null && String(P[k]) !== "") {
      return String(P[k]).trim();
    }
  }
  try { return String($persistentStore.read(k) || "").trim(); } catch (e) { return ""; }
}
function flag(k, def) {
  var v = arg(k);
  if (v === "") return def;
  return /^(true|1|on|yes)$/i.test(v);
}
function readStore(k) {
  try { var v = $persistentStore.read(k); return v ? String(v) : ""; } catch (e) { return ""; }
}
var DEBUG = flag("DEBUG", false);
var NOTICE = flag("NOTICE", true);
function log(s) { console.log("[Readify圣诞] " + s); }

/* ---------- 响应解码 ---------- */
function toStr(b) {
  if (b == null) return "";
  if (typeof b === "string") return b;
  var arr = null;
  if (b instanceof ArrayBuffer) arr = Array.prototype.slice.call(new Uint8Array(b));
  else if (typeof b === "object" && typeof b.length === "number") arr = Array.prototype.slice.call(b);
  else if (typeof b === "object") {
    var ks = Object.keys(b).filter(function (x) { return /^\d+$/.test(x); }).map(Number).sort(function (a, c) { return a - c; });
    if (ks.length) arr = ks.map(function (i) { return b[i]; });
  }
  if (!arr) return String(b);
  var s = "";
  for (var i = 0; i < arr.length; i++) { var n = arr[i] & 0xff; if (n >= 32 || n === 9 || n === 10 || n === 13) s += String.fromCharCode(n); }
  return s;
}
function cut(s) { var a = s.indexOf("{"), z = s.lastIndexOf("}"); return a >= 0 && z > a ? s.slice(a, z + 1) : s; }
function json(b) { try { return JSON.parse(cut(toStr(b))); } catch (e) { return null; } }
function pad(n) { return n < 10 ? "0" + n : String(n); }
function fmtTime(ms, tz) {
  if (!ms) return "";
  var off = 8;
  var d = new Date(ms + off * 3600000);
  return pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) + " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
}

function uuid() {
  function h(n) { var s = ""; for (var i = 0; i < n; i++) s += Math.floor(Math.random() * 16).toString(16); return s; }
  return h(8) + "-" + h(4) + "-4" + h(3) + "-" + ((8 + Math.floor(Math.random() * 4)).toString(16)) + h(3) + "-" + h(12);
}

/* ---------- 请求 ---------- */
function buildHeaders() {
  var h = {
    "x-app-name": readStore(STORE.appName) || "readifyai",
    "x-client-region": readStore(STORE.clientRegion) || "CN",
    "x-client-sys-region": readStore(STORE.sysRegion) || "SG",
    "x-lang": readStore(STORE.lang) || "zh-Hans",
    "x-os": readStore(STORE.os) || "16.6.1",
    "x-user-agent": "iOS/3.6.5",
    "x-v": "v1",
    "x-time-zone": readStore(STORE.tz) || "Asia/Hong_Kong",
    "Content-Type": "application/json",
    "Accept": "application/json, text/plain, */*",
    "User-Agent": readStore(STORE.userAgent) || "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) readify version/3.6.5 platform/ios"
  };
  var tok = readStore(STORE.token), uid = readStore(STORE.userId), did = readStore(STORE.deviceId);
  if (tok) h["x-token"] = tok;
  if (uid) h["x-user-id"] = uid;
  if (did) h["x-device-id"] = did;
  return h;
}

/* 回调 cb(err, data)：err = {net} | {auth} | {code,msg} | {bad} */
function api(method, path, body, cb, retries) {
  var left = (retries === undefined) ? 1 : retries;
  var opts = { url: BASE + path, timeout: TIMEOUT, headers: buildHeaders() };
  if (body) opts.body = JSON.stringify(body);
  var back = function (err, resp, raw) {
    if (err && left > 0) {
      log("请求失败（" + err + "），稍后重试");
      return setTimeout(function () { api(method, path, body, cb, left - 1); }, 800);
    }
    if (err || !resp) return cb({ net: (err && err.message) ? err.message : String(err || "无响应") });
    var st = resp.status || 0, d = json(raw);
    if (DEBUG) log(method + " " + path + " HTTP " + st + " " + cut(toStr(raw)).slice(0, 300));
    if (st === 401 || st === 403) return cb({ auth: (d && d.message) || ("HTTP " + st) });
    if (!d) return cb({ bad: "HTTP " + st + " " + cut(toStr(raw)).slice(0, 120) });
    if (d.code !== 0) {
      if (d.code === 200000 || /invalid user token|token|unauthor|forbidden|expired|登录|失效/i.test(String(d.message || ""))) {
        return cb({ auth: d.message || ("code " + d.code) });
      }
      return cb({ code: d.code, msg: d.message || ("code " + d.code) });
    }
    cb(null, d.data);
  };
  if (method === "POST") $httpClient.post(opts, back); else $httpClient.get(opts, back);
}

/* ---------- JWT ---------- */
function tokenInfo() {
  var t = readStore(STORE.token);
  if (!t) return { has: false };
  var parts = t.split(".");
  if (parts.length !== 3) return { has: true, exp: 0 };
  try {
    var b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    var pd = JSON.parse(decodeURIComponent(escape(atob(b64))));
    return { has: true, exp: typeof pd.exp === "number" ? pd.exp * 1000 : 0 };
  } catch (e) { return { has: true, exp: 0 }; }
}

/* ---------- 运行态 ---------- */
var R = {
  serverTime: "", serverTimeMs: 0, phase: "", bizDate: "",
  earningEndsAt: 0, endsAt: 0,
  actions: {},
  coins: 0,
  balls: { GREEN: 0, BLUE: 0, RED: 0, GOLD: 0 },
  products: [],
  draws: [],          // {count, coinCost, results:[{color,quantity}]}
  exchanges: [],      // {skuCode, quantity, optionCode, ok, msg}
  errors: [],
  auth: "",
  unknown: false,
  changed: false
};

var COLOR_NAME = { GREEN: "绿", BLUE: "蓝", RED: "红", GOLD: "金" };
var SKU_NAME = { HD_7D: "HD 7天", CLONE_2: "克隆位×2", THREE_COLOR_CHOICE: "三色自选", CHRISTMAS_BUNDLE: "圣诞大礼包" };

function normBalls(b) {
  var o = { GREEN: 0, BLUE: 0, RED: 0, GOLD: 0 };
  if (b) for (var k in o) if (typeof b[k] === "number") o[k] = b[k];
  return o;
}
function applyOverview(d) {
  d = d || {};
  R.phase = d.phase || "";
  R.serverTime = d.serverTime || "";
  R.serverTimeMs = R.serverTime ? Date.parse(R.serverTime) : 0;
  R.bizDate = d.bizDate || "";
  R.earningEndsAt = d.earningEndsAt ? Date.parse(d.earningEndsAt) : 0;
  R.endsAt = d.endsAt ? Date.parse(d.endsAt) : 0;
  R.actions = d.actions || {};
  var a = d.assets || {};
  R.coins = typeof a.coins === "number" ? a.coins : 0;
  R.balls = normBalls(a.balls);
  R.products = d.products || [];
}
function productMap() {
  var m = {};
  for (var i = 0; i < R.products.length; i++) if (R.products[i] && R.products[i].skuCode) m[R.products[i].skuCode] = R.products[i];
  return m;
}
function haveCost(cost, balls, reserve) {
  if (!cost) return false;
  reserve = reserve || {};
  var any = false;
  for (var k in cost) {
    any = true;
    if ((balls[k] || 0) - (reserve[k] || 0) < cost[k]) return false;
  }
  return any;
}
function scaledCost(cost, qty) {
  var o = {};
  for (var k in cost) o[k] = cost[k] * qty;
  return o;
}
function maxQty(cost, balls, reserve) {
  reserve = reserve || {};
  var m = Infinity;
  for (var k in cost) {
    var avail = (balls[k] || 0) - (reserve[k] || 0);
    m = Math.min(m, Math.floor(avail / cost[k]));
  }
  return m === Infinity ? 0 : m;
}
function qtyFor(product, cost, reserve) {
  var max = maxQty(cost, R.balls, reserve);
  if (max < 1) return 0;
  var allowed = (product && product.allowedQuantities && product.allowedQuantities.length) ? product.allowedQuantities.slice() : [1];
  allowed.sort(function (a, b) { return b - a; });
  for (var i = 0; i < allowed.length; i++) if (allowed[i] <= max) return allowed[i];
  return 0;
}
function chooseOption(product) {
  var opts = (product && product.options) || [];
  if (!opts.length) return "";
  var want = (arg("THREE_COLOR_OPTION") || "HD_90D").toUpperCase();
  for (var i = 0; i < opts.length; i++) if (String(opts[i].optionCode || "").toUpperCase() === want) return opts[i].optionCode;
  return opts[0].optionCode || "";
}
function deduct(cost) {
  for (var k in cost) R.balls[k] = Math.max(0, (R.balls[k] || 0) - cost[k]);
}

/* ---------- 兑换计划 ---------- */
function nextRedemption() {
  var P = productMap();
  var grandFirst = flag("GRAND_FIRST", true);
  var earning = !(R.earningEndsAt && R.serverTimeMs) || R.serverTimeMs < R.earningEndsAt;
  var bundle = P["CHRISTMAS_BUNDLE"];
  var bundlePending = !!(bundle && bundle.redeemed !== true);
  var reserve = (grandFirst && earning && bundlePending) ? { GREEN: 1, BLUE: 1, RED: 1, GOLD: 1 } : {};

  // 1) 大礼包优先：四色齐立即兑
  if (bundlePending && haveCost(bundle.cost, R.balls, {})) {
    return { skuCode: "CHRISTMAS_BUNDLE", quantity: 1, cost: bundle.cost, optionCode: "" };
  }
  // 2) 三色自选（绿蓝红各 1，可换 HD 90 天 / 导出 10 本）
  var three = P["THREE_COLOR_CHOICE"];
  if (three) {
    var q3 = qtyFor(three, three.cost, reserve);
    if (q3 > 0) {
      var opt = chooseOption(three);
      if (opt) return { skuCode: "THREE_COLOR_CHOICE", quantity: q3, cost: scaledCost(three.cost, q3), optionCode: opt };
    }
  }
  // 3) 多余绿 → HD 7 天
  var hd = P["HD_7D"];
  if (hd) {
    var qh = qtyFor(hd, hd.cost, reserve);
    if (qh > 0) return { skuCode: "HD_7D", quantity: qh, cost: scaledCost(hd.cost, qh), optionCode: "" };
  }
  // 4) 多余蓝 → 克隆位 ×2
  var cl = P["CLONE_2"];
  if (cl) {
    var qc = qtyFor(cl, cl.cost, reserve);
    if (qc > 0) return { skuCode: "CLONE_2", quantity: qc, cost: scaledCost(cl.cost, qc), optionCode: "" };
  }
  return null;
}

/* ---------- 主流程 ---------- */
function main() {
  if (DEBUG) log("token=" + (readStore(STORE.token) ? "有" : "无") + " uid=" + (readStore(STORE.userId) || "-"));
  if (!readStore(STORE.token)) { R.auth = "未捕获到 x-token"; return finish(); }
  var ti = tokenInfo();
  if (ti.exp && ti.exp < Date.now()) { R.auth = "token 已过期（约 7 天有效期）"; return finish(); }

  log("#### 查询活动总览");
  fetchOverview(function (e, d) {
    if (e) {
      if (e.auth) R.auth = e.auth;
      else R.errors.push("查询失败：" + (e.net ? ("网络错误 " + e.net) : (e.msg || e.bad || "未知错误")));
      return finish();
    }
    applyOverview(d);
    if (DEBUG) log("phase=" + R.phase + " coins=" + R.coins + " balls=" + JSON.stringify(R.balls));
    if (R.endsAt && R.serverTimeMs && R.serverTimeMs >= R.endsAt) {
      log("活动已结束（" + R.serverTime + "）");
      return finish();
    }
    drawLoop(0);
  });
}

function fetchOverview(cb) {
  api("GET", "/api/campaigns/christmas/overview", null, cb, 1);
}

/* 抽奖：硬币全用掉（≥10 十连，否则单抽） */
function drawLoop(n) {
  if (!flag("DRAW_ENABLE", true)) return exchangePhase();
  if (R.coins <= 0) return exchangePhase();
  if (n >= 50) { R.errors.push("抽奖达到次数上限，已停止"); return exchangePhase(); }
  var count = R.coins >= 10 ? 10 : 1;
  log("#### 抽奖 count=" + count + "（硬币 " + R.coins + "）");
  api("POST", "/api/campaigns/christmas/draws", { requestId: uuid(), count: count }, function (e, d) {
    if (e) {
      if (e.auth) { R.auth = e.auth; return finish(); }
      if (e.net) {
        R.unknown = true;
        R.errors.push("抽奖网络错误（结果未知，已重新查询对账）：" + e.net);
        return resyncThenExchange();
      }
      if (e.code === 240040 || e.code === 240030) { R.coins = 0; return exchangePhase(); }
      R.errors.push("抽奖失败：" + e.msg + "（" + e.code + "）");
      return exchangePhase();
    }
    d = d || {};
    var res = d.results || [];
    R.draws.push({ count: d.count || count, coinCost: d.coinCost || count, results: res });
    R.changed = true;
    if (d.assetsAfter) {
      if (typeof d.assetsAfter.coins === "number") R.coins = d.assetsAfter.coins;
      R.balls = normBalls(d.assetsAfter.balls);
    } else {
      R.coins = Math.max(0, R.coins - count);
    }
    log("抽奖成功：" + summarizeResults(res) + "，余硬币 " + R.coins);
    drawLoop(n + 1);
  }, 0);
}

function resyncThenExchange() {
  fetchOverview(function (e, d) {
    if (e) {
      if (e.auth) R.auth = e.auth;
      else R.errors.push("对账查询失败：" + (e.net || e.msg || e.bad || "未知"));
      return finish();
    }
    applyOverview(d);
    exchangePhase();
  });
}

/* 兑换前刷新一次总览，拿到最新商品/已兑状态 */
function exchangePhase() {
  if (!flag("EXCHANGE_ENABLE", true)) return finish();
  log("#### 刷新总览（兑换前）");
  fetchOverview(function (e, d) {
    if (e) {
      if (e.auth) R.auth = e.auth;
      else R.errors.push("兑换前查询失败：" + (e.net ? ("网络错误 " + e.net) : (e.msg || e.bad || "未知错误")));
      return finish();
    }
    applyOverview(d);
    exchangeLoop(0);
  });
}

function exchangeLoop(n) {
  if (n >= 30) { R.errors.push("兑换达到次数上限，已停止"); return finish(); }
  var plan = nextRedemption();
  if (!plan) return finish();
  log("#### 兑换 " + plan.skuCode + " ×" + plan.quantity + (plan.optionCode ? " option=" + plan.optionCode : ""));
  var body = { requestId: uuid(), skuCode: plan.skuCode, quantity: plan.quantity };
  if (plan.optionCode) body.optionCode = plan.optionCode;
  api("POST", "/api/campaigns/christmas/exchanges", body, function (e, d) {
    if (e) {
      if (e.auth) { R.auth = e.auth; return finish(); }
      if (e.net) {
        R.unknown = true;
        R.exchanges.push({ skuCode: plan.skuCode, quantity: plan.quantity, optionCode: plan.optionCode, ok: false, msg: "网络错误（结果未知）：" + e.net });
        return finish();
      }
      R.exchanges.push({ skuCode: plan.skuCode, quantity: plan.quantity, optionCode: plan.optionCode, ok: false, msg: e.msg + "（" + e.code + "）" });
      return finish();
    }
    R.exchanges.push({ skuCode: plan.skuCode, quantity: plan.quantity, optionCode: plan.optionCode, ok: true, msg: "" });
    R.changed = true;
    deduct(plan.cost);
    if (plan.skuCode === "CHRISTMAS_BUNDLE") {
      for (var i = 0; i < R.products.length; i++) if (R.products[i].skuCode === "CHRISTMAS_BUNDLE") R.products[i].redeemed = true;
    }
    log("兑换成功：" + plan.skuCode + " ×" + plan.quantity + "，余彩球 " + JSON.stringify(R.balls));
    exchangeLoop(n + 1);
  }, 0);
}

/* ---------- 输出 ---------- */
function summarizeResults(res) {
  var agg = { GREEN: 0, BLUE: 0, RED: 0, GOLD: 0 };
  for (var i = 0; i < (res || []).length; i++) {
    var r = res[i] || {};
    if (agg[r.color] !== undefined) agg[r.color] += (typeof r.quantity === "number" ? r.quantity : 1);
  }
  var parts = [];
  for (var k in agg) if (agg[k] > 0) parts.push(COLOR_NAME[k] + "球×" + agg[k]);
  return parts.length ? parts.join(" ") : "（无结果明细）";
}
function ballsText() {
  var parts = [];
  for (var k in R.balls) if (R.balls[k] > 0) parts.push(COLOR_NAME[k] + "×" + R.balls[k]);
  return parts.length ? parts.join(" ") : "无";
}
function finish() {
  var lines = [];
  if (R.auth) {
    lines.push("凭证失效：" + R.auth);
    lines.push("请重新打开 Readify App 刷新 token");
  }
  var drawCnt = 0, drawCost = 0, agg = { GREEN: 0, BLUE: 0, RED: 0, GOLD: 0 };
  for (var i = 0; i < R.draws.length; i++) {
    drawCnt += R.draws[i].count;
    drawCost += R.draws[i].coinCost;
    for (var j = 0; j < R.draws[i].results.length; j++) {
      var rr = R.draws[i].results[j] || {};
      if (agg[rr.color] !== undefined) agg[rr.color] += (typeof rr.quantity === "number" ? rr.quantity : 1);
    }
  }
  if (R.draws.length) {
    var got = [];
    for (var k in agg) if (agg[k] > 0) got.push(COLOR_NAME[k] + "×" + agg[k]);
    lines.push("抽奖：" + drawCnt + " 次（耗 " + drawCost + " 硬币）→ " + (got.length ? got.join(" ") : "-"));
  }
  if (!R.auth && (R.draws.length || R.exchanges.length || R.changed)) {
    lines.push("当前：硬币 " + R.coins + " · 彩球 " + ballsText());
  }
  for (var x = 0; x < R.exchanges.length; x++) {
    var ex = R.exchanges[x];
    var nm = SKU_NAME[ex.skuCode] || ex.skuCode;
    if (ex.ok) lines.push("兑换成功：" + nm + " ×" + ex.quantity + (ex.optionCode ? "（" + ex.optionCode + "）" : ""));
    else lines.push("兑换失败：" + nm + " ×" + ex.quantity + " - " + ex.msg);
  }
  for (var er = 0; er < R.errors.length; er++) lines.push("⚠️ " + R.errors[er]);
  if (R.unknown) lines.push("（有请求结果未知，未重复提交，请稍后在 App 内确认）");

  var failedEx = 0;
  for (var fx = 0; fx < R.exchanges.length; fx++) if (!R.exchanges[fx].ok) failedEx++;

  var sub;
  if (R.auth) sub = "🔑 凭证失效";
  else if (R.unknown) sub = "⚠️ 结果未知";
  else if (R.errors.length || failedEx) sub = "⚠️ 执行有误";
  else if (R.draws.length && R.exchanges.length) sub = "🎄 抽奖 + 兑换完成";
  else if (R.draws.length) sub = "🎄 抽奖完成";
  else if (R.exchanges.length) sub = "🎁 兑换完成";
  else sub = "";

  if (!sub) {
    log("无需操作（硬币 " + R.coins + "，彩球 " + ballsText() + "）");
    try { $done(); } catch (e) {}
    return;
  }
  var msg = lines.join("\n");
  if (NOTICE) {
    $notification.post(TITLE, sub, msg);
  }
  console.log(TITLE + " - " + sub + ": " + msg);
  try { $done(); } catch (e) {}
}

try { main(); } catch (e) {
  console.log("[Readify圣诞] 异常: " + e);
  try { $notification.post(TITLE, "⚠️ 脚本异常", String(e)); } catch (x) {}
  try { $done(); } catch (x) {}
}
