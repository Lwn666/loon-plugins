/*
 * selftest.js — 用真实接口验证 readify-christmas.js（在 node 里仿真 Loon 运行时）
 * 用法：node selftest.js
 *
 * 只读自检：强制 DRAW_ENABLE=false 且 EXCHANGE_ENABLE=false（脚本只会发 GET overview）。
 * 若脚本尝试发 POST，桩会直接抛错。
 * 凭证来源：环境变量 READIFY_TOKEN / READIFY_UID / READIFY_DID，
 *          否则读抓包文件（默认 /var/minis/workspace/readify-cap82/req93176.json）。
 */
const fs = require("fs");
const https = require("https");
const { URL } = require("url");

function envOr(name, fallback) {
  return process.env[name] ? String(process.env[name]).trim() : fallback;
}

const capFile = envOr("READIFY_CAP_FILE", "/var/minis/workspace/readify-cap82/req93176.json");
let capToken = "", capUid = "", capDid = "";
try {
  const raw = fs.readFileSync(capFile, "utf8");
  const d = JSON.parse(raw);
  for (const line of String(d.requestHeader || "").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    const v = line.slice(i + 1).trim();
    if (k === "x-token") capToken = v;
    if (k === "x-user-id") capUid = v;
    if (k === "x-device-id") capDid = v;
  }
} catch (e) {}
const TOKEN = envOr("READIFY_TOKEN", capToken);
const UID = envOr("READIFY_UID", capUid);
const DID = envOr("READIFY_DID", capDid);

const store = { readify_token: TOKEN, readify_user_id: UID, readify_device_id: DID };
global.$persistentStore = {
  read: (k) => store[k] || "",
  write: (v, k) => { store[k] = v; return true; },
};
global.$notification = {
  post: (title, sub, msg) => {
    console.log("\n=== NOTIFICATION ===");
    console.log("标题: " + title);
    console.log("副标题: " + sub);
    console.log("内容: " + msg);
    console.log("===================\n");
  },
};
global.$done = () => {
  console.log("\n=== 请求清单 ===");
  REQS.forEach((r) => console.log("  " + r));
  console.log("POST 请求数: " + REQS.filter((r) => r.startsWith("POST")).length);
};
global.$argument = JSON.stringify({ DRAW_ENABLE: "false", EXCHANGE_ENABLE: "false", DEBUG: "true" });

function realHttp(opts, method, cb) {
  const u = new URL(opts.url);
  const headers = Object.assign({}, opts.headers || {});
  const payload = opts.body ? Buffer.from(opts.body, "utf8") : null;
  if (payload) headers["Content-Length"] = payload.length;
  const req = https.request({
    hostname: u.hostname, port: 443, path: u.pathname + u.search, method,
    headers, rejectUnauthorized: false, timeout: opts.timeout || 15000,
  }, (res) => {
    const chunks = [];
    res.on("data", (c) => chunks.push(c));
    res.on("end", () => cb(null, { status: res.statusCode, headers: res.headers }, Buffer.concat(chunks).toString("utf8")));
  });
  req.on("error", (e) => cb(e, null, null));
  req.on("timeout", () => req.destroy(new Error("timeout")));
  if (payload) req.write(payload);
  req.end();
}
const REQS = [];
global.$httpClient = {
  get: (o, cb) => { REQS.push("GET " + o.url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]); realHttp(o, "GET", cb); },
  post: (o) => { REQS.push("POST " + o.url); throw new Error("selftest 是只读自检，不应发 POST"); },
};

const code = fs.readFileSync(__dirname + "/readify-christmas.js", "utf8");
console.log("=== 开始运行 readify-christmas.js（真实接口 · 只读）===\n");
eval(code);
