/*!
 * 9key-capture.js — Loon http-request 脚本（9key.cc）
 *
 * 9key.cc 的接口认证是请求头 Authorization: Bearer <JWT>（站点存在 localStorage 的 auth-token，
 * 约 7 天有效）。打开站点任意页面都会带上这个头，这里顺手截获并存本机，供 cron 脚本使用。
 *
 * 只读请求头，不改请求，$done({}) 放行。首次捕获推送一条提醒，之后静默刷新。
 */
(function () {
  'use strict';
  var TAG = '[9key捕获]';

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
        var prev = readStore('9key_at');
        if (prev !== tok) {
          writeStore('9key_at', tok);
          writeStore('9key_at_ts', String(Date.now()));
          if (!prev && NOTICE) {
            $notification.post('9key 凭证已捕获', '', '之后每天将自动签到');
          }
          console.log(TAG + ' token updated, len=' + tok.length);
        }
      }
    }
  } catch (e) {
    console.log(TAG + ' error: ' + e);
  }
  $done({});
})();
