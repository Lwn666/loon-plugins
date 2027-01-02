// 115 生活 18 周年抽奖 - 每日自动报名（cron 脚本）
// 接口（2027-01-02 抓包实测）：
//   GET  https://act.115.com/api/1.0/web/26.0/lucky_fate/current?act_id=1|2
//   GET  https://act.115.com/api/1.0/web/26.0/lucky_fate/user_stats?act_id=1|2
//   POST https://act.115.com/api/1.0/web/26.0/lucky_fate/lucky_day
//        form: period_id, verify, captcha_channel=acc1, act_id
//   认证：请求头 Cookie（由 115-capture.js 自动捕获）
//   verify：阿里云验证码 2.0 的 captchaVerifyParam（拼图滑块），需在浏览器环境完成，
//           Loon 沙箱无 DOM，因此交给局域网求解服务（NAS 桥接 → bb3 无头 Chromium）完成
//
// 流程：读取 Cookie → POST 求解服务 /lucky/start → 轮询 /lucky/status → 通知结果
// 参数：SOLVER_URL 求解服务地址；TOKEN 求解服务密钥；DEBUG 调试日志

const K_COOKIE = '115_lucky_cookie';
const K_TIME = '115_lucky_cookie_time';
const K_SOLVER = '115_lucky_solver';
const K_TOKEN = '115_lucky_token';
const K_LAST = '115_lucky_last';

function flag(v) {
  return v === true || v === 'true' || v === 1 || v === '1';
}

function arg(name) {
  if (typeof $argument !== 'undefined' && $argument && $argument[name] !== undefined) {
    return String($argument[name]);
  }
  return '';
}

function log(msg) {
  console.log('[115] ' + msg);
}

(function () {
  const debug = flag(arg('DEBUG'));
  const cookie = $persistentStore.read(K_COOKIE) || '';
  if (!cookie) {
    $notification.post('115 抽奖报名', '尚未捕获登录态', '请用浏览器打开 115.com 或活动页一次后重试');
    $done({});
    return;
  }
  const capturedAt = Number($persistentStore.read(K_TIME) || 0);
  const solver = (arg('SOLVER_URL') || $persistentStore.read(K_SOLVER) || '').replace(/\/+$/, '');
  if (!solver) {
    $notification.post('115 抽奖报名', '未配置求解服务', '请在插件参数填写 SOLVER_URL（如 http://192.168.31.2:8765）');
    $done({});
    return;
  }
  const token = arg('TOKEN') || $persistentStore.read(K_TOKEN) || '';
  const authHeaders = token ? {'X-Auth': token} : {};
  const postHeaders = Object.assign({'Content-Type': 'application/json'}, authHeaders);
  log('开始：求解服务 ' + solver + '，Cookie 捕获于 ' + (capturedAt ? new Date(capturedAt).toLocaleString() : '未知'));

  function fail(msg) {
    const sub = capturedAt ? ('Cookie 捕获于 ' + new Date(capturedAt).toLocaleString()) : '';
    log('失败：' + msg);
    $notification.post('115 抽奖报名 ⚠️', msg, sub);
    $done({});
  }

  function finish(result) {
    const ok = !!(result && result.ok);
    const summary = (result && result.summary) || '未知结果';
    log('结果 ok=' + ok + ' | ' + summary);
    const items = (result && result.items) || [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it && it.act) log('  act=' + it.act + ' period=' + (it.period_id || '-') + ' ' + (it.action || it.reason || ''));
    }
    $persistentStore.write(JSON.stringify({t: Date.now(), ok: ok, summary: summary}), K_LAST);
    $notification.post(ok ? '115 抽奖报名' : '115 抽奖报名 ⚠️', summary, '');
    $done({});
  }

  function poll(id, left) {
    if (left <= 0) {
      fail('求解服务轮询超时');
      return;
    }
    setTimeout(function () {
      $httpClient.get({
        url: solver + '/lucky/status?id=' + encodeURIComponent(id),
        headers: authHeaders
      }, function (err, resp, body) {
        if (err) {
          fail('查询求解结果失败: ' + String(err).slice(0, 80));
          return;
        }
        let j = null;
        try {
          j = JSON.parse(body);
        } catch (e) {}
        if (!j) {
          fail('求解服务响应异常(HTTP ' + (resp && resp.status) + ')');
          return;
        }
        if (j.error === 'auth') {
          fail('求解服务密钥校验失败');
          return;
        }
        if (j.status === 'running') {
          if (debug) log('轮询中…剩余 ' + left);
          poll(id, left - 1);
          return;
        }
        if (j.status === 'done') {
          finish(j.result || {});
          return;
        }
        fail('求解服务返回异常状态: ' + (j.status || j.error || 'unknown'));
      });
    }, 2500);
  }

  $httpClient.post({
    url: solver + '/lucky/start',
    headers: postHeaders,
    body: JSON.stringify({cookie: cookie})
  }, function (err, resp, body) {
    if (err) {
      fail('求解服务不可达: ' + String(err).slice(0, 90));
      return;
    }
    let j = null;
    try {
      j = JSON.parse(body);
    } catch (e) {}
    if (!j) {
      fail('求解服务响应异常(HTTP ' + (resp && resp.status) + ')');
      return;
    }
    if (j.error === 'auth') {
      fail('求解服务密钥校验失败');
      return;
    }
    if (!j.id) {
      fail('求解服务返回异常: ' + String(body || '').slice(0, 100));
      return;
    }
    log('求解任务已提交 job=' + j.id + ' 开始轮询');
    poll(j.id, 56);
  });
})();
