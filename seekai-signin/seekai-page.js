/*!
 * seekai.cc 自动签到（浏览器页面端，由 Loon 注入执行）
 * 依赖：window.__SEEKAI_LOON = { at, ts, notifyAll, debug }
 * 流程：/api/status 取签到配置 → 取 access token（注入值或 refresh）→ 查询签到状态
 *       → 未签到则渲染 Turnstile 取 token → POST /api/user/checkin?turnstile=…
 */
(function (global) {
  'use strict';

  var TAG = '[seekai-loon]';
  var HOST = 'seekai.cc';
  var CFG = global.__SEEKAI_LOON || {};
  var DEBUG = !!CFG.debug;
  var NOTIFY_ALL = !!CFG.notifyAll;

  var K_DONE = 'loon_seekai_done';
  var K_ALERT = 'loon_seekai_alert';
  var K_DEBUG = 'loon_seekai_debug';
  var TS_TIMEOUT = Number(CFG.tsTimeout) > 0 ? Number(CFG.tsTimeout) : 180000;

  var running = false;
  var SITEKEY = '';
  var TS_OFF = false;
  var TOKEN = '';
  var ui = { wrap: null, text: null, host: null };

  /* ---------- 基础工具 ---------- */
  function log(msg) {
    if (!DEBUG && read(K_DEBUG) !== '1') return;
    try { console.log(TAG + ' ' + msg); } catch (e) {}
  }
  function read(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
  function write(k, v) { try { global.localStorage.setItem(k, v); } catch (e) {} }
  function todayStr(d) {
    d = d || new Date();
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
  }
  function nowSec() { return Math.floor(Date.now() / 1000); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* ---------- 网络 ---------- */
  function apiFetch(path, opts) {
    opts = opts || {};
    var headers = { accept: 'application/json' };
    if (opts.token) headers.authorization = 'Bearer ' + opts.token;
    return fetch('https://' + HOST + path, {
      method: opts.method || 'GET',
      headers: headers,
      credentials: 'include',
      cache: 'no-store'
    }).then(function (r) {
      return r.json().then(function (j) { return { status: r.status, json: j }; },
        function () { return { status: r.status, json: null }; });
    });
  }

  function getStatus() {
    return apiFetch('/api/status').then(function (r) { return (r.json && r.json.data) || {}; });
  }

  function refreshAccessToken() {
    function once() {
      return fetch('https://' + HOST + '/api/user/auth/refresh', {
        method: 'POST', credentials: 'include', cache: 'no-store',
        headers: { accept: 'application/json' }
      }).then(function (r) {
        return r.json().then(function (j) {
          if (j && j.success && j.data && j.data.access_token) return j.data.access_token;
          return '';
        }, function () { return ''; });
      }).catch(function () { return ''; });
    }
    return once().then(function (t) {
      if (t) return t;
      return sleep(800).then(once);   // 与 SPA 自身的 refresh 撞车时重试一次
    });
  }

  function pickToken() {
    var at = CFG.at || '';
    var ts = CFG.ts || 0;
    if (at && (!ts || nowSec() - ts < 1200)) return Promise.resolve(at);
    return refreshAccessToken();
  }

  function checkinStatus(token) {
    return apiFetch('/api/user/checkin?month=' + todayStr().slice(0, 7), { token: token });
  }

  function postCheckin(token, tsToken) {
    var path = '/api/user/checkin' + (tsToken ? '?turnstile=' + encodeURIComponent(tsToken) : '');
    return apiFetch(path, { method: 'POST', token: token });
  }

  /* ---------- 通知（经 Loon 拦截 __loon_reply 转发） ---------- */
  function notify(ok, title, msg) {
    try {
      var u = 'https://' + HOST + '/__loon_reply?ok=' + (ok ? '1' : '0') +
        '&title=' + encodeURIComponent(title) + '&msg=' + encodeURIComponent(msg);
      fetch(u, { cache: 'no-store' }).catch(function () {});
    } catch (e) {}
  }
  function alertOnce(kind, title, msg) {
    if (read(K_ALERT) === todayStr() + '|' + kind) return;
    write(K_ALERT, todayStr() + '|' + kind);
    notify(false, title, msg);
  }

  /* ---------- 轻量 UI ---------- */
  function ensureUI() {
    if (ui.wrap || !global.document) return;
    var wrap = document.createElement('div');
    wrap.id = 'seekai-loon-ui';
    wrap.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;' +
      'width:min(92vw,320px);bottom:96px;background:#fff;color:#111;border-radius:16px;padding:12px 14px;' +
      'font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.28);' +
      'display:none;flex-direction:column;align-items:stretch;gap:8px;justify-content:center;';
    var text = document.createElement('span');
    text.style.cssText = 'white-space:pre-wrap;';
    var host = document.createElement('span');
    host.style.cssText = 'display:inline-flex;min-height:0;';
    wrap.appendChild(text);
    wrap.appendChild(host);
    document.body.appendChild(wrap);
    ui.wrap = wrap; ui.text = text; ui.host = host;
  }
  function toast(msg, keep) {
    ensureUI();
    if (!ui.wrap) return;
    ui.text.textContent = msg;
    ui.wrap.style.display = 'flex';
    if (!keep) {
      setTimeout(function () { if (ui.text.textContent === msg) ui.wrap.style.display = 'none'; }, 5000);
    }
  }
  function hideUI() { if (ui.wrap) { ui.wrap.style.display = 'none'; ui.text.textContent = ''; if (ui.host) ui.host.innerHTML = ''; } }

  /* ---------- Turnstile ---------- */
  function loadTurnstile() {
    if (global.turnstile && global.turnstile.render) return Promise.resolve(true);
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = function () { resolve(!!(global.turnstile && global.turnstile.render)); };
      s.onerror = function () { resolve(false); };
      setTimeout(function () { resolve(!!(global.turnstile && global.turnstile.render)); }, 12000);
      document.head.appendChild(s);
    });
  }

  function getTurnstileToken(timeoutMs) {
    if (TS_OFF || !SITEKEY) return Promise.resolve('');
    return loadTurnstile().then(function (ok) {
      if (!ok) return '';
      ensureUI();
      if (!ui.host) return '';
      ui.host.innerHTML = '';
      toast('请点击下方复选框完成人机验证', true);
      return new Promise(function (resolve) {
        var settled = false;
        var widget = null;
        function done(t) { if (settled) return; settled = true; resolve(t || ''); }
        try {
          widget = global.turnstile.render(ui.host, {
            sitekey: SITEKEY,
            appearance: 'always',
            size: 'flexible',
            theme: 'light',
            language: 'zh-cn',
            callback: function (t) { log('turnstile ok ' + String(t).length); done(t); },
            'error-callback': function () { log('turnstile error'); },
            'expired-callback': function () { log('turnstile expired'); }
          });
        } catch (e) { log('render fail ' + e); done(''); return; }
        var deadline = Date.now() + (timeoutMs || 180000);
        (function poll() {
          if (settled) return;
          var t = '';
          try { t = (widget && global.turnstile.getResponse) ? global.turnstile.getResponse(widget) : ''; } catch (e) {}
          if (t) return done(t);
          if (Date.now() > deadline) return done('');
          setTimeout(poll, 400);
        })();
      });
    });
  }

  /* ---------- 主流程 ---------- */
  function markDone() { write(K_DONE, todayStr()); }

  function fmtQuota(q) {
    if (typeof q !== 'number' || !isFinite(q)) return String(q || '');
    // new-api 默认 500000 额度 = $1
    return q >= 100000 ? (q / 500000).toFixed(2) + ' 美元额度' : q + ' 额度';
  }

  function finish(result) {
    running = false;
    if (result && result.keep) return;
    setTimeout(hideUI, 1200);
  }

  async function attemptCheckin(token) {
    var lastMsg = '';
    for (var i = 0; i < 2; i++) {
      var t = await getTurnstileToken(i === 0 ? TS_TIMEOUT : Math.round(TS_TIMEOUT * 2 / 3));
      if (!t && !TS_OFF) {
        lastMsg = '人机验证未完成';
        continue;
      }
      var res = await postCheckin(token, t);
      var j = res.json || {};
      if (res.status === 200 && j.success && j.data) {
        markDone();
        var award = j.data.quota_awarded;
        toast('签到成功 +' + fmtQuota(award));
        notify(true, 'SeekAi 签到成功', '获得 ' + fmtQuota(award) + '（' + (j.data.checkin_date || todayStr()) + '）');
        return { ok: true };
      }
      var msg = String(j.message || j.code || ('HTTP ' + res.status));
      lastMsg = msg;
      if (/already|已经签到|今日已签/i.test(msg)) {
        markDone();
        toast('今日已签到');
        if (NOTIFY_ALL) notify(true, 'SeekAi 已签到', '今天已经签到过了');
        return { ok: true };
      }
      if (res.status === 401) return { ok: false, relogin: true, msg: msg };
      if (!/turnstile/i.test(msg)) break;
      log('turnstile rejected: ' + msg);
      await sleep(600);
    }
    toast('签到失败：' + lastMsg);
    alertOnce('fail', 'SeekAi 签到失败', lastMsg.slice(0, 120));
    return { ok: false, msg: lastMsg };
  }

  async function run(opts) {
    opts = opts || {};
    if (running) return;
    running = true;
    try {
      if (!opts.force && read(K_DONE) === todayStr()) { log('今日已处理，跳过'); finish(); return; }

      var cfg = await getStatus();
      if (!cfg.checkin_enabled) { log('站点未开启签到'); finish(); return; }
      SITEKEY = cfg.turnstile_site_key || '';
      TS_OFF = !cfg.turnstile_check || !SITEKEY;

      var token = await pickToken();
      if (!token) {
        toast('签到需要重新登录 seekai.cc');
        alertOnce('login', 'SeekAi 签到', '登录状态已失效，请重新登录 seekai.cc');
        finish(); return;
      }

      var st = await checkinStatus(token);
      if (st.status === 401) {
        token = await refreshAccessToken();
        if (token) st = await checkinStatus(token);
      }
      if (st.status === 401 || !(st.json && st.json.success)) {
        var m = (st.json && (st.json.message || st.json.code)) || ('HTTP ' + st.status);
        toast('签到状态读取失败：' + m);
        alertOnce('status', 'SeekAi 签到异常', String(m).slice(0, 120));
        finish(); return;
      }

      var stats = (st.json.data && st.json.data.stats) || {};
      if (stats.checked_in_today) {
        markDone();
        toast('今日已签到' + (stats.checkin_count ? '（本月 ' + stats.checkin_count + ' 次）' : ''));
        if (NOTIFY_ALL) notify(true, 'SeekAi 已签到', '今日已签到，本月 ' + (stats.checkin_count || 0) + ' 次');
        finish(); return;
      }

      toast('准备签到…', true);
      var r = await attemptCheckin(token);
      if (r && r.relogin) {
        var t2 = await refreshAccessToken();
        if (t2) {
          toast('重试签到…', true);
          r = await attemptCheckin(t2);
        }
      }
      if (r && r.relogin) alertOnce('login', 'SeekAi 签到', '登录状态已失效，请重新登录 seekai.cc');
      finish();
    } catch (e) {
      log('异常 ' + e + '\n' + (e && e.stack));
      toast('签到脚本异常：' + (e && e.message ? e.message : e));
      finish();
    }
  }

  /* ---------- 启动 ---------- */
  function boot() {
    var go = function () {
      setTimeout(function () {
        var force = /(?:[?&#])seekai=1\b/.test(location.href) || /#loonseekai/.test(location.hash);
        run({ force: force });
      }, 1500);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', go);
    } else {
      go();
    }
  }

  global.__SeekAiLoon = { run: run, todayStr: todayStr, _state: function () { return { sitekey: SITEKEY, tsOff: TS_OFF, token: TOKEN }; } };

  try {
    if (global.top !== global.self) return;
    var host = (global.location.hostname || '').replace(/^www\./, '');
    if (host !== HOST) return;
    if (!global.__seekaiLoonBooted) { global.__seekaiLoonBooted = true; boot(); }
  } catch (e) {}
})(typeof window !== 'undefined' ? window : globalThis);
