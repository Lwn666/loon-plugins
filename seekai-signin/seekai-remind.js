/*!
 * seekai-remind.js — Loon cron 脚本（seekai.cc）
 * 每晚检查：今天是否已经签到过；未确认则推送一次提醒（打开站点即自动签到）
 */
(function () {
  var TAG = '[seekai]';
  try {
    var d = new Date();
    var mm = d.getMonth() + 1, dd = d.getDate();
    var today = d.getFullYear() + '-' + (mm < 10 ? '0' + mm : mm) + '-' + (dd < 10 ? '0' + dd : dd);
    var month = today.slice(0, 7);

    if ($persistentStore.read('seekai_last_ok') === today) { $done(); return; }
    if ($persistentStore.read('seekai_remind_date') === today) { $done(); return; }

    function remind(reason) {
      $persistentStore.write(today, 'seekai_remind_date');
      $notification.post('SeekAi 今日未签到', '打开站点即可自动签到', reason || '签到需要完成一次人机验证');
      $done();
    }

    var at = '';
    try { at = JSON.parse($persistentStore.read('seekai_at') || '{}').at || ''; } catch (e) {}

    if (!at) { remind('还没有可用的登录凭证：先打开 seekai.cc 登录一次'); return; }

    $httpClient.get({
      url: 'https://seekai.cc/api/user/checkin?month=' + month,
      headers: { authorization: 'Bearer ' + at, accept: 'application/json' },
      timeout: 10000,
      'auto-redirect': false
    }, function (err, resp, data) {
      try {
        if (!err && resp && resp.status === 200) {
          var j = JSON.parse(data);
          if (j && j.data && j.data.stats && j.data.stats.checked_in_today) { $done(); return; }
        }
        remind();
      } catch (e) {
        console.log(TAG + ' remind error: ' + e);
        $done();
      }
    });
  } catch (e) {
    console.log(TAG + ' remind fatal: ' + e);
    $done();
  }
})();
