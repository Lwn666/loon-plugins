# 1A2X 服务器端签到（bb1）

bb1 上常驻的 1A2X 每日签到脚本，与同目录 Loon 插件（`1a2x-capture.js` / `1a2x-signin.js`）是**两套独立实现**：插件在手机端抓 Cookie 签到，这里在服务器上账号密码登录 + 过 Turnstile。

> 归档来源：bb1 `/data/home/1a2x/`（2026-12-10 逐文件取回，内容与线上一致；仅补了本文档与 `.gitignore`）

## 文件

| 文件 | 作用 |
|---|---|
| `daily.py` | 主脚本：复用 Cookie → 失效则密码登录 → 解 Turnstile → 签到 → Bark 推送 |
| `configure.py` | 交互式录入凭据到私有文件（不打印密码，不进日志） |
| `install_schedule.py` | 校验时区为 UTC 后写入 crontab，并回读核对 |
| `live_cache_check.py` | 线上 Cookie 缓存自检（首次建缓存 / 复用判定） |
| `probe_balance.py`、`probe_balance_structure.py` | 余额接口探针（排障用） |
| `test_configure.py`、`tests_daily.py` | 离线单测（网络被 mock，密码用合成值） |
| `run.sh` | 带 `umask 077` + `timeout 900s` 的入口 |

## 部署

```bash
# 1. 代码
mkdir -p ~/1a2x && cp 1a2x-signin/server/*.py ~/1a2x/ && cp 1a2x-signin/server/run.sh ~/1a2x/

# 2. 凭据（交互录入，落到 600 文件：第一行邮箱、第二行密码）
mkdir -p ~/.1a2x && chmod 700 ~/.1a2x
python3 ~/1a2x/configure.py

# 3. Bark key（可留空，留空则不推送）
printf '%s' '<你的BarkKey>' > ~/.1a2x/bark_key && chmod 600 ~/.1a2x/bark_key

# 4. 共用求解模块（YesCaptcha 兜底）
sudo mkdir -p /data/home/lib && cp server-lib/yc_solve.py /data/home/lib/
export PYTHONPATH=/data/home/lib

# 5. 定时（UTC 00:05 = 北京 08:05）
5 0 * * * /usr/bin/flock -n /data/home/1a2x/cron.lock /usr/bin/timeout 900 /usr/bin/python3 /data/home/1a2x/daily.py >/dev/null 2>&1 # 1a2x-daily
```

也可以用 `install_schedule.py` 自动装 cron（会拒绝非 UTC 时区，并保留其他 cron 行）。

## 依赖

- `python3`（仅标准库）
- **cfsolve**：`/data/home/build/1a2x-cfsolve/target/release/challenge` + `profiles/safari-26-ios.json`（免费本地解 Turnstile）
- **YesCaptcha**（可选兜底）：密钥来自环境变量 `YESCAPTCHA_KEY` 或 `~/.yescaptcha_key`
- `yc_solve.py` 需在 `PYTHONPATH` 里

## 凭据与安全

- 凭据 `~/.1a2x/creds`、`~/.1a2x/bark_key`、`~/.1a2x/cookies.lwp` **只存在服务器上，不进仓库**（见 `.gitignore`）
- `daily.py` 会校验：目录必须是 `700`、文件必须是 `600` 且硬链接数为 1，否则拒绝读取
- 路径常量按 bb1 原样保留（`/data/home/...`）；迁移到别的机器时改 `daily.py` 顶部的 `HOME / CREDS / COOKIE_FILE / BARK_KEY_FILE / BIN / PROFILE`

## 测试

```bash
PYTHONPATH=server-lib python3 1a2x-signin/server/tests_daily.py   # 离线，NETWORK=BLOCKED
# 本地实测：40 个用例 / 592 条断言全过（2026-12-10）
```

`test_configure.py` 内部写死了 `/data/home/1a2x/configure.py`，只能在 bb1 上跑；归档保持与线上逐字节一致，未做路径改写。
