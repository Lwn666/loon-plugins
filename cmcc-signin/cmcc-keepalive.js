/**
 * 中国移动签到 — CK 保活脚本（cron 定时）
 *
 * 爸爸不想天天打开 APP：QWHD_SESSION_TOKEN 是 30 分钟滑动续期，
 * 只要有请求进来就重置 30 分钟。本脚本每 20 分钟发一次轻量 markstatus，
 * 让服务端持续续期，CK 就一直新鲜，再也不用手动打开 APP。
 *
 * 判定：code=SUCCESS → 续期成功，静默（不弹通知骚扰）；
 *       code=FAILED/未登录 → 发一次通知提醒重新捕获（同一错误只通知一次）。
 */
var arg = $argument || {};
function stored(k) { try { var v = $persistentStore.read(k); return v ? String(v) : ""; } catch (e) { return ""; } }
var cookie = String(arg.cookie || "").trim() || stored("cmcc_cookie");
var referer = String(arg.referer || "").trim() || stored("cmcc_referer") ||
  "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301?channelId=P00000155367&yx=1601062002";
var notify = arg.notify === true;
var API = "https://wx.10086.cn/qwhdhub/api/mark/mark31/markstatus";
var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview leadeon/12.5.9/CMCCIT";
var KEY_LAST = "cmcc_keepalive_ok";
var KEY_BAD = "cmcc_keepalive_bad";

function finish(title, content) {
  console.log("[移动保活] " + (title || "完成") + (content ? " | " + content : ""));
  if (title && notify) $notification.post(title, "", content || "");
  $done();
}

if (!cookie) {
  finish("CK 未就绪", "未捕获到 Cookie，请先打开一次中国移动 APP 签到页");
} else {
  $httpClient.post({
    url: API,
    headers: {
      "content-type": "application/json;charset=UTF-8",
      "accept": "*/*",
      "x-requested-with": "XMLHttpRequest",
      "origin": "https://wx.10086.cn",
      "referer": referer,
      "login-check": "1",
      "user-agent": UA,
      "cookie": cookie
    },
    body: "{}",
    timeout: 15000
  }, function (e, r, b) {
    if (e) { finish("", "网络错误（不影响 CK，下次重试）"); return; }
    var res = null;
    try { res = JSON.parse(typeof b === "string" ? b : String(b)); } catch (x) {}
    if (res && res.code === "SUCCESS") {
      var now = new Date();
      var pad = function (n) { return n < 10 ? "0" + n : "" + n; };
      var stamp = pad(now.getHours()) + ":" + pad(now.getMinutes());
      $persistentStore.write(stamp, KEY_LAST);
      try { $persistentStore.write("", KEY_BAD); } catch (x) {}
      finish("", "CK 续期成功（" + stamp + "），会话令牌保持新鲜");
    } else {
      var msg = (res && res.msg) ? String(res.msg) : "服务端返回异常";
      // 同一失败只通知一次，避免每 20 分钟轰炸
      var oldBad = "";
      try { oldBad = String($persistentStore.read(KEY_BAD) || ""); } catch (x) {}
      if (oldBad !== msg) {
        try { $persistentStore.write(msg, KEY_BAD); } catch (x) {}
        finish("CK 保活失败", msg + "，请打开中国移动 APP 签到页重新捕获 Cookie");
      } else {
        finish("", "CK 仍失效（" + msg + "），等待重新捕获");
      }
    }
  });
}
