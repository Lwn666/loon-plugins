#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
1A2X 社区（https://1a2x.com）每日自动登录 + 签到
--------------------------------------------------
流程：
  0) 有有效 __Host-nc.sid 缓存先 GET /growth；仅明确失效才进入登录流程
  1) GET  /login                      取本次会话的 _csrf 与 Turnstile widget 的 data-binding（cData）
  2) cfsolve 解 Turnstile              --sitekey <KEY> --action login --cdata <binding> --blank-page
  3) POST /login  (identity/password/cf-turnstile-response/_csrf)  → 新 sid 落 cookie jar
  4) GET  /growth                     确认登录态 / 是否已签 / 香蕉余额
  5) POST /growth/checkin             未签则签（_csrf + return_to）
  6) 回读 /growth 确认，Bark 推结果
依赖：cfsolve 的 challenge 二进制 + profiles/safari-26-ios.json
凭证：/data/home/.1a2x/creds（第一行邮箱，第二行密码，600）
"""
import argparse
import fcntl
import logging
from logging.handlers import RotatingFileHandler
import os
import re
import ssl
import stat
import shutil
import sys
import time
import json
import tempfile
import subprocess
import urllib.parse
import urllib.request
import urllib.error
import http.cookiejar
import warnings
from html.parser import HTMLParser

BASE = "https://1a2x.com"
HOME = "/data/home/1a2x"
CREDS = "/data/home/.1a2x/creds"
COOKIE_FILE = "/data/home/.1a2x/cookies.lwp"
BARK_KEY_FILE = "/data/home/.1a2x/bark_key"
BIN = "/data/home/build/1a2x-cfsolve/target/release/challenge"
PROFILE = "/data/home/build/1a2x-cfsolve/profiles/safari-26-ios.json"
SITEKEY = "0x4AAAAAAFvnBttJauLFMrPy"
UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 "
      "(KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1")
SOLVE_TIMEOUT = 240

CTX = ssl.create_default_context()
LOGGER = logging.getLogger("1a2x.daily")
LOGGER.addHandler(logging.NullHandler())


def setup_logging():
    directory = os.path.join(HOME, "logs")
    os.makedirs(directory, mode=0o700, exist_ok=True)
    LOGGER.handlers.clear()
    LOGGER.setLevel(logging.INFO)
    LOGGER.propagate = False
    formatter = logging.Formatter("[%(asctime)s] %(message)s", "%H:%M:%S")
    for handler in (RotatingFileHandler(os.path.join(directory, "daily.log"),
                                       maxBytes=1024 * 1024, backupCount=1,
                                       encoding="utf-8"),
                    logging.StreamHandler(sys.stdout)):
        handler.setFormatter(formatter)
        LOGGER.addHandler(handler)


def log(msg):
    # Callers supply only constant stage names, status, lengths and elapsed time.
    LOGGER.info(msg)


class ConfigError(Exception):
    pass


def read_creds():
    """Validate metadata before reading; never trim the password."""
    try:
        fd = os.open(CREDS, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "r", encoding="utf-8") as source:
            info = os.fstat(source.fileno())
            if (not stat.S_ISREG(info.st_mode) or
                    stat.S_IMODE(info.st_mode) != 0o600 or
                    info.st_uid != os.getuid()):
                raise ConfigError("配置错误：凭据须为当前用户所有的600普通文件")
            lines = source.read().splitlines()
    except ConfigError:
        raise
    except (OSError, UnicodeError):
        raise ConfigError("配置错误：凭据文件缺失或不可读") from None
    if (len(lines) != 2 or not lines[0].strip() or not lines[1] or
            lines[0].strip().casefold() == "probe-no-such-user@example.com"):
        raise ConfigError("配置错误：凭据为空、格式错误或仍为占位账号")
    return lines[0].strip(), lines[1]


def notify(sub, msg):
    try:
        with open(BARK_KEY_FILE, encoding="utf-8") as source:
            key = source.read().strip()
        if not key:
            log("Bark 配置为空，跳过通知")
            return False
        url = "https://api.day.app/%s/%s/%s?group=1a2x&level=active" % (
            urllib.parse.quote(key, safe=""), urllib.parse.quote("1A2X " + sub, safe=""),
            urllib.parse.quote(msg, safe=""))
        with urllib.request.urlopen(url, timeout=15, context=CTX) as response:
            body = json.loads(response.read().decode("utf-8"))
            delivered = (response.status == 200 and isinstance(body, dict) and
                         type(body.get("code")) is int and body["code"] == 200)
        log("Bark 送达" if delivered else "Bark 未送达：响应未确认")
        return delivered
    except Exception:
        log("Bark 未送达：读取或请求失败")
        return False


def cookie_directory():
    """Pin a private directory; never follow a cache-directory symlink."""
    directory = os.path.dirname(COOKIE_FILE)
    try:
        os.mkdir(directory, 0o700)
    except FileExistsError:
        pass
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    info = os.fstat(fd)
    if stat.S_IMODE(info.st_mode) != 0o700 or info.st_uid != os.getuid():
        os.close(fd)
        raise ConfigError("Cookie缓存错误：父目录须为当前用户所有的700目录")
    return fd


def cache_metadata(info):
    if (not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o600 or
            info.st_uid != os.getuid() or info.st_nlink != 1):
        raise ConfigError("Cookie缓存错误：须为当前用户所有的600普通文件")


def has_sid(jar):
    return any(cookie.name == "__Host-nc.sid" and cookie.value and cookie.secure and
               cookie.domain == "1a2x.com" and not cookie.domain_specified and
               cookie.path == "/" and not cookie.is_expired() for cookie in jar)


def load_cookies():
    jar = http.cookiejar.LWPCookieJar(COOKIE_FILE)
    try:
        directory_fd = cookie_directory()
        try:
            try:
                fd = os.open(os.path.basename(COOKIE_FILE),
                             os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                             dir_fd=directory_fd)
            except FileNotFoundError:
                return jar
            with os.fdopen(fd, "r", encoding="utf-8") as source:
                cache_metadata(os.fstat(source.fileno()))
                # load via our verified descriptor, not the untrusted pathname.
                # cookiejar's malformed-file warning may contain cookie values.
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    jar.load("/proc/self/fd/%d" % source.fileno(),
                             ignore_discard=True, ignore_expires=False)
        finally:
            os.close(directory_fd)
    except ConfigError:
        raise
    except (OSError, ValueError, UnicodeError):
        raise ConfigError("Cookie缓存错误：文件损坏或不可安全读取") from None
    jar.clear_expired_cookies()
    return jar


def save_cookies(jar):
    """Serialize the jar itself and atomically replace only an authenticated cache."""
    if not has_sid(jar):
        raise ConfigError("Cookie保存失败：未确认有效登录Cookie")
    directory_fd = None
    temporary = None
    try:
        directory_fd = cookie_directory()
        try:
            cache_metadata(os.stat(os.path.basename(COOKIE_FILE),
                                   dir_fd=directory_fd, follow_symlinks=False))
        except FileNotFoundError:
            pass
        fd, temporary = tempfile.mkstemp(prefix=".cookies-", suffix=".tmp",
                                         dir="/proc/self/fd/%d" % directory_fd)
        with os.fdopen(fd, "w", encoding="utf-8") as target:
            os.fchmod(target.fileno(), 0o600)
            target.write("#LWP-Cookies-2.0\n")
            target.write(jar.as_lwp_str(ignore_discard=True, ignore_expires=False))
            target.flush()
            os.fsync(target.fileno())
        os.replace(os.path.basename(temporary), os.path.basename(COOKIE_FILE),
                   src_dir_fd=directory_fd, dst_dir_fd=directory_fd)
        temporary = None
        os.fsync(directory_fd)
    except (OSError, ValueError, ConfigError):
        raise ConfigError("Cookie保存失败：缓存未安全持久化") from None
    finally:
        if temporary is not None:
            os.unlink(temporary)
        if directory_fd is not None:
            os.close(directory_fd)


def opener_with_jar(cj=None):
    if cj is None:
        cj = http.cookiejar.LWPCookieJar(COOKIE_FILE)
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj),
                                      urllib.request.HTTPSHandler(context=CTX)), cj


def req(op, path, data=None, retries=2, timeout=40):
    """Return (status, body, final_url); never retry a password/checkin POST."""
    url = BASE + path
    headers = {"User-Agent": UA, "Accept": "text/html,application/xhtml+xml",
               "Accept-Language": "zh-CN,zh;q=0.9", "Referer": BASE + "/login",
               "Origin": BASE}
    body = None
    if data is not None:
        body = urllib.parse.urlencode(data).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
        retries = 0
    for i in range(retries + 1):
        try:
            request = urllib.request.Request(url, data=body, headers=headers)
            with op.open(request, timeout=timeout) as response:
                return response.status, response.read().decode("utf-8", "replace"), response.geturl()
        except urllib.error.HTTPError as error:
            content = error.read().decode("utf-8", "replace")
            log("请求 HTTP %d" % error.code)
            if error.code not in (429, 502, 503, 520, 521, 522, 524) or i == retries:
                return error.code, content, url
        except Exception:
            log("请求异常（详情不记录）")
        if i < retries:
            time.sleep(3)
    return 0, "", url


def _yescaptcha_turnstile(binding):
    """cfsolve 失效时的付费兜底（YesCaptcha TurnstileTaskProxyless + action/cData）"""
    try:
        if "/data/home/lib" not in sys.path:
            sys.path.insert(0, "/data/home/lib")
        import yc_solve
        tok, _ua = yc_solve.solve(BASE + "/login", SITEKEY, action="login", cdata=binding)
        if tok:
            log("YesCaptcha 解出 Turnstile token（%d 字符）" % len(tok))
            return tok
        log("YesCaptcha 未返回 token")
    except Exception as e:
        log("YesCaptcha 异常: %s" % str(e)[:100])
    return ""


def solve_turnstile(binding):
    """优先 cfsolve（免费），失败退 YesCaptcha"""
    tok = _cfsolve_turnstile(binding)
    if tok:
        return tok
    log("cfsolve 未解出，改用 YesCaptcha")
    return _yescaptcha_turnstile(binding)


def _cfsolve_turnstile(binding):
    out_dir = tempfile.mkdtemp(prefix="a2x-solve-")
    cmd = [BIN, "--page", BASE + "/login", out_dir, "--solve",
           "--fingerprint", PROFILE, "--sitekey", SITEKEY,
           "--action", "login", "--cdata", binding, "--blank-page"]
    log("求解开始；binding长度 %d" % len(binding))
    t0 = time.monotonic()
    try:
        process = subprocess.run(cmd, capture_output=True, text=True, timeout=SOLVE_TIMEOUT)
    except Exception:
        log("求解失败；耗时 %.0fs" % (time.monotonic() - t0))
        return ""
    finally:
        shutil.rmtree(out_dir, ignore_errors=True)
    token = (process.stdout or "").strip()
    log("求解结束；耗时 %.0fs；token长度 %d" % (time.monotonic() - t0, len(token)))
    # Solver stdout/stderr may contain credentials/tokens; never emit either.
    if process.returncode != 0 or len(token) < 100:
        log("求解失败")
        return ""
    return token


def same_path(value, expected):
    parsed = urllib.parse.urlsplit(urllib.parse.urljoin(BASE + "/", value))
    return parsed.scheme == "https" and parsed.netloc == "1a2x.com" and parsed.path == expected


class Page(HTMLParser):
    """Only structural login/checkin markers count; surrounding flash text does not."""
    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.logged = False
        self.forms = []
        self.current = None
        self.csrf = ""
        self.binding = ""
        self.text = []
        self.skip_text = 0
        self.feed(html)
        self.daily = next((form for form in self.forms
                           if "daily-checkin" in form["classes"] and
                           same_path(form["action"], "/growth/checkin") and
                           form["method"] == "post"), None)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in ("script", "style"):
            self.skip_text += 1
        if ((tag == "a" and same_path(attrs.get("href", ""), "/logout")) or
                (tag == "form" and same_path(attrs.get("action", ""), "/logout")) or
                "header-user" in attrs.get("class", "").split()):
            self.logged = True
        if tag == "form":
            self.current = {"classes": attrs.get("class", "").split(),
                            "action": attrs.get("action", ""),
                            "method": attrs.get("method", "get").lower(),
                            "csrf": "", "disabled": False, "text": []}
        if tag == "input" and attrs.get("name") == "_csrf":
            value = attrs.get("value", "")
            self.csrf = self.csrf or value
            if self.current is not None:
                self.current["csrf"] = value
        if attrs.get("data-binding"):
            self.binding = attrs["data-binding"]
        if tag == "button" and self.current is not None and "disabled" in attrs:
            self.current["disabled"] = True

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self.skip_text:
            self.skip_text -= 1
        if tag == "form" and self.current is not None:
            self.forms.append(self.current)
            self.current = None

    def handle_data(self, data):
        if self.skip_text:
            return
        self.text.append(data)
        if self.current is not None:
            self.current["text"].append(data)

    @property
    def done(self):
        return bool(self.daily and (self.daily["disabled"] or
                    "今日已签到" in "".join(self.daily["text"])))


def metric(html, name="bananas"):
    class Balance(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.stack = []
            self.values = []
            self.text = None
            self.capture_tag = None

        def handle_starttag(self, tag, attrs):
            if tag in ("area", "base", "br", "col", "embed", "hr", "img", "input",
                       "link", "meta", "param", "source", "track", "wbr"):
                return
            attrs = dict(attrs)
            target = "dd" if attrs.get("data-member-metric") == name else None
            # 2026-11-06 真页面：.growth-balance > strong，旧版仍支持指标容器内 dd。
            if name == "bananas" and "growth-balance" in attrs.get("class", "").split():
                target = "strong"
            self.stack.append((tag, target))
            if tag in ("dd", "strong") and any(marker == tag for _, marker in self.stack):
                self.text = []
                self.capture_tag = tag

        def handle_data(self, data):
            if self.text is not None:
                self.text.append(data)

        def handle_endtag(self, tag):
            if tag == self.capture_tag and self.text is not None:
                value = "".join(self.text).strip()
                self.values.append(int(value.replace(",", ""))
                                   if re.fullmatch(r"\d+(?:,\d{3})*", value) else None)
                self.text = None
                self.capture_tag = None
            for index in range(len(self.stack) - 1, -1, -1):
                if self.stack[index][0] == tag:
                    self.stack = self.stack[:index]
                    break
    balance = Balance()
    balance.feed(html)
    return balance.values[0] if len(balance.values) == 1 else None


def already_done(html):
    return Page(html).done


def csrf_of(html):
    return Page(html).csrf


def main(no_notify=False):
    log("==== 开始 ====")

    def fail(code, message):
        log(message)
        if not no_notify:
            notify("⚠️ 自动签到未完成", message)
        return code

    try:
        jar = load_cookies()
    except ConfigError as error:
        return fail(12, str(error))
    needs_login = not has_sid(jar)
    op = None
    if not needs_login:
        op, _ = opener_with_jar(jar)
        status, growth, final_url = req(op, "/growth")
        if status == 401 or (status in (200, 302, 303) and same_path(final_url, "/login")):
            needs_login = True
            log("服务端明确要求重新登录")
        else:
            page = Page(growth)
            if (status != 200 or not same_path(final_url, "/growth") or
                    not page.logged or page.daily is None):
                return fail(8, "缓存成长页未确认，未重新登录 HTTP %d" % status)
            log("复用登录Cookie")
    if needs_login:
        try:
            email, password = read_creds()
        except ConfigError as error:
            log(str(error))
            return 2
        if op is None:
            op, _ = opener_with_jar(jar)
        # At most two solves. A rejected token needs fresh fields in this same jar.
        for attempt in range(2):
            status, html, _ = req(op, "/login")
            if status != 200:
                return fail(3, "登录页异常 HTTP %d" % status)
            login = Page(html)
            if not login.binding or not login.csrf:
                return fail(4, "登录页结构变化：缺少会话字段")
            log("登录页字段长度：binding %d；csrf %d" %
                (len(login.binding), len(login.csrf)))
            token = solve_turnstile(login.binding)
            if not token:
                return fail(5, "求解失败，未提交登录")
            log("提交登录")
            status, response, _ = req(op, "/login", {
                "_csrf": login.csrf, "identity": email, "password": password,
                "cf-turnstile-response": token}, retries=0)
            text = "".join(Page(response).text)
            if "账户不存在或者密码错误" in text:
                return fail(6, "认证错误：账户不存在或者密码错误")
            rejected = ("验证失败或已过期" in text or "Verification failed" in text)
            if status in (200, 400) and rejected:
                if attempt == 0:
                    log("验证码被拒；重新获取登录页后仅重试一次")
                    continue
                return fail(5, "验证码被拒；重试次数已用完")
            if status not in (200, 302, 303):
                return fail(7, "登录请求异常 HTTP %d" % status)
            break
        status, growth, final_url = req(op, "/growth")
        page = Page(growth)
    log("成长页 HTTP %d；登录标志 %s；签到表单 %s" %
        (status, page.logged, page.daily is not None))
    if (status != 200 or not same_path(final_url, "/growth") or
            not page.logged or page.daily is None):
        return fail(8, "登录态或成长页结构未确认 HTTP %d" % status)
    before = metric(growth)
    if before is None:
        return fail(9, "成长页结构变化：缺少香蕉余额")
    if not page.daily["csrf"]:
        return fail(9, "签到表单结构变化：缺少CSRF")
    try:
        save_cookies(jar)
    except ConfigError as error:
        return fail(12, str(error))
    log("登录态确认；当前香蕉 %d" % before)
    if page.done:
        log("今日已签到，跳过且不通知")
        return 0
    if not page.daily["csrf"]:
        return fail(9, "签到表单结构变化：缺少CSRF")
    log("提交签到")
    status, response, _ = req(op, "/growth/checkin", {
        "_csrf": page.daily["csrf"], "return_to": "/growth"}, retries=0)
    if status not in (200, 302, 303):
        return fail(10, "签到请求异常 HTTP %d" % status)
    if "Invalid form token" in response or "表单已过期" in response:
        return fail(10, "签到表单令牌失效")
    status, after, final_url = req(op, "/growth")
    confirmed = Page(after)
    log("签到回读 HTTP %d；登录标志 %s；表单已签 %s" %
        (status, confirmed.logged, confirmed.done))
    if (status != 200 or not same_path(final_url, "/growth") or
            not confirmed.logged or not confirmed.done or not confirmed.daily["csrf"]):
        return fail(11, "签到回读未确认 HTTP %d" % status)
    balance = metric(after)
    if balance is None:
        return fail(9, "签到回读结构变化：缺少香蕉余额")
    try:
        save_cookies(jar)
    except ConfigError as error:
        return fail(12, str(error))
    log("签到成功；香蕉 %d；变动 %+d" % (balance, balance - before))
    if not no_notify:
        notify("✅ 签到成功", "香蕉 %d（%+d）" % (balance, balance - before))
    return 0


def run(argv=None):
    parser = argparse.ArgumentParser(description="1A2X 每日登录签到")
    parser.add_argument("--no-notify", action="store_true", help="禁用所有Bark通知")
    args = parser.parse_args(argv)
    os.umask(0o077)
    setup_logging()
    try:
        with open(os.path.join(HOME, "daily.lock"), "a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                log("已有任务运行，跳过")
                return 0
            try:
                code = main(no_notify=args.no_notify)
            except Exception:
                log("脚本异常（详情不记录）")
                code = 99
            log("退出码 %d" % code)
            return code
    except OSError:
        log("任务锁不可用，未运行")
        return 98


if __name__ == "__main__":
    sys.exit(run())
