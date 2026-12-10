#!/usr/bin/env python3
"""星驰API 公益站 —— 自动签到（bb1）

流程：
  1. 用 rt.txt 的 refresh_token 换 access_token
  2. GET/POST /user/checkin
  3. rt 失效 → 账号密码登录（cfsolve 解 Turnstile，失败退回真窗口 Chromium）→ 新 rt → 再签
  4. 结果写日志并推 Bark（已签到静默）

配置：~/xc-login/config.env（XC_EMAIL / XC_PASSWORD）+ ~/xc-login/bark_key
"""
import json
import os
import shutil
import ssl
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from urllib.parse import quote

HOME = os.path.expanduser("~")
DIR = os.path.join(HOME, "xc-login")
CFG = os.path.join(DIR, "config.env")
RTF = os.path.join(DIR, "rt.txt")
LOG = os.path.join(DIR, "signin.log")
LOGIN_JS = os.path.join(DIR, "xc-login.js")
BARK_KEY_FILE = os.path.join(DIR, "bark_key")

BASE = "https://api.xingchiapi.com/api/v1"
LOGIN_PAGE = "https://api.xingchiapi.com/login"
SITEKEY = "0x4AAAAAAF9rGuWcH0qXc1BK"
CFSOLVE_BIN = "/data/home/build/1a2x-cfsolve/target/release/challenge"
CFSOLVE_PROFILE = "/data/home/build/1a2x-cfsolve/profiles/safari-26-ios.json"

UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 "
      "(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")
CTX = ssl._create_unverified_context()


BJ_TZ = timezone(timedelta(hours=8))


def bj(fmt="%Y-%m-%d %H:%M:%S"):
    """北京时间（bb1 是 UTC）"""
    return datetime.now(BJ_TZ).strftime(fmt)


def log(msg):
    line = "%s %s" % (bj(), msg)
    print(line)
    try:
        with open(LOG, "a") as f:
            f.write(line + "\n")
    except Exception:
        pass


def load_cfg():
    cfg = {"XC_EMAIL": "", "XC_PASSWORD": "", "XC_BARK": ""}
    if os.path.exists(CFG):
        for raw in open(CFG):
            raw = raw.strip()
            if not raw or raw.startswith("#") or "=" not in raw:
                continue
            k, v = raw.split("=", 1)
            cfg[k.strip()] = v.strip().strip('"').strip("'")
    for k in cfg:
        if os.environ.get(k):
            cfg[k] = os.environ[k]
    return cfg


def http(method, path, body=None, token=None, timeout=25):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Accept": "application/json", "User-Agent": UA}
    if data:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or "{}")
        except Exception:
            return e.code, {}
    except Exception as e:
        return -1, {"error": str(e)}


def bark_url(key, title, body):
    key = key.strip()
    base = key.rstrip("/") if key.startswith("http") else ("https://api.day.app/" + quote(key, safe=""))
    return "%s/%s/%s?group=xingchiapi&level=timeSensitive" % (base, quote(title, safe=""), quote(body, safe=""))


def notify(cfg, title, body):
    key = ""
    try:
        if os.path.exists(BARK_KEY_FILE):
            key = open(BARK_KEY_FILE).read().strip()
    except Exception:
        key = ""
    if not key:
        key = (cfg.get("XC_BARK") or "").strip()
    if not key:
        return
    stamp = bj("%m-%d")
    url = bark_url(key, "星驰API %s %s" % (stamp, title), body)
    try:
        with urllib.request.urlopen(url, timeout=15, context=CTX) as r:
            j = json.loads(r.read().decode() or "{}")
            ok = r.status == 200 and isinstance(j, dict) and j.get("code") == 200
        log("Bark 送达" if ok else "Bark 未确认送达")
    except Exception as e:
        log("Bark 推送失败: %s" % e)


def read_rt():
    if not os.path.exists(RTF):
        return ""
    return open(RTF).read().strip()


def save_rt(rt):
    with open(RTF, "w") as f:
        f.write(rt)
    os.chmod(RTF, 0o600)


def refresh(rt):
    st, j = http("POST", "/auth/refresh", {"refresh_token": rt})
    d = j.get("data") or {}
    if st == 200 and d.get("access_token"):
        return d["access_token"], d.get("refresh_token") or rt
    log("refresh 失败 HTTP %s %s" % (st, j.get("message") or j.get("reason") or ""))
    return None, None


def _yescaptcha_turnstile():
    """cfsolve 失效时的付费兜底（YesCaptcha TurnstileTaskProxyless）"""
    try:
        if "/data/home/lib" not in sys.path:
            sys.path.insert(0, "/data/home/lib")
        import yc_solve
        tok, _ua = yc_solve.solve(LOGIN_PAGE, SITEKEY)
        if tok:
            log("YesCaptcha 解出 Turnstile token（%d 字符）" % len(tok))
            return tok
        log("YesCaptcha 未返回 token")
    except Exception as e:
        log("YesCaptcha 异常: %s" % str(e)[:100])
    return ""


def solve_turnstile():
    """优先 cfsolve（免费），失败退 YesCaptcha"""
    tok = _cfsolve_turnstile()
    if tok:
        return tok
    log("cfsolve 未解出，改用 YesCaptcha")
    return _yescaptcha_turnstile()


def _cfsolve_turnstile():
    """cfsolve 解 Turnstile，约 1-3 秒，不需要浏览器"""
    if not os.path.exists(CFSOLVE_BIN):
        log("求解器不存在: %s" % CFSOLVE_BIN)
        return ""
    out_dir = tempfile.mkdtemp(prefix="xcsolve-")
    try:
        cmd = [CFSOLVE_BIN, "--page", LOGIN_PAGE, out_dir, "--solve",
               "--fingerprint", CFSOLVE_PROFILE, "--sitekey", SITEKEY, "--blank-page"]
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        tok = (p.stdout or "").strip()
        if p.returncode == 0 and len(tok) > 100:
            log("求解器解出 Turnstile token（%d 字符）" % len(tok))
            return tok
        err = (p.stderr or "").strip().splitlines()
        log("求解器失败 rc=%s %s" % (p.returncode, (err[-1][:120] if err else "")))
        return ""
    except Exception as e:
        log("求解器异常: %s" % e)
        return ""
    finally:
        shutil.rmtree(out_dir, ignore_errors=True)


def browser_login(cfg):
    """兜底：真窗口 Chromium 过 Turnstile"""
    email = cfg.get("XC_EMAIL")
    pw = cfg.get("XC_PASSWORD")
    if not email or not pw:
        log("缺少账号密码，无法重新登录")
        return ""
    if not os.path.exists(LOGIN_JS):
        log("缺少 %s" % LOGIN_JS)
        return ""
    log("改用浏览器登录（Xvfb + Chromium）")
    env = dict(os.environ, PW=pw, XC_OUT=RTF)
    cmd = ["xvfb-run", "-a", "--server-args=-screen 0 1440x950x24", "node", LOGIN_JS, email]
    try:
        p = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=240, cwd=DIR)
    except subprocess.TimeoutExpired:
        log("浏览器登录超时")
        return ""
    for line in (p.stdout or "").splitlines():
        if line.startswith("ERR "):
            log("浏览器登录失败: " + line[4:])
    rt = read_rt()
    if rt:
        log("浏览器登录成功，已取得新 rt（%d 字符）" % len(rt))
    return rt


def password_login(cfg):
    """返回 (access_token, refresh_token)，两者可能为空"""
    email = cfg.get("XC_EMAIL")
    pw = cfg.get("XC_PASSWORD")
    if not email or not pw:
        log("缺少账号密码，无法重新登录")
        return None, ""
    tok = solve_turnstile()
    if tok:
        st, j = http("POST", "/auth/login",
                     {"email": email, "password": pw, "turnstile_token": tok})
        d = j.get("data") or {}
        if st == 200 and d.get("refresh_token"):
            save_rt(d["refresh_token"])
            log("密码登录成功（求解器路径）")
            return d.get("access_token"), d["refresh_token"]
        log("求解器登录失败 HTTP %s %s" % (st, j.get("message") or j.get("reason") or ""))
    rt = browser_login(cfg)
    return None, rt


def do_checkin(at):
    st, j = http("GET", "/user/checkin", token=at)
    if st != 200:
        return st, j
    d = j.get("data") or {}
    if d.get("claimed_today"):
        return st, {"already": True, "data": d}
    st2, j2 = http("POST", "/user/checkin", {}, token=at)
    j2["data"] = j2.get("data") or {}
    j2["data"].setdefault("status", d)
    return st2, j2


def main():
    cfg = load_cfg()
    rt = read_rt()
    at, tried_login = None, False

    for _ in range(3):
        if rt:
            at, new_rt = refresh(rt)
            if at:
                if new_rt and new_rt != rt:
                    save_rt(new_rt)
                rt = new_rt or rt
                break
        if tried_login:
            break
        tried_login = True
        at, rt = password_login(cfg)
        if at:
            break
        if not rt:
            break

    if not at:
        log("没有可用的 access_token，放弃")
        notify(cfg, "签到失败", "令牌续期与密码登录都失败，详见 bb1 ~/xc-login/signin.log")
        return 1

    st, j = do_checkin(at)
    if st in (401, 403):
        log("签到时鉴权失效，重新登录后重试")
        at2, rt2 = password_login(cfg)
        if not at2 and rt2:
            at2, _ = refresh(rt2)
        if at2:
            st, j = do_checkin(at2)

    d = j.get("data") or {}
    if st == 200 and j.get("already"):
        log("今天已签到（%s），静默" % (d.get("last_checkin_date") or "-"))
        return 0
    if st == 200 and (j.get("code") in (0, 200)):
        s = d.get("status") or {}
        log("签到成功 +%s 累计 %s 天 余额 %s" % (d.get("amount"), s.get("total_count"), d.get("new_balance")))
        notify(cfg, "签到成功 +%s" % d.get("amount"),
               "累计 %s 天 / 共 %s｜余额 %s" % (s.get("total_count"), s.get("total_amount"), d.get("new_balance")))
        return 0
    if st == 409 or j.get("reason") == "CHECKIN_ALREADY_CLAIMED":
        log("已签到（409），静默")
        return 0
    log("签到失败 HTTP %s %s" % (st, j.get("message") or j.get("reason") or ""))
    notify(cfg, "签到失败", "HTTP %s %s" % (st, j.get("message") or ""))
    return 1


if __name__ == "__main__":
    sys.exit(main())
