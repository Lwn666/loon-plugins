# SeekAi 签到助手（Loon 插件）

SeekAi（`seekai.cc`，New API v1.0.0-rc.25）每日签到。受站点 Cloudflare Turnstile 限制，签到只能在**浏览器里**完成，因此插件的工作方式是「**打开站点即自动签到**」：

> 打开 `seekai.cc` 任意页面 → 底部弹出人机验证框 → **点一下复选框** → 自动完成签到并推送结果。

## 安装

```
https://raw.githubusercontent.com/Lwn666/loon-plugins/main/seekai-signin/seekai-signin.plugin
```

Loon → 配置 → 插件 → 右上角 `+` → 粘贴上面的地址。


## 两条路线

| 路线 | 位置 | 自动化 | 成本 |
|---|---|---|---|
| **服务器定时** | bb1 `~/seekai/daily.py` | 每天 00:05 / 12:05（北京时间）全自动，Bark 推送 | YesCaptcha 25 点/次（≈¥0.025），一天实际 1 次 |
| Loon 插件 | 本仓库插件 | 打开站点弹验证框，点一次复选框 | 0 |

服务器版优先：站点签到接口由服务端 `TurnstileCheck` 校验，token 一次性，因此定时任务用 **YesCaptcha** 取 token，再用账号密码登录维持自己的会话（与手机会话互不影响）。

```
~/seekai/daily.py   # 主脚本（refresh → 必要时账号密码登录 → 查状态 → 解人机 → 签到）
                    # 解人机：cfsolve 优先（免费，5-6s）→ 失败退 YesCaptcha
~/seekai/cred.json  # {"username": "...", "password": "..."}  600
~/seekai/session.json # 会话（refresh cookie 轮换后自动回写）600
~/seekai/bark_key   # Bark key，600；推送 group=seekai
~/seekai/logs/YYYY-MM.log
```

cron（bb1 是 UTC，注释写的是北京时间）：

```
5 16 * * * flock -n ~/seekai/cron.lock timeout 600 python3 ~/seekai/daily.py  # 北京 00:05
35 16 * * * …  # 北京 00:35 补签（站点 5xx 时才有事可做）
5 17 * * * …   # 北京 01:05 补签
5 18 * * * …   # 北京 02:05 补签
5 4  * * * …   # 北京 12:05
```

站点返回 5xx 时脚本直接判「源站宕机」：不尝试登录（不浪费人机求解），每天只推一条通知，后续补签任务静默重试。

## 为什么 Loon 版不是纯定时任务

签到接口需要 Turnstile token：

```
POST https://seekai.cc/api/user/checkin?turnstile=<token>
```

服务端在 `middleware.TurnstileCheck` 里用 Cloudflare `siteverify` 校验，token **一次性**、由真实浏览器现场解出，服务器无法复用或伪造：

| 尝试 | 结果（2026-12-04 实测） |
|---|---|
| 无 token 直接 POST | `{"message":"Turnstile token 为空","success":false}` |
| 复用抓包里的旧 token | Cloudflare 校验失败（一次性） |
| bb1 上 `cfsolve` 无头求解（`--blank-page`） | `interaction required; checkbox and proof worker returned` → `challenge did not complete` |
| bb1 上 `cfsolve` 求解真实页面 | 同上，未拿到 token |
| 真实浏览器渲染该 sitekey | 显示「请验证您是人类」复选框 —— 站点用的是**需要手动点击**的模式 |

所以自动化落在浏览器侧：Loon 在页面响应里注入脚本，脚本用页面自身的会话调接口，遇到人机验证就弹给你点一下。

## 使用

1. 装插件（`[MITM]` 会自动加 `seekai.cc`）
2. 在 Safari 里正常登录 `seekai.cc`（只需要登录一次，登录态由站点自己的 Cookie 维持）
3. 之后每天任意时刻打开 `seekai.cc` 任意页面（`/profile`、`/console`…）
4. 未签到时会弹出验证框，点一下复选框即完成；成功会推送「SeekAi 签到成功 获得 x 美元额度」

当天签到成功后脚本会写本地标记，当天再次打开不会重复打扰；想强制重跑，访问任意页面加参数 `?seekai=1` 即可。

## 参数

| 参数 | 默认 | 说明 |
|---|---|---|
| 打开站点自动签到 | 开 | 关闭后只保留提醒，不注入签到脚本 |
| 已签到也通知 | 关 | 开启后当天已签到也会推一条结果 |
| 每晚未签到提醒 | 开 | 20:00 检查，未签到才提醒（只读，不写数据） |
| 提醒时间 | `0 20 * * *` | 5 段 cron |
| 调试日志 | 关 | 输出细节到 Loon 日志 |

## 实现

```
seekai-hook.js     http-request ：① 拦截 /__loon_reply 弹推送 ② 页面导航去掉 br 编码 ③ 捕获 Authorization 里的 access token
seekai-inject.js   http-response：把 seekai-page.js 内联注入 HTML（不依赖 raw.githubusercontent 可达性）
seekai-page.js     浏览器端   ：读 /api/status → 取 token → 查签到状态 → Turnstile → POST 签到
seekai-remind.js   cron       ：每晚只读检查，未签到提醒
```

登录态处理：

- 优先用 Loon 从站内请求头捕获的 access token（15 分钟有效，够用）
- 过期时页面脚本在同源下 `POST /api/user/auth/refresh`，刷新用的 `new_api_refresh` 是 HttpOnly Cookie，由浏览器自己带、自己收新的 `Set-Cookie`，**不会让你的浏览器登录态失效**
- 全程不接触账号密码，也不把 refresh cookie 抄出来

安全：签到是幂等操作（服务端 `(user_id, checkin_date)` 唯一约束），重复提交只会返回「已签到」，不会重复发额度。

## 验证记录（2026-12-04）

- `node test/mock-test.js`：**50 / 50 通过**，覆盖注入（HTML/字节数组/重复注入/JSON 直通）、hook（回执推送、br 剥离、token 捕获与过滤）、页面流程（已签到跳过、签到成功、401→refresh 重试、refresh 失败、人机验证超时、Turnstile 被拒后重试、已签到文案、站点关闭签到、无 sitekey 直接 POST、非目标域名不启动、未解压乱码 body 直通不破坏页面）
- 真实站点：`GET /api/status` 返回 `checkin_enabled=true / turnstile_check=true / sitekey=0x4AAAAAAEcpuQE_WXc4ZfG8`，与抓包一致
- 真实签到：**未验证**（需要在已登录的手机 Safari 上跑；服务端真实发放额度无法在本地伪造）

## 服务器版验证记录（2026-12-04，bb1）

| 项目 | 结果 |
|---|---|
| cfsolve 74cab94 解该 sitekey | 6 次全部失败：`interaction required` → `challenge did not complete after the interaction POST`（错误码 600010） |
| YesCaptcha `TurnstileTaskProxyless` | 3 次全解出：5.2s / 10.4s / 9.3s，token 837～858 字符 |
| token 是否被服务端接受 | `POST /api/user/login?turnstile=…` 用不存在账号探测，返回「用户名或密码错误」而非「Turnstile token 为空」→ siteverify 通过，`remoteip` 不拦截 |
| 账号密码登录 | 成功，拿到 access_token + `new_api_refresh` cookie（refresh 轮换正常） |
| 签到 POST 全链路 | 返回「今日已签到」（当天已签，幂等未重复发放） |
| 2026-12-05 00:05 首跑 | 签到成功 +100000000 额度 = **+$200**（按 500000 额度/$1 换算），本月累计 $600 |
| Bark | `group=seekai` 实测送达 |
| 未签到→签到成功分支 | **未验证**：当天已签，等次日 00:05 首跑 |

## 排障

| 现象 | 处理 |
|---|---|
| 打开站点没有弹框 | 确认插件已启用、`seekai.cc` 在 `[MITM]` 里、当天还没签到；加 `?seekai=1` 强制触发 |
| 推送「登录状态已失效」 | Safari 重新登录 seekai.cc，再打开一次页面 |
| 验证框一直在转 | 网络/代理影响了 `challenges.cloudflare.com`，确认它**没有**被 MITM 或规则拦截 |
| 签到失败 Turnstile verification failed | 通常会自己重试一次；仍失败则刷新页面再试 |

## 更新日志

- 2026-12-04 首版：页面注入签到 + 回执推送 + 每晚未签到提醒
