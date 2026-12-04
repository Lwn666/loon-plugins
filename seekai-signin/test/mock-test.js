#!/usr/bin/env node
/* 离线 mock 测试：不联网、不接触真实账号
 * 覆盖：注入脚本 / Loon hook / 页面端签到流程
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const DIR = __dirname;
const PAGE_SRC = fs.readFileSync(path.join(DIR, '..', 'seekai-page.js'), 'utf8');
const INJECT_SRC = fs.readFileSync(path.join(DIR, '..', 'seekai-inject.js'), 'utf8');
const HOOK_SRC = fs.readFileSync(path.join(DIR, '..', 'seekai-hook.js'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a) + ' != ' + JSON.stringify(b)); }

/* ---------------- 1. 注入脚本 ---------------- */
function runInject(resp, store, arg) {
  let done = null;
  const sandbox = {
    $response: resp,
    $argument: arg || {},
    $persistentStore: {
      read: k => (k in store ? store[k] : null),
      write: (v, k) => { store[k] = v; }
    },
    $done: v => { done = v; },
    console: { log() {} },
    JSON, String, Number, Object, Date
  };
  vm.createContext(sandbox);
  vm.runInContext(INJECT_SRC, sandbox, { timeout: 5000 });
  return done;
}

console.log('\n[1] seekai-inject.js');
{
  const store = { seekai_at: JSON.stringify({ at: 'tok.abc.def', ts: 1700000000 }) };
  const html = '<html><head></head><body><div id="app"></div></body></html>';
  const d = runInject({ status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' }, body: html }, store, {});
  ok('HTML 注入成功', typeof d.body === 'string' && d.body.indexOf('__SEEKAI_LOON') > 0);
  ok('注入在 </body> 之前', d.body.indexOf('</body>') > d.body.indexOf('__SEEKAI_LOON'));
  ok('注入内容含页面代码', d.body.indexOf('__SeekAiLoon') > 0);
  ok('token 透传', d.body.indexOf('tok.abc.def') > 0);
  ok('标记未污染协议字段', d.body.indexOf('seekai-loon-injected') > 0);

  const again = runInject({ status: 200, headers: { 'content-type': 'text/html' }, body: d.body }, store, {});
  eq('重复注入被跳过', again, {});

  eq('JSON 响应不动', runInject({ status: 200, headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' }, store, {}), {});

  const bytes = Array.from(Buffer.from('<body>x</body>', 'utf8'));
  const db = runInject({ status: 200, headers: { 'Content-Type': 'text/html' }, body: bytes }, store, {});
  ok('字节数组 body 可解码', typeof db.body === 'string' && db.body.indexOf('__SEEKAI_LOON') > 0);

  const noBody = runInject({ status: 200, headers: { 'Content-Type': 'text/html' }, body: '<html><div>x</div></html>' }, store, {});
  ok('无 </body> 时追加', typeof noBody.body === 'string' && noBody.body.indexOf('__SEEKAI_LOON') > 0);

  const bad = runInject({ status: 200, headers: { 'Content-Type': 'text/html' }, body: '<body/>' }, { seekai_at: 'not-json' }, {});
  ok('坏存储不崩溃且 at 为空', typeof bad.body === 'string' && bad.body.indexOf('"at":""') > 0);

  const garbled = runInject({ status: 200, headers: { 'Content-Type': 'text/html' }, body: '\u0000\u0012\ufffd\ufffd\u0001binarygarbage' }, store, {});
  eq('乱码/未解压 body 直接放行', garbled, {});

  const argD = runInject({ status: 200, headers: { 'Content-Type': 'text/html' }, body: '<body></body>' }, {}, { NOTIFY_ALL: true, DEBUG: true });
  ok('参数透传 notifyAll/debug', /"notifyAll":true/.test(argD.body) && /"debug":true/.test(argD.body));
}

/* ---------------- 2. Loon hook ---------------- */
function runHook(req, store) {
  let done = null;
  const notes = [];
  const sandbox = {
    $request: req,
    $persistentStore: {
      read: k => (k in store ? store[k] : null),
      write: (v, k) => { store[k] = v; }
    },
    $notification: { post: (...a) => notes.push(a) },
    $done: v => { done = v; },
    console: { log() {} },
    JSON, String, Number, Object, Date, Math, decodeURIComponent
  };
  vm.createContext(sandbox);
  vm.runInContext(HOOK_SRC, sandbox, { timeout: 5000 });
  return { done, notes, store };
}

console.log('\n[2] seekai-hook.js');
{
  const store = {};
  const r = runHook({
    url: 'https://seekai.cc/__loon_reply?ok=1&title=' + encodeURIComponent('SeekAi 签到成功') + '&msg=' + encodeURIComponent('获得 200 美元额度'),
    method: 'GET', headers: {}
  }, store);
  eq('回执被拦截为 200', r.done.response.status, 200);
  ok('回执触发推送', r.notes.length === 1 && r.notes[0][0] === 'SeekAi 签到成功', JSON.stringify(r.notes));
  ok('成功回执记录当日', /^\d{4}-\d{2}-\d{2}$/.test(store.seekai_last_ok || ''), store.seekai_last_ok);

  const store2 = {};
  const r2 = runHook({ url: 'https://seekai.cc/__loon_reply?ok=0&title=x&msg=y', method: 'GET', headers: {} }, store2);
  ok('失败回执仍推送', r2.notes.length === 1);
  ok('失败回执不记成功日期', !('seekai_last_ok' in store2));

  const r3 = runHook({
    url: 'https://seekai.cc/profile', method: 'GET',
    headers: { 'Accept': 'text/html,application/xhtml+xml', 'Accept-Encoding': 'gzip, deflate, br' }
  }, {});
  ok('导航请求去掉 br', r3.done.headers && /gzip, deflate/.test(r3.done.headers['Accept-Encoding']) && !/br/.test(r3.done.headers['Accept-Encoding']), JSON.stringify(r3.done));
  ok('其它头保留', r3.done.headers['Accept'] === 'text/html,application/xhtml+xml');

  const r4 = runHook({ url: 'https://seekai.cc/api/status', method: 'GET', headers: { 'Accept': 'application/json' } }, {});
  eq('非导航请求不改编码', r4.done, {});

  const tok = 'A'.repeat(30) + '.' + 'B'.repeat(20) + '.' + 'C'.repeat(20);
  const store3 = {};
  runHook({ url: 'https://seekai.cc/api/user/checkin?month=2026-12', headers: { Authorization: 'Bearer ' + tok } }, store3);
  ok('捕获 access token', JSON.parse(store3.seekai_at || '{}').at === tok);
  ok('token 带时间戳', JSON.parse(store3.seekai_at || '{}').ts > 1600000000);

  const store4 = {};
  runHook({ url: 'https://seekai.cc/v1/chat/completions', headers: { Authorization: 'Bearer sk-abcdefghijklmnopqrstuvwxyz0123456789' } }, store4);
  ok('忽略 sk- API Key', !('seekai_at' in store4));

  const store5 = {};
  runHook({ url: 'https://seekai.cc/api/x', headers: { Authorization: 'Bearer short' } }, store5);
  ok('忽略过短令牌', !('seekai_at' in store5));
}

/* ---------------- 3. 页面端流程 ---------------- */
function makePage(opts) {
  const store = new Map(Object.entries(opts.localStorage || {}));
  const log = { fetch: [], notify: [], render: [] };
  const routes = opts.routes || {};
  let tsIdx = 0;
  const tsTokens = opts.tsTokens || [];

  function jsonResp(obj, status) {
    return Promise.resolve({ status: status || 200, json: () => Promise.resolve(obj) });
  }

  const fetchMock = (url, init) => {
    log.fetch.push({ url, method: (init && init.method) || 'GET', headers: (init && init.headers) || {} });
    if (url.indexOf('/__loon_reply') >= 0) { log.notify.push(url); return jsonResp({ success: true }); }
    const u = new URL(url);
    const key = u.pathname;
    const r = routes[key];
    if (typeof r === 'function') return r(u, init, log);
    if (r === undefined) return jsonResp({ success: false, message: 'no route ' + key }, 404);
    return jsonResp(r.body, r.status);
  };

  const turnstile = {
    render(el, o) {
      log.render.push(o);
      const t = tsTokens[Math.min(tsIdx++, tsTokens.length - 1)];
      if (t) setTimeout(() => { o.callback(t); }, 5);
      else if (o['error-callback']) setTimeout(() => o['error-callback'](), 5);
      return 'w-' + tsIdx;
    },
    getResponse() { return ''; }
  };

  const doc = {
    readyState: 'complete',
    head: { appendChild(el) { if (el && el.onload) setTimeout(() => el.onload(), 1); } },
    body: { appendChild() {} },
    createElement(tag) {
      return {
        tag, style: {}, src: '', id: '', innerHTML: '', textContent: '',
        appendChild() {}, addEventListener() {}
      };
    },
    addEventListener() {}
  };

  const sandbox = {
    console: { log() {} },
    fetch: fetchMock,
    document: doc,
    location: { hostname: opts.hostname || 'example.com', href: opts.href || 'https://example.com/', hash: '' },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: k => { store.delete(k); }
    },
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms || 0, 50)),
    clearTimeout,
    Date, JSON, Math, Number, String, Object, Array, Promise, Error, isFinite, encodeURIComponent, decodeURIComponent,
    __SEEKAI_LOON: Object.assign({ tsTimeout: 120 }, opts.cfg || {})
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.top = sandbox;
  sandbox.globalThis = sandbox;
  if (opts.withTurnstile !== false) sandbox.turnstile = turnstile;
  vm.createContext(sandbox);
  vm.runInContext(PAGE_SRC, sandbox, { timeout: 5000 });
  return { sandbox, store, log, api: sandbox.__SeekAiLoon, turnstile };
}

const STATUS_OK = {
  body: {
    success: true,
    data: { checkin_enabled: true, turnstile_check: true, turnstile_site_key: '0xTESTKEY' }
  }
};
const STATUS_NOT_CHECKED = {
  body: { success: true, data: { checkin_enabled: true, stats: { checked_in_today: false, checkin_count: 3, records: [] } } }
};
const STATUS_CHECKED = {
  body: { success: true, data: { checkin_enabled: true, stats: { checked_in_today: true, checkin_count: 4, records: [] } } }
};
const TOKEN = 'H'.repeat(30) + '.' + 'I'.repeat(20) + '.' + 'J'.repeat(20);

async function t(name, fn) {
  try { await fn(); } catch (e) { fail++; console.log('  ✗ ' + name + ' 异常: ' + (e && e.stack || e)); }
}

(async () => {
  console.log('\n[3] seekai-page.js');

  await t('今日已处理则直接跳过', async () => {
    const today = new Date();
    const ds = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    const p = makePage({ localStorage: { loon_seekai_done: ds } });
    await p.api.run({});
    ok('不发起任何请求', p.log.fetch.length === 0, JSON.stringify(p.log.fetch));
  });

  await t('未签到 → 取 token → 签到成功', async () => {
    const p = makePage({
      cfg: { at: TOKEN, ts: Math.floor(Date.now() / 1000) },
      routes: {
        '/api/status': STATUS_OK,
        '/api/user/checkin': (u, init) => {
          if (!init || init.method !== 'POST') return Promise.resolve({ status: 200, json: () => Promise.resolve(STATUS_NOT_CHECKED.body) });
          return Promise.resolve({ status: 200, json: () => Promise.resolve({ success: true, message: '签到成功', data: { checkin_date: '2026-12-04', quota_awarded: 100000000 } }) });
        }
      },
      tsTokens: ['TS-TOKEN-1']
    });
    await p.api.run({});
    const posts = p.log.fetch.filter(f => f.method === 'POST');
    ok('发起 1 次签到 POST', posts.length === 1, JSON.stringify(posts));
    ok('POST 带 turnstile 参数', posts[0] && posts[0].url.indexOf('turnstile=TS-TOKEN-1') > 0, posts[0] && posts[0].url);
    ok('POST 带 Bearer', posts[0] && posts[0].headers.authorization === 'Bearer ' + TOKEN);
    ok('成功推送', p.log.notify.some(u => u.indexOf('ok=1') > 0), JSON.stringify(p.log.notify));
    ok('落盘今日标记', /^\d{4}-\d{2}-\d{2}$/.test(p.store.get('loon_seekai_done') || ''));
    ok('未调用 refresh', !p.log.fetch.some(f => f.url.indexOf('/auth/refresh') >= 0));
  });

  await t('已签到 → 仅状态查询', async () => {
    const p = makePage({
      cfg: { at: TOKEN, ts: Math.floor(Date.now() / 1000) },
      routes: { '/api/status': STATUS_OK, '/api/user/checkin': STATUS_CHECKED }
    });
    await p.api.run({});
    ok('无 POST', p.log.fetch.filter(f => f.method === 'POST').length === 0);
    ok('无 Turnstile 渲染', p.log.render.length === 0);
    ok('默认不推送已签到', p.log.notify.length === 0, JSON.stringify(p.log.notify));
  });

  await t('NOTIFY_ALL 开启时已签到也推送', async () => {
    const p = makePage({
      cfg: { at: TOKEN, ts: Math.floor(Date.now() / 1000), notifyAll: true },
      routes: { '/api/status': STATUS_OK, '/api/user/checkin': STATUS_CHECKED }
    });
    await p.api.run({});
    ok('推送已签到', p.log.notify.some(u => u.indexOf('ok=1') > 0));
  });

  await t('token 过期 → 401 → refresh 重试成功', async () => {
    let asked = 0;
    const p = makePage({
      cfg: { at: TOKEN, ts: Math.floor(Date.now() / 1000) },
      routes: {
        '/api/status': STATUS_OK,
        '/api/user/checkin': (u, init) => {
          asked++;
          if (asked === 1) return Promise.resolve({ status: 401, json: () => Promise.resolve({ success: false, message: 'Unauthorized' }) });
          return Promise.resolve({ status: 200, json: () => Promise.resolve(STATUS_NOT_CHECKED.body) });
        },
        '/api/user/auth/refresh': { body: { success: true, data: { access_token: 'NEW-TOKEN' } } }
      },
      tsTokens: ['TS-2']
    });
    // 让第二次 POST 也走 status 逻辑
    p.sandbox.fetch = ((orig) => (url, init) => {
      if (url.indexOf('/api/user/checkin') >= 0 && init && init.method === 'POST') {
        p.log.fetch.push({ url, method: 'POST', headers: init.headers || {} });
        return Promise.resolve({ status: 200, json: () => Promise.resolve({ success: true, message: '签到成功', data: { quota_awarded: 1000, checkin_date: '2026-12-04' } }) });
      }
      return orig(url, init);
    })(p.sandbox.fetch);
    await p.api.run({});
    ok('调用 refresh', p.log.fetch.some(f => f.url.indexOf('/auth/refresh') >= 0));
    ok('重试后签到成功', p.log.notify.some(u => u.indexOf('ok=1') > 0), JSON.stringify(p.log.fetch.map(f => f.url)));
  });

  await t('refresh 失败 → 提示重新登录', async () => {
    const p = makePage({
      cfg: { at: '', ts: 0 },
      routes: {
        '/api/status': STATUS_OK,
        '/api/user/auth/refresh': { status: 401, body: { success: false } }
      }
    });
    await p.api.run({});
    ok('推送登录失效', p.log.notify.some(u => decodeURIComponent(u).indexOf('重新登录') >= 0), JSON.stringify(p.log.notify));
    ok('不发起签到 POST', !p.log.fetch.some(f => f.method === 'POST' && f.url.indexOf('auth/refresh') < 0));
  });

  await t('人机验证拿不到 token → 失败提示且不 POST', async () => {
    const p = makePage({
      cfg: { at: TOKEN, ts: Math.floor(Date.now() / 1000) },
      routes: { '/api/status': STATUS_OK, '/api/user/checkin': STATUS_NOT_CHECKED },
      tsTokens: []
    });
    await p.api.run({});
    ok('无签到 POST', !p.log.fetch.some(f => f.method === 'POST'));
    ok('推送失败且文案含人机验证', p.log.notify.some(u => decodeURIComponent(u).indexOf('人机验证') >= 0), JSON.stringify(p.log.notify));
    ok('未落盘今日标记', !p.store.get('loon_seekai_done'));
  });

  await t('Turnstile 校验失败 → 重试一次', async () => {
    let n = 0;
    const p = makePage({
      cfg: { at: TOKEN, ts: Math.floor(Date.now() / 1000) },
      routes: {
        '/api/status': STATUS_OK,
        '/api/user/checkin': (u, init) => {
          if (!init || init.method !== 'POST') return Promise.resolve({ status: 200, json: () => Promise.resolve(STATUS_NOT_CHECKED.body) });
          n++;
          if (n === 1) return Promise.resolve({ status: 200, json: () => Promise.resolve({ success: false, message: 'Turnstile verification failed, please refresh and try again!' }) });
          return Promise.resolve({ status: 200, json: () => Promise.resolve({ success: true, message: '签到成功', data: { quota_awarded: 500, checkin_date: '2026-12-04' } }) });
        }
      },
      tsTokens: ['TS-A', 'TS-B']
    });
    await p.api.run({});
    ok('重试后成功', p.log.notify.some(u => u.indexOf('ok=1') > 0), JSON.stringify(p.log.notify));
    ok('渲染两次 Turnstile', p.log.render.length === 2, String(p.log.render.length));
  });

  await t('服务端返回已签到文案 → 视为完成', async () => {
    const p = makePage({
      cfg: { at: TOKEN, ts: Math.floor(Date.now() / 1000) },
      routes: {
        '/api/status': STATUS_OK,
        '/api/user/checkin': (u, init) => {
          if (!init || init.method !== 'POST') return Promise.resolve({ status: 200, json: () => Promise.resolve(STATUS_NOT_CHECKED.body) });
          return Promise.resolve({ status: 200, json: () => Promise.resolve({ success: false, message: 'Already checked in today' }) });
        }
      },
      tsTokens: ['TS-X']
    });
    await p.api.run({});
    ok('落盘今日标记', !!p.store.get('loon_seekai_done'));
    ok('不算失败推送', !p.log.notify.some(u => u.indexOf('ok=0') > 0), JSON.stringify(p.log.notify));
  });

  await t('站点未开启签到 → 静默退出', async () => {
    const p = makePage({ routes: { '/api/status': { body: { success: true, data: { checkin_enabled: false } } } } });
    await p.api.run({});
    ok('只有 status 请求', p.log.fetch.length === 1, JSON.stringify(p.log.fetch.map(f => f.url)));
  });

  await t('无 turnstile 配置 → 直接 POST（兼容关闭人机的站点）', async () => {
    const p = makePage({
      cfg: { at: TOKEN, ts: Math.floor(Date.now() / 1000) },
      routes: {
        '/api/status': { body: { success: true, data: { checkin_enabled: true, turnstile_check: false, turnstile_site_key: '' } } },
        '/api/user/checkin': (u, init) => {
          if (!init || init.method !== 'POST') return Promise.resolve({ status: 200, json: () => Promise.resolve(STATUS_NOT_CHECKED.body) });
          return Promise.resolve({ status: 200, json: () => Promise.resolve({ success: true, message: '签到成功', data: { quota_awarded: 1 } }) });
        }
      }
    });
    await p.api.run({});
    const posts = p.log.fetch.filter(f => f.method === 'POST');
    ok('POST 不带 turnstile', posts.length === 1 && posts[0].url.indexOf('turnstile=') < 0, JSON.stringify(posts));
    ok('成功推送', p.log.notify.some(u => u.indexOf('ok=1') > 0));
  });

  await t('非目标域名不自动启动', async () => {
    const p = makePage({ hostname: 'example.com' });
    await new Promise(r => setTimeout(r, 30));
    ok('无请求', p.log.fetch.length === 0);
  });

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
