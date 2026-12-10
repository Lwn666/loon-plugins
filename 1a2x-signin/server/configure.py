#!/usr/bin/env python3
"""在 SSH 终端安全录入凭据，不打印密码或将其放到命令行。"""
import getpass
import os
import pathlib
import tempfile

DEST = pathlib.Path('/data/home/.1a2x/creds')

def main():
    if not os.isatty(0):
        raise SystemExit('需要交互终端：ssh -t bb1 python3 /data/home/1a2x/configure.py')
    print('凭据仅保存到 bb1 私有文件，不发送到对话或日志。')
    email = input('1A2X 登录邮箱：').strip()
    if '@' not in email or '\n' in email or '\r' in email or email == 'probe-no-such-user@example.com':
        raise SystemExit('邮箱格式无效，未保存。')
    password = getpass.getpass('1A2X 密码（隐藏输入）：')
    confirm = getpass.getpass('再次输入密码：')
    if not password or '\n' in password or '\r' in password or password != confirm:
        raise SystemExit('密码为空、包含换行或两次输入不同，未保存。')
    os.umask(0o077)
    DEST.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(DEST.parent, 0o700)
    fd, temp = tempfile.mkstemp(prefix='.creds-', dir=DEST.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(email + '\n' + password + '\n')
            f.flush()
            os.fsync(f.fileno())
        os.chmod(temp, 0o600)
        os.replace(temp, DEST)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)
    print('已保存凭据（权限 600）。定时任务仍暂停，待首次真实登录签到验证后启用。')

if __name__ == '__main__':
    try:
        main()
    except (EOFError, KeyboardInterrupt):
        raise SystemExit('\n已取消，未保存。')
