/**
 * 暗夜东京 (satomi.cc) - 每日自动签到 + 可选抽奖
 * 兼容 Loon Script v2 规范，支持 cron 与 generic 手动触发
 */

var STORE = {
  cookie: "satomi_cookie",
  host: "satomi_host",
  ua: "satomi_user_agent",
  time: "satomi_capture_time",
  lastDay: "satomi_signin_last_day"
};

var DEFAULT_HOST = "satomi.cc";
var DEFAULT_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
var TITLE = "暗夜东京签到";
var TIMEOUT = 10000;

// ---------- 参数解析 (对象 / JSON 字符串 / 数组顺序) ----------
function parseArg() {
  var a = typeof $argument !== "undefined" ? $argument : undefined;
  if (typeof a === "string") {
    try {
      a = JSON.parse(a);
    } catch (e) {
      var o = {};
      String(a).split(/[&;,]/).forEach(function (kv) {
        var i = kv.indexOf("=");
        if (i > 0) {
          var v = kv.slice(i + 1).trim();
          try { v = decodeURIComponent(v); } catch (e2) {}
          o[kv.slice(0, i).trim()] = v;
        }
      });
      a = o;
    }
  }
  if (Array.isArray(a)) {
    var flat = a.map(function (v) {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        var ks = Object.keys(v);
        return ks.length ? v[ks[0]] : undefined;
      }
      return v;
    });
    return {
      auto_lottery: flat[0],
      debug: flat[1]
    };
  }
  return a && typeof a === "object" ? a : {};
}

var A = parseArg();
function gv(name, def) {
  var keys = Object.keys(A || {});
  var hit = keys.find(function (k) { return k.toLowerCase() === name.toLowerCase(); });
  var v = hit ? A[hit] : undefined;
  return (v === undefined || v === null || v === "") ? def : v;
}

var AUTO_LOTTERY = String(gv("auto_lottery", "false")).toLowerCase() === "true";
var DEBUG = String(gv("debug", "false")).toLowerCase() === "true";

function log(s) {
  console.log(s);
}

function notify(title, subtitle, body) {
  try {
    if (typeof $notification !== "undefined" && $notification.post) {
      $notification.post(title, subtitle, body);
    } else if (typeof $notify !== "undefined") {
      $notify(title, subtitle, body);
    }
  } catch (e) {
    console.log("[satomi] 通知失败: " + e);
  }
}

function todayCN() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function readStore(k) {
  try { var v = $persistentStore.read(k); return v ? String(v) : ""; } catch (e) { return ""; }
}

function writeStore(k, v) {
  try { return $persistentStore.write(String(v), k); } catch (e) { return false; }
}

function apiRequest(host, path, method, cookie, ua, data, cb) {
  var url = "https://" + host + path;
  var headers = {
    "Cookie": cookie,
    "Accept": "application/json, text/plain, */*",
    "X-Requested-With": "XMLHttpRequest",
    "User-Agent": ua || DEFAULT_UA,
    "Referer": "https://" + host + "/sign_in",
    "Origin": "https://" + host
  };
  var opt = {
    url: url,
    headers: headers,
    timeout: TIMEOUT
  };
  if (method === "POST" && data) {
    headers["Content-Type"] = "application/json";
    opt.body = typeof data === "string" ? data : JSON.stringify(data);
  }

  // 网络抖动 / 节点 TLS 失败（Socket closed、certificate verify failed）时退避重试
  var TRIES = 3;
  var DELAYS = [800, 2000];
  function attempt(n) {
    $httpClient[method.toLowerCase()](opt, function (err, resp, body) {
      if (err) {
        if (n < TRIES) {
          var w = DELAYS[Math.min(n - 1, DELAYS.length - 1)];
          log("- ⚠️ " + method + " " + path + " 失败(" + n + "/" + TRIES + "): " + String(err).slice(0, 90) + "，" + (w / 1000) + "s 后重试");
          setTimeout(function () { attempt(n + 1); }, w);
          return;
        }
        cb({ ok: false, error: String(err) });
        return;
      }
      var status = resp && resp.status || 0;
      var parsed = null;
      try {
        parsed = JSON.parse(body);
      } catch (e) {
        parsed = null;
      }
      cb({ ok: true, status: status, data: parsed, raw: body });
    });
  }
  attempt(1);
}

function run() {
  log("#### 1. 初始化检查");
  var cookie = readStore(STORE.cookie);
  if (!cookie || cookie.indexOf("SESSION=") === -1) {
    log("- ❌ 未检测到有效会话 (SESSION)");
    log("- 💡 请在 Safari 打开 " + DEFAULT_HOST + " 登录刷新凭证");
    notify(TITLE + " 失败", "未找到登录凭证", "请在浏览器打开 " + DEFAULT_HOST + " 登录刷新 Cookie 凭证");
    $done();
    return;
  }

  var host = readStore(STORE.host) || DEFAULT_HOST;
  var ua = readStore(STORE.ua) || DEFAULT_UA;
  var today = todayCN();

  log("- 目标站点: " + host);
  log("- 凭证状态: 正常已加载 (SESSION)");
  log("- 自动抽奖: " + (AUTO_LOTTERY ? "已开启" : "未开启"));

  log("#### 2. 查询签到状态与用户信息");
  apiRequest(host, "/api/sign-in/info", "GET", cookie, ua, null, function (ir) {
    if (!ir.ok) {
      log("- ❌ 网络请求失败: " + ir.error);
      notify(TITLE + " 失败", "网络请求错误", "无法连接站点: " + ir.error);
      $done();
      return;
    }

    var info = ir.data;
    // 检查是否登录失效
    if (!info || info.success === false || ir.status === 401) {
      var errMsg = (info && info.message) || "登录已失效";
      log("- ❌ 登录凭证已失效: " + errMsg);
      log("- 💡 请在浏览器重新登录 " + host + " 刷新");
      notify(TITLE + " 失败", "登录凭证失效", errMsg + "\n请在浏览器重新登录 " + host + " 刷新");
      writeStore(STORE.lastDay, "");
      $done();
      return;
    }

    var username = info.username || "用户";
    var levelTitle = info.levelTitle || "";
    var currentExp = info.exp !== undefined ? info.exp : 0;
    var consDays = info.consecutiveDays || 0;
    var canSignIn = info.canSignIn === true;
    var canLottery = info.canLottery === true;

    log("- 账号昵称: " + username + (levelTitle ? " (" + levelTitle + ")" : ""));
    log("- 探花代币: " + currentExp + " 币");
    log("- 连续天数: " + consDays + " 天");
    log("- 今日签到: " + (canSignIn ? "待签到" : "已完成"));

    // 2. 签到逻辑
    if (!canSignIn) {
      log("#### 3. 签到结果: 今日无需重复签到");
      writeStore(STORE.lastDay, today);
      var sub = "今日已签到 (连续 " + consDays + " 天)";
      var body = "用户: " + username + (levelTitle ? " (" + levelTitle + ")" : "") +
                 "\n探花币: " + currentExp + " 币" +
                 "\n连续签到: " + consDays + " 天";

      // 检查是否需要抽奖
      handleLottery(host, cookie, ua, currentExp, canLottery, function (lotteryMsg) {
        if (lotteryMsg) body += "\n" + lotteryMsg;
        log("#### 4. 任务汇总完成");
        notify(TITLE, sub, body);
        $done();
      });
      return;
    }

    log("#### 3. 发起每日签到请求");
    apiRequest(host, "/api/sign-in", "POST", cookie, ua, null, function (sr) {
      if (!sr.ok) {
        log("- ❌ 签到请求网络异常: " + sr.error);
        notify(TITLE + " 失败", "签到请求网络异常", sr.error);
        $done();
        return;
      }

      var sd = sr.data;
      if (!sd || !sd.success) {
        var failMsg = (sd && sd.message) || "签到接口返回失败";
        log("- ❌ 签到失败: " + failMsg);
        notify(TITLE + " 失败", "签到未成功", failMsg);
        $done();
        return;
      }

      // 签到成功
      writeStore(STORE.lastDay, today);
      var gained = sd.expGained || 1;
      var newCons = sd.consecutiveDays || (consDays + 1);
      var newExp = sd.currentExp !== undefined ? sd.currentExp : (currentExp + gained);

      log("- ✅ 签到成功！获得奖励: +" + gained + " 探花币");
      log("- 最新探花币: " + newExp + " 币 | 连续签到: " + newCons + " 天");

      var sub = "签到成功 (连续 " + newCons + " 天)";
      var body = "用户: " + username + (levelTitle ? " (" + levelTitle + ")" : "") +
                 "\n获得奖励: +" + gained + " 探花币" +
                 "\n当前探花币: " + newExp + " 币" +
                 "\n连续签到: " + newCons + " 天";

      // 抽奖处理
      handleLottery(host, cookie, ua, newExp, canLottery, function (lotteryMsg) {
        if (lotteryMsg) body += "\n" + lotteryMsg;
        log("#### 4. 任务汇总完成");
        notify(TITLE + " 成功", sub, body);
        $done();
      });
    });
  });
}

// 抽奖流程封装
function handleLottery(host, cookie, ua, exp, canLottery, callback) {
  if (!AUTO_LOTTERY) {
    callback(null);
    return;
  }

  log("---- 检查抽奖条件");
  if (exp < 50) {
    log("- ℹ️ 探花币不足 50 币 (当前 " + exp + " 币)，跳过抽奖");
    callback("抽奖: 探花币不足50 (" + exp + "/50)，未抽奖");
    return;
  }

  log("- 正在探测奖品库存状态...");
  apiRequest(host, "/api/lottery/status", "GET", cookie, ua, null, function (stRes) {
    if (!stRes.ok || !stRes.data) {
      log("- ⚠️ 库存状态查询失败: " + (stRes.error || "网络错误"));
      callback("抽奖: 状态检查失败 (" + (stRes.error || "网络错误") + ")");
      return;
    }

    var st = stRes.data.status || {};
    if (!stRes.data.success || !st.available) {
      var reason = st.message || "奖品库存已空，暂时无法抽奖";
      log("- ℹ️ " + reason);
      callback("抽奖: " + reason);
      return;
    }

    log("- 奖品库存充足，发起转盘抽奖 POST");
    apiRequest(host, "/api/lottery", "POST", cookie, ua, null, function (lr) {
      if (!lr.ok || !lr.data) {
        log("- ❌ 抽奖网络失败: " + (lr.error || "网络错误"));
        callback("抽奖: 请求失败 (" + (lr.error || "网络错误") + ")");
        return;
      }

      var ld = lr.data;
      if (!ld.success) {
        log("- ❌ 抽奖未成功: " + (ld.message || "未知原因"));
        callback("抽奖: " + (ld.message || "抽奖未成功"));
        return;
      }

      var prizeInfo = "";
      if (ld.won) {
        var pName = (ld.prize && ld.prize.name) || "神秘奖品";
        prizeInfo = "🎉 恭喜中奖: " + pName;
        if (ld.code === "WIN_BUT_NO_LINKS") {
          prizeInfo += " (库存已空，请截图联系客服)";
        }
        log("- " + prizeInfo);
      } else {
        prizeInfo = "未中奖 (欢迎下次再来)";
        log("- " + prizeInfo);
      }

      if (ld.remainingExp !== undefined) {
        prizeInfo += "，剩余 " + ld.remainingExp + " 探花币";
        log("- 剩余探花币: " + ld.remainingExp + " 币");
      }

      callback("抽奖: " + prizeInfo);
    });
  });
}

try {
  run();
} catch (e) {
  console.log("[satomi] 运行异常: " + e);
  notify(TITLE + " 异常", "脚本执行出错", String(e));
  $done();
}
