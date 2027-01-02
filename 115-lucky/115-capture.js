// 115 抽奖报名 - Cookie 捕获（http-request 脚本）
// 作用：访问 115 站点接口时，从请求头 Cookie 中提取含 UID 的登录态，写入 Loon 持久化存储
//       供 115-lucky.js 定时报名使用。首次捕获通知，之后变化静默刷新。
// 注意：https 请求需要开启 MitM（插件 [Mitm] 已声明 5 个接口域名）

const K_COOKIE = '115_lucky_cookie';
const K_TIME = '115_lucky_cookie_time';

function flag(v) {
  return v === true || v === 'true' || v === 1 || v === '1';
}

(function () {
  try {
    const hdrs = ($request && $request.headers) || {};
    const cookie = hdrs['Cookie'] || hdrs['cookie'] || '';
    if (!cookie || !/(^|;\s*)UID=/.test(cookie)) {
      $done({});
      return;
    }
    const old = $persistentStore.read(K_COOKIE);
    if (old === cookie) {
      $done({});
      return;
    }
    $persistentStore.write(cookie, K_COOKIE);
    $persistentStore.write(String(Date.now()), K_TIME);
    const notice = (typeof $argument !== 'undefined' && $argument && $argument.NOTICE !== undefined)
      ? flag($argument.NOTICE)
      : true;
    if (!old && notice) {
      $notification.post('115 抽奖报名', '登录态已捕获', '每天将自动报名好运天天见 / 老乡星期五');
    }
  } catch (e) {
    // 捕获失败不影响原请求
  }
  $done({});
})();
