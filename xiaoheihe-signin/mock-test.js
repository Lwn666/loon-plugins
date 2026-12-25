// 小黑盒签到脚本离线桩测试（无网络）
// 用法: node test.js  —— 依次跑多个场景，打印 PASS/FAIL 汇总
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const SCRIPT = path.join(__dirname, 'xiaoheihe-signin.js');
const code = fs.readFileSync(SCRIPT, 'utf8');
const SOCK_ERR = 'HTTPClient request failed with error:Error Domain=LNGCDAsyncSocketErrorDomain Code=7 "Socket closed by remote peer" UserInfo={NSLocalizedDescription=Socket closed by remote peer}';

function tasksFixture(states) {
  // states: {1:'finish'|'waiting', 19:..., 31:...}
  const mk = (id, title, st) => ({
    title, type: 'share', state: st,
    report_extra: { task_id: id },
    award_desc_v2: [{ desc: '+10', icon: 'b9aca51c41694ca32f36f4a16d980c40.png' }],
  });
  return [{
    title: '每日任务',
    tasks: [
      mk('1', '分享任意帖子到社交平台', states['1'] || 'waiting'),
      mk('19', '分享游戏详情到社交平台', states['19'] || 'waiting'),
      mk('31', '分享游戏评价到社交平台', states['31'] || 'waiting'),
    ],
  }];
}
const userFixture = { battery: 226, level_info: { coin: 6727, level: 10, exp: 240, max_exp: 2400 } };

/**
 * scenario: { failCount: 每个接口前 N 次失败数, signErr: 永久失败, listEmpty: list_v2 无任务, signed: 已签到 }
 * 返回 { logs, notes }
 */
function run(scenario) {
  return new Promise((resolve) => {
    const logs = [];
    const urls = [];
    const notes = [];
    let calls = {};
    let done = false;
    let user = JSON.parse(JSON.stringify(userFixture));

    const ctx = {
      console: { log: (m) => logs.push(String(m)) },
      setTimeout, clearTimeout, Date, Math, JSON, Promise, String, Number, Array, Object, parseInt, encodeURIComponent, Error,
      $persistentStore: { read: (k) => (k === 'xiaoheihe_cookie' ? '88854293#pkey=x;x_xhh_tokenid=y' : ''), write: () => true },
      $argument: {},
      $notification: { post: (title, sub, body) => notes.push({ title, sub, body }) },
      $done: () => { done = true; },
    };
    if (scenario.budget) {
      const origRead = ctx.$persistentStore.read;
      ctx.$persistentStore.read = (k) => (k === 'XHH_BUDGET_MS' ? String(scenario.budget) : origRead(k));
    }
    ctx.$httpClient = {
      get(opts, cb) {
        handle('GET', opts.url, opts.body || '', cb);
      },
      post(opts, cb) {
        handle('POST', opts.url, opts.body || '', cb);
      },
    };

    function handle(method, url, body, cb) {
      let key;
      urls.push(url);
      if (url.includes('/hkey')) key = 'hkey';
      else if (url.includes('/task/sign_list/')) key = 'sign_list';
      else if (url.includes('/task/sign_v3/get_sign_state')) key = 'sign_state';
      else if (url.includes('/task/list_v2/')) key = 'list_v2';
      else if (url.includes('/task/sign_v3/sign')) key = 'sign';
      else key = 'other:' + url.replace(/\?.*/, '');
      calls[key] = (calls[key] || 0) + 1;

      const failN = (scenario.failCount && scenario.failCount[key]) || 0;
      const failPermanent = key === 'sign' && scenario.signErr;
      if (calls[key] <= failN || failPermanent) {
        return setTimeout(() => cb(SOCK_ERR, null, null), 0);
      }

      let payload;
      if (key === 'hkey') {
        if (method === 'POST') payload = { status: 'ok', result: { data: 'x', key: 'k', sid: 's', time: String(Math.floor(Date.now() / 1000)) } };
        else payload = { status: 'ok', result: { hkey: 'hk', version: '1.0', build: '1', nonce: 'NONCE_SVC', _rnd: '14:ABCDEF' } };
      } else if (key === 'sign_list') {
        payload = { status: 'ok', result: { sign_list: [{ is_sign: true }, { is_sign: true }] } };
      } else if (key === 'sign_state') {
        payload = { status: 'ok', result: scenario.signed
          ? { state: 'ok', sign_in_exp: 60, sign_in_coin: 60 }
          : { state: 'waiting', sign_in_exp: 60, sign_in_coin: 60 } };
      } else if (key === 'sign') {
        user.level_info.exp += 60; user.level_info.coin += 60;
        payload = { status: 'ok', result: { state: 'ok', sign_in_exp: 60, sign_in_coin: 60 } };
      } else if (key === 'list_v2') {
        payload = { status: 'ok', result: {
          task_list: scenario.listEmpty ? [] : tasksFixture(scenario.taskStates || {}),
          user,
        } };
      } else {
        payload = { status: 'ok', result: {} };
      }
      setTimeout(() => cb(null, { status: 200 }, JSON.stringify(payload)), 0);
    }

    const sandbox = vm.createContext(ctx);
    try {
      vm.runInContext(code, sandbox, { filename: 'xiaoheihe-signin.js' });
    } catch (e) {
      return resolve({ logs, notes, calls, urls, done: true, error: e.message });
    }
    const t0 = Date.now();
    const timer = setInterval(() => {
      if (done || Date.now() - t0 > 120000) {
        clearInterval(timer);
        resolve({ logs, notes, calls, urls, done, timedOut: !done });
      }
    }, 50);
  });
}

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond, extra });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''));
}

(async () => {
  // 场景 1：整轮断网（复现 08:00 日志）→ 必须明确报错，不能谎报"任务已完成"
  {
    const r = await run({ failCount: { hkey: 99 } });
    const all = r.logs.join('\n');
    check('1 断网: 通知标题带 ⚠️', r.notes.length === 1 && r.notes[0].title.includes('⚠️'), JSON.stringify(r.notes[0] && r.notes[0].title));
    check('1 断网: 通知正文写明网络异常未执行', /网络异常 · 签到未执行/.test(r.notes[0].body));
    check('1 断网: 不出现"任务已完成"假结论', !/任务已完成/.test(all));
    check('1 断网: 不出现"无新增（已全部完成）"', !/无新增（已全部完成）/.test(all));
    check('1 断网: 有退避重试日志(1/3)', /失败\(1\/3\)/.test(all));
    check('1 断网: 首轮查询失败即放弃不空跑', (r.calls['sign'] || 0) === 0, 'calls=' + JSON.stringify(r.calls));
    check('1 断网: 正常发出完成日志', all.includes('完成'));
  }

  // 场景 2：瞬时抖动（前 2 次失败后恢复）→ 应自动重试成功签到
  {
    const r = await run({ failCount: { hkey: 2 }, taskStates: { '1': 'finish', '19': 'finish', '31': 'finish' } });
    const all = r.logs.join('\n');
    check('2 抖动: 通知标题无 ⚠️', r.notes.length === 1 && !r.notes[0].title.includes('⚠️'), JSON.stringify(r.notes[0] && r.notes[0].title));
    check('2 抖动: 签到成功', /✅ 签到成功/.test(all), r.notes[0] && r.notes[0].body.split('\n')[0]);
    check('2 抖动: 重试日志存在', /失败\(1\/3\)/.test(all) || /失败\(2\/3\)/.test(all));
    check('2 抖动: 已签到任务识别为已完成', /今日分享帖子任务已完成/.test(all));
  }

  // 场景 3：签到接口永久网络失败（其他接口正常）→ 失败要在标题体现
  {
    const r = await run({ signErr: true, taskStates: { '1': 'finish', '19': 'finish', '31': 'finish' } });
    const all = r.logs.join('\n');
    check('3 签到失败: 通知标题带 ⚠️', r.notes.length === 1 && r.notes[0].title.includes('⚠️'));
    check('3 签到失败: 正文含 ❌ 签到', /❌ 签到/.test(r.notes[0].body));
    check('3 签到失败: 签到重试 3 次', r.calls['sign'] === 3, 'sign calls=' + r.calls['sign']);
  }

  // 场景 4：任务列表为空但状态正常 → 不能把未知状态当"已完成"
  {
    const r = await run({ listEmpty: true });
    const all = r.logs.join('\n');
    const skipped = /今日分享帖子任务已完成/.test(all);
    const ran = /任务状态未知|任务完成|任务失败|超时跳过/.test(all);
    check('4 任务未知: 不再谎报"今日分享帖子任务已完成"', !skipped);
    check('4 任务未知: 按未完成处理并尝试执行', ran, all.split('\n').filter(l => /任务/.test(l)).slice(0, 4).join(' | '));
  }

  // 场景 5：已签到 → 直接跳过签到，不需要 sign 调用
  {
    const r = await run({ signed: true, taskStates: { '1': 'finish', '19': 'finish', '31': 'finish' } });
    const all = r.logs.join('\n');
    check('5 已签到: 显示今日已签到且不调 sign', /今日已签到/.test(all) && (r.calls['sign'] || 0) === 0);
    check('5 已签到: 通知无 ⚠️', r.notes.length === 1 && !r.notes[0].title.includes('⚠️'));
  }

  // 场景 6：签名来自自建服务 → 业务请求必须带上服务返回的 nonce 和 _rnd
  {
    const r = await run({ signed: true, taskStates: { '1': 'finish', '19': 'finish', '31': 'finish' } });
    const hkeyUrl = r.urls.find(u => u.includes('/hkey')) || '';
    const stateUrl = r.urls.find(u => u.includes('api.xiaoheihe.cn') && u.includes('get_sign_state')) || '';
    check('6 签名: 默认请求自建签名服务', hkeyUrl.startsWith('https://sub.lwn666.dpdns.org/hkey'), hkeyUrl.slice(0, 80));
    check('6 签名: 业务请求用服务返回的 nonce', /nonce=NONCE_SVC/.test(stateUrl), stateUrl.slice(0, 160));
    check('6 签名: 业务请求带 _rnd', /_rnd=14:ABCDEF/.test(stateUrl));
  }

  // 场景 7：时间预算耗尽（复现 12-25 08:00 超时日志）→ 任务被跳过时不能报「全部完成」
  {
    const r = await run({ budget: 1, signErr: true, failCount: { sign_state: 99 } });
    const all = r.logs.join('\n');
    check('7 超预算: 不再出现"每日任务已全部完成"', !/每日任务已全部完成/.test(all));
    check('7 超预算: 明确写出未执行（超出时间预算）', /每日任务未执行（超出时间预算/.test(all));
    check('7 超预算: 今日获得不报"无新增（已全部完成）"', !/无新增（已全部完成）/.test(all));
    check('7 超预算: 今日获得写明超时未执行', /未知（本轮超时未执行）/.test(all), all.split('\n').filter(l => l.includes('今日获得')).join(' | '));
  }

  const failed = results.filter(x => !x.ok);
  console.log('\n===== 汇总: ' + (results.length - failed.length) + '/' + results.length + ' 通过 =====');
  if (failed.length) { failed.forEach(f => console.log('FAILED: ' + f.name + ' ' + (f.extra || ''))); process.exit(1); }
})();
