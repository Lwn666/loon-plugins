import importlib.util, os, sys

spec = importlib.util.spec_from_file_location('xs', os.path.expanduser('~/xc-login/xc-signin.py'))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

def scenario(name, get_resp, post_resp, rt_ok=True, login_rt='rt_login'):
    calls = []
    state = {'rt': 'rt_old'}
    def fake_http(method, path, body=None, token=None, timeout=25):
        calls.append((method, path))
        if path == '/auth/refresh':
            if rt_ok:
                return 200, {'code': 0, 'data': {'access_token': 'AT', 'refresh_token': 'rt_new'}}
            return 401, {'code': 401, 'message': 'invalid refresh token'}
        if path == '/user/checkin':
            return (get_resp if method == 'GET' else post_resp)
        return 404, {}
    m.http = fake_http
    m.read_rt = lambda: state['rt']
    m.save_rt = lambda rt: (state.__setitem__('rt', rt), calls.append(('save_rt', rt)))
    m.load_cfg = lambda: {'XC_EMAIL': 'e', 'XC_PASSWORD': 'p', 'XC_BARK': ''}
    m.browser_login = lambda cfg: (calls.append(('browser_login',)), login_rt)[1]
    m.notify = lambda cfg, t, b: calls.append(('notify', t, b))
    rc = m.main()
    return rc, calls, state

ok_get = (200, {'code': 0, 'data': {'enabled': True, 'amount': 300, 'claimed_today': False, 'total_count': 2, 'total_amount': 600}})
ok_post = (200, {'code': 0, 'data': {'amount': 300, 'new_balance': 4097.5, 'status': {'total_count': 3, 'total_amount': 900}}})
rc, calls, st = scenario('未签到→领取', ok_get, ok_post)
notes = [c for c in calls if c[0] == 'notify']
print('T1 rc=%s notify=%s save_rt=%s' % (rc, notes, [c for c in calls if c[0]=='save_rt']))
assert rc == 0 and notes and '签到成功' in notes[0][1], 'T1 FAIL'
assert any(c[0] == 'save_rt' and c[1] == 'rt_new' for c in calls), 'T1 未回写轮换 rt'

already = (200, {'code': 0, 'data': {'enabled': True, 'claimed_today': True, 'last_checkin_date': '2026-11-20'}})
rc, calls, st = scenario('已签到', already, ok_post)
print('T2 rc=%s notify=%s' % (rc, [c for c in calls if c[0]=='notify']))
assert rc == 0 and not any(c[0] == 'notify' for c in calls), 'T2 FAIL 已签到不该推送/不该 POST'
assert not any(c[1] == '/user/checkin' and c[0] == 'POST' for c in calls), 'T2 FAIL 发了 POST'

race = (200, {'code': 0, 'data': {'enabled': True, 'claimed_today': False}})
p409 = (409, {'code': 409, 'reason': 'CHECKIN_ALREADY_CLAIMED'})
rc, calls, st = scenario('409', race, p409)
print('T3 rc=%s notify=%s' % (rc, [c for c in calls if c[0]=='notify']))
assert rc == 0 and not any(c[0] == 'notify' for c in calls), 'T3 FAIL'

rc, calls, st = scenario('rt失效→密码重登', ok_get, ok_post, rt_ok=False)
print('T4 rc=%s login=%s' % (rc, [c for c in calls if c[0]=='browser_login']))
assert any(c[0] == 'browser_login' for c in calls), 'T4 FAIL 未触发重登'
assert rc == 0, 'T4 FAIL 重登后应签到成功'

print('ALL_PASS')
