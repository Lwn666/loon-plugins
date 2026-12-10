/**
 * 本地验证垫片：模拟 Loon 运行环境（仅用于开发自测，不上线）
 * 不联网时用 --offline 走内置假响应，联网时打真实接口。
 */
const fs = require("fs");
const https = require("https");
const zlib = require("zlib");

const store = {};
const notes = [];
const logs = [];

global.$persistentStore = {
  read: (k) => (store[k] === undefined ? null : store[k]),
  write: (v, k) => { store[k] = v; return true; },
};
global.$notification = { post: (t, s, b) => { notes.push({ t, s, b }); } };
console.log = (...a) => { logs.push(a.join(" ")); process.stdout.write("[log] " + a.join(" ") + "\n"); };

function httpGet(opts, cb) {
  const u = new URL(opts.url);
  const req = https.request({
    hostname: u.hostname, path: u.pathname + u.search, method: "GET",
    headers: opts.headers || {}, timeout: 20000,
    rejectUnauthorized: false,
  }, (res) => {
    let buf = Buffer.alloc(0);
    res.on("data", (c) => { buf = Buffer.concat([buf, c]); });
    res.on("end", () => {
      let body = buf.toString("utf8");
      const enc = String(res.headers["content-encoding"] || "");
      try {
        if (enc.indexOf("gzip") >= 0) body = zlib.gunzipSync(buf).toString("utf8");
        else if (enc.indexOf("br") >= 0) body = zlib.brotliDecompressSync(buf).toString("utf8");
        else if (enc.indexOf("deflate") >= 0) body = zlib.inflateSync(buf).toString("utf8");
      } catch (e) { /* keep raw */ }
      cb(null, { status: res.statusCode, headers: res.headers }, body);
    });
  });
  req.on("timeout", () => req.destroy(new Error("timeout")));
  req.on("error", (e) => cb(e.message || String(e), null, ""));
  req.end();
}
global.$httpClient = { get: httpGet };

function runScript(file) {
  const code = fs.readFileSync(file, "utf8");
  notes.length = 0; logs.length = 0;
  eval(code);
}

module.exports = { store, notes, logs, runScript };
