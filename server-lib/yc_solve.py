#!/usr/bin/env python3
"""YesCaptcha Turnstile 兜底（标准库）

    import sys; sys.path.insert(0, "/data/home/lib")
    from yc_solve import solve
    tok, ua = solve(page_url, sitekey, action="login", cdata=binding)

密钥：环境变量 YESCAPTCHA_KEY 或 ~/.yescaptcha_key（600）。
失败抛异常或返回 ("", None)；调用方决定是否继续降级。
"""
import json
import os
import time
import urllib.request

API = os.environ.get("YESCAPTCHA_API", "https://api.yescaptcha.com")
KEY_FILE = os.path.expanduser("~/.yescaptcha_key")


def _key():
    k = (os.environ.get("YESCAPTCHA_KEY") or "").strip()
    if not k and os.path.exists(KEY_FILE):
        k = open(KEY_FILE).read().strip()
    if not k:
        raise RuntimeError("缺少 YesCaptcha clientKey")
    return k


def _post(path, obj, timeout=30):
    req = urllib.request.Request(API + path, data=json.dumps(obj).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode() or "{}")


def balance():
    j = _post("/getBalance", {"clientKey": _key()})
    if j.get("errorId"):
        raise RuntimeError("%s %s" % (j.get("errorCode"), j.get("errorDescription")))
    return j.get("balance")


def solve(page_url, sitekey, action=None, cdata=None, task_type="TurnstileTaskProxyless", budget=150):
    task = {"type": task_type, "websiteURL": page_url, "websiteKey": sitekey}
    if action:
        task["pageAction"] = action
    if cdata:
        task["data"] = cdata

    j = _post("/createTask", {"clientKey": _key(), "task": task})
    if j.get("errorId"):
        raise RuntimeError("createTask: %s %s" % (j.get("errorCode"), j.get("errorDescription")))
    tid = j.get("taskId")
    if not tid:
        raise RuntimeError("createTask 无 taskId")

    t0 = time.time()
    while time.time() - t0 < budget:
        time.sleep(4)
        j = _post("/getTaskResult", {"clientKey": _key(), "taskId": tid})
        if j.get("errorId"):
            raise RuntimeError("getTaskResult: %s %s" % (j.get("errorCode"), j.get("errorDescription")))
        if j.get("status") == "ready":
            sol = j.get("solution") or {}
            tok = sol.get("token") or sol.get("gRecaptchaResponse")
            if not tok:
                raise RuntimeError("ready 但无 token")
            return tok, sol.get("userAgent")
    raise RuntimeError("求解超时 %ss" % budget)


if __name__ == "__main__":
    import sys
    if len(sys.argv) >= 3:
        t, ua = solve(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None,
                      sys.argv[4] if len(sys.argv) > 4 else None)
        print("token_len=%d ua=%s" % (len(t), (ua or "")[:40]))
    else:
        print("balance", balance())
