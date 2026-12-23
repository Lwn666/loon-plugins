/*
 * mock-test.js — 本地桩测试：模拟 Loon 运行环境验证 cmcc-signin.js（不发真实请求）
 * 用法：node mock-test.js
 *
 * 覆盖：6 条捕获规则（活动请求头 / 活动响应头 / App 登录请求体 / App 登录响应体 /
 *       自动登录模板请求体 AES / 自动登录响应体 AES）、cron 未捕获 CK、已签到、
 *       签到成功 + 领奖、AWARD_ENABLE 关闭、已存 CK 直接复用不刷新、CK 失效后走
 *       登录页刷新重试、接口响应 Set-Cookie 轮换会话、domark 失败但复查已签、
 *       参数形态、NOTICE 关闭、DEBUG 日志、非 JSON 响应反向对照。
 */
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const crypto = require("crypto");

const SRC = fs.readFileSync(path.join(__dirname, "cmcc-signin.js"), "utf8");
function constOf(name) {
  const m = SRC.match(new RegExp("const " + name + ' = "([^"]+)"'));
  if (!m) throw new Error("const not found: " + name);
  return m[1];
}
const STORE_KEY = constOf("CMCC_STORE");
const REQ_KEY = constOf("CMCC_REQ_KEY");
const REQ_IV = constOf("CMCC_REQ_IV");
const RESP_KEY = constOf("CMCC_RESP_KEY");

function aesEnc(text, key, iv) {
  const c = crypto.createCipheriv("aes-128-cbc", Buffer.from(key, "utf8"), Buffer.from(iv, "utf8"));
  return Buffer.concat([c.update(Buffer.from(text, "utf8")), c.final()]).toString("base64");
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("  ✅ " + name); }
  else { fail++; console.log("  ❌ " + name + (extra ? " → " + extra : "")); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function todayStr() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const p = (n) => (n < 10 ? "0" + n : String(n));
  return String(d.getUTCFullYear()) + p(d.getUTCMonth() + 1) + p(d.getUTCDate());
}
const pathOf = (u) => String(u || "").replace(/^https?:\/\/[^/]+/, "").split("?")[0];
const noteText = (n) => (n ? n.s + " | " + n.b : "");

function makeRouter(plan) {
  const idx = {};
  return (method, url, seq) => {
    const p = pathOf(url);
    const keys = [method + " " + p, p, method, "*"];
    for (const k of keys) {
      if (plan[k] !== undefined) {
        const list = Array.isArray(plan[k]) ? plan[k] : [plan[k]];
        const i = idx[k] || 0;
        idx[k] = i + 1;
        return list[Math.min(i, list.length - 1)];
      }
    }
    return { status: 404, body: { code: "NOT_FOUND" } };
  };
}

function baseCtx(opts) {
  opts = opts || {};
  const store = Object.assign({}, opts.store || {});
  const notes = [], logs = [], calls = [];
  let doneCalls = 0;
  const router = opts.router || (() => ({ status: 404, body: {} }));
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
      get: (o, cb) => call("GET", o, cb),
      post: (o, cb) => call("POST", o, cb),
    },
  };
  function call(method, o, cb) {
    calls.push({ m: method, url: o.url, headers: o.headers || {}, body: o.body || "" });
    const r = router(method, o.url, calls.length);
    if (r.error) { cb(r.error, null, null); return; }
    const raw = r.raw !== undefined ? r.raw : (typeof r.body === "string" ? r.body : JSON.stringify(r.body || {}));
    cb(null, { status: r.status || 200, headers: r.headers || {} }, raw);
  }
  if (opts.argument !== undefined) ctx.$argument = opts.argument;
  if (opts.request !== undefined) ctx.$request = opts.request;
  if (opts.response !== undefined) ctx.$response = opts.response;
  return { ctx, store, notes, logs, calls, getDone: () => doneCalls };
}

function run(ctx) {
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, { filename: "cmcc-signin.js" });
}

function seed(extra) {
  return {
    [STORE_KEY]: JSON.stringify(Object.assign({
      h5Cookie: "QWHD_SESSION_TOKEN=tok-cached; qwhd_center_router=r1",
      h5Token: "tok-cached",
      referer: "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301?channelId=P00000132551",
      h5At: Date.now(),
      jwt: "jwt-old",
      phone: "13800138000",
      activityId: "1021122301",
      channelId: "P00000132551",
    }, extra || {})),
  };
}

(async () => {
  // ---------- 1. 活动请求头捕获 ----------
  console.log("\n[1] 活动请求头捕获（qwhdhub/api/mark/）");
  {
    const url = "https://wx.10086.cn/qwhdhub/api/mark/mark31/markstatus";
    const headers = {
      Cookie: "other=1; QWHD_SESSION_TOKEN=tok-1; yx=y1",
      Referer: "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301?channelId=P00000132551",
      "User-Agent": "Mozilla/5.0 test",
    };
    const h = baseCtx({ request: { url, headers } });
    run(h.ctx);
    await sleep(10);
    const st = JSON.parse(h.store[STORE_KEY] || "{}");
    check("写入状态", !!h.store[STORE_KEY]);
    check("捕获 h5Token", st.h5Token === "tok-1", st.h5Token);
    check("捕获 h5Cookie", /QWHD_SESSION_TOKEN=tok-1/.test(st.h5Cookie || ""), st.h5Cookie);
    check("捕获 referer", /qwhdmark\/1021122301/.test(st.referer || ""), st.referer);
    check("学习 activityId/channelId", st.activityId === "1021122301" && st.channelId === "P00000132551", JSON.stringify([st.activityId, st.channelId]));
    check("捕获通知", h.notes.length === 1 && /CK 已获取/.test(noteText(h.notes[0])), noteText(h.notes[0]));
    check("request 分支调用 $done", h.getDone() === 1);
    check("未发起网络请求", h.calls.length === 0);
  }

  // ---------- 2. 活动响应头捕获 ----------
  console.log("\n[2] 活动响应头捕获（qwhdhub/qwhdmark/）");
  {
    const h = baseCtx({
      request: { url: "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301?channelId=P00000132551", headers: {} },
      response: { status: 200, headers: { "Set-Cookie": "QWHD_SESSION_TOKEN=tok-2; Path=/; HttpOnly" }, body: "" },
    });
    run(h.ctx);
    await sleep(10);
    const st = JSON.parse(h.store[STORE_KEY] || "{}");
    check("响应头捕获 h5Token", st.h5Token === "tok-2", st.h5Token);
    check("响应头记录 referer", /qwhdmark/.test(st.referer || ""), st.referer);
    check("response 分支 $done({})", h.getDone() === 1);
  }

  // ---------- 3. App 登录请求体捕获 ----------
  console.log("\n[3] App 登录请求体捕获（appTokenLogin）");
  {
    const body = JSON.stringify({
      token: "JSESSIONID=jsess-1; Path=/",
      jwtToken: "jwt-1",
      provinceCode: "571",
      cityCode: "0579",
      userCheckId: "7c9c1f3c",
      carrierOperator: "002",
      appVersionCode: "12.5.9",
    });
    const h = baseCtx({
      request: {
        url: "https://wx.10086.cn/qwhdsso/appTokenLogin?sid=abc123",
        headers: { "User-Agent": "ChinaMobile/12.5.9 test", Referer: "https://wx.10086.cn/qwhdsso/login" },
        body,
      },
    });
    run(h.ctx);
    await sleep(10);
    const st = JSON.parse(h.store[STORE_KEY] || "{}");
    check("捕获 appToken", st.appToken === "JSESSIONID=jsess-1; Path=/", st.appToken);
    check("捕获 jwt", st.jwt === "jwt-1", st.jwt);
    check("捕获 base.provinceCode/cityCode", st.base && st.base.provinceCode === "571" && st.base.cityCode === "0579", JSON.stringify(st.base));
    check("捕获 base.userCheckId", st.base && st.base.userCheckId === "7c9c1f3c", JSON.stringify(st.base));
    check("捕获 h5Ua", st.h5Ua === "ChinaMobile/12.5.9 test", st.h5Ua);
    check("通知 App CK 已保存", h.notes.some((n) => /CK 已获取/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }

  // ---------- 4. App 登录响应体捕获（jwt） ----------
  console.log("\n[4] App 登录响应体捕获（jwt）");
  {
    const h = baseCtx({
      request: { url: "https://wx.10086.cn/qwhdsso/appTokenLogin?sid=abc123", headers: {} },
      response: {
        status: 200,
        headers: {},
        body: JSON.stringify({ code: "SUCCESS", data: { jwt: "jwt-2", url: "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301?channelId=P00000132551&from=login" } }),
      },
    });
    run(h.ctx);
    await sleep(10);
    const st = JSON.parse(h.store[STORE_KEY] || "{}");
    check("捕获 jwt-2", st.jwt === "jwt-2", st.jwt);
    check("从登录响应 url 学习 channelId", st.channelId === "P00000132551", st.channelId);
  }

  // ---------- 5. 自动登录模板请求体捕获（AES 解密） ----------
  console.log("\n[5] 自动登录模板请求体捕获（autoLogin AES）");
  {
    const plain = JSON.stringify({ xk: "xk-1", tel: "13800138000", prov: "571", city: "0579", cv: "12.5.9" });
    const body = aesEnc(plain, REQ_KEY, REQ_IV);
    const h = baseCtx({
      request: {
        url: "https://client.app.coc.10086.cn/biz-orange/LN/uamrandcodelogin/autoLogin",
        headers: { "User-Agent": "ChinaMobile/12.5.9 (iPhone; iOS 27.0.1; Scale/3.00)" },
        body,
      },
    });
    run(h.ctx);
    await sleep(10);
    const st = JSON.parse(h.store[STORE_KEY] || "{}");
    check("解密保存 tpl", st.tpl === plain, String(st.tpl || "").slice(0, 80));
    check("保存 xk", st.xk === "xk-1", st.xk);
    check("保存 phone", st.phone === "13800138000", st.phone);
    check("保存 tplUrl", /autoLogin/.test(st.tplUrl || ""), st.tplUrl);
    check("保存 tplUa", /ChinaMobile/.test(st.tplUa || ""), st.tplUa);
  }

  // ---------- 6. 自动登录响应体捕获（AES + Set-Cookie） ----------
  console.log("\n[6] 自动登录响应体捕获（autoLogin AES + JSESSIONID）");
  {
    const plain = JSON.stringify({ retCode: "000000", rspBody: { userName: "13800138000" } });
    const body = aesEnc(plain, RESP_KEY, REQ_IV);
    const h = baseCtx({
      request: { url: "https://client.app.coc.10086.cn/biz-orange/LN/uamrandcodelogin/autoLogin", headers: {} },
      response: { status: 200, headers: { "Set-Cookie": "JSESSIONID=jsess-new; Path=/" }, body },
    });
    run(h.ctx);
    await sleep(10);
    const st = JSON.parse(h.store[STORE_KEY] || "{}");
    check("捕获新 appToken", st.appToken === "JSESSIONID=jsess-new; Path=/", st.appToken);
    check("捕获 phone", st.phone === "13800138000", st.phone);
  }

  // ---------- 7. cron：未获取 CK ----------
  console.log("\n[7] cron：未获取 CK");
  {
    const h = baseCtx({ router: () => ({ status: 200, body: {} }) });
    run(h.ctx);
    await sleep(30);
    check("提示尚未获取 CK", h.notes.length === 1 && /尚未获取 CK/.test(noteText(h.notes[0])), noteText(h.notes[0]));
    check("无网络请求", h.calls.length === 0);
    check("调用 $done", h.getDone() === 1);
  }

  // ---------- 8. cron：今日已签到 ----------
  console.log("\n[8] cron：今日已签到");
  {
    const today = todayStr();
    const h = baseCtx({
      store: seed(),
      argument: { NOTICE: "true", DEBUG: "false", AWARD_ENABLE: "true" },
      router: makeRouter({
        "POST /qwhdhub/api/mark/mark31/markstatus": { status: 200, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "1" }], userinfo: { accumulateTimes: 7 }, taskAwardChance: [] } } },
      }),
    });
    run(h.ctx);
    await sleep(60);
    const urls = h.calls.map((c) => pathOf(c.url));
    check("只查状态不签到", urls.join(",") === "/qwhdhub/api/mark/mark31/markstatus", urls.join(","));
    check("请求带 H5 Cookie", /QWHD_SESSION_TOKEN=tok-cached/.test(h.calls[0].headers.Cookie || ""), h.calls[0].headers.Cookie);
    check("请求带 Referer", /qwhdmark/.test(h.calls[0].headers.Referer || ""), h.calls[0].headers.Referer);
    check("通知今日已签到", h.notes.some((n) => /今日已签到（累计 7 天）/.test(noteText(n))), h.notes.map(noteText).join(" || "));
    check("副标题带脱敏手机号", h.notes.some((n) => /^138\*\*\*\*8000 · /.test(n.s)), h.notes.map((n) => n.s).join(" || "));
  }

  // ---------- 9. cron：签到成功 + 领奖 ----------
  console.log("\n[9] cron：签到成功 + 领奖");
  {
    const today = todayStr();
    const h = baseCtx({
      store: seed(),
      argument: { NOTICE: "true", DEBUG: "false", AWARD_ENABLE: "true" },
      router: makeRouter({
        "POST /qwhdhub/api/mark/mark31/markstatus": [
          { status: 200, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "0" }], userinfo: { accumulateTimes: 3 }, taskAwardChance: [] } } },
          { status: 200, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "1" }], userinfo: { accumulateTimes: 4 }, taskAwardChance: [{ id: "award-1" }] } } },
        ],
        "POST /qwhdhub/api/mark/mark31/domark": { status: 200, body: { code: "SUCCESS", status: "SUCCESS", data: { markPrize: { name: "10积分" }, taskAwardChance: [{ id: "award-1" }] } } },
        "POST /qwhdhub/api/mark/mark31/taskAward/award-1": { status: 200, body: { code: "SUCCESS", data: { prizeName: "1GB流量" } } },
      }),
    });
    run(h.ctx);
    await sleep(120);
    const urls = h.calls.map((c) => pathOf(c.url));
    check("调用顺序 status→domark→status→taskAward", urls.join(",") === "/qwhdhub/api/mark/mark31/markstatus,/qwhdhub/api/mark/mark31/domark,/qwhdhub/api/mark/mark31/markstatus,/qwhdhub/api/mark/mark31/taskAward/award-1", urls.join(","));
    check("domark body 带日期", /"date":"\d{8}"/.test(h.calls[1].body || ""), h.calls[1].body);
    check("通知签到成功", h.notes.some((n) => /签到成功（累计 4 天），获得：10积分/.test(noteText(n))), h.notes.map(noteText).join(" || "));
    check("通知含领奖", h.notes.some((n) => /领奖：1GB流量/.test(noteText(n))), h.notes.map(noteText).join(" || "));
    check("写入 lastResult", /签到成功/.test(JSON.parse(h.store[STORE_KEY]).lastResult || ""), JSON.parse(h.store[STORE_KEY]).lastResult);
  }

  // ---------- 10. AWARD_ENABLE 关闭 ----------
  console.log("\n[10] AWARD_ENABLE=false 跳过领奖");
  {
    const today = todayStr();
    const h = baseCtx({
      store: seed(),
      argument: { NOTICE: "true", DEBUG: "false", AWARD_ENABLE: "false" },
      router: makeRouter({
        "POST /qwhdhub/api/mark/mark31/markstatus": { status: 200, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "1" }], userinfo: { accumulateTimes: 4 }, taskAwardChance: [{ id: "award-1" }] } } },
      }),
    });
    run(h.ctx);
    await sleep(60);
    check("不调用 taskAward", !h.calls.some((c) => /taskAward/.test(c.url)));
    check("通知可领奖励：无", h.notes.some((n) => /可领奖励：无/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }

  // ---------- 11. 已存活动 CK 直接复用（不刷新） ----------
  console.log("\n[11] 已存活动 CK 直接复用（即使 h5At 较早也不强制刷新）");
  {
    const today = todayStr();
    const h = baseCtx({
      store: seed({ h5At: Date.now() - 30 * 60 * 1000 }),
      argument: { NOTICE: "true", DEBUG: "false", AWARD_ENABLE: "false" },
      router: makeRouter({
        "GET /qwhdsso/login": { status: 500, raw: "should not be called" },
        "POST /qwhdhub/api/mark/mark31/markstatus": { status: 200, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "1" }], userinfo: { accumulateTimes: 5 }, taskAwardChance: [] } } },
      }),
    });
    run(h.ctx);
    await sleep(80);
    const urls = h.calls.map((c) => c.m + " " + pathOf(c.url));
    check("只调 markstatus 不刷新 CK", urls.join(",") === "POST /qwhdhub/api/mark/mark31/markstatus", urls.join(","));
    check("h5Token 保持原值", JSON.parse(h.store[STORE_KEY]).h5Token === "tok-cached");
    check("通知今日已签到", h.notes.some((n) => /今日已签到（累计 5 天）/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }

  // ---------- 11b. 活动 CK 失效 → 刷新 CK 后重试 ----------
  console.log("\n[11b] 活动 CK 失效 → 刷新 CK 后重试");
  {
    const today = todayStr();
    const h = baseCtx({
      store: seed(),
      argument: { NOTICE: "true", DEBUG: "false", AWARD_ENABLE: "false" },
      router: makeRouter({
        "POST /qwhdhub/api/mark/mark31/markstatus": [
          { status: 200, body: { code: "FAIL", msg: "会话失效" } },
          { status: 200, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "1" }], userinfo: { accumulateTimes: 5 }, taskAwardChance: [] } } },
        ],
        "GET /qwhdsso/login": { status: 200, raw: '<script>var loginPath = "/appTokenLogin?sid=sid-1";</script>' },
        "POST /qwhdsso/appTokenLogin": { status: 200, body: { code: "SUCCESS", data: { jwt: "jwt-fresh", url: "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301?channelId=P00000132551&from=login" } } },
        "GET /qwhdhub/qwhdmark/1021122301": { status: 200, headers: { "Set-Cookie": "QWHD_SESSION_TOKEN=tok-fresh; Path=/; HttpOnly" }, raw: "<html>ok</html>" },
      }),
    });
    run(h.ctx);
    await sleep(150);
    const urls = h.calls.map((c) => c.m + " " + pathOf(c.url));
    check("markstatus 失败 → login→appTokenLogin→活动页→markstatus", urls.join(",") === "POST /qwhdhub/api/mark/mark31/markstatus,GET /qwhdsso/login,POST /qwhdsso/appTokenLogin,GET /qwhdhub/qwhdmark/1021122301,POST /qwhdhub/api/mark/mark31/markstatus", urls.join(","));
    const st = JSON.parse(h.store[STORE_KEY]);
    check("写入新 h5Token", st.h5Token === "tok-fresh", st.h5Token);
    check("写入新 jwt", st.jwt === "jwt-fresh", st.jwt);
    check("更新 h5Cookie", /QWHD_SESSION_TOKEN=tok-fresh/.test(st.h5Cookie || ""), st.h5Cookie);
    check("日志提示刷新 CK", h.logs.some((l) => /现有 CK 失效，刷新 CK 后重试/.test(l)), h.logs.join(" | "));
    check("通知今日已签到", h.notes.some((n) => /今日已签到（累计 5 天）/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }

  // ---------- 11c. 接口响应 Set-Cookie 轮换会话 ----------
  console.log("\n[11c] markstatus 响应 Set-Cookie 轮换活动会话");
  {
    const today = todayStr();
    const h = baseCtx({
      store: seed(),
      argument: { NOTICE: "true", DEBUG: "false", AWARD_ENABLE: "false" },
      router: makeRouter({
        "POST /qwhdhub/api/mark/mark31/markstatus": { status: 200, headers: { "Set-Cookie": "QWHD_SESSION_TOKEN=tok-rot; Path=/; HttpOnly" }, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "1" }], userinfo: { accumulateTimes: 6 }, taskAwardChance: [] } } },
      }),
    });
    run(h.ctx);
    await sleep(80);
    const st = JSON.parse(h.store[STORE_KEY]);
    check("更新 h5Token", st.h5Token === "tok-rot", st.h5Token);
    check("更新 h5Cookie", /QWHD_SESSION_TOKEN=tok-rot/.test(st.h5Cookie || ""), st.h5Cookie);
    check("不触发刷新", h.calls.length === 1, h.calls.length);
  }

  // ---------- 11d. domark 失败但复查已签 → 视为已签到 ----------
  console.log("\n[11d] domark 返回失败但复查已签 → 视为已签到");
  {
    const today = todayStr();
    const h = baseCtx({
      store: seed(),
      argument: { NOTICE: "true", DEBUG: "false", AWARD_ENABLE: "false" },
      router: makeRouter({
        "POST /qwhdhub/api/mark/mark31/markstatus": [
          { status: 200, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "0" }], userinfo: { accumulateTimes: 3 }, taskAwardChance: [] } } },
          { status: 200, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "1" }], userinfo: { accumulateTimes: 4 }, taskAwardChance: [] } } },
          { status: 200, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "1" }], userinfo: { accumulateTimes: 4 }, taskAwardChance: [] } } },
        ],
        "POST /qwhdhub/api/mark/mark31/domark": { status: 200, body: { code: "FAIL", msg: "重复签到" } },
      }),
    });
    run(h.ctx);
    await sleep(120);
    const urls = h.calls.map((c) => pathOf(c.url));
    check("domark 后复查 markstatus", urls.filter((u) => /markstatus/.test(u)).length === 3, urls.join(","));
    check("不刷新 CK", !h.calls.some((c) => /qwhdsso|qwhdmark/.test(c.url)), urls.join(","));
    check("通知今日已签到（累计 4 天）", h.notes.some((n) => /今日已签到（累计 4 天）/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }

  // ---------- 12. 参数形态 / NOTICE / DEBUG ----------
  console.log("\n[12] 参数形态 / NOTICE / DEBUG");
  {
    const today = todayStr();
    const plan = makeRouter({
      "POST /qwhdhub/api/mark/mark31/markstatus": { status: 200, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "1" }], userinfo: { accumulateTimes: 5 }, taskAwardChance: [] } } },
    });
    const h = baseCtx({ store: seed(), argument: ["false", "true", "false"], router: plan });
    run(h.ctx);
    await sleep(60);
    check("数组参数 NOTICE=false 不弹通知", h.notes.length === 0, JSON.stringify(h.notes));
    check("数组参数 DEBUG=true 输出请求日志", h.logs.some((l) => /POST https:\/\/wx\.10086\.cn\/qwhdhub\/api\/mark\//.test(l)), h.logs.slice(-3).join(" | "));
  }
  {
    const today = todayStr();
    const h = baseCtx({
      store: seed(),
      argument: JSON.stringify({ NOTICE: "true", DEBUG: "false", AWARD_ENABLE: "false" }),
      router: makeRouter({
        "POST /qwhdhub/api/mark/mark31/markstatus": { status: 200, body: { code: "SUCCESS", data: { markstatus: [{ date: today, status: "1" }], userinfo: { accumulateTimes: 5 }, taskAwardChance: [] } } },
      }),
    });
    run(h.ctx);
    await sleep(60);
    check("JSON 字符串参数可用", h.notes.some((n) => /今日已签到/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }

  // ---------- 13. 反向对照 ----------
  console.log("\n[13] 反向对照");
  {
    const h = baseCtx({
      store: { [STORE_KEY]: "{bad-json" },
      router: () => ({ status: 200, body: {} }),
    });
    run(h.ctx);
    await sleep(30);
    check("坏状态按未获取 CK 处理", h.notes.some((n) => /尚未获取 CK/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }
  {
    const h = baseCtx({
      store: seed(),
      argument: { NOTICE: "true", DEBUG: "false", AWARD_ENABLE: "false" },
      router: () => ({ status: 200, raw: "<html>not json</html>" }),
    });
    run(h.ctx);
    await sleep(80);
    check("非 JSON 响应不崩溃并通知", h.notes.length >= 1 && h.getDone() === 1, h.notes.map(noteText).join(" || "));
  }
  {
    // markstatus 返回失败，强制刷新也失败（登录页 500）→ 报 CK 已失效
    const h = baseCtx({
      store: seed(),
      argument: { NOTICE: "true", DEBUG: "false", AWARD_ENABLE: "false" },
      router: makeRouter({
        "POST /qwhdhub/api/mark/mark31/markstatus": { status: 200, body: { code: "FAIL", msg: "会话失效" } },
        "GET /qwhdsso/login": { status: 500, raw: "err" },
      }),
    });
    run(h.ctx);
    await sleep(100);
    check("会话失效且刷新失败 → CK 已失效通知", h.notes.some((n) => /CK 已失效，请重新获取/.test(noteText(n))), h.notes.map(noteText).join(" || "));
  }

  console.log("\n===== 结果：pass=" + pass + " fail=" + fail + " =====");
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
