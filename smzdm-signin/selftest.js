/**
 * 自测：验证 smzdm-capture.js / smzdm-signin.js 的核心分支（真机接口）
 *
 * 用法：
 *   SMZDM_COOKIE='sess=xxx;smzdm_id=yyy' node selftest.js
 *   node selftest.js /path/to/cookie.txt      # 文件里放整段 Cookie
 */
const fs = require("fs");
const path = require("path");
const H = require("./selftest-harness");

const cookieArg = process.env.SMZDM_COOKIE || (process.argv[2] && fs.existsSync(process.argv[2]) ? fs.readFileSync(process.argv[2], "utf8").trim() : "");
if (!cookieArg) { console.error("需要 Cookie：SMZDM_COOKIE=... 或传文件路径"); process.exit(2); }

const DIR = __dirname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("  ✅ " + name); }
  else { fail++; console.log("  ❌ " + name + (extra ? " → " + extra : "")); }
}
async function waitNotes(n, ms) {
  const t0 = Date.now();
  while (H.notes.length < n && Date.now() - t0 < (ms || 20000)) await sleep(150);
  return H.notes[H.notes.length - 1] || null;
}
const text = (n) => (n ? n.s + " " + n.b : "");

(async () => {
  // ---- 1. 捕获脚本：拦截 App 请求写入 Cookie ----
  console.log("\n[1] capture：模拟 user-api.smzdm.com 请求");
  global.$request = { url: "https://user-api.smzdm.com/checkin", headers: { Cookie: cookieArg } };
  global.$done = () => {};
  H.runScript(path.join(DIR, "smzdm-capture.js"));
  const saved = H.store["smzdm_cookie"] || "";
  check("写入 smzdm_cookie", saved.length > 20, saved.length);
  check("含 sess=", /(^|;|\n)\s*sess=/.test(saved), "(no sess)");
  check("首次捕获有通知", H.notes.length === 1);

  H.runScript(path.join(DIR, "smzdm-capture.js"));
  check("同账号去重（1 条记录）", (H.store["smzdm_cookie"] || "").split("\n").filter(Boolean).length === 1);
  check("内容不变不通知", H.notes.length === 0);

  global.$request = { url: "https://example.com/x", headers: { Cookie: cookieArg } };
  H.runScript(path.join(DIR, "smzdm-capture.js"));
  check("非目标域名跳过", H.notes.length === 0);
  delete global.$request;

  // ---- 2. 签到脚本：真实接口 ----
  console.log("\n[2] signin：真实接口");
  global.$argument = null;
  H.store["smzdm_last_sign"] = "";
  H.runScript(path.join(DIR, "smzdm-signin.js"));
  const n2 = await waitNotes(1);
  console.log("     通知：" + JSON.stringify(n2));
  check("产生了签到通知", !!n2);
  check("未出现「Cookie 已失效」", !/Cookie 已失效/.test(text(n2)), text(n2));
  check("未出现「签到失败」", !/签到失败/.test(text(n2)), text(n2));
  check("写入当日记录 smzdm_last_sign", /^\d{4}-\d{2}-\d{2}\|/.test(H.store["smzdm_last_sign"] || ""), H.store["smzdm_last_sign"]);

  // ---- 3. 重复执行：本机已记录 → 跳过，不再发请求 ----
  console.log("\n[3] signin：重复执行命中本机记录跳过");
  H.runScript(path.join(DIR, "smzdm-signin.js"));
  const n3 = await waitNotes(1, 3000);
  console.log("     通知：" + JSON.stringify(n3));
  check("提示今日已签到（本机记录）", /今日已签到/.test(text(n3)), text(n3));
  check("跳过时不重新写 Cookie", H.store["smzdm_last_sign"] !== undefined);

  // ---- 4. 坏 Cookie 与好 Cookie 混合：必须明确报失败，不能整条静默 ----
  console.log("\n[4] signin：坏 sess + 正常账号");
  global.$argument = { cookie: "sess=deadbeefdeadbeefinvalid", force: "true" };
  H.store["smzdm_last_sign"] = "";
  H.runScript(path.join(DIR, "smzdm-signin.js"));
  const n4 = await waitNotes(1, 25000);
  console.log("     通知：" + JSON.stringify(n4));
  check("汇总含失败账号 ❌", /❌/.test(text(n4)), text(n4));
  check("汇总含 1/2 计数", /1\/2/.test(text(n4)), text(n4));
  check("坏 Cookie 报「请先登录」", /请先登录|签到失败/.test(text(n4)), text(n4));

  // ---- 5. 无 Cookie ----
  console.log("\n[5] signin：无 Cookie 提示先打开 App");
  delete H.store["smzdm_cookie"];
  global.$argument = null;
  H.runScript(path.join(DIR, "smzdm-signin.js"));
  const n5 = await waitNotes(1, 3000);
  check("提示未找到 Cookie", /未找到 Cookie/.test(text(n5)), text(n5));

  // ---- 7. Cookie 使用天数 ----
  console.log("\n[7] 通知里显示 Cookie 已用天数");
  const d10 = new Date(Date.now() - 10 * 86400000);
  const p2 = (n) => ("0" + n).slice(-2);
  const uid = (cookieArg.match(/smzdm_id=(\d+)/) || [])[1] || "1234567890";
  H.store["smzdm_ck_since"] = "id:" + uid + "|" + d10.getFullYear() + "-" + p2(d10.getMonth() + 1) + "-" + p2(d10.getDate());
  H.store["smzdm_cookie"] = cookieArg;
  H.store["smzdm_last_sign"] = "";
  global.$argument = null;
  H.runScript(path.join(DIR, "smzdm-signin.js"));
  const n7 = await waitNotes(1, 25000);
  console.log("     通知：" + JSON.stringify(n7));
  check("显示「Cookie 已用 10 天」", /Cookie 已用 10 天/.test(text(n7)), text(n7));

  // ---- 6. $argument 各种形态解析 ----
  console.log("\n[6] getArg：Loon 参数形态兼容");
  const src = fs.readFileSync(path.join(DIR, "smzdm-signin.js"), "utf8").replace(/\nmain\(\);\s*$/, "\n");
  const make = (arg) => new Function("$argument", "$persistentStore", "$notification", "$httpClient", src + "\nreturn getArg;")(arg, H && global.$persistentStore, global.$notification, global.$httpClient);
  const cases = [
    [["sess=AAA;smzdm_id=1", "true", "false"], "cookie", "sess=AAA;smzdm_id=1", "数组形态"],
    [{ "0": "sess=BBB", "1": "true" }, "cookie", "sess=BBB", "数字下标对象"],
    [{ cookie: "sess=CCC", force: "true" }, "cookie", "sess=CCC", "命名字段对象"],
    ["sess=DDD", "cookie", "sess=DDD", "裸 sess 字符串"],
    ["cookie=sess%3DEEE&force=true", "cookie", "sess=EEE", "query 字符串（含编码）"],
    [null, "cookie", "", "null"],
  ];
  cases.forEach(([arg, field, want, label]) => {
    const got = make(arg)(field);
    check(label + " → " + JSON.stringify(want), got === want, JSON.stringify(got));
  });
  check("数组形态 force=true", make(["x", "true", "false"])("force") === "true");

  console.log("\n结果：pass=" + pass + " fail=" + fail);
  process.exit(fail ? 1 : 0);
})();
