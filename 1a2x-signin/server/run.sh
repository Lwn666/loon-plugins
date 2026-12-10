#!/bin/sh
set -eu
umask 077
cd /data/home/1a2x
exec /usr/bin/timeout --signal=TERM --kill-after=10s 900s /usr/bin/python3 /data/home/1a2x/daily.py "$@"
