#!/usr/bin/env python3
"""SeekAi(seekai.cc) 每日签到 —— 服务器端全自动版本

流程：
  1. 有本地会话(refresh cookie) → 先 refresh 换 access token
  2. 没有会话或 refresh 失效 → 账号密码登录（Turnstile token 由 YesCaptcha 提供）
  3. GET /api/user/checkin?month=YYYY-MM 判断今日状态
  4. 未签到 → YesCaptcha 取 Turnstile token → POST /api/user/checkin?turnstile=...
  5. 结果写日志（可选 Bark 推送）

依赖：python3 标准库；~/.yescaptcha_key 存 clientKey
用法：
  python3 daily.py            # 正常执行
  python3 daily.py --probe    # 只验证 YesCaptcha 能否解出 token（不碰账号）
  python3 daily.py --force    # 已签到也打印状态
"""
import argparse, base64, datetime, json, os, re, shutil, socket, subprocess, sys, tempfile, time
import urllib.error, urllib.parse, urllib.request

BASE = 'https://seekai.cc'
SITEKEY = '0x4AAAAAAEcpuQE_WXc4ZfG8'
YC_API = 'https://api.yescaptcha.com'
CFSOLVE_BIN = '/data/home/build/1a2x-cfsolve/target/release/challenge'
CFSOLVE_PROFILE = '/data/home/build/1a2x-cfsolve/profiles/safari-26-ios.json'
HOME = os.path.expanduser('~')
DIR = os.path.join(HOME, 'seekai')
STATE = os.path.join(DIR, 'session.json')
CRED = os.path.join(DIR, 'cred.json')
BJ_TZ = datetime.timezone(datetime.timedelta(hours=8))
LOG = os.path.join(DIR, 'logs', datetime.datetime.now(BJ_TZ).strftime('%Y-%m') + '.log')
BARK_FILE = os.path.join(DIR, 'bark_key')


def bj(fmt="%Y-%m-%d %H:%M:%S"):
    """北京时间（bb1 是 UTC，推送/日志一律用本地时间）"""
    return datetime.datetime.now(BJ_TZ).strftime(fmt)


UA = ('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 '
      '(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1')


def log(msg):
    line = '[%s] %s' % (bj(), msg)
    print(line, flush=True)
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, 'a', encoding='utf-8') as f:
            f.write(line + '\n')
    except Exception:
        pass


class SiteDown(Exception):
    """Cloudflare 5xx（源站挂了），不是凭证或人机问题"""

    def __init__(self, status, msg):
        super().__init__('HTTP %s %s' % (status, msg))
        self.status = status
        self.msg = msg


def is_5xx(st, j=None):
    if isinstance(st, int) and st >= 500:
        return True
    txt = str((j or {}).get('title') or (j or {}).get('message') or '')
    return txt.startswith('Error 5')


QUOTA_PER_UNIT = 500000  # new-api 默认：500000 额度 = 1 美元


def usd(q):
    """额度换算成美元金额，去掉多余的 0"""
    try:
        v = float(q) / QUOTA_PER_UNIT
    except Exception:
        return str(q)
    t = '%.2f' % v
    t = t.rstrip('0').rstrip('.')
    return t or '0'


def load_json(path, default=None):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return default if default is not None else {}


def save_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def http(method, url, body=None, headers=None, timeout=40):
    data = None
    hdrs = {'accept': 'application/json, text/plain, */*', 'user-agent': UA,
            'accept-language': 'zh-CN,zh;q=0.9'}
    if body is not None:
        data = json.dumps(body).encode()
        hdrs['content-type'] = 'application/json'
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode('utf-8', 'replace')
            ck = r.headers.get_all('Set-Cookie') or []
            status = r.status
    except urllib.error.HTTPError as e:
        raw = e.read().decode('utf-8', 'replace')
        ck = e.headers.get_all('Set-Cookie') or []
        status = e.code
    try:
        j = json.loads(raw)
    except Exception:
        j = {'_raw': raw[:300]}
    return status, j, ck


def site_headers(token=None):
    h = {'origin': BASE, 'referer': BASE + '/profile'}
    if token:
        h['authorization'] = 'Bearer ' + token
    return h


def pull_refresh(cookies):
    for c in cookies or []:
        m = re.match(r'\s*new_api_refresh=([^;]+)', c)
        if m:
            return m.group(1)
    return None


# ---------------- YesCaptcha ----------------
def yc_key():
    k = os.environ.get('YESCAPTCHA_KEY', '').strip()
    if k:
        return k
    p = os.path.join(HOME, '.yescaptcha_key')
    if os.path.exists(p):
        return open(p).read().strip()
    raise RuntimeError('缺少 YesCaptcha clientKey（~/.yescaptcha_key 或环境变量 YESCAPTCHA_KEY）')


def yc_solve(page_url, sitekey=SITEKEY, key=None, task_type='TurnstileTaskProxyless', budget=150):
    key = key or yc_key()
    st, j, _ = http('POST', YC_API + '/createTask', {
        'clientKey': key,
        'task': {'type': task_type, 'websiteURL': page_url, 'websiteKey': sitekey},
    })
    if j.get('errorId'):
        raise RuntimeError('createTask 失败 %s %s' % (j.get('errorCode'), j.get('errorDescription')))
    tid = j.get('taskId')
    if not tid:
        raise RuntimeError('createTask 无 taskId: %s' % j)
    t0 = time.time()
    while time.time() - t0 < budget:
        time.sleep(4)
        st, j, _ = http('POST', YC_API + '/getTaskResult', {'clientKey': key, 'taskId': tid})
        if j.get('errorId'):
            raise RuntimeError('getTaskResult 失败 %s %s' % (j.get('errorCode'), j.get('errorDescription')))
        if j.get('status') == 'ready':
            sol = j.get('solution') or {}
            tok = sol.get('token') or sol.get('gRecaptchaResponse')
            if not tok:
                raise RuntimeError('ready 但无 token: %s' % sol)
            return tok, sol.get('userAgent'), time.time() - t0
    raise RuntimeError('求解超时 %ss' % budget)


# ---------------- 站点 ----------------
def cfsolve(page_url, sitekey=SITEKEY, timeout=150, attempts=2):
    """cfsolve 解 Turnstile（免费）；对网络超时重试，最终失败返回空串"""
    if not os.path.exists(CFSOLVE_BIN):
        log('cfsolve 二进制不存在')
        return '', 0.0
    for i in range(attempts):
        out_dir = tempfile.mkdtemp(prefix='seekai-cfsolve-')
        t0 = time.time()
        try:
            p = subprocess.run([CFSOLVE_BIN, '--page', page_url, out_dir, '--solve',
                                '--fingerprint', CFSOLVE_PROFILE, '--sitekey', sitekey, '--blank-page'],
                               capture_output=True, text=True, timeout=timeout)
        except Exception as e:
            log('cfsolve 异常: %s' % str(e)[:80])
            shutil.rmtree(out_dir, ignore_errors=True)
            continue
        shutil.rmtree(out_dir, ignore_errors=True)
        tok = (p.stdout or '').strip()
        if p.returncode == 0 and len(tok) > 100:
            log('cfsolve 解出 token（%.1fs, %d 字符）' % (time.time() - t0, len(tok)))
            return tok, time.time() - t0
        err = (p.stderr or '').strip().splitlines()
        log('cfsolve 第 %d 次未解出 rc=%s %.1fs %s' % (i + 1, p.returncode, time.time() - t0, (err[-1][:100] if err else '')))
        time.sleep(2)
    return '', 0.0


def solve_turnstile(page_url):
    """cfsolve 优先（免费），失败退 YesCaptcha；返回 (token, ua, 耗时, 来源)"""
    tok, cost = cfsolve(page_url)
    if tok:
        return tok, UA, cost, 'cfsolve'
    log('改用 YesCaptcha')
    tok, ua, cost = yc_solve(page_url)
    return tok, ua, cost, 'yescaptcha'


def do_login(user, password):
    tok, ua, cost, via = solve_turnstile(BASE + '/sign-in')
    log('登录人机已解出（%s, %.1fs, token %d 字符）' % (via, cost, len(tok)))
    h = site_headers()
    h['user-agent'] = ua or UA
    st, j, ck = http('POST', BASE + '/api/user/login?turnstile=' + urllib.parse.quote(tok, safe=''),
                     {'username': user, 'password': password}, h)
    if not (j.get('success') and j.get('data', {}).get('access_token')):
        if is_5xx(st, j):
            raise SiteDown(st, (j.get('title') or j.get('detail') or '')[:80])
        raise RuntimeError('登录失败 HTTP %s: %s' % (st, json.dumps(j, ensure_ascii=False)[:200]))
    at = j['data']['access_token']
    exp = j['data'].get('access_expires_at') or 0
    refresh = pull_refresh(ck)
    st2 = load_json(STATE)
    st2.update({'username': user, 'access_token': at, 'access_exp': exp, 'refresh': refresh,
                'updated': int(time.time())})
    save_json(STATE, st2)
    log('登录成功，refresh cookie %s' % ('已保存' if refresh else '未返回'))
    return at, refresh


def do_refresh(refresh):
    h = site_headers()
    h['cookie'] = 'new_api_refresh=' + refresh
    st, j, ck = http('POST', BASE + '/api/user/auth/refresh', {}, h)
    if st != 200 or not (j.get('success') and j.get('data', {}).get('access_token')):
        log('refresh 失败 HTTP %s: %s' % (st, json.dumps(j, ensure_ascii=False)[:160]))
        return None, None, st
    at = j['data']['access_token']
    exp = j['data'].get('access_expires_at') or 0
    newr = pull_refresh(ck) or refresh
    st2 = load_json(STATE)
    st2.update({'access_token': at, 'access_exp': exp, 'refresh': newr, 'updated': int(time.time())})
    save_json(STATE, st2)
    return at, newr, st


def get_status(at):
    st, j, _ = http('GET', BASE + '/api/user/checkin?month=' + bj('%Y-%m'), headers=site_headers(at))
    return st, j


def do_checkin(at, month_checked):
    tok, ua, cost, via = solve_turnstile(BASE + '/profile')
    log('签到人机已解出（%s, %.1fs, token %d 字符）' % (via, cost, len(tok)))
    h = site_headers(at)
    h['user-agent'] = ua or UA
    st, j, _ = http('POST', BASE + '/api/user/checkin?turnstile=' + urllib.parse.quote(tok, safe=''), None, h)
    return st, j


def notify_site_down(reason):
    """源站宕机：每天只推一次，避免重试任务刷屏"""
    today = bj('%Y-%m-%d')
    if load_json(STATE).get('site_down_notified') == today:
        log('站点宕机今日已通知过，静默')
        return
    st2 = load_json(STATE)
    st2['site_down_notified'] = today
    save_json(STATE, st2)
    log('站点 5xx 宕机（%s），今日只通知一次' % reason)
    bark('SeekAi %s 站点宕机' % bj('%m-%d'), '接口返回 5xx，稍后自动重试；恢复后会补签')


def bark(title, body):
    key = os.environ.get('BARK_KEY', '').strip()
    try:
        if not key and os.path.exists(BARK_FILE):
            key = open(BARK_FILE).read().strip()
    except Exception:
        key = ''
    if not key:
        log('未配置 Bark key，跳过推送')
        return False
    base = key.rstrip('/') if key.startswith('http') else ('https://api.day.app/' + urllib.parse.quote(key, safe=''))
    url = '%s/%s/%s?group=seekai&level=timeSensitive' % (
        base, urllib.parse.quote(title, safe=''), urllib.parse.quote(body, safe=''))
    try:
        with urllib.request.urlopen(url, timeout=15) as r:
            j = json.loads(r.read().decode() or '{}')
        ok = isinstance(j, dict) and j.get('code') == 200
        log('Bark 送达' if ok else 'Bark 未确认送达: %s' % j)
        return ok
    except Exception as e:
        log('Bark 推送失败: %s' % e)
        return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--probe', action='store_true', help='只测试 YesCaptcha')
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--task-type', default='TurnstileTaskProxyless')
    args = ap.parse_args()

    if args.probe:
        tok, ua, cost, via = solve_turnstile(BASE + '/sign-in')
        log('probe ok via=%s %.1fs token=%d' % (via, cost, len(tok)))
        return 0

    st = load_json(STATE)
    at = None
    if st.get('refresh'):
        at, _, rst = do_refresh(st['refresh'])
        if not at and is_5xx(rst):
            notify_site_down('refresh HTTP %s' % rst)
            return 6
    if not at:
        cred = load_json(CRED)
        if not (cred.get('username') and cred.get('password')):
            log('没有可用会话，也没有 %s（需 username/password）' % CRED)
            return 2
        try:
            at, _ = do_login(cred['username'], cred['password'])
        except SiteDown as e:
            notify_site_down(str(e))
            return 6
    if not at:
        log('无法获得 access token')
        return 3

    code, j = get_status(at)
    if code == 401:
        st = load_json(STATE)
        if st.get('refresh'):
            at, _, _rst = do_refresh(st['refresh'])
            if at:
                code, j = get_status(at)
    if code != 200 or not j.get('success'):
        log('签到状态查询失败 HTTP %s: %s' % (code, json.dumps(j, ensure_ascii=False)[:200]))
        return 4

    stats = (j.get('data') or {}).get('stats') or {}
    if stats.get('checked_in_today'):
        log('今日已签到，本月 %s 次，累计 $%s' % (stats.get('checkin_count'), usd(stats.get('total_quota'))))
        return 0

    code, j = do_checkin(at, None)
    if j.get('success') and j.get('data'):
        q = j['data'].get('quota_awarded')
        day = bj('%m-%d')
        log('签到成功 +$%s（%s）' % (usd(q), j['data'].get('checkin_date')))
        bark('SeekAi %s 签到成功' % day, '+$%s 额度（%s）' % (usd(q), j['data'].get('checkin_date')))
        return 0
    msg = j.get('message') or j.get('code') or ('HTTP %s' % code)
    log('签到失败：%s' % msg)
    if re.search(r'already|已签到|今日已签', str(msg), re.I):
        return 0
    bark('SeekAi %s 签到失败' % bj('%m-%d'), str(msg)[:120])
    return 5


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as e:
        log('异常：%s' % e)
        try:
            bark('SeekAi %s 签到异常' % bj('%m-%d'), str(e)[:120])
        except Exception:
            pass
        sys.exit(9)
