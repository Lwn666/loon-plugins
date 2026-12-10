# 星驰API 服务器端签到（bb1）

星驰API 公益站（`api.xingchiapi.com`）每日自动签到。纯服务器端脚本，**不是 Loon 插件**。

> 归档来源：bb1 `/data/home/xc-login/`（2026-12-10 逐文件取回）
> 脱敏：`xc-login.js` 里原本写死的登录邮箱已删除，改为从 `XC_EMAIL` 环境变量或命令行参数读取。

## 流程

1. 用 `rt.txt` 里的 `refresh_token` 换 `access_token`
2. `GET /user/checkin` 查状态，未签到则 `POST /user/checkin`
3. `refresh_token` 失效 → 账号密码重新登录（cfsolve 解 Turnstile；失败退回真窗口 Chromium + Xvfb 点一次复选框）→ 新 rt → 再签
4. 结果写 `signin.log` 并推 Bark；已签到静默

## 文件

| 文件 | 作用 |
|---|---|
| `xc-signin.py` | 签到主脚本 |
| `xc-login.js` | 浏览器兜底登录（Xvfb + Chromium，从 `XC_EMAIL`/`PW` 读凭据） |
| `diag.py` | 诊断：刷新 token 状态、查签到接口 |
| `test-signin.py` | 离线单测（假 HTTP） |
| `setpw.sh` | 交互式更新 `config.env` 里的 `XC_PASSWORD`（不回显） |
| `package.json` | `puppeteer-core` 依赖（`xc-login.js` 用） |
| `run.sh` | 入口 |

## 配置（均在服务器本地，不入库）

`~/xc-login/config.env`（600）：

```
XC_EMAIL=<你的邮箱>
XC_PASSWORD=<你的密码>
XC_BARK=<可留空>
```

`~/xc-login/rt.txt`（600）：refresh_token，脚本会自动轮换写回。
`~/xc-login/bark_key`（600，可选）：Bark 推送 key。

## 部署

```bash
mkdir -p ~/xc-login && cp xc-login/*.py xc-login/*.js xc-login/package.json xc-login/*.sh ~/xc-login/
cd ~/xc-login && npm i puppeteer-core          # 或复用已有 node_modules
cp server-lib/yc_solve.py /data/home/lib/ && export PYTHONPATH=/data/home/lib

# 首次建 config.env 与 rt.txt
printf 'XC_EMAIL=%s\nXC_PASSWORD=%s\nXC_BARK=\n' '<邮箱>' '<密码>' > ~/xc-login/config.env
chmod 600 ~/xc-login/config.env
bash ~/xc-login/setpw.sh        # 交互式写入密码（推荐，避免命令历史留痕）

# 定时（UTC 16:05 / 04:05 = 北京 00:05 / 12:05）
5 16 * * * /usr/bin/flock -n /data/home/xc-login/cron.lock /usr/bin/timeout 600 /usr/bin/python3 /data/home/xc-login/xc-signin.py >/dev/null 2>&1 # xingchiapi-daily
5 4  * * * /usr/bin/flock -n /data/home/xc-login/cron.lock /usr/bin/timeout 600 /usr/bin/python3 /data/home/xc-login/xc-signin.py >/dev/null 2>&1 # xingchiapi-daily
```

## 依赖

- `python3`（标准库）+ `yc_solve.py`（`server-lib/`，YesCaptcha 兜底，密钥走 `YESCAPTCHA_KEY` 或 `~/.yescaptcha_key`）
- **cfsolve**：`/data/home/build/1a2x-cfsolve/target/release/challenge`（免费本地解 Turnstile）
- 浏览器兜底：`chromium` + `xvfb-run` + `puppeteer-core`

## 安全

- 邮箱/密码/rt/Bark key 全部走本地文件与环境变量，仓库里没有任何凭据
- `config.env`、`rt.txt`、`bark_key`、`signin.log` 已在 `.gitignore` 中排除
