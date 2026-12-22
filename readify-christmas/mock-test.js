/*
 * mock-test.js — 用桩数据覆盖 readify-christmas.js 各分支（不发真实请求、不改线上状态）
 * 用法：node mock-test.js
 */
const fs = require("fs");
const vm = require("vm");

const code = fs.readFileSync(__dirname + "/readify-christmas.js", "utf8");

function run(name, plan, expect, seed, argument) {
  const posts = [];
  const postBodies = [];
  let notice = null;
  const store = Object.assign({}, seed || {}, {
    readify_token: "a." + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86400 })).toString("base64url") + ".c",
    readify_user_id: "u1",
    readify_device_id: "d1"
  });
  const queue = plan.slice();

  function pick(method, url) {
    const key = method + " " + url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    for (let i = 0; i < queue.length; i++) {
      if (queue[i].key === key) return queue.splice(i, 1)[0];
    }
    throw new Error("未预期的请求: " + key);
  }
  const client = {
    get: (o, cb) => {
      const r = pick("GET", o.url);
      posts.push("GET " + o.url.replace(/^https?:\/\/[^/]+/, ""));
      if (r.net) return cb(new Error(r.net), null, null);
      cb(null, { status: r.status || 200 }, JSON.stringify(r.body));
    },
    post: (o, cb) => {
      const r = pick("POST", o.url);
      posts.push("POST " + o.url.replace(/^https?:\/\/[^/]+/, ""));
      postBodies.push(o.body || "");
      if (r.net) return cb(new Error(r.net), null, null);
      cb(null, { status: r.status || 200 }, JSON.stringify(r.body));
    }
  };

  const sandbox = {
    console: { log: () => {} },
    setTimeout: (fn) => fn(),
    Date, JSON, Math, String, Number, Object, Array, RegExp, Error, encodeURIComponent, decodeURIComponent,
    Infinity,
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    escape: (s) => encodeURIComponent(s),
    $persistentStore: { read: (k) => store[k] || "", write: (v, k) => { store[k] = v; return true; } },
    $notification: { post: (t, s, m) => { notice = { t, s, m }; } },
    $httpClient: client,
    $argument: argument || JSON.stringify({ DEBUG: "false" }),
    $done: () => {}
  };
  sandbox.global = sandbox;

  let ok = true, err = "";
  try {
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox, { timeout: 5000 });
    if (expect.silent) {
      if (notice) throw new Error("预期静默但产生了通知：" + notice.s + " / " + notice.m.replace(/\n/g, " | "));
    } else {
      if (!notice) throw new Error("没有产生通知");
      if (expect.sub && !notice.s.includes(expect.sub)) throw new Error("副标题不符，实际：" + notice.s);
      for (const frag of (expect.msg || [])) {
        if (!notice.m.includes(frag)) throw new Error("正文缺少「" + frag + "」，实际：" + notice.m.replace(/\n/g, " | "));
      }
    }
    if (expect.posts !== undefined && posts.filter((p) => p.startsWith("POST")).length !== expect.posts) {
      throw new Error("POST 次数不符，实际 " + posts.filter((p) => p.startsWith("POST")).join(","));
    }
    for (const frag of (expect.postBody || [])) {
      if (!postBodies.some((b) => b.indexOf(frag) >= 0)) throw new Error("POST body 缺少「" + frag + "」，实际 " + postBodies.join(" | "));
    }
  } catch (e) {
    ok = false; err = e.message;
  }
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  → " + err));
  if (ok && notice) console.log("       [" + notice.s + "] " + notice.m.replace(/\n/g, " | "));
  if (ok && !notice) console.log("       [静默无通知]");
  return ok;
}

/* ---------- 桩数据 ---------- */
const PROD_HD = { skuCode: "HD_7D", cost: { GREEN: 1 }, allowedQuantities: [1, 10], options: [], rewards: [{ type: "HD_DAYS", amount: 7 }] };
const PROD_CLONE = { skuCode: "CLONE_2", cost: { BLUE: 1 }, allowedQuantities: [1, 10], options: [], rewards: [{ type: "CLONE_SLOTS", amount: 2 }] };
const PROD_BUNDLE = (redeemed) => ({
  skuCode: "CHRISTMAS_BUNDLE", cost: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 1 }, allowedQuantities: [1], options: [],
  rewards: [{ type: "HD_DAYS", amount: 150 }], redeemed: !!redeemed
});
const PROD_THREE = {
  skuCode: "THREE_COLOR_CHOICE", cost: { GREEN: 1, BLUE: 1, RED: 1 }, allowedQuantities: [1, 10],
  options: [{ optionCode: "HD_90D", rewards: [{ type: "HD_DAYS", amount: 90 }] }, { optionCode: "AI_EXPORT_10", rewards: [{ type: "AI_EXPORT_BOOKS", amount: 10 }] }]
};
function OV(over) {
  const o = Object.assign({
    campaignId: "christmas-2026", phase: "ACTIVE", zoneId: "Asia/Hong_Kong", bizDate: "2026-12-23",
    serverTime: "2026-12-22T22:29:19.539Z", startsAt: "2026-12-21T16:00:00Z",
    earningEndsAt: "2026-12-28T16:00:00Z", endsAt: "2027-01-04T16:00:00Z",
    actions: { canDraw: true, canExchange: true },
    assets: { coins: 0, balls: { GREEN: 0, BLUE: 0, RED: 0, GOLD: 0 } },
    products: [PROD_HD, PROD_CLONE, PROD_BUNDLE(false), PROD_THREE]
  }, over || {});
  return { key: "GET /api/campaigns/christmas/overview", body: { code: 0, message: "Success", data: o } };
}
const DRAW = (data) => ({ key: "POST /api/campaigns/christmas/draws", body: { code: 0, message: "Success", data: data } });
const DRAW_ERR = (code, message) => ({ key: "POST /api/campaigns/christmas/draws", body: { code: code, message: message } });
const EXCH = (data) => ({ key: "POST /api/campaigns/christmas/exchanges", body: { code: 0, message: "Success", data: data } });
const EXCH_ERR = (code, message) => ({ key: "POST /api/campaigns/christmas/exchanges", body: { code: code, message: message } });

let pass = 0, total = 0;
function t(...a) { total++; if (run(...a)) pass++; }

// 1. 1 硬币单抽 → 得绿球；绿球只有 1 个要留给大礼包，不兑换
t("1硬币单抽 + 保留绿球", [
  OV({ assets: { coins: 1, balls: { GREEN: 0, BLUE: 0, RED: 0, GOLD: 0 } } }),
  DRAW({ drawId: "d1", count: 1, coinCost: 1, results: [{ color: "GREEN", quantity: 1 }], assetsAfter: { coins: 0, balls: { GREEN: 1, BLUE: 0, RED: 0, GOLD: 0 } } }),
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 0, RED: 0, GOLD: 0 } } })
], { sub: "抽奖完成", msg: ["抽奖：1 次（耗 1 硬币）→ 绿×1", "当前：硬币 0 · 彩球 绿×1"], posts: 1, postBody: ['"count":1'] });

// 2. 12 硬币 → 十连 + 单抽 + 单抽
t("12硬币十连再单抽", [
  OV({ assets: { coins: 12, balls: { GREEN: 0, BLUE: 0, RED: 0, GOLD: 0 } } }),
  DRAW({ count: 10, coinCost: 10, results: [{ color: "GREEN", quantity: 1 }, { color: "BLUE", quantity: 1 }, { color: "RED", quantity: 8 }], assetsAfter: { coins: 2, balls: { GREEN: 1, BLUE: 1, RED: 8, GOLD: 0 } } }),
  DRAW({ count: 1, coinCost: 1, results: [{ color: "RED", quantity: 1 }], assetsAfter: { coins: 1, balls: { GREEN: 1, BLUE: 1, RED: 9, GOLD: 0 } } }),
  DRAW({ count: 1, coinCost: 1, results: [{ color: "GOLD", quantity: 1 }], assetsAfter: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 9, GOLD: 1 } } }),
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 9, GOLD: 1 } } }),
  EXCH({ orderId: "e2b" })
], { sub: "抽奖 + 兑换完成", msg: ["抽奖：12 次（耗 12 硬币）→ 绿×1 蓝×1 红×9 金×1", "兑换成功：圣诞大礼包 ×1"], posts: 4, postBody: ['"count":10', '"skuCode":"CHRISTMAS_BUNDLE"'] });

// 3. 四色齐 → 优先兑换圣诞大礼包
t("四色齐优先大礼包", [
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 1 } } }),
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 1 } } }),
  EXCH({ orderId: "e1" })
], { sub: "兑换完成", msg: ["兑换成功：圣诞大礼包 ×1"], posts: 1, postBody: ['"skuCode":"CHRISTMAS_BUNDLE"', '"quantity":1'] });

// 4. 优先大礼包：多余绿球才换 HD 7 天（保留 1 个绿）
t("保留四色多余绿换HD7天", [
  OV({ assets: { coins: 0, balls: { GREEN: 2, BLUE: 0, RED: 0, GOLD: 0 } } }),
  OV({ assets: { coins: 0, balls: { GREEN: 2, BLUE: 0, RED: 0, GOLD: 0 } } }),
  EXCH({ orderId: "e2" })
], { sub: "兑换完成", msg: ["兑换成功：HD 7天 ×1"], posts: 1, postBody: ['"skuCode":"HD_7D"', '"quantity":1'] });

// 5. 大礼包已兑 → 三色自选（默认 HD_90D）
t("大礼包已兑走三色自选", [
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 0 } }, products: [PROD_HD, PROD_CLONE, PROD_BUNDLE(true), PROD_THREE] }),
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 0 } }, products: [PROD_HD, PROD_CLONE, PROD_BUNDLE(true), PROD_THREE] }),
  EXCH({ orderId: "e3" })
], { sub: "兑换完成", msg: ["兑换成功：三色自选 ×1（HD_90D）"], posts: 1, postBody: ['"skuCode":"THREE_COLOR_CHOICE"', '"optionCode":"HD_90D"'] });

// 6. 三色兑换选项改为 AI_EXPORT_10
t("三色自选选导出10本", [
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 0 } }, products: [PROD_HD, PROD_CLONE, PROD_BUNDLE(true), PROD_THREE] }),
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 0 } }, products: [PROD_HD, PROD_CLONE, PROD_BUNDLE(true), PROD_THREE] }),
  EXCH({ orderId: "e4" })
], { sub: "兑换完成", msg: ["兑换成功：三色自选 ×1（AI_EXPORT_10）"], posts: 1, postBody: ['"optionCode":"AI_EXPORT_10"'] },
  null, JSON.stringify({ THREE_COLOR_OPTION: "AI_EXPORT_10", DEBUG: "false" }));

// 7. 兑奖缓冲期（12-29 之后）不再保留 → 三色直接兑
t("缓冲期不保留直接兑三色", [
  OV({ serverTime: "2026-12-29T10:00:00Z", assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 0 } } }),
  OV({ serverTime: "2026-12-29T10:00:00Z", assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 0 } } }),
  EXCH({ orderId: "e5" })
], { sub: "兑换完成", msg: ["兑换成功：三色自选 ×1"], posts: 1, postBody: ['"skuCode":"THREE_COLOR_CHOICE"'] });

// 8. 抽奖 + 兑换全链路：抽到金球 → 大礼包 → 余三色 → 三色自选
t("抽奖后大礼包再清余球", [
  OV({ assets: { coins: 1, balls: { GREEN: 2, BLUE: 2, RED: 2, GOLD: 1 } } }),
  DRAW({ count: 1, coinCost: 1, results: [{ color: "GOLD", quantity: 1 }], assetsAfter: { coins: 0, balls: { GREEN: 2, BLUE: 2, RED: 2, GOLD: 2 } } }),
  OV({ assets: { coins: 0, balls: { GREEN: 2, BLUE: 2, RED: 2, GOLD: 2 } } }),
  EXCH({ orderId: "e6" }),
  EXCH({ orderId: "e7" })
], { sub: "抽奖 + 兑换完成", msg: ["抽奖：1 次（耗 1 硬币）→ 金×1", "兑换成功：圣诞大礼包 ×1", "兑换成功：三色自选 ×1"], posts: 3, postBody: ['"skuCode":"CHRISTMAS_BUNDLE"', '"skuCode":"THREE_COLOR_CHOICE"'] });

// 9. 凭证失效（HTTP 200 + code 200000）
t("凭证失效", [
  { key: "GET /api/campaigns/christmas/overview", body: { code: 200000, message: "Invalid user token" } }
], { sub: "凭证失效", msg: ["Invalid user token", "打开 Readify App"], posts: 0 });

// 10. 抽奖网络错误 → 只读对账，不重试
t("抽奖网络错误只读对账", [
  OV({ assets: { coins: 1, balls: { GREEN: 0, BLUE: 0, RED: 0, GOLD: 0 } } }),
  { key: "POST /api/campaigns/christmas/draws", net: "ECONNRESET" },
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 0, RED: 0, GOLD: 0 } } }),
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 0, RED: 0, GOLD: 0 } } })
], { sub: "结果未知", msg: ["抽奖网络错误", "未重复提交"], posts: 1 });

// 11. 无事可做 → 静默
t("无硬币无兑换静默", [
  OV({ assets: { coins: 0, balls: { GREEN: 0, BLUE: 1, RED: 0, GOLD: 0 } } }),
  OV({ assets: { coins: 0, balls: { GREEN: 0, BLUE: 1, RED: 0, GOLD: 0 } } })
], { silent: true, posts: 0 });

// 12. 兑换被拒（资产不足）→ 报错并停止
t("兑换被拒报错停止", [
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 1 } } }),
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 1 } } }),
  EXCH_ERR(240030, "Christmas asset balance is insufficient")
], { sub: "执行有误", msg: ["兑换失败：圣诞大礼包 ×1", "Christmas asset balance is insufficient（240030）"], posts: 1 });

// 13. 抽奖被拒（硬币不足 240040）→ 不报错，继续兑换流程
t("抽奖硬币不足继续兑换", [
  OV({ assets: { coins: 1, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 1 } } }),
  DRAW_ERR(240040, "Christmas coins are insufficient"),
  OV({ assets: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 1 } } }),
  EXCH({ orderId: "e8" })
], { sub: "兑换完成", msg: ["兑换成功：圣诞大礼包 ×1"], posts: 2 });

// 14. 数组参数按位置映射（DRAW_ENABLE, EXCHANGE_ENABLE, GRAND_FIRST, THREE_COLOR_OPTION, DEBUG, NOTICE）
t("数组参数按位置映射", [
  OV({ assets: { coins: 1, balls: { GREEN: 1, BLUE: 1, RED: 1, GOLD: 1 } } }),
  DRAW({ count: 1, coinCost: 1, results: [{ color: "RED", quantity: 1 }], assetsAfter: { coins: 0, balls: { GREEN: 1, BLUE: 1, RED: 2, GOLD: 1 } } })
], { sub: "抽奖完成", msg: ["抽奖：1 次"], posts: 1 },
  null, JSON.stringify(["true", "false", "true", "HD_90D", "false", "true"]));

console.log("\n" + pass + "/" + total + " 通过");
process.exit(pass === total ? 0 : 1);
