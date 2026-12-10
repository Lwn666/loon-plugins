#!/bin/bash
# 跑一次星驰API 签到（rt 失效会自动用密码重登）
cd "$HOME/xc-login" || exit 1
exec python3 xc-signin.py
