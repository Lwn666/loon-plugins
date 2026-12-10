#!/usr/bin/env python3
"""Offline tests of the adjacent, actual daily.py. No real credentials or network."""
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import sys
import tempfile
import time
import http.cookiejar
import unittest
from contextlib import ExitStack, redirect_stdout
from unittest.mock import patch, Mock

SOURCE = Path(__file__).resolve().with_name("daily.py")
spec = importlib.util.spec_from_file_location("daily_under_test", SOURCE)
daily = importlib.util.module_from_spec(spec)
spec.loader.exec_module(daily)
CHECKS = 0
FAIL_CONTROL = "--failure-control" in sys.argv
if FAIL_CONTROL:
    sys.argv.remove("--failure-control")


def login(binding="BINDING_ONE", csrf="CSRF_ONE"):
    return ('<form method="post"><input name="_csrf" value="%s">'
            '<div class="cf-turnstile" data-binding="%s"></div>'
            '<p>请先完成人机验证</p></form>') % (csrf, binding)


def growth(balance=16, done=False, flash="", logged=True, form=True):
    marker = '<a href="/logout">退出登录</a>' if logged else ''
    metric = ('<section data-member-metric="bananas"><dt>香蕉</dt>'
              '<dd>%s</dd></section>' % balance) if balance is not None else ''
    checkin = ('<form class="card daily-checkin" action="/growth/checkin" method="post">'
               '<input name="_csrf" value="GROWTH_CSRF"><button %s>%s</button></form>' %
               ('disabled' if done else '', '今日已签到' if done else '签到')) if form else ''
    return marker + metric + checkin + '<div class="flash">' + flash + '</div>'


class Response:
    def __init__(self, status=200, body=b'{"code":200}'):
        self.status, self.body = status, body
    def read(self):
        return self.body
    def geturl(self):
        return daily.BASE + '/growth'
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False


class DailyTests(unittest.TestCase):
    def check(self, condition, message="assertion failed"):
        global CHECKS
        CHECKS += 1
        self.assertTrue(condition, message)

    def setUp(self):
        # Native /tmp avoids the iOS shared-folder fstat uid virtualization.
        # No metadata mocks: owner/mode checks execute in the actual source.
        self.home = Path(tempfile.mkdtemp(prefix='1a2x-offline-case-'))
        self.creds = self.home / 'creds'
        self.creds.write_text('offline@example.invalid\n  synthetic password  \n', encoding='utf-8')
        self.creds.chmod(0o600)
        self.key = self.home / 'bark_key'
        self.key.write_text('SYNTHETIC_BARK_KEY', encoding='utf-8')
        self.key.chmod(0o600)
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        for name, value in [('HOME', str(self.home)), ('CREDS', str(self.creds)),
                            ('BARK_KEY_FILE', str(self.key)),
                            ('COOKIE_FILE', str(self.home / 'cookies.lwp'))]:
            self.stack.enter_context(patch.object(daily, name, value))
        self.messages = []
        self.stack.enter_context(patch.object(daily, 'log', self.messages.append))
        # Fail immediately if any code accidentally reaches a real transport or solver.
        for target in ('socket.socket', 'socket.create_connection',
                       'urllib.request.urlopen', 'subprocess.run'):
            self.stack.enter_context(patch(target, side_effect=AssertionError('OFFLINE: transport forbidden')))
        self.stack.enter_context(patch.object(daily.time, 'sleep', side_effect=AssertionError('unexpected wait')))
        self.op = object()
        self.jar = None
        def opener(jar=None):
            self.jar = jar
            return self.op, jar
        self.open_mock = self.stack.enter_context(patch.object(daily, 'opener_with_jar',
                                                              side_effect=opener))
        self.solver = self.stack.enter_context(patch.object(daily, 'solve_turnstile', return_value='T' * 120))
        self.bark = self.stack.enter_context(patch.object(daily, 'notify', return_value=True))
        self.calls = []

    def cookie(self, name='__Host-nc.sid', expires=None):
        return http.cookiejar.Cookie(0, name, os.urandom(24).hex(), None, False,
                                     '1a2x.com', False, False, '/', True, True,
                                     expires, expires is None, None, None, {}, False)

    def cached(self, sid_expires=None, csrf_expires=None):
        jar = http.cookiejar.LWPCookieJar(daily.COOKIE_FILE)
        jar.set_cookie(self.cookie(expires=sid_expires))
        jar.set_cookie(self.cookie('_csrf', csrf_expires))
        jar.save(ignore_discard=True, ignore_expires=True)
        Path(daily.COOKIE_FILE).chmod(0o600)
        return jar

    def scenario(self, responses, preserve_cache=False):
        if not preserve_cache:
            Path(daily.COOKIE_FILE).unlink(missing_ok=True)
        queue = list(responses)
        def request(op, path, data=None, **kwargs):
            self.check(op is self.op, 'same cookiejar opener must be used')
            self.check(bool(queue), 'unexpected request')
            item = queue.pop(0)
            expected_path, expected_post, status, body = item[:4]
            final_url = item[4] if len(item) > 4 else daily.BASE + path
            self.check(path == expected_path and (data is not None) == expected_post,
                       'unexpected request phase')
            self.calls.append((path, data))
            if path == '/login' and data is not None and status == 200:
                self.jar.set_cookie(self.cookie())
            return status, body, final_url
        self.stack.enter_context(patch.object(daily, 'req', side_effect=request))
        return queue

    def sequence(self, before=None, after=None, post_status=200):
        return [('/login', False, 200, login()), ('/login', True, 200, '<p>accepted</p>'),
                ('/growth', False, 200, growth() if before is None else before),
                ('/growth/checkin', True, post_status, '<div>今日签到:+5</div>'),
                ('/growth', False, 200, growth(21, True) if after is None else after)]

    def test_success_16_to_21(self):
        pending = self.scenario(self.sequence())
        self.check(daily.main() == 0)
        self.check(not pending)
        self.check(self.calls[1][1]['password'] == '  synthetic password  ')
        expected = 999 if FAIL_CONTROL else 21
        self.check(self.bark.call_args.args == ('✅ 签到成功', '香蕉 %d（+5）' % expected),
                   'success notification must contain confirmed balance 21')
        self.check(self.bark.call_count == 1)

    def test_already_done_never_post_or_notify(self):
        self.scenario(self.sequence(before=growth(21, True))[:3])
        self.check(daily.main() == 0)
        self.check(len(self.calls) == 3)
        self.check(self.bark.call_count == 0)

    def test_credential_error_beats_static_prompt_and_captcha(self):
        self.scenario([('/login', False, 200, login()), ('/login', True, 200,
                       '<p>请先完成人机验证</p><p>验证失败或已过期</p>'
                       '<p>账户不存在或者密码错误</p>')])
        self.check(daily.main(no_notify=True) == 6)
        self.check(self.solver.call_count == 1)
        self.check(len(self.calls) == 2)
        self.check(self.bark.call_count == 0)

    def test_empty_solver_does_not_submit_password(self):
        self.solver.return_value = ''
        self.scenario([('/login', False, 200, login())])
        self.check(daily.main(no_notify=True) == 5)
        self.check(len(self.calls) == 1)
        self.check(self.bark.call_count == 0)

    def test_flash_and_other_users_not_done(self):
        deceptive = growth(21, False, '今日签到:+5；其他用户今日已签到')
        self.check(not daily.already_done(deceptive))
        self.scenario(self.sequence(after=deceptive))
        self.check(daily.main(no_notify=True) == 11)
        self.check(self.bark.call_count == 0)

    def test_http_500_growth_with_success_html_fails(self):
        seq = self.sequence()[:3]
        seq[-1] = ('/growth', False, 500, growth(21, True, '签到成功'))
        self.scenario(seq)
        self.check(daily.main(no_notify=True) == 8)
        self.check(len(self.calls) == 3)

    def test_500_and_401_readback_not_success(self):
        for status in (500, 401):
            with self.subTest(status=status):
                seq = self.sequence()
                seq[-1] = ('/growth', False, status, growth(21, True, '签到成功'))
                self.scenario(seq)
                self.check(daily.main(no_notify=True) == 11)
                self.check(self.bark.call_count == 0)

    def test_non200_post_login_never_success(self):
        for status in (500, 401):
            with self.subTest(status=status):
                self.scenario([('/login', False, 200, login()),
                               ('/login', True, status, growth(21, True))])
                self.check(daily.main(no_notify=True) == 7)
                self.check(self.bark.call_count == 0)

    def test_missing_and_placeholder_do_not_network(self):
        with patch.object(daily, 'CREDS', str(self.home / 'missing')):
            self.check(daily.main() == 2)
        self.creds.write_text('probe-no-such-user@example.com\nfake\n')
        self.check(daily.main() == 2)
        self.check(self.open_mock.call_count == 0)
        self.check(self.solver.call_count == 0)
        self.check(self.bark.call_count == 0)

    def test_empty_creds_password_and_bad_permissions(self):
        for text in ('', 'offline@example.invalid\n\n', '\npassword\n'):
            self.creds.write_text(text)
            self.check(daily.main() == 2)
        self.creds.write_text('offline@example.invalid\nsecret\n')
        self.creds.chmod(0o644)
        self.check(daily.main() == 2)
        self.check(self.open_mock.call_count == 0)
        self.check(self.bark.call_count == 0)

    def test_owner_symlink_and_password_spaces(self):
        self.check(daily.read_creds() == ('offline@example.invalid', '  synthetic password  '))
        with patch.object(daily.os, 'getuid', return_value=os.getuid() + 1):
            with self.assertRaises(daily.ConfigError):
                daily.read_creds()
        self.check(self.open_mock.call_count == 0)
        alias = self.home / 'alias'
        alias.symlink_to(self.creds)
        with patch.object(daily, 'CREDS', str(alias)):
            self.check(daily.main() == 2)

    def test_retry_uses_new_binding_and_csrf_same_jar(self):
        self.solver.side_effect = ['A' * 120, 'Z' * 120]
        self.scenario([('/login', False, 200, login()),
                       ('/login', True, 400, '<p>验证失败或已过期</p>'),
                       ('/login', False, 200, login('BINDING_TWO', 'CSRF_TWO')),
                       ('/login', True, 200, '<p>accepted</p>'),
                       ('/growth', False, 200, growth(21, True))])
        self.check(daily.main(no_notify=True) == 0)
        self.check([c.args[0] for c in self.solver.call_args_list] == ['BINDING_ONE', 'BINDING_TWO'])
        self.check(self.calls[3][1]['_csrf'] == 'CSRF_TWO')
        self.check(self.calls[3][1]['cf-turnstile-response'] == 'Z' * 120)
        self.check(self.open_mock.call_count == 1)
        self.check(self.bark.call_count == 0)

    def assertRaises(self, *args, **kwargs):
        global CHECKS
        CHECKS += 1
        return super().assertRaises(*args, **kwargs)

    def test_second_empty_solver_and_retry_cap(self):
        self.solver.side_effect = ['A' * 120, '']
        self.scenario([('/login', False, 200, login()),
                       ('/login', True, 200, '<p>验证失败或已过期</p>'),
                       ('/login', False, 200, login('NEW', 'NEW_CSRF'))])
        self.check(daily.main(no_notify=True) == 5)
        self.check(len(self.calls) == 3)
        self.solver.side_effect = ['A' * 120, 'Z' * 120]
        self.scenario([('/login', False, 200, login()),
                       ('/login', True, 200, '<p>验证失败或已过期</p>'),
                       ('/login', False, 200, login('NEW', 'NEW_CSRF')),
                       ('/login', True, 200, '<p>验证失败或已过期</p>')])
        self.check(daily.main(no_notify=True) == 5)
        self.check(self.solver.call_count == 4)

    def test_missing_balance_and_missing_form_fail_closed(self):
        for page, expected in ((growth(None), 9), (growth(16, form=False), 8)):
            with self.subTest(expected=expected):
                self.scenario(self.sequence(before=page)[:3])
                self.check(daily.main(no_notify=True) == expected)
        self.scenario(self.sequence(after=growth(None, True)))
        self.check(daily.main(no_notify=True) == 9)
        self.check(self.bark.call_count == 0)

    def test_cached_checkin_saves_both_confirmed_reads_without_login(self):
        self.cached()
        pending = self.scenario(self.sequence()[2:], True)
        with patch.object(daily, 'save_cookies', wraps=daily.save_cookies) as save, \
             patch.object(daily, 'read_creds', side_effect=AssertionError('creds forbidden')):
            self.check(daily.main(no_notify=True) == 0)
            self.check(save.call_count == 2)
        self.check(not pending and self.solver.call_count == 0)
        self.check(all(path != '/login' for path, data in self.calls))
        self.check(daily.has_sid(daily.load_cookies()))

    def test_cached_login_url_on_network_error_never_reauthenticates(self):
        for status in (0, 403, 429, 500):
            self.cached()
            self.scenario([('/growth', False, status, login(), daily.BASE + '/login')], True)
            self.check(daily.main(no_notify=True) == 8)
            self.check(self.solver.call_count == 0)

    def test_growth_without_authenticated_sid_never_saved(self):
        self.scenario(self.sequence(before=growth(35, True))[:3])
        original = daily.req
        def anonymous(*args, **kwargs):
            result = original(*args, **kwargs)
            self.jar.clear()
            return result
        with patch.object(daily, 'req', side_effect=anonymous):
            self.check(daily.main(no_notify=True) == 12)
        self.check(not Path(daily.COOKIE_FILE).exists())

    def test_cache_valid_skips_login_solver_and_creds(self):
        self.cached()
        pending = self.scenario([('/growth', False, 200, growth(35, True))], True)
        with patch.object(daily, 'read_creds', side_effect=AssertionError('creds forbidden')):
            self.check(daily.main() == 0)
        self.check(not pending and self.solver.call_count == 0)
        self.check(self.calls == [('/growth', None)] and self.bark.call_count == 0)
        self.check(daily.has_sid(daily.load_cookies()))

    def test_cache_server_login_or_401_falls_back_same_jar(self):
        for status, url in ((200, daily.BASE + '/login'), (401, daily.BASE + '/growth')):
            self.cached()
            pending = self.scenario([('/growth', False, status, login(), url)] +
                                    self.sequence(before=growth(35, True))[:3], True)
            self.check(daily.main(no_notify=True) == 0)
            self.check(not pending)
            self.check(self.open_mock.call_count == self.solver.call_count)
            self.check(daily.has_sid(daily.load_cookies()))

    def test_expired_sid_is_removed_and_login_required(self):
        self.cached(time.time() - 60)
        self.check(not daily.has_sid(daily.load_cookies()))
        pending = self.scenario(self.sequence(before=growth(35, True))[:3], True)
        self.check(daily.main(no_notify=True) == 0)
        self.check(not pending and self.solver.call_count == 1)
        self.check(daily.has_sid(daily.load_cookies()))

    def test_expired_csrf_does_not_expire_sid_and_refresh_is_saved(self):
        self.cached(time.time() + 3600, time.time() - 60)
        self.check(all(c.name != '_csrf' for c in daily.load_cookies()))
        self.scenario([('/growth', False, 200, growth(35, True))], True)
        original = daily.req
        def refresh(*args, **kwargs):
            result = original(*args, **kwargs)
            self.jar.set_cookie(self.cookie('_csrf', time.time() + 86400))
            return result
        with patch.object(daily, 'req', side_effect=refresh), \
             patch.object(daily, 'read_creds', side_effect=AssertionError('creds forbidden')):
            self.check(daily.main(no_notify=True) == 0)
        self.check(self.solver.call_count == 0)
        self.check(any(c.name == '_csrf' for c in daily.load_cookies()))

    def test_cached_transient_and_structure_failures_never_login(self):
        cases = [(s, growth(35, True)) for s in (0, 403, 429, 500, 502, 503)]
        cases += [(200, growth(35, True, logged=False)), (200, growth(35, form=False)),
                  (200, growth(35, True).replace('name="_csrf"', 'name="other"'))]
        for status, body in cases:
            self.cached()
            original = Path(daily.COOKIE_FILE).read_bytes()
            self.scenario([('/growth', False, status, body)], True)
            with patch.object(daily, 'read_creds', side_effect=AssertionError('creds forbidden')):
                self.check(daily.main(no_notify=True) in (8, 9))
            self.check(self.solver.call_count == 0 and self.bark.call_count == 0)
            self.check(Path(daily.COOKIE_FILE).read_bytes() == original)

    def test_cache_without_sid_logs_in(self):
        jar = self.cached()
        jar.clear('1a2x.com', '/', '__Host-nc.sid')
        jar.save(ignore_discard=True)
        self.scenario(self.sequence(before=growth(35, True))[:3], True)
        self.check(daily.main(no_notify=True) == 0)
        self.check(self.solver.call_count == 1)

    def test_cache_atomic_private_roundtrip_and_no_values_logged(self):
        jar = self.cached()
        original_inode = Path(daily.COOKIE_FILE).stat().st_ino
        with patch.object(daily.os, 'replace', wraps=os.replace) as replace:
            daily.save_cookies(jar)
            self.check(replace.call_count == 1)
        info = Path(daily.COOKIE_FILE).stat()
        self.check(info.st_ino != original_inode and (info.st_mode & 0o777) == 0o600)
        self.check((self.home.stat().st_mode & 0o777) == 0o700)
        loaded = daily.load_cookies()
        self.check(daily.has_sid(loaded))
        self.check([(c.name, c.value) for c in loaded] == [(c.name, c.value) for c in jar])
        self.check(not list(self.home.glob('.cookies-*.tmp')))
        self.check(all(c.value not in '\n'.join(self.messages) for c in jar))

    def test_cache_corrupt_permissions_symlinks_and_owner_fail_closed(self):
        path = Path(daily.COOKIE_FILE)
        path.write_text('malformed cache')
        path.chmod(0o600)
        self.check(daily.main(no_notify=True) == 12)
        self.cached()
        path.chmod(0o644)
        self.check(daily.main(no_notify=True) == 12)
        path.unlink()
        path.symlink_to(self.creds)
        self.check(daily.main(no_notify=True) == 12)
        path.unlink()
        self.cached()
        with patch.object(daily.os, 'getuid', return_value=os.getuid() + 1):
            self.check(daily.main(no_notify=True) == 12)
        self.home.chmod(0o755)
        self.check(daily.main(no_notify=True) == 12)
        self.home.chmod(0o700)
        alias = self.home / 'directory-alias'
        alias.symlink_to(self.home, target_is_directory=True)
        with patch.object(daily, 'COOKIE_FILE', str(alias / 'cookies.lwp')):
            self.check(daily.main(no_notify=True) == 12)
        self.check(self.open_mock.call_count == 0 and self.solver.call_count == 0)

    def test_cache_save_failure_is_explicit_and_preserves_original(self):
        self.cached()
        original = Path(daily.COOKIE_FILE).read_bytes()
        self.scenario([('/growth', False, 200, growth(35, True))], True)
        with patch.object(daily.os, 'replace', side_effect=OSError('synthetic failure')):
            self.check(daily.main() == 12)
        self.check(Path(daily.COOKIE_FILE).read_bytes() == original)
        self.check(self.bark.call_count == 1 and self.solver.call_count == 0)
        self.check(not list(self.home.glob('.cookies-*.tmp')))

    def test_failed_fallback_does_not_overwrite_cache(self):
        self.cached()
        original = Path(daily.COOKIE_FILE).read_bytes()
        self.scenario([('/growth', False, 200, login(), daily.BASE + '/login'),
                       ('/login', False, 200, login()),
                       ('/login', True, 200, '<p>账户不存在或者密码错误</p>')], True)
        self.check(daily.main(no_notify=True) == 6)
        self.check(Path(daily.COOKIE_FILE).read_bytes() == original)

    def test_post_login_redirect_to_login_never_saves_authjar(self):
        seq = self.sequence(before=growth(35, True))[:3]
        seq[-1] += (daily.BASE + '/login',)
        self.scenario(seq)
        self.check(daily.main(no_notify=True) == 8)
        self.check(not Path(daily.COOKIE_FILE).exists())

    def test_balance_is_scoped_and_never_inferred(self):
        self.check(daily.metric('<section data-member-metric="bananas"></section><dd>999</dd>') is None)
        self.check(daily.metric('<section data-member-metric="bananas"><dd>unknown</dd></section>') is None)
        self.check(daily.metric('<section data-member-metric="bananas"><dd><span>1,234</span></dd></section>') == 1234)

    def test_new_layout_real_balance_structure(self):
        html = '<div class="growth-metrics"><div class="growth-balance"><span>当前香蕉</span><strong><i data-lucide="banana"></i>35</strong></div><div class="growth-like-budget"><strong>3</strong></div></div>'
        self.check(daily.metric(html) == 35)
        self.check(daily.metric('<strong>999</strong>') is None)
        self.check(daily.metric(html.replace('growth-balance', 'not-growth-balance')) is None)
        self.check(daily.metric(html.replace('>35<', '>unknown<')) is None)
        self.check(daily.metric(html + html.replace('>35<', '>999<')) is None)

    def test_new_layout_full_checkin(self):
        def new_growth(balance, done=False):
            old = '<section data-member-metric="bananas"><dt>香蕉</dt><dd>%s</dd></section>' % balance
            new = '<div class="growth-balance"><span>当前香蕉</span><strong><i></i>%s</strong></div>' % balance
            return growth(balance, done).replace(old, new)
        self.scenario(self.sequence(before=new_growth(35), after=new_growth(40, True)))
        self.check(daily.main() == 0)
        self.check(self.bark.call_count == 1)
        self.check('40' in self.bark.call_args.args[1] and '+5' in self.bark.call_args.args[1])

    def test_readback_needs_login_and_exact_form(self):
        for page in (growth(21, True, logged=False),
                     growth(21, True).replace('daily-checkin', 'not-daily-checkin'),
                     growth(21, True).replace('/growth/checkin', '/other'),
                     growth(21, True).replace('method="post"', 'method="get"')):
            with self.subTest(page_kind='invalid structural marker'):
                self.scenario(self.sequence(after=page))
                self.check(daily.main(no_notify=True) == 11)
        self.check(self.bark.call_count == 0)

    def test_static_and_unrelated_validation_text_not_credential_error(self):
        seq = self.sequence()
        seq[1] = ('/login', True, 200, '<p>请先完成人机验证</p><p>其他验证说明：失败次数</p>')
        self.scenario(seq)
        self.check(daily.main(no_notify=True) == 0)
        self.check(self.solver.call_count == 1)
        self.check(self.bark.call_count == 0)

    def test_bad_checkin_http_does_not_push_success(self):
        self.scenario(self.sequence(post_status=500)[:4])
        self.check(daily.main(no_notify=True) == 10)
        self.check(self.bark.call_count == 0)

    def test_bark_requires_http200_and_integer_code200(self):
        for status, body, expected in ((200, b'{"code":200}', True),
                                       (200, b'{"code":400}', False),
                                       (500, b'{"code":200}', False),
                                       (200, b'{"code":"200"}', False),
                                       (200, b'not-json', False)):
            with patch('urllib.request.urlopen', return_value=Response(status, body)) as transport:
                self.check(REAL_NOTIFY('synthetic title', 'synthetic message') is expected)
                self.check(transport.call_count == 1)
        with patch('urllib.request.urlopen', side_effect=RuntimeError('URL/SYNTHETIC_BARK_KEY')):
            self.check(REAL_NOTIFY('synthetic', 'synthetic') is False)
        self.check('SYNTHETIC_BARK_KEY' not in '\n'.join(self.messages))

    def test_solver_redacts_stdout_stderr_and_fails_closed(self):
        secret = 'SYNTHETIC_BINDING_CSRF_SECRET'
        with patch.object(daily.tempfile, 'mkdtemp', return_value=str(self.home)), \
             patch.object(daily.shutil, 'rmtree') as cleanup, \
             patch('subprocess.run', return_value=subprocess.CompletedProcess([], 0, 'T' * 120,
                                                                              secret + ' ' + 'T' * 120)):
            self.check(REAL_SOLVE(secret) == 'T' * 120)
        with patch.object(daily.tempfile, 'mkdtemp', return_value=str(self.home)), \
             patch.object(daily.shutil, 'rmtree') as cleanup, \
             patch('subprocess.run', return_value=subprocess.CompletedProcess([], 1, 'Z' * 120, secret)):
            self.check(REAL_SOLVE(secret) == '')
        with patch.object(daily.tempfile, 'mkdtemp', return_value=str(self.home)), \
             patch.object(daily.shutil, 'rmtree') as cleanup, \
             patch('subprocess.run', side_effect=subprocess.TimeoutExpired(secret, 240, output=secret)):
            self.check(REAL_SOLVE(secret) == '')
        self.check(cleanup.call_count == 1)
        self.check(cleanup.call_args.args[0] == str(self.home))
        text = '\n'.join(self.messages)
        self.check(secret not in text and 'T' * 12 not in text and 'Z' * 12 not in text)

    def test_request_error_does_not_leak_url_or_password(self):
        secret = 'SYNTHETIC_PASSWORD_KEY_TOKEN'
        opener = Mock()
        opener.open.side_effect = RuntimeError('https://example.invalid/' + secret)
        status, body, url = daily.req(opener, '/login', {'password': secret}, retries=2)
        self.check(status == 0 and body == '')
        self.check(opener.open.call_count == 1)
        self.check(secret not in '\n'.join(self.messages))
        self.check('https://' not in '\n'.join(self.messages))

    def test_tls_verifies_and_ipv4_override_is_absent(self):
        self.check(daily.CTX.verify_mode == ssl.CERT_REQUIRED)
        self.check(daily.CTX.check_hostname)
        source = SOURCE.read_text(encoding='utf-8')
        self.check('A2X_V4' not in source and '_create_unverified_context' not in source)

    def test_run_lock_and_argparse_no_notify(self):
        import fcntl
        with patch.object(daily, 'setup_logging'), patch.object(daily, 'main', return_value=0) as main:
            self.check(daily.run(['--no-notify']) == 0)
            self.check(main.call_args.kwargs == {'no_notify': True})
            with (self.home / 'daily.lock').open('a') as held:
                fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
                self.check(daily.run(['--no-notify']) == 0)
                self.check(main.call_count == 1)

    def test_rotating_log_actual_file_and_stdout(self):
        output = io.StringIO()
        with redirect_stdout(output):
            daily.setup_logging()
            daily.LOGGER.info('offline rotation fixture')
            handlers = list(daily.LOGGER.handlers)
            for handler in handlers:
                handler.flush()
        logfile = self.home / 'logs' / 'daily.log'
        self.check('offline rotation fixture' in logfile.read_text())
        self.check('offline rotation fixture' in output.getvalue())
        rotating = handlers[0]
        self.check(rotating.maxBytes == 1024 * 1024 and rotating.backupCount == 1)
        for handler in handlers:
            handler.close()
        daily.LOGGER.handlers.clear()


REAL_SOLVE = daily.solve_turnstile
REAL_NOTIFY = daily.notify

if __name__ == '__main__':
    print('SOURCE=' + str(SOURCE), flush=True)
    print('NETWORK=BLOCKED; BARK=MOCKED; CREDS=ISOLATED', flush=True)
    if FAIL_CONTROL:
        suite = unittest.defaultTestLoader.loadTestsFromName('test_success_16_to_21', DailyTests)
    else:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(DailyTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print('SUMMARY tests=%d assertions=%d failures=%d errors=%d' %
          (result.testsRun, CHECKS, len(result.failures), len(result.errors)), flush=True)
    sys.exit(0 if result.wasSuccessful() else 1)
