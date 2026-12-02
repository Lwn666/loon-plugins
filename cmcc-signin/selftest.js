const crypto=require('crypto');
function hasKeyIn(s) { return /QWHD_SESSION_TOKEN=|cmjsSSOCookie=/.test(s || ''); }
// 本地桩测试：node selftest.js
// 模拟 Loon 运行时验证：Cookie 自动捕获、签到+领奖链路、去重、$done 只调用一次
const fs = require('fs'), vm = require('vm'), path = require('path');
const signCode = fs.readFileSync(path.join(__dirname, 'cmcc-signin.js'), 'utf8');
const capCode = fs.readFileSync(path.join(__dirname, 'cmcc-capture.js'), 'utf8');
let failed = 0;
function check(name, cond, detail) {
  console.log((cond ? '✓ ' : '✗ ') + name + (detail ? ' — ' + detail : ''));
  if (!cond) failed++;
}
function run(name, arg, domarkResp, awardResp, store) {
  const calls = [], notes = [], log = [];
  store = store || {};
  const sandbox = {
    $argument: arg,
    console: { log: (...a) => log.push(a.join(' ')) },
    $persistentStore: {
      read: k => store[k],
      write: (v, k) => { store[k] = String(v); return true; }
    },
    $notification: { post: (t, s, c) => notes.push(t + ': ' + c) },
    $httpClient: {
      post: (o, cb) => {
        calls.push(o.url);
        if (o.url.indexOf('/markstatus') >= 0) cb(null, { status: 200 }, JSON.stringify({
          code: 'SUCCESS', data: {
            userinfo: { accumulateTimes: 3, redoCard: 0, redoMarkTimes: 1, todayPrizeType: null },
            baseConfig: { redoMarkType: '2', redoMarkGoldFee: 20 },
            markstatus: (function () {
              var d = new Date(), p = function (n) { return n < 10 ? '0' + n : '' + n; };
              var t = '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
              var y = new Date(d.getTime() - 86400000);
              var ystr = '' + y.getFullYear() + p(y.getMonth() + 1) + p(y.getDate());
              return [{ date: ystr, status: '2' }, { date: t, status: '0' }];
            })(),
            accumulateTaskInfo: [
              { num: '1', status: '1', lackDay: null }, { num: '2', status: '1', lackDay: null },
              { num: '3', status: '1', lackDay: null },
              { num: '4', status: null, lackDay: 1, prize: { name: '4签1GB日包' } }
            ],
            taskAwardChance: []
          }
        }));
        else if (o.url.indexOf('/commonInfo') >= 0) cb(null, { status: 200 }, JSON.stringify({
          code: 'SUCCESS', data: { unUsedPrizeNum: 2, subscribe: { phone: '183****5873' } }
        }));
        else if (o.url.indexOf('/domark') >= 0) cb(null, { status: 200 }, JSON.stringify(domarkResp));
        else cb(null, { status: 200 }, JSON.stringify(awardResp));
      }
    },
    $done: (...a) => log.push('DONE(' + a.length + ')'),
    Date, String, JSON, Object, Array
  };
  vm.runInNewContext(signCode, sandbox, { timeout: 3000 });
  return { calls, notes, log, doneCount: log.filter(x => x.startsWith('DONE')).length };
}
function runCapture(name, request, arg, store) {
  const notes = [], log = [];
  store = store || {};
  const sandbox = {
    $argument: arg,
    $request: request,
    console: { log: (...a) => log.push(a.join(' ')) },
    $persistentStore: {
      read: k => store[k],
      write: (v, k) => { store[k] = String(v); return true; }
    },
    $notification: { post: (t, s, c) => notes.push(t + ': ' + c) },
    $done: (...a) => log.push('DONE(' + a.length + ')'),
    Date, String, JSON, Object, Array
  };
  vm.runInNewContext(capCode, sandbox, { timeout: 3000 });
  return { notes, log, store };
}

const dm = { code: 'SUCCESS', status: 'PRIZE_NO_CONFIG', data: { taskAwardChance: [{ id: '310080' }, { id: '310079' }, { id: '310080' }] } };
const aw = { code: 'SUCCESS', data: { prizeName: '3签500MB日包' } };

// ---- 捕获脚本 ----
const captured = runCapture('capture-login', {
  url: 'https://wx.10086.cn/qwhdhub/qwhdmark/1021122301',
  headers: { cookie: 'QWHD_SESSION_TOKEN=ABC123; cmjsSSOCookie=xyz', referer: 'https://wx.10086.cn/qwhdmark?token=QWHDSSOD123' }
}, { notify: true, debug: true }, {});
check('capture: cookie stored', captured.store['cmcc_cookie'] && captured.store['cmcc_cookie'].indexOf('QWHD_SESSION_TOKEN') >= 0);
check('capture: token referer stored', /token=QWHDSSOD123/.test(captured.store['cmcc_referer'] || ''));
check('capture: notice sent', captured.notes.length === 1);
check('capture: $done once', captured.log.filter(x => x.startsWith('DONE')).length === 1);

const guest = runCapture('capture-guest', {
  url: 'https://wx.10086.cn/qwhdhub/qwhdmark/1021122301',
  headers: { cookie: 'gdp_user_id=gioenc-123' }
}, { notify: true, debug: false }, {});
check('capture: guest has no login keys', !hasKeyIn(guest.store['cmcc_cookie'] || ''));
check('capture: guest $done once', guest.log.filter(x => x.startsWith('DONE')).length === 1);

// ---- 签到脚本：使用捕获的 Cookie ----
const a = run('full', { auto_award: true, notify: true }, dm, aw, {
  'cmcc_cookie': 'QWHD_SESSION_TOKEN=ABC123',
  'cmcc_referer': 'https://wx.10086.cn/qwhdmark?token=QWHDSSOD123'
});
check('full: status checked first', a.calls[0].indexOf('/markstatus') >= 0);
check('full: awards deduped (5 calls)', a.calls.length === 5, 'calls=' + a.calls.length);
check('full: notice has prize', /3签500MB日包/.test(a.notes.join('')));
check('full: $done once', a.doneCount === 1);

const b = run('no-cookie', { auto_award: true }, dm, aw, {});
check('no-cookie: no http calls', b.calls.length === 0);
check('no-cookie: $done once', b.doneCount === 1);

const c = run('sign-fail', { cookie: 'c' }, { code: 'FAIL', msg: 'not login' }, aw, {});
check('sign-fail: no award calls', c.calls.length === 3 && !c.calls.some(x => x.indexOf('/taskAward') >= 0));
check('sign-fail: $done once', c.doneCount === 1);

// ---- 幂等：今日已签到 ----
const hm = run('have-marked', { cookie: 'c', notify: true }, {
  code: 'FAILED', msg: '今日已签到过，无法再次签到', status: 'HAVE_MARKED', data: null, success: false
}, aw, {});
check('have-marked: friendly title', hm.notes.some(x => /签到完成|签到领奖成功|今日已签到/.test(x)));
check('have-marked: no raw JSON', !hm.notes.join('').includes('HAVE_MARKED'));
check('have-marked: no award calls', !hm.calls.some(x => x.indexOf('/taskAward') >= 0));
check('have-marked: $done once', hm.doneCount === 1);


// ---- 爸爸 2026-12-03 真实请求头（多行 cookie）----
const realCookies = [
  'qwhd_center_router=ly',
  'QWHD_SESSION_TOKEN=***',
  '9e4e5fa7244c6b6e_gdp_cs1=gioenc-09271184962',
  '9e4e5fa7244c6b6e_gdp_gio_id=gioenc-09271184962',
  '9e4e5fa7244c6b6e_gdp_sequence_ids={%22globalKey%22:100}',
  '9e4e5fa7244c6b6e_gdp_session_id=ad0891bf-5df8-40ef',
  'CM_ORG_LOG=W!1!3',
  'cmjsSSOCookie=B0913ssoid...@js.ac.10086.cn',
  'cmtokenid=B0913ssoid...@js.ac.10086.cn',
  'userMobileForBigData=44658d481',
  'gdp_user_id=gioenc-04793dcg',
  'route=98d777c6e810b432847dc23480431e33',
  'yx=1601062002',
  'grayscale=huaian'
];
const realReq = {
  url: 'https://wx.10086.cn/qwhdhub/api/mark/mark31/markstatus',
  headers: {
    'content-type': 'application/json;charset=UTF-8',
    'user-agent': 'Mozilla/5.0 (iPhone) leadeon/12.5.9',
    'referer': 'https://wx.10086.cn/qwhdhub/qwhdmark/1021122301?channelId=P00000155367&yx=1601062002&token=QWHDSSOD20261203T000145717DU1021122301Hcs795R538548',
    'login-check': '1',
    // Loon 对同名 Header 可能给数组：
    'cookie': realCookies
  }
};
const real = runCapture('real-header', realReq, { notify: true }, {});
check('real: multi-line cookies merged', real.store['cmcc_cookie'] && real.store['cmcc_cookie'].indexOf('QWHD_SESSION_TOKEN') >= 0 && real.store['cmcc_cookie'].indexOf('cmtokenid') >= 0,
  'len=' + (real.store['cmcc_cookie'] || '').length);
check('real: all 14 cookies kept', (real.store['cmcc_cookie'] || '').split('; ').filter(Boolean).length === realCookies.length);
check('real: token referer stored', /token=QWHDSSOD/.test(real.store['cmcc_referer'] || ''));
check('real: notice + $done once', real.notes.length === 1 && real.log.filter(x => x.startsWith('DONE')).length === 1);


// ---- Loon 把多行 Cookie 合并成 \n 分隔的情况 ----
const newlineReq = {
  url: 'https://wx.10086.cn/qwhdhub/api/mark/mark31/markstatus',
  headers: {
    cookie: 'qwhd_center_router=ly\nQWHD_SESSION_TOKEN=T123\ncmjsSSOCookie=B0913...@js.ac.10086.cn',
    referer: 'https://wx.10086.cn/qwhdmark?token=QWHDSSOD123'
  }
};
const newline = runCapture('newline-header', newlineReq, { notify: false }, {});
check('newline: cookies normalized', (newline.store['cmcc_cookie'] || '').indexOf('; QWHD_SESSION_TOKEN=T123') >= 0);
check('newline: matched', newline.store['cmcc_cookie'] !== undefined);

// ---- 诊断日志 ----
check('diagnostic log present', captured.log.some(x => x.indexOf('含TOKEN=true') >= 0));


// ---- 命中计数诊断 ----
const counted = captured.store['cmcc_capture_attempts'];
check('attempt counter written', counted === '1', 'attempts=' + counted);
check('last url recorded', /qwhdmark/.test(captured.store['cmcc_last_url'] || ''));


// ---- CK 有效期：token 内嵌签发时间解析 ----
check('token time absent when no timestamp', !captured.store['cmcc_token_time']);
const timeProbe = {
  url: 'https://wx.10086.cn/qwhdhub/api/mark/mark31/markstatus',
  headers: { cookie: 'QWHD_SESSION_TOKEN=365881D20261203T000146076D5873; cmjsSSOCookie=x', referer: 'r' }
};
const tp = runCapture('token-time', timeProbe, { notify: false }, {});
check('token time parses YYYYMMDDTHHMMSS', tp.store['cmcc_token_time'] === '2026-12-03 00:01:46',
  'got=' + tp.store['cmcc_token_time']);


// ---- CK 过期：登录失效类错误识别为 CK 已过期 ----
let expiredNote = '';
(function () {
  const local = { notes: [], logs: [] };
  const sandbox = {
    $argument: { cookie: 'old', notify: true },
    console: { log: (...a) => local.logs.push(a.join(' ')) },
    $persistentStore: { read: () => undefined, write: () => true },
    $notification: { post: (t, s, c) => local.notes.push(t + ': ' + c) },
    $httpClient: {
      post: (o, cb) => {
        if (o.url.indexOf('/markstatus') >= 0) cb(null, { status: 200 }, JSON.stringify({ code: 'FAILED', msg: '未登录', status: 'NOT_LOGIN' }));
        else cb(null, { status: 200 }, '{}');
      }
    },
    $done: () => {}, Date, String, JSON, Object, Array, RegExp
  };
  vm.runInNewContext(signCode, sandbox, { timeout: 3000 });
  expiredNote = local.notes.join('');
})();
check('expired CK hint', /CK 已过期/.test(expiredNote) && /签到页刷新/.test(expiredNote));


// ---- CK 保活脚本 ----
const kaCode = fs.readFileSync(path.join(__dirname, 'cmcc-keepalive.js'), 'utf8');
function runKeepAlive(arg, store, resp) {
  const notes = [], logs = [];
  const sandbox = {
    $argument: arg,
    console: { log: (...a) => logs.push(a.join(' ')) },
    $persistentStore: { read: k => store[k], write: (v, k) => { store[k] = String(v); return true; } },
    $notification: { post: (t, s, c) => notes.push(t + ': ' + c) },
    $httpClient: { post: (o, cb) => cb(null, { status: 200 }, JSON.stringify(resp)) },
    $done: () => logs.push('DONE'), Date, String, JSON, Object, Array
  };
  vm.runInNewContext(kaCode, sandbox, { timeout: 3000 });
  return { notes, logs, store };
}
const kaOk = runKeepAlive({ cookie: 'c', notify: true }, {}, { code: 'SUCCESS', msg: '成功' });
check('keepalive: success silent', kaOk.notes.length === 0 && /续期成功/.test(kaOk.logs.join('')));
check('keepalive: last time saved', !!kaOk.store['cmcc_keepalive_ok']);
const kaBad = runKeepAlive({ cookie: 'c', notify: true }, {}, { code: 'FAILED', msg: '未登录' });
check('keepalive: fail notifies once', kaBad.notes.length === 1 && /CK 保活失败/.test(kaBad.notes[0]));
const kaBad2 = runKeepAlive({ cookie: 'c', notify: true }, { cmcc_keepalive_bad: '未登录' }, { code: 'FAILED', msg: '未登录' });
check('keepalive: repeat fail silent', kaBad2.notes.length === 0);


// ---- 长效换票：参数捕获脚本 ----
const appCapCode = fs.readFileSync(path.join(__dirname, 'cmcc-app-capture.js'), 'utf8');
function runAppCapture(req, store) {
  const notes=[];
  const sb = {
    $request:req, $argument:{}, console:{log:()=>{}},
    $persistentStore:{read:k=>store[k],write:(v,k)=>{store[k]=String(v);return true;}},
    $notification:{post:(t,s,c)=>notes.push(t+':'+c)}, $done:()=>{},
    $crypto:{aes:{decrypt:(data,opt)=>{
      const k=Buffer.from(Array.from(opt.key)), iv=Buffer.from(Array.from(opt.iv));
      const d=crypto.createDecipheriv('aes-128-cbc',k,iv);
      return Uint8Array.from(Buffer.concat([d.update(Buffer.from(Array.from(data))),d.final()]));
    }}},
    Date,Math,JSON,String,Number,Object,Array,Uint8Array,RegExp,unescape,escape,encodeURIComponent,decodeURIComponent,parseInt,isNaN,Error
  };
  vm.runInNewContext(appCapCode, sb, {timeout:5000});
  return {store,notes};
}
// 用真实加密 body（x-qen=14）喂捕获脚本
const realEncBody = fs.readFileSync(path.join(__dirname,'testdata','sample_autologin_body.txt'),'utf8').trim();
// 若 scratch 不存在则跳过该断言（selftest 独立运行）
if (fs.existsSync(path.join(__dirname,'testdata','sample_autologin_body.txt'))) {
  const capStore = {};
  const capRes = runAppCapture({url:'https://client.app.coc.10086.cn/biz-orange/LN/uamonekeylogin/autoLogin',headers:{'x-qen':'14'},body:realEncBody}, capStore);
  check('app-capture: params stored', !!(capStore['cmcc_auth_params'] && JSON.parse(capStore['cmcc_auth_params']).xk));
  check('app-capture: notified', capRes.notes.length===1);
}

console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILED');
process.exit(failed ? 1 : 0);
