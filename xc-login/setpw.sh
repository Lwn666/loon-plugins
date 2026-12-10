#!/bin/bash
# 交互式写入星驰API 登录密码（不回显、不落 shell 历史）
set -e
F="$HOME/xc-login/config.env"
[ -f "$F" ] || { echo "缺少 $F"; exit 1; }
read -s -p "请输入星驰API 登录密码: " P; echo
[ -n "$P" ] || { echo "密码为空，未改动"; exit 1; }
python3 - "$F" "$P" <<'PY'
import re, sys
f, p = sys.argv[1], sys.argv[2]
s = open(f).read()
line = 'XC_PASSWORD=' + p
if re.search(r'^XC_PASSWORD=.*$', s, re.M):
    s = re.sub(r'^XC_PASSWORD=.*$', lambda m: line, s, flags=re.M)
else:
    s = s.rstrip('\n') + '\n' + line + '\n'
open(f, 'w').write(s)
PY
chmod 600 "$F"
unset P
echo "已写入 $F（600）。下一步：bash ~/xc-login/run.sh"
