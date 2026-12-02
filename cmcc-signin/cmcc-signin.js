// 中国移动 APP 签到脚本 v2（详细报告版，Loon 3.5.1 (983)+）
// 抓包依据：markstatus / domark / taskAward / commonInfo
// 输出仿 THTV 插件：初始化检查 → 状态查询 → 签到 → 领奖 → 汇总
var arg = $argument || {};
function stored(k) {
  try { var v = $persistentStore.read(k); return v ? String(v) : ""; } catch (e) { return ""; }
}
// Cookie 优先用自动捕获值
var cookie = String(arg.cookie || "").trim() || stored("cmcc_cookie");
var referer = String(arg.referer || "").trim() || stored("cmcc_referer") ||
  "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301?channelId=P00000155367&yx=1601062002";
var autoAward = arg.auto_award === true;
var notify = arg.notify === true;

var API = "https://wx.10086.cn/qwhdhub/api/mark";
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
function log(s) { console.log(s); }
function section(n, title) { log("#### " + n + ". " + title); }

function headers(body) {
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
function post(path, body, cb) {
  $httpClient.post({ url: API + path, headers: headers(body), body: body, timeout: 15000 },
    function (e, r, b) { cb(e, parse(b), b); });
}
function finish(title, content) {
  log("- " + title + (content ? "：" + content : ""));
  log("#### 汇总完成");
  if (notify) $notification.post(title, "", content || "");
  $done();
}

/* 统计：连续天数、缺签日、补签日、已完成档位、下一档 */
function analyze(d) {
  var out = { streak: 0, missed: [], reSigned: [], doneNums: [], next: "", todaySigned: false };
  var cal = d.markstatus || [];
  var today = todayStr();
  var idx = {};
  for (var i = 0; i < cal.length; i++) idx[String(cal[i].date)] = String(cal[i].status || "0");
  out.todaySigned = idx[today] === "1";
  // 连续天数：今天未签则从昨天起往前数 status!="0"
  var d0 = new Date();
  if (!out.todaySigned) d0.setDate(d0.getDate() - 1);
  for (var k = 0; k < 40; k++) {
    var key = "" + d0.getFullYear() + pad(d0.getMonth() + 1) + pad(d0.getDate());
    var st = idx[key];
    if (st && st !== "0") { out.streak++; d0.setDate(d0.getDate() - 1); }
    else break;
  }
  // 缺签日 / 补签日（本月已过去的日期）
  for (var key2 in idx) {
    if (key2 > today) continue;
    if (idx[key2] === "0") out.missed.push(key2);
    if (idx[key2] === "2") out.reSigned.push(key2);
  }
  out.missed.sort(); out.reSigned.sort();
  // 已完成档位 & 下一档奖励
  var list = d.accumulateTaskInfo || [];
  var minLack = 999, nextName = "";
  for (var j = 0; j < list.length; j++) {
    var t = list[j];
    if (String(t.status) === "1") out.doneNums.push(String(t.num || t.order || ""));
    if (t.lackDay != null && Number(t.lackDay) < minLack && Number(t.lackDay) > 0) {
      minLack = Number(t.lackDay);
      nextName = (t.prize && t.prize.name) || "抽奖机会";
    }
  }
  if (nextName) out.next = nextName + "（还差 " + minLack + " 天）";
  out.doneNums.sort(function (a, b) { return Number(a) - Number(b); });
  return out;
}

/* 领奖：从 taskAwardChance 取 ID 逐个领取，完成后回调 */
function claimAll(chances, done) {
  var ids = [];
  for (var i = 0; i < chances.length; i++) {
    var id = chances[i] && chances[i].id;
    if (id && ids.indexOf(String(id)) < 0) ids.push(String(id));
  }
  if (!autoAward || ids.length === 0) {
    log("- 可领累计奖励：" + (ids.length ? ids.length + " 项（自动领奖已关）" : "无"));
    done([]); return;
  }
  var won = [], failed = [], left = ids.length;
  for (var k = 0; k < ids.length; k++) {
    (function (taskId) {
      var body = "{}";
      post("/mark31/taskAward/" + taskId, body, function (e2, j2, raw) {
        if (e2) failed.push(taskId + ":" + errMsg(e2));
        else if (j2 && j2.code === "SUCCESS") {
          var name = (j2.data && j2.data.prizeName) ? j2.data.prizeName : taskId;
          won.push(name);
          log("- ✅ 领奖成功：" + name);
        } else failed.push(taskId + ":" + brief(raw));
        left--;
        if (left === 0) done(won, failed);
      });
    })(ids[k]);
  }
}

function report(a, d, ci, won, failed) {
  var u = d.userinfo || {};
  var times = u.accumulateTimes || 0;
  var phone = (ci.subscribe && ci.subscribe.phone) || "";
  var unused = ci.unUsedPrizeNum || 0;
  var redoCard = u.redoCard || 0;
  var redoChance = u.redoMarkTimes || 0;
  var redoType = (d.baseConfig && d.baseConfig.redoMarkType) || "";
  var redoFee = (d.baseConfig && d.baseConfig.redoMarkGoldFee) || "";
  var canRedo = a.missed.length > 0 && (redoChance > 0 || redoCard > 0);
  section(5, "任务汇总完成");
  log("- 本月已签：" + times + " 次 ｜ 连续签到：" + a.streak + " 天");
  log("- 缺签日期：" + (a.missed.length ? a.missed.join("、") : "无") +
      " ｜ 补签记录：" + (a.reSigned.length ? a.reSigned.join("、") : "无"));
  log("- 补签机会：" + redoChance + " 次 ｜ 补签卡：" + redoCard + " 张 ｜ 可补签：" + (canRedo ? "是" : "否") +
      " ｜ 方式：" + (redoType === "1" ? "补签卡" : "签到专属AI豆 " + redoFee + "/次"));
  log("- 已完成档位：" + (a.doneNums.length ? a.doneNums.join("签、") + "签" : "无") +
      " ｜ 未使用奖品：" + unused + " 个");
  log("- 下一档奖励：" + (a.next || "已全部完成"));
  var title = won.length ? "签到领奖成功" : "签到完成";
  var msg = "本月已签 " + times + " 次 / 连续 " + a.streak + " 天" +
    (won.length ? "；领到 " + won.join("、") : "") +
    (failed.length ? "；领奖失败 " + failed.length + " 项" : "");
  log("- " + title + "：" + msg);
  if (notify) $notification.post(title, "", msg);
  $done();
}

// ============ 主流程 ============
section(1, "初始化检查");
log("- 目标站点：wx.10086.cn（中国移动签到中心）");
log("- 凭证状态：" + (cookie ? "已加载（自动捕获）" : "缺失"));
log("- 自动领奖：" + (autoAward ? "已开启" : "未开启"));
if (!cookie) {
  finish("签到失败", "未捕获到 Cookie：请打开中国移动 APP 签到页触发自动捕获");
} else {
  section(2, "查询签到状态与用户信息");
  post("/mark31/markstatus", "{}", function (e, res, raw) {
    if (e) { finish("签到失败", "查询状态网络错误：" + errMsg(e)); return; }
    if (!res || res.code !== "SUCCESS") {
      var emsg = (res && res.msg) ? String(res.msg) : "";
      var est = (res && res.status) ? String(res.status) : "";
      if (/未登录|登录失效|登录过期|token|session|LOGIN|TOKEN|SESSION|NOT_LOGIN/i.test(emsg + " " + est)) {
        finish("CK 已过期", "请打开中国移动 APP 签到页刷新登录态（打开一次即可，捕获脚本会自动续上）");
      } else {
        finish("签到失败", emsg ? emsg + (est ? "（" + est + "）" : "") : "状态查询返回：" + brief(raw));
      }
      return;
    }
    var d = res.data || {};
    post("/info/commonInfo", "{}", function (e2, res2, raw2) {
      var ci = (res2 && res2.code === "SUCCESS" && res2.data) || {};
      var a = analyze(d);
      var u = d.userinfo || {};
      log("- 账号：" + (((ci.subscribe && ci.subscribe.phone) || "已登录")));
      log("- 本月已签：" + (u.accumulateTimes || 0) + " 次 ｜ 连续签到：" + a.streak + " 天");
      log("- 今日签到：" + (a.todaySigned ? "已签到" : "待签到"));
      log("- 未使用奖品：" + (ci.unUsedPrizeNum || 0) + " 个 ｜ 补签机会：" + (u.redoMarkTimes || 0) + " 次");
      if (a.todaySigned) {
        log("- 今日已签到，跳过签到请求（幂等）");
        var chances = d.taskAwardChance || [];
        if (chances.length && autoAward) {
          section(3, "领取累计签到奖励");
          claimAll(chances, function (won, failed) { report(a, d, ci, won || [], failed || []); });
        } else report(a, d, ci, [], []);
      } else {
        section(3, "发起每日签到请求");
        var signBody = JSON.stringify({ date: todayStr() });
        post("/mark31/domark", signBody, function (e3, r3, raw3) {
          if (e3) { finish("签到失败", "签到请求错误：" + errMsg(e3)); return; }
          if (!r3) { finish("签到失败", "签到返回无法解析：" + brief(raw3)); return; }
          var code = String(r3.code || ""), status = String(r3.status || ""), msg = String(r3.msg || "");
          if (code !== "SUCCESS") {
            if (status === "HAVE_MARKED" || msg.indexOf("已签到") >= 0) {
              log("- 服务端提示今日已签到，跳过");
              report(a, d, ci, [], []);
            } else {
              finish("签到失败", msg ? msg + "（" + status + "）" : "服务端返回：" + brief(raw3));
            }
            return;
          }
          log("- ✅ 签到成功！" + (status === "PRIZE_NO_CONFIG" ? "（当日无单独奖品，累计奖另领）" : ""));
          var ch = (r3.data && r3.data.taskAwardChance) || [];
          section(4, "领取累计签到奖励");
          claimAll(ch, function (won, failed) { report(a, d, ci, won || [], failed || []); });
        });
      }
    });
  });
}
