/**
 * Satomi Cookie 自动捕获
 * 通过 MITM 匹配站点请求，直接从 $request 提取 Cookie 和域名写入持久化存储
 */
function POS(n) {
  var a = $argument;
  if (a === undefined || a === null) return "";
  if (Array.isArray(a)) return a[n-1] === undefined ? "" : String(a[n-1]);
  if (typeof a === "object") { var k=Object.keys(a); return k.length>=n ? String(a[k[n-1]]) : ""; }
  var p=String(a).split("|"); return p[n-1]===undefined?"":p[n-1];
}
var DEBUG = String(POS(1)).toLowerCase()==="true";
function log(s){ if(DEBUG) console.log("[capture] "+s); }
var req = $request;
if (!req || !req.headers) { log("no request"); $done({}); }
var url = req.url || "";
var host = "";
var m = url.match(/^https?:\/\/([^\/]+)/);
if (m) host = m[1];
var headers = req.headers || {};
var cookie = "";
Object.keys(headers).forEach(function(k){
  if (k.toLowerCase() === "cookie") cookie = headers[k] || "";
});
if (host) { $persistentStore.write(host, "satomi_host"); log("host saved: " + host); }
if (cookie) { $persistentStore.write(cookie, "satomi_cookie"); log("cookie saved: " + cookie.substring(0,20)); }
$done({});
