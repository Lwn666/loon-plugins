/**
 * 暗夜东京 (satomi.cc) 自动签到 - 兼容 Loon 运行时
 * 抓包依据: GET /api/sign-in/info / POST /api/sign-in / POST /api/lottery
 * 脚本用途: 抓包-通知; 手动捕获-通知; 自动签到-通知
 */

var STORE = {
  cookie: "satomi_cookie",
  ua: "satomi_user_agent",
  time: "satomi_capture_time",
  lastDay: "satomi_signin_last_day",
  autoLottery: "satomi_auto_lottery"
};

var BASE = "https://satomi.cc";
var TITLE = "暗夜东京签到";
var TIMEOUT = 25000;

var receiver = $argument;

function notify(s) {
  try { $notify(TITLE, "", s); } catch (e) { console.log(s); }
}

function get(k) { return $persistentStore.read(k); }
function set(k, v) { $persistentStore.write(String(v), k); }

function today() {
  var d = new Date();
  return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
}

function isCapture() {
  return receiver && String(receiver).indexOf("capture") === 0;
}

function cookieHeader() {
  var raw = get(STORE.cookie) || "";
  var s = String(raw).trim();
  if (s.indexOf("cookie:") === 0) s = s.slice(7).trim();
  return s;
}

function ua() {
  return get(STORE.ua) || "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
}

function request(method, path, cb) {
  var url = BASE + path;
  var ck = cookieHeader();
  var headers = {
    "accept": "application/json",
    "user-agent": ua(),
    "referer": BASE + "/sign_in",
    "origin": BASE
  };
  if (ck) headers["cookie"] = ck;
  var opt = { url: url, method: method, headers: headers, timeout: TIMEOUT };
  $httpClient[method.toLowerCase()](opt, function (err, resp, body) {
    if (err) { cb({ ok: false, error: String(err) }); return; }
    var status = resp && resp.status || 0;
    var data = null;
    try { data = JSON.parse(body); } catch (e) { data = null; }
    if (status >= 400) { cb({ ok: false, error: "HTTP " + status, body: body, data: data }); return; }
    cb({ ok: true, status: status, body: body, data: data || {} });
  });
}

function info(cb) { request("GET", "/api/sign-in/info", cb); }
function signIn(cb) { request("POST", "/api/sign-in", cb); }
function lottery(cb) { request("POST", "/api/lottery", cb); }

function onCapture() {
  var ck = cookieHeader();
  var u = ua();
  if (!ck || !u) {
    notify("捕获失败：cookie 或 UA 为空，请先打开 satomi.cc 网站并登录再运行。");
    return;
  }
  set(STORE.time, new Date().toLocaleString());
  notify("捕获成功\ncookie: " + ck.slice(0, 50) + (ck.length > 50 ? "..." : "") + "\nUA: " + u.slice(0, 50));
}

function onManual() {
  var raw = String(receiver || "").replace(/^manual:/i, "");
  if (!raw) { notify("手动写入失败：未附带 cookie 值。"); return; }
  var s = raw.trim();
  if (s.indexOf("cookie:") === 0) s = s.slice(7).trim();
  set(STORE.cookie, s);
  if (!get(STORE.ua)) set(STORE.ua, ua());
  set(STORE.time, new Date().toLocaleString());
  notify("手动写入成功\ncookie: " + s.slice(0, 50) + (s.length > 50 ? "..." : ""));
}

function onSignIn() {
  if (!cookieHeader()) { notify("签到中止：未捕获 cookie，请先运行抓包脚本。"); return; }

  info(function (ir) {
    if (!ir.ok) { notify("获取签到状态失败：" + ir.error); return; }
    var d = ir.data || {};
    var day = today();
    var already = get(STORE.lastDay) === day;
    var canSign = d.canSignIn === true || d.canSignIn === "true";
    var exp = d.exp || 0;
    var cons = d.consecutiveDays || 0;
    var canLottery = d.canLottery === true || d.canLottery === "true";
    var autoL = get(STORE.autoLottery) === "1" || get(STORE.autoLottery) === "true";

    if (!canSign || already) {
      notify("今日已签到（" + day + "）\n经验: " + exp + "\n连续: " + cons + " 天\n" + (canLottery ? "可抽奖" : "暂不可抽奖"));
      return;
    }

    signIn(function (sr) {
      if (!sr.ok) { notify("签到请求失败：" + sr.error + (sr.body ? "\n" + sr.body : "")); return; }
      var sd = sr.data || {};
      var gained = sd.expGained || sd.exp || 1;
      var msg = "签到成功\n获得经验: +" + gained + "\n连续签到: " + (sd.consecutiveDays || cons + 1) + " 天\n当前经验: " + (sd.currentExp || sd.exp || exp + gained);

      if (autoL && canLottery) {
        lottery(function (lr) {
          if (lr.ok) {
            var ld = lr.data || {};
            msg += "\n抽奖: " + (ld.prize || ld.message || "已抽奖");
          } else {
            msg += "\n抽奖失败: " + lr.error;
          }
          set(STORE.lastDay, day);
          notify(msg);
        });
      } else {
        set(STORE.lastDay, day);
        notify(msg + (canLottery ? "\n可抽奖（autoLottery=1 自动抽）" : ""));
      }
    });
  });
}

(function () {
  if (isCapture()) onCapture();
  else if (receiver && String(receiver).indexOf("manual:") === 0) onManual();
  else onSignIn();
})();
