# 115 抽奖报名（Loon）

115 生活 18 周年抽奖每日自动报名：**好运天天见**（每天 1 次，抽 VIP/空间）+ **老乡星期五**（资格满足后每周五/日期带 5 开奖，头奖 18000 元）。

打开 115 网站自动捕获登录 Cookie，每天定时向局域网求解服务提交报名，结果推送通知。

## 工作原理

```
Loon 插件（手机）
  ├─ 115-capture.js：从 115 接口请求头捕获 Cookie → $persistentStore
  └─ 115-lucky.js（cron）：POST 局域网求解服务 → 轮询结果 → 通知
        │  http://192.168.31.2:8765
        ▼
NAS 桥接服务（server.py，HTTP 8765，X-Auth 校验）
        │  SSH
        ▼
bb3 求解端（lucky_join.py + bb_solver.py）
  查当期/user_stats → 需要报名时：无头 Chromium 解阿里云拼图 → POST lucky_day → 汇总结果
```

**为什么要桥接服务？**
报名接口 `POST /api/1.0/web/26.0/lucky_fate/lucky_day` 需要阿里云验证码 2.0（拼图滑块）的 `verify`（captchaVerifyParam）。该参数必须在真实浏览器环境里采集拖拽行为并由阿里云 SDK 生成，Loon 沙箱没有 DOM，无法完成；因此由局域网主机上的无头 Chromium 求解，Loon 插件只负责捕获凭证、定时触发和展示结果（手机也不需保持亮屏）。

## 接口（2027-01-02 抓包实测）

| 用途 | 方法 | 地址 |
| --- | --- | --- |
| 当期信息 | GET | `https://act.115.com/api/1.0/web/26.0/lucky_fate/current?act_id=1\|2` |
| 资格/已报名 | GET | `https://act.115.com/api/1.0/web/26.0/lucky_fate/user_stats?act_id=1\|2` |
| 报名 | POST | `https://act.115.com/api/1.0/web/26.0/lucky_fate/lucky_day` |

- `act_id`：`1` = 好运天天见，`2` = 老乡星期五
- 报名 form：`act_id`、`period_id`、`verify`、`captcha_channel=acc1`
- 验证码：iframe `https://captchaapi.115.com/?ac=ali_captcha&client=web&scene=login&captcha_channel=acc1`（阿里云验证码 2.0，SceneId `gasc12s1`，prefix `38p3c3`）
- 认证：Cookie（含 UID），打开 115.com 或活动页即可捕获

## 安装

### 1. 安装 Loon 插件

```
https://raw.githubusercontent.com/Lwn666/loon-plugins/main/115-lucky/115-lucky.plugin
```

也可从本仓库索引页复制安装。

### 2. 配置参数（Loon → 插件 → 115 抽奖报名）

| 参数 | 说明 | 默认 |
| --- | --- | --- |
| `CRONEXP` | 每日定时（cron 表达式） | `15 8 * * *`（每天 08:15） |
| `CAPTURE_ENABLE` | 打开 115 时自动捕获/刷新 Cookie | 开 |
| `NOTICE` | 首次捕获时通知 | 开 |
| `SOLVER_URL` | 局域网求解服务地址 | `http://192.168.31.2:8765` |
| `TOKEN` | 求解服务共享密钥（与服务端 `token` 文件一致） | 空 |
| `DEBUG` | 输出调试日志到 Loon 控制台 | 关 |

### 3. 捕获登录态

用浏览器打开一次 `https://115.com/` 或活动页（好运天天见/老乡星期五），收到「登录态已捕获」即可。Cookie 过期时重新打开一次自动刷新。

### 4. 求解服务（需自己部署，已在本机配置）

- **NAS**：`/root/115-lucky/server.py` 监听 `0.0.0.0:8765`，共享密钥 `/root/115-lucky/token`（600）；提供：
  - `GET /ping` → `{"ok":true}`
  - `POST /lucky/start`（头 `X-Auth: <token>`，body `{"cookie":"..."}`）→ `{"ok":true,"id":"..."}`
  - `GET /lucky/status?id=...`（头 `X-Auth`）→ `{"status":"running"|"done","result":{"ok":true,"summary":"..."}}`
- **NAS → bb3**：SSH 密钥 `/root/.ssh/id_ed25519`（`user@100.111.111.175`）
- **bb3**：`~/115-lucky/bb_solver.py`（无头 Chromium CDP 驱动 + 拼图缺口识别 + 真实拖拽）、`~/115-lucky/lucky_join.py`（查状态 → 求解 → 提交 → 汇总）

> 其他人的环境要复用时：在能访问 115 的机器上部署 `server.py` 与 `bb_solver.py`/`lucky_join.py`（不再需要 SSH，可把 ssh 调用改为本地执行），并在插件参数填入对应 `SOLVER_URL` 与 `TOKEN`。

## 判定与通知

- 报名成功：`好运天天见：报名成功(第N期)`；`老乡星期五：报名成功(第N期)`
- 已报名：`当期已报名`（跳过，不重复提交）
- 资格未满：`资格未满(x/3)`（老乡星期五需开奖前 7 天内报名好运天天见满 3 天，或开奖当天 11:50 前生成代言 VIP 券）
- 登录态失效：`115 登录态失效，请打开 115 网站重新捕获`
- 求解失败/超时/服务不可达：通知里会写明错误；脚本重试 3 次网络请求，验证票据失效会自动重解一次

插件 [Script] 只有两个入口：`request` 捕获与 `cron` 定时报名；没有 generic 手动入口。

## 隐私

- 登录 Cookie 只存在手机 Loon 持久化存储，经局域网发给自己的求解服务，不写入仓库/日志/记忆。
- 求解服务密钥 `TOKEN` 只保存在本机 Loon 插件参数与服务端 600 权限文件，仓库中无任何密钥。
- 报名按自然日幂等，错过的天不会补签。

## 验证记录

- 2027-01-02：接口抓包确认；bb3 无头 Chromium 解阿里云拼图实测通过（生成 280 字符 captchaVerifyParam）；阿里云验签实测：web 场景（hdxnpq/1pv1fkvr）token 被 115 登录接口接受（返回「用户名或密码错误」而非「验证码错误」），acc1 场景仅用于抽奖接口。
- 2027-01-02：手机 Loon 沙箱 → NAS 桥接服务 → bb3 全链路实测（轮询拿到结果）；插件 `loon_plugin_validate` 通过。
- 未验证：当日好运天天见已手动报名、老乡星期五资格 2/3 未满，因此「带 verify 提交 lucky_day 成功」待下一次定时（2027-01-03 08:15）实跑确认。

## 文件

- `115-lucky.plugin` — Loon 插件
- `115-capture.js` — Cookie 捕获
- `115-lucky.js` — 定时报名（调用求解服务 + 轮询 + 通知）
- `icons/115-lucky.png` — 115 官方 touch icon（120×120）
