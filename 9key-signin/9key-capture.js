/*!
 * 9key-capture.js — Loon http-request 脚本（9key.cc）
 *
 * 9key.cc 的接口认证是请求头 Authorization: Bearer <JWT>（站点存在 localStorage 的 auth-token，
 * 约 7 天有效）。打开站点任意页面都会带上这个头，这里顺手截获并存本机，供 cron 脚本使用。
 *
 * 多账号：JWT payload 里有 uid，按 uid 去重存到 `9key_accounts`（每行一个 JWT，最多 10 个）。
 * 在同一浏览器里切换账号登录后打开站点，就会自动追加/更新对应账号的令牌。
 * 同时把最新令牌写回旧 key `9key_at`（兼容旧版单账号脚本）。
 *
 * 只读请求头，不改请求，$done({}) 放行。捕获到新账号时推送一条提醒，同一账号刷新静默。
 */
(function () {
  'use strict';
  var TAG = '[9key捕获]';
  var K_ACCOUNTS = '9key_accounts';
  var K_LEGACY = '9key_at';
  var MAX_ACCOUNTS = 10;

  function readStore(k) { try { var v = $persistentStore.read(k); return v ? String(v) : ''; } catch (e) { return ''; } }
  function writeStore(k, v) { try { $persistentStore.write(String(v), k); return true; } catch (e) { return false; } }

  function hget(headers, name) {
    if (!headers) return '';
    var want = String(name).toLowerCase();
    for (var k in headers) {
      if (String(k).toLowerCase() === want) {
        var v = headers[k];
        if (Array.isArray(v)) v = v[0];
        return v == null ? '' : String(v);
      }
    }
    return '';
  }

  /* JWT payload 解码（沙箱没有 atob，手写 base64url） */
  function b64urlToStr(s) {
    var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    var out = [], buf = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (c === '=') break;
      var v = A.indexOf(c);
      if (v < 0) continue;
      buf = (buf << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
    }
    var str = '';
    for (var j = 0; j < out.length; j++) str += String.fromCharCode(out[j]);
    try { return decodeURIComponent(escape(str)); } catch (e) { return str; }
  }
  function uidOf(tok) {
    try {
      var p = String(tok).split('.');
      if (p.length !== 3) return '';
      var o = JSON.parse(b64urlToStr(p[1]));
      return o && o.uid !== undefined && o.uid !== null ? String(o.uid) : '';
    } catch (e) { return ''; }
  }

  /* 参数：{NOTICE, DEBUG}，兼容对象/数组/JSON 字符串 */
  var NOTICE = true;
  try {
    var a = $argument;
    if (typeof a === 'string') { try { a = JSON.parse(a); } catch (e) { a = null; } }
    if (a && typeof a === 'object') {
      if (Array.isArray(a)) { if (a[0] !== undefined) NOTICE = /^(true|1|on|yes)$/i.test(String(a[0])); }
      else {
        var nv = a.NOTICE !== undefined ? a.NOTICE : a.notice;
        if (nv !== undefined) NOTICE = /^(true|1|on|yes)$/i.test(String(nv));
      }
    }
  } catch (e) {}

  try {
    var headers = $request.headers || {};
    var auth = hget(headers, 'Authorization');
    var m = /^Bearer\s+([A-Za-z0-9_\-.]+)$/.exec(String(auth).trim());
    if (m) {
      var tok = m[1];
      var parts = tok.split('.');
      if (parts.length === 3 && tok.length > 40) {
        var uid = uidOf(tok);
        var key = uid ? ('uid:' + uid) : ('tok:' + tok.slice(-12));
        var saved = readStore(K_ACCOUNTS);
        var list = String(saved).split('\n').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
        var mine = key;
        var existed = false;
        var next = [];
        for (var i = 0; i < list.length; i++) {
          var t = list[i];
          var u = uidOf(t);
          var k = u ? ('uid:' + u) : ('tok:' + t.slice(-12));
          if (k === mine) { existed = true; continue; }
          next.push(t);
        }
        next.unshift(tok);
        if (next.length > MAX_ACCOUNTS) next = next.slice(0, MAX_ACCOUNTS);
        var out = next.join('\n');
        var changed = out !== saved || readStore(K_LEGACY) !== tok;
        if (changed) {
          writeStore(K_ACCOUNTS, out);
          writeStore(K_LEGACY, tok);
          writeStore('9key_at_ts', String(Date.now()));
          if (!existed && NOTICE) {
            var label = uid ? ('账号 ' + uid) : '新账号';
            $notification.post('9key 凭证已捕获', label + '（共 ' + next.length + ' 个账号）', '之后每天将自动签到');
          }
          console.log(TAG + ' account ' + (uid || '?') + ' saved, total=' + next.length + (existed ? ' (updated)' : ' (new)'));
        }
      }
    }
  } catch (e) {
    console.log(TAG + ' error: ' + e);
  }
  $done({});
})();
