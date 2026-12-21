/*
 * mock-test.js — 本地桩测试：模拟 Loon 运行环境验证 pdddk.js（不发真实请求）
 * 用法：node mock-test.js
 *
 * 覆盖：凭证捕获（首捕/重复/更新/API 分桶）、cron 未捕获凭证、已打卡、
 *       可打卡→签到→复查成功、CK 失效、网络错误、风控提示、
 *       消费券点亮（成功 / 已点亮 / 关闭开关）、参数四种形态。
 */
const fs = require("fs");
const vm = require("vm");
const path = require("path");

const SRC = fs.readFileSync(path.join(__dirname, "pdddk.js"), "utf8");
const KEY_M = SRC.match(/const PDD_STATE_KEY = "([^"]+)"/);
if (!KEY_M) { console.error("PDD_STATE_KEY not found"); process.exit(2); }
const STATE_KEY = KEY_M[1];

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("  ✅ " + name); }
  else { fail++; console.log("  ❌ " + name + (extra ? " → " + extra : "")); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadScript(ctx) {
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, { filename: "pdddk.js" });
}

function baseCtx(opts) {
  opts = opts || {};
  const store = Object.assign({}, opts.store || {});
  const notes = [];
  const logs = [];
  const calls = [];
  let doneCalls = 0;
  const ctx = {
    console: { log: (...a) => logs.push(a.join(" ")) },
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms || 0, 2)),
    clearTimeout: (t) => clearTimeout(t),
    $persistentStore: {
      read: (k) => (store[k] === undefined ? null : store[k]),
      write: (v, k) => { store[k] = v; return true; },
    },
    $notification: { post: (t, s, b) => notes.push({ t, s, b }) },
    $done: () => { doneCalls++; },
    $httpClient: {
      post: (o, cb) => {
        calls.push({ m: "POST", url: o.url, headers: o.headers || {}, body: o.body || "" });
        const r = opts.router ? opts.router("POST", o) : { status: 404, body: "{}" };
        if (r.error) { cb(r.error, null, null); return; }
        cb(null, { status: r.status || 200, headers: {} }, typeof r.body === "string" ? r.body : JSON.stringify(r.body || {}));
      },
      get: (o, cb) => {
        calls.push({ m: "GET", url: o.url, headers: o.headers || {}, body: "" });
        const r = opts.router ? opts.router("GET", o) : { status: 404, body: "{}" };
        if (r.error) { cb(r.error, null, null); return; }
        cb(null, { status: r.status || 200, headers: {} }, typeof r.body === "string" ? r.body : JSON.stringify(r.body || {}));
      },
    },
  };
  if (opts.argument !== undefined) ctx.$argument = opts.argument;
  if (opts.request !== undefined) ctx.$request = opts.request;
  return { ctx, store, notes, logs, calls, getDone: () => doneCalls };
}

const pathOf = (url) => String(url || "").replace(/^https?:\/\/[^/]+/, "").split("?")[0];
const noteText = (n) => n ? (n.s + " | " + n.b) : "";

function seedState(extra) {
  const st = Object.assign({
    token: "tok-abc-1234567890",
    uid: "123456789",
    cookies: { PDDAccessToken: "tok-abc-1234567890", pdd_user_id: "123456789" },
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148",
    antiToken: "antitoken-1234567890abcdef",
    pageUrl: "https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing",
  }, extra || {});
  return { [STATE_KEY]: JSON.stringify(st) };
}

// 通用 router 工厂：按接口路径返回计划响应
function makeRouter(plan) {
  const idx = {};
  return (method, o) => {
    const p = pathOf(o.url);
    const key = method + " " + p;
    const arr = plan[key] || plan[p] || plan["*"];
    if (!arr) return { status: 404, body: { success: false, error_code: 404, error_msg: "mock not found " + key } };
    const list = Array.isArray(arr) ? arr : [arr];
    const i = idx[key] || 0;
    idx[key] = i + 1;
    const item = list[Math.min(i, list.length - 1)];
    if (item && item.error) return item;
    return { status: 200, body: item };
  };
}

const SIGNED = { success: true, result: { signIn: { signBtnStatus: 1, signInStatus: 3, sevenSignItemList: [{ todayItem: true, status: 1 }] }, point: 520 } };
const CAN_SIGN = { success: true, result: { signIn: { signBtnStatus: 0, signInStatus: 2, sevenSignItemList: [{ todayItem: true, status: 0 }] }, point: 500 } };
const SIGN_OK = { success: true, result: { toast: "打卡成功 +20 积分" } };
const AUTH_FAIL = { success: false, error_code: 40001, error_msg: "登录已失效" };
const RISK_FAIL = { success: false, error_code: 54001, error_msg: "风控拦截" };
const LIGHT_IDX_CAN = { success: true, result: { light_up_module: { activity_status: 20, current_num: 1, target_num: 3 } } };
const LIGHT_IDX_DONE = { success: true, result: { light_up_module: { activity_status: 22, current_num: 3, target_num: 3 } } };
const LIGHT_START = { success: true, result: { code: 0, data: { status: 0, taskId: "task-1", taskDuration: 0, toast: "" } } };
const LIGHT_END = { success: true, result: { code: 0, data: { status: 0, allSuccess: false, toast: "浏览完成" } } };

(async () => {
  // ---------- 1. 凭证捕获 ----------
  console.log("\n[1] 凭证捕获（request 脚本）");
  {
    const url = "https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing&access_from=home&pdduid=123456789";
    const headers = {
      Cookie: "pdd_user_id=123456789; pdd_user_uin=UIN123; PDDAccessToken=tok-abc-1234567890; ETag=etag-1",
      "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 PDDApp/8.35",
      Referer: "https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing",
      "anti-token": "antitoken-1234567890abcdef",
    };
    const h = baseCtx({ request: { url, headers } });
    loadScript(h.ctx);
    await sleep(5);
    const st = JSON.parse(h.store[STATE_KEY] || "{}");
    check("写入状态 key", !!h.store[STATE_KEY]);
    check("捕获 token", st.token === "tok-abc-1234567890", st.token);
    check("捕获 uid", st.uid === "123456789", st.uid);
    check("捕获 uin", st.uin === "UIN123", st.uin);
    check("捕获 antiToken", st.antiToken === "antitoken-1234567890abcdef", st.antiToken);
    check("捕获 etag", st.etag === "etag-1", st.etag);
    check("捕获 UA", /PDDApp\/8\.35/.test(st.ua || ""), st.ua);
    check("捕获 accessFrom", st.accessFrom === "home", st.accessFrom);
    check("首次捕获发通知", h.notes.length === 1 && /CK 获取成功/.test(noteText(h.notes[0])), noteText(h.notes[0]));
    check("request 分支调用 $done", h.getDone() === 1);
    check("未发起网络请求", h.calls.length === 0);

    // 同一份请求再跑一次：不应重复通知
    const h2 = baseCtx({ store: h.store, request: { url, headers } });
    loadScript(h2.ctx);
    await sleep(5);
    check("重复请求不通知", h2.notes.length === 0, JSON.stringify(h2.notes));

    // token 更新 → 通知 CK 已更新
    const h3 = baseCtx({ store: h.store, request: { url, headers: Object.assign({}, headers, { Cookie: headers.Cookie.replace("tok-abc-1234567890", "tok-new-9876543210"), accesstoken: "tok-new-9876543210" }) } });
    loadScript(h3.ctx);
    await sleep(5);
    const st3 = JSON.parse(h3.store[STATE_KEY]);
    check("token 更新写入", st3.token === "tok-new-9876543210", st3.token);
    check("token 更新发通知", h3.notes.length === 1 && /CK 已更新/.test(noteText(h3.notes[0])), noteText(h3.notes[0]));

    // api 域名单独分桶
    const h4 = baseCtx({ request: { url: "https://api.pinduoduo.com/api/x?pdduid=0", headers: { Cookie: "api_side=1" } } });
    loadScript(h4.ctx);
    await sleep(5);
    const st4 = JSON.parse(h4.store[STATE_KEY] || "{}");
    check("api 域名分桶 apiCookies", st4.apiCookies && st4.apiCookies.api_side === "1", JSON.stringify(st4.apiCookies));
  }

  // ---------- 2. cron：未捕获凭证 ----------
  console.log("\n[2] cron：未捕获凭证");
  {
    const h = baseCtx({ router: () => ({ status: 200, body: {} }) });
    loadScript(h.ctx);
    await sleep(20);
    check("提示未获取到 CK", h.notes.length === 1 && /未获取到 CK/.test(noteText(h.notes[0])), noteText(h.notes[0]));
    check("无网络请求", h.calls.length === 0);
    check("调用 $done", h.getDone() === 1);
  }

  // ---------- 3. cron：今日已打卡 ----------
  console.log("\n[3] cron：今日已打卡");
  {
    const h = baseCtx({
      store: seedState(),
      argument: { NOTICE: "true", DEBUG: "false", LIGHT_ENABLE: "true" },
      router: makeRouter({
        "POST /proxy/api/api/brand-burberry/bybt_point/index": SIGNED,
        "POST /proxy/api/api/brand-sega/special-sale-coupon/index": LIGHT_IDX_DONE,
      }),
    });
    loadScript(h.ctx);
    await sleep(30);
    const signCalls = h.calls.filter((c) => /bybt_point\/manual_sign/.test(c.url));
    check("不重复调用 manual_sign", signCalls.length === 0, signCalls.length);
    check("通知今日已打卡", h.notes.some((n) => /今日已打卡/.test(noteText(n))), h.notes.map(noteText).join(" || "));
    check("请求带 Cookie/anti-token", h.calls[0] && /PDDAccessToken=tok-abc/.test(h.calls[0].headers.Cookie || "") && h.calls[0].headers["anti-token"] === "antitoken-1234567890abcdef");
    check("请求带 pdduid", /pdduid=123456789/.test(h.calls[0].url), h.calls[0].url);
  }

  // ---------- 4. cron：可打卡 → 签到 → 复查成功 ----------
  console.log("\n[4] cron：打卡成功");
  {
    const h = baseCtx({
      store: seedState(),
      argument: { NOTICE: "true", DEBUG: "false", LIGHT_ENABLE: "false" },
      router: makeRouter({
        "POST /proxy/api/api/brand-burberry/bybt_point/index": [CAN_SIGN, SIGNED],
        "POST /proxy/api/api/brand-burberry/bybt_point/manual_sign": SIGN_OK,
      }),
    });
    loadScript(h.ctx);
    await sleep(60);
    const urls = h.calls.map((c) => pathOf(c.url));
    check("index → manual_sign → index", urls.join(",") === "/proxy/api/api/brand-burberry/bybt_point/index,/proxy/api/api/brand-burberry/bybt_point/manual_sign,/proxy/api/api/brand-burberry/bybt_point/index", urls.join(","));
    check("通知打卡成功", h.notes.some((n) => /打卡成功/.test(noteText(n))), h.notes.map(noteText).join(" || "));
    check("通知含积分变化", h.notes.some((n) => /500 → 520/.test(noteText(n))), h.notes.map(noteText).join(" || "));
    check("LIGHT_ENABLE=false 不点亮", !urls.some((u) => /brand-sega/.test(u)));
    check("写入 lastResult=signed", JSON.parse(h.store[STATE_KEY]).lastResult === "signed");
  }

  // ---------- 5. cron：CK 失效 ----------
  console.log("\n[5] cron：CK 失效");
  {
    const h = baseCtx({
      store: seedState(),
      argument: { NOTICE: "true", DEBUG: "false", LIGHT_ENABLE: "true" },
      router: makeRouter({ "POST /proxy/api/api/brand-burberry/bybt_point/index": AUTH_FAIL }),
    });
    loadScript(h.ctx);
    await sleep(40);
    check("通知 CK 已失效", h.notes.some((n) => /CK 已失效/.test(noteText(n))), h.notes.map(noteText).join(" || "));
    check("失效后不继续点亮", h.calls.length === 1, h.calls.length);
  }

  // ---------- 6. cron：风控 ----------
  console.log("\n[6] cron：风控拦截");
  {
    const h = baseCtx({
      store: seedState(),
      argument: { NOTICE: "true", DEBUG: "false", LIGHT_ENABLE: "false" },
      router: makeRouter({ "POST /proxy/api/api/brand-burberry/bybt_point/index": RISK_FAIL }),
    });
    loadScript(h.ctx);
    await sleep(30);
    check("通知被风控", h.notes.some((n) => /被风控/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }

  // ---------- 7. cron：网络错误 ----------
  console.log("\n[7] cron：网络错误");
  {
    const h = baseCtx({
      store: seedState(),
      argument: { NOTICE: "true", DEBUG: "false", LIGHT_ENABLE: "false" },
      router: () => ({ error: "The request timed out." }),
    });
    loadScript(h.ctx);
    await sleep(30);
    check("通知网络请求失败", h.notes.some((n) => /网络请求失败/.test(noteText(n)) && /timed out/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }

  // ---------- 8. cron：消费券点亮成功 ----------
  console.log("\n[8] cron：消费券点亮");
  {
    const h = baseCtx({
      store: seedState(),
      argument: { NOTICE: "true", DEBUG: "false", LIGHT_ENABLE: "true" },
      router: makeRouter({
        "POST /proxy/api/api/brand-burberry/bybt_point/index": SIGNED,
        "POST /proxy/api/api/brand-sega/special-sale-coupon/index": [LIGHT_IDX_CAN, { success: true, result: { light_up_module: { activity_status: 20, current_num: 2, target_num: 3 } } }],
        "POST /proxy/api/api/brand-sega/light-up/start_task": LIGHT_START,
        "POST /proxy/api/api/brand-sega/light-up/end_task": LIGHT_END,
      }),
    });
    loadScript(h.ctx);
    await sleep(120);
    const urls = h.calls.map((c) => pathOf(c.url));
    check("调用 start_task / end_task", urls.some((u) => /start_task/.test(u)) && urls.some((u) => /end_task/.test(u)), urls.join(","));
    check("通知合并为一条", h.notes.length === 1, h.notes.map(noteText).join(" || "));
    check("通知点亮成功", h.notes.some((n) => /点亮成功/.test(noteText(n))), h.notes.map(noteText).join(" || "));
    check("通知含打卡段", h.notes.some((n) => /今日已打卡/.test(noteText(n))), h.notes.map(noteText).join(" || "));
    check("通知含点亮进度", h.notes.some((n) => /2\/3/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }

  // ---------- 9. 参数形态兼容 ----------
  console.log("\n[9] 参数形态兼容（数组 / JSON 字符串 / 关闭通知）");
  {
    const h = baseCtx({
      store: seedState(),
      argument: ["false", "false", "false"], // NOTICE, DEBUG, LIGHT_ENABLE
      router: makeRouter({
        "POST /proxy/api/api/brand-burberry/bybt_point/index": SIGNED,
        "POST /proxy/api/api/brand-sega/special-sale-coupon/index": LIGHT_IDX_DONE,
      }),
    });
    loadScript(h.ctx);
    await sleep(30);
    check("数组参数 NOTICE=false 不弹通知", h.notes.length === 0, JSON.stringify(h.notes));
    check("数组参数 LIGHT_ENABLE=false 不点亮", !h.calls.some((c) => /brand-sega/.test(c.url)));
  }
  {
    const h = baseCtx({
      store: seedState(),
      argument: JSON.stringify({ NOTICE: "true", DEBUG: "true", LIGHT_ENABLE: "false" }),
      router: makeRouter({
        "POST /proxy/api/api/brand-burberry/bybt_point/index": SIGNED,
        "POST /proxy/api/api/brand-sega/special-sale-coupon/index": LIGHT_IDX_DONE,
      }),
    });
    loadScript(h.ctx);
    await sleep(30);
    check("JSON 字符串参数可用", h.notes.some((n) => /今日已打卡/.test(noteText(n))));
    check("DEBUG=true 输出请求日志", h.logs.some((l) => /POST https:\/\/m\.pinduoduo\.net\/proxy\/api/.test(l)), h.logs.slice(-3).join(" | "));
  }

  // ---------- 10. 反向对照：坏状态 / 坏响应 ----------
  console.log("\n[10] 反向对照");
  {
    const h = baseCtx({ store: { [STATE_KEY]: "{not-json" }, router: () => ({ status: 200, body: {} }) });
    loadScript(h.ctx);
    await sleep(20);
    check("坏状态按未捕获处理", h.notes.some((n) => /未获取到 CK/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }
  {
    const h = baseCtx({
      store: seedState(),
      argument: { NOTICE: "true", DEBUG: "false", LIGHT_ENABLE: "false" },
      router: () => ({ status: 200, body: "<html>not json</html>" }),
    });
    loadScript(h.ctx);
    await sleep(30);
    check("非 JSON 响应不崩溃并通知", h.notes.length >= 1 && h.getDone() === 1, h.notes.map(noteText).join(" || "));
  }
  {
    // 只缺 token：应报 CK 不完整
    const st = JSON.parse(JSON.stringify(seedState()));
    const obj = JSON.parse(st[STATE_KEY]); obj.token = ""; obj.cookies = {}; st[STATE_KEY] = JSON.stringify(obj);
    const h = baseCtx({ store: st, router: () => ({ status: 200, body: {} }) });
    loadScript(h.ctx);
    await sleep(20);
    check("缺 token 报 CK 不完整", h.notes.some((n) => /CK 不完整/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }

  console.log("\n===== 结果：pass=" + pass + " fail=" + fail + " =====");
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
