#!/usr/bin/env python3
"""仅在首次真实验收成功后安装 1A2X 日程，保留其他 cron。"""
import datetime
import pathlib
import subprocess
from zoneinfo import ZoneInfo

LOCAL_SCRIPT = pathlib.Path('/data/home/1a2x/daily.py')
if not LOCAL_SCRIPT.is_file() or LOCAL_SCRIPT.stat().st_size == 0:
    raise SystemExit('签到产物不存在或为空；未安装日程。')
zone = subprocess.run(['timedatectl', 'show', '-p', 'Timezone', '--value'], capture_output=True, text=True, check=True).stdout.strip()
if zone not in ('Etc/UTC', 'UTC'):
    raise SystemExit('系统时区不是 UTC；未安装日程，以免时间错位。')
p = subprocess.run(['crontab', '-l'], capture_output=True, text=True)
if p.returncode != 0 and 'no crontab' not in p.stderr.lower():
    raise SystemExit('读取 crontab 失败；未覆盖日程。')
lines = [s for s in p.stdout.splitlines() if '/data/home/1a2x/daily.py' not in s and not s.startswith('# 1A2X 暂停') and '1a2x-daily' not in s]
row = '5 0 * * * /usr/bin/flock -n /data/home/1a2x/cron.lock /usr/bin/timeout 900 /usr/bin/python3 /data/home/1a2x/daily.py >/dev/null 2>&1 # 1a2x-daily'
lines.append(row)
subprocess.run(['crontab', '-'], input='\n'.join(lines) + '\n', text=True, check=True)
actual = subprocess.run(['crontab', '-l'], capture_output=True, text=True, check=True).stdout
if row not in actual.splitlines():
    raise SystemExit('cron 回读不匹配。')
now = datetime.datetime.now(datetime.timezone.utc)
fire = now.replace(hour=0, minute=5, second=0, microsecond=0)
if fire <= now:
    fire += datetime.timedelta(days=1)
print('已安装并回读：' + row)
print('下次执行（北京时间）：' + fire.astimezone(ZoneInfo('Asia/Shanghai')).isoformat())
