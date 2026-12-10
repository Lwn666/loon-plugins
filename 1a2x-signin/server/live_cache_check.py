"""验证部署本体：缺缓存仅首次建缓存；随后真实请求且禁用登录、密码读取和solver。"""
import importlib.util
import json
import pathlib

spec = importlib.util.spec_from_file_location('daily', '/data/home/1a2x/daily.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
cache = pathlib.Path('/data/home/.1a2x/cookies.lwp')
if not cache.exists():
    print('BOOTSTRAP: 旧版本未保存Cookie，首次建缓存')
    rc = m.run(['--no-notify'])
    print('BOOTSTRAP_EXIT=' + str(rc))
    if rc != 0 or not cache.is_file() or cache.stat().st_size == 0:
        raise SystemExit('FAIL: 缓存未创建，未进行复用验收')

calls = []
original = m.req

def checked_req(op, path, data=None, *args, **kwargs):
    calls.append({'path': path, 'post': data is not None})
    if path == '/login':
        raise AssertionError('有效缓存不应请求登录页或发起登录')
    return original(op, path, data, *args, **kwargs)

def forbidden(*args, **kwargs):
    raise AssertionError('缓存复用不应执行solver或读取密码')

m.req = checked_req
m.solve_turnstile = forbidden
m.read_creds = forbidden
rc = m.run(['--no-notify'])
print('REUSE_EXIT=' + str(rc))
print('ACTUAL_REQUESTS=' + json.dumps(calls))
print('CACHE_MODE=' + oct(cache.stat().st_mode & 0o777))
assert rc == 0
assert calls and all(c['path'] == '/growth' and not c['post'] for c in calls), '今日已签，只应GET成长页'
print('REAL_CACHE_REUSE_PASS: login=0 solver=0 read_password=0; actual GET /growth passed')
