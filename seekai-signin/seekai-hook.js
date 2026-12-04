/*!
 * seekai-hook.js — Loon http-request 脚本（seekai.cc）
 * 职责：
 *   1. 拦截 /__loon_reply：页面端把签到结果送回，由此处弹推送（页面 JS 无法直接调用 $notification）
 *   2. 页面导航请求去掉 Accept-Encoding 的 br，保证注入脚本能拿到可解析的 HTML
 *   3. 捕获 Authorization 里的 access token（15 分钟有效），供注入脚本直接复用，减少 refresh 轮换
 */
(function () {
  var TAG = '[seekai]';
  try {
    var url = String($request.url || '');

    /* ---- 1. 页面回执 → 推送 ---- */
    if (url.indexOf('/__loon_reply') >= 0) {
      var qs = url.indexOf('?') >= 0 ? url.slice(url.indexOf('?') + 1) : '';
      var q = {};
      qs.split('&').forEach(function (kv) {
        if (!kv) return;
        var i = kv.indexOf('=');
        var k = i < 0 ? kv : kv.slice(0, i);
        var v = i < 0 ? '' : kv.slice(i + 1);
        try { q[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { q[k] = v; }
      });
      var ok = q.ok === '1';
      var title = (q.title || 'SeekAi 签到').slice(0, 40);
      var msg = (q.msg || '').slice(0, 160);
      $notification.post(title, ok ? '成功' : '提示', msg);
      if (ok) {
        var d = new Date();
        var mm = d.getMonth() + 1, dd = d.getDate();
        $persistentStore.write(d.getFullYear() + '-' + (mm < 10 ? '0' + mm : mm) + '-' + (dd < 10 ? '0' + dd : dd), 'seekai_last_ok');
      }
      $done({
        response: {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: '{"success":true}'
        }
      });
      return;
    }

    var headers = $request.headers || {};
    var accept = headers['Accept'] || headers['accept'] || '';

    /* ---- 2. HTML 导航：去掉 br，避免注入脚本拿不到明文 body ---- */
    if (String(accept).indexOf('text/html') >= 0) {
      var key = headers['Accept-Encoding'] ? 'Accept-Encoding' : (headers['accept-encoding'] ? 'accept-encoding' : '');
      if (key) {
        var ae = String(headers[key]);
        var cleaned = ae.replace(/,\s*br\b/gi, '').replace(/\bbr\s*,\s*/gi, '').trim();
        if (!cleaned || cleaned === 'br') cleaned = 'gzip, deflate';
        if (cleaned !== ae) {
          headers[key] = cleaned;
          $done({ headers: headers });
          return;
        }
      }
    }

    /* ---- 3. 捕获 access token ---- */
    var auth = headers['Authorization'] || headers['authorization'] || '';
    var m = /^Bearer\s+([A-Za-z0-9_\-.~+/=]{40,})$/i.exec(String(auth));
    if (m && m[1].indexOf('.') > 10 && m[1].indexOf('sk-') !== 0) {
      var prev = $persistentStore.read('seekai_at') || '';
      var payload = '';
      try { payload = JSON.stringify({ at: m[1], ts: Math.floor(Date.now() / 1000) }); } catch (e) {}
      if (payload && prev !== payload) $persistentStore.write(payload, 'seekai_at');
    }

    $done({});
  } catch (e) {
    console.log(TAG + ' hook error: ' + e);
    $done({});
  }
})();
