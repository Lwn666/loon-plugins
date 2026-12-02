// 中国移动 APP 签到脚本（Loon 3.5.1 (983)+ 新版 Script 语法）
// 抓包依据：POST /qwhdhub/api/mark/mark31/domark {"date":"YYYYMMDD"}
//          POST /qwhdhub/api/mark/mark31/taskAward/<任务ID> {}
var arg = $argument || {};
function stored(k) {
  try { var v = $persistentStore.read(k); return v ? String(v) : ""; } catch (e) { return ""; }
}
// Cookie 优先用「自动捕获」存下来的；参数里手填的作为兜底
var cookie = String(arg.cookie || "").trim() || stored("cmcc_cookie");
var referer = String(arg.referer || "").trim() ||
  stored("cmcc_referer") ||
  "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301?channelId=P00000155367&yx=1601062002";
var autoAward = arg.auto_award === true;
var notify = arg.notify === true;

var BASE = "https://wx.10086.cn/qwhdhub/api/mark/mark31";
var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview leadeon/12.5.9/CMCCIT";

function pad(n) { return n < 10 ? "0" + n : "" + n; }
function todayStr() {
  var d = new Date();
  return "" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
}
function parse(t) {
  try { return JSON.parse(typeof t === "string" ? t : String(t)); } catch (e) { return null; }
}
function brief(t) { return String(t == null ? "" : t).slice(0, 200); }
function errMsg(e) { return e && (e.code || e.message) ? (e.code + " " + e.message) : String(e); }
function makeHeaders(body) {
  return {
    "content-type": "application/json;charset=UTF-8",
    "accept": "*/*",
    "x-requested-with": "XMLHttpRequest",
    "origin": "https://wx.10086.cn",
    "referer": referer,
    "login-check": "1",
    "user-agent": UA,
    "cookie": cookie
  };
}
function finish(title, content) {
  console.log(title + " | " + content);
  if (notify) $notification.post(title, "", content);
  $done();
}

if (!cookie) {
  finish("签到失败", "未捕获到 Cookie：请打开中国移动 APP 签到页让脚本自动抓取，或在插件 Cookie 参数里手填");
} else {
  var date = todayStr();
  var signBody = JSON.stringify({ date: date });
  $httpClient.post({
    url: BASE + "/domark",
    headers: makeHeaders(signBody),
    body: signBody,
    timeout: 15000
  }, function (error, response, body) {
    if (error) {
      finish("签到失败", "签到请求错误: " + errMsg(error));
      return;
    }
    var res = parse(body);
    if (!res) {
      finish("签到失败", "服务端返回无法解析：" + brief(body));
      return;
    }
    var code = String(res.code || "");
    var status = String(res.status || "");
    var msg = String(res.msg || "");
    // 幂等：今天已经签过是正常状态，不算失败
    if (code !== "SUCCESS") {
      if (status === "HAVE_MARKED" || status === "ALREADY_MARK" || msg.indexOf("已签到") >= 0) {
        finish("今日已签到", date + " 已经签到过了，无需重复签到");
      } else {
        // 其他失败只显示服务端提示，不把整坨 JSON 甩给爸爸
        finish("签到失败", msg ? msg + (status ? "（" + status + "）" : "") : ("服务端返回 " + brief(body)));
      }
      return;
    }
    // code=SUCCESS 即已签到；PRIZE_NO_CONFIG 等 status 是服务端正常响应
    var chances = (res.data && res.data.taskAwardChance) || [];
    var ids = [];
    for (var i = 0; i < chances.length; i++) {
      var id = chances[i] && chances[i].id;
      if (id && ids.indexOf(String(id)) < 0) ids.push(String(id));
    }
    if (!autoAward || ids.length === 0) {
      finish("签到成功", date + " 签到成功" + (ids.length ? "，有 " + ids.length + " 项累计奖励可领（自动领奖已关）" : "，暂无可领奖项"));
      return;
    }
    var won = [], failed = [], left = ids.length;
    for (var k = 0; k < ids.length; k++) {
      (function (taskId) {
        var awardBody = "{}";
        $httpClient.post({
          url: BASE + "/taskAward/" + taskId,
          headers: makeHeaders(awardBody),
          body: awardBody,
          timeout: 15000
        }, function (e2, r2, b2) {
          if (e2) {
            failed.push(taskId + ":" + errMsg(e2));
          } else {
            var j2 = parse(b2);
            if (j2 && j2.code === "SUCCESS") {
              var name = (j2.data && j2.data.prizeName) ? j2.data.prizeName : taskId;
              won.push(name);
            } else {
              failed.push(taskId + ":" + brief(b2));
            }
          }
          left--;
          if (left === 0) {
            var text = date + " 签到成功";
            if (won.length) text += "，领奖: " + won.join("、");
            if (failed.length) text += "，失败: " + failed.join("、");
            finish(failed.length ? "部分成功" : "签到成功", text);
          }
        });
      })(ids[k]);
    }
  });
}
