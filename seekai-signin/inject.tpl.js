/*!
 * seekai-inject.js — Loon http-response 脚本（seekai.cc 页面注入）
 * 由 build.js 生成：把 seekai-page.js 内联进 HTML，避免依赖 raw.githubusercontent 可达性。
 */
(function () {
  try {
    var PAGE_CODE = @@PAGE_CODE@@;
    var body = $response.body;
    if (body === undefined || body === null) { $done({}); return; }
    if (typeof body !== 'string') {
      // requires_body=true 时对大响应/二进制可能是字节数组
      var s = '';
      for (var i = 0; i < body.length; i++) s += String.fromCharCode(body[i]);
      body = s;
    }
    var h = $response.headers || {};
    var ct = String(h['Content-Type'] || h['content-type'] || '').toLowerCase();
    if (ct.indexOf('text/html') < 0) { $done({}); return; }
    // 兜底：若 br 没被剥离，body 会是乱码，绝不能往里追加脚本破坏页面
    if (!/<\s*(!doctype|html|head|body)/i.test(body)) { $done({}); return; }
    if (body.indexOf('seekai-loon-injected') >= 0) { $done({}); return; }

    var at = '', ts = 0;
    try {
      var o = JSON.parse($persistentStore.read('seekai_at') || '{}');
      at = o && o.at ? String(o.at) : '';
      ts = o && o.ts ? Number(o.ts) : 0;
    } catch (e) {}
    var arg = $argument || {};
    var notifyAll = !!(arg.notifyAll !== undefined ? arg.notifyAll : arg.NOTIFY_ALL);
    var debug = !!(arg.debug !== undefined ? arg.debug : arg.DEBUG);
    if ($persistentStore.read('seekai_debug') === '1') debug = true;

    var cfg = JSON.stringify({ at: at, ts: ts, notifyAll: notifyAll, debug: debug });
    var inject = '<script>window.__SEEKAI_LOON=' + cfg + ';/*seekai-loon-injected*/</script>' +
      '<script>' + PAGE_CODE + '</script>';

    var idx = body.lastIndexOf('</body>');
    body = idx >= 0 ? body.slice(0, idx) + inject + body.slice(idx) : body + inject;
    $done({ body: body });
  } catch (e) {
    console.log('[seekai] inject error: ' + e);
    $done({});
  }
})();
