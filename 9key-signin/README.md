# 9key 每日签到（Loon 插件）

9key（`9key.cc`，Token 源头交易市场）每日免费额度签到。

> 打开一次 `9key.cc`（已登录）自动捕获登录令牌 → 之后每天定时自动解滑块签到 → 推送结果。

## 安装

```
https://raw.githubusercontent.com/Lwn666/loon-plugins/main/9key-signin/9key-signin.plugin
```

Loon → 配置 → 插件 → 右上角 `+` → 粘贴上面的地址。

## 使用

1. 装插件（`[Mitm]` 会自动加 `9key.cc`，需开启 MITM 并信任证书）
2. 用 Safari 打开一次 `9key.cc`（保持登录）→ 收到「9key 凭证已捕获」即完成
3. 之后默认每天 **08:05** 自动签到（只保留定时入口，不设手动脚本）

**多账号**：JWT 里带 uid，捕获脚本按 uid 去重存（最多 10 个账号）。在同一浏览器里登出、登录另一个 9key 账号再打开一次 `9key.cc`，就会自动追加；定时任务逐个账号执行（间隔 0.9s），结果合并成一条通知推送。也可以在插件参数「手动令牌」里每行填一个 JWT 兜底。

凭证（JWT）约 **7 天**有效。两种续期方式：

- **自动**：在插件参数「账号密码」里每行填 `邮箱 密码`（或写入本机 `$persistentStore` 的 `9key_creds`），令牌过期或接口返回 401 时脚本自动取登录滑块题 → `POST /api/auth/login` 换新 JWT，按 uid 回写存储后继续签到；账号开启两步验证时该账号会提示需手动登录。
- **手动**：重新登录一次 `9key.cc`，捕获脚本自动更新令牌。

网络异常（`$httpClient` 报错 / status 0）时自动重试 2 次（间隔 0.6s、1.2s），仍失败才报网络错误。

## 参数

| 参数 | 默认 | 说明 |
|---|---|---|
| 签到时间 | `5 8 * * *` | 5 段 cron，默认每天 08:05 |
| 凭证自动捕获 | 开 | 访问 `9key.cc` 接口时截获 `Authorization: Bearer <JWT>` |
| 捕获时通知 | 开 | 捕获到新账号时推送提醒，同一账号刷新静默 |
| 手动令牌(可选) | 空 | 自动捕获失效时的兜底，多账号每行一个 JWT |
| 账号密码(可选) | 空 | 多账号每行「邮箱 密码」；令牌过期/失效时自动登录换新 JWT 并回写。需账号未开两步验证 |
| 调试模式 | 关 | 输出详细日志（Loon 日志面板） |

## 接口（2026-12-31 抓包实测）

| 用途 | 方法与路径 | 说明 |
|---|---|---|
| 签到状态 | `GET /api/free-token/checkin` | `data.checked_today` / `streak` / `month_days` / `enabled` / `welfare_suspended` |
| 滑块题 | `GET /api/captcha/challenge?scene=checkin` | `data.method=slider`，`slider={id,image,piece,y,width,height,piece_size,expires_in}` |
| 签到 | `POST /api/free-token/checkin` | body `{"slider":{"captcha_id":"…","x":123.4,"track":[{"x":0,"y":0,"t":0},…]}}` |
| 登录滑块 | `GET /api/captcha/challenge?scene=login` | 与签到滑块同形 |
| 账号密码登录 | `POST /api/auth/login` | body `{account,password,remember,slider}` → `data.token`（JWT）；`require_2fa` 时需二次验证 |

认证：`Authorization: Bearer <JWT>`（站点 `localStorage['auth-token']`，`iat→exp` 7 天）。

返回语义：

| 返回 | 含义 |
|---|---|
| `success:true` + `data`（与状态同形） | 签到成功 |
| `{"success":false,"message":"今天已经打过卡了"}` | 今日已签（幂等） |
| `{"success":false,"message":"拼图未对准，请重试","data":{"captcha_error":"mismatch"}}` | 滑块答案不对（脚本换新题重试） |
| `{"success":false,"message":"请先完成滑块验证","data":{"captcha_error":"required"}}` | 没带滑块答案 / 未验证 |

## 实现

```
9key-capture.js   http-request ：访问 9key.cc/api/* 时截获 Authorization Bearer JWT，按 JWT uid 去重存（多账号）
9key-signin.js    cron：查状态 → 取滑块题 → 纯 JS 解码 PNG 解滑块 → POST 签到 → 推送
```

### 滑块怎么解的

站点滑块是自制拼图：`slider.image`（320×160 背景 PNG，缺口被压暗）+ `slider.piece`（52×52 透明拼块 PNG）+ `slider.y`（缺口所在行）。

Loon 沙箱（JavaScriptCore）没有 canvas / atob，脚本里自带了一份**纯 JS 的 PNG 解码器**（inflate + 反滤波，支持 8-bit RGB/RGBA 非隔行 PNG）：

1. base64 解码两张 PNG → inflate → Paeth 等 5 种滤波还原像素
2. 取拼块 alpha>200 的像素作为形状掩膜
3. 把掩膜放到背景图上从 `cx=0` 滑到 `width-piece_size`，累加掩膜位置的亮度，**最暗处**即缺口左边缘 `x`（实测沙箱里解码 320×160 约 60ms，求解 < 10ms）
4. 生成 ease-out + 抖动的人类拖动轨迹 `track`，POST 提交

滑块错一次会换新题（`captcha_id` 变），脚本最多自动重试 3 次；遇到非 slider（如 aliyun/turnstile）会提醒手动签到，不硬闯。

### 安全

- 签到按自然日幂等，重复提交只会返回「今天已经打过卡了」
- 凭证只存本机 `$persistentStore`，不进日志、不进通知、不进仓库
- 只对 `9key.cc` 自己的接口，仅用到账号本人的登录令牌

## 验证记录（2026-12-31）

| 项目 | 结果 |
|---|---|
| 抓包（Loon capture 121） | 拿到 `GET/POST /api/free-token/checkin`、`GET /api/captcha/challenge?scene=checkin` 与 `Authorization: Bearer` 头 |
| 纯 JS PNG 解码（Loon 沙箱 `loon_script_run`） | 背景 320×160 耗时 ~57ms、拼块 ~4ms，解出 `x=147`（与 PIL/Python 参考实现一致） |
| 滑块答案是否被服务端接受 | Python 侧多轮用同一算法 POST：答案被接受时返回「今天已经打过卡了」；故意错答返回「拼图未对准，请重试」 |
| Loon 沙箱端到端（今天已签，走强制滑块路径） | `slider x=156` → POST → 「今天已经打过卡了」，说明沙箱内解码+求解+提交链路通 |
| Loon 沙箱查状态路径 | 打印 `✅ 今日已签到 连续 1 天，本月 1 天` |
| 未签到→签到成功 分支 | ✅ 已验证：2027-01-01 08:05 定时首跑，日志 `slider x=114 y=51 ps=52` → `✅ 签到成功`；回查 `checked_today=true today=20270101 dates=[20270101] streak=1 month_days=1` |

### 多账号（2027-01-01）

- 捕获：按 JWT payload 的 `uid` 去重写入 `9key_accounts`（每行一个 JWT，最多 10 个）；沙箱模拟带 `Authorization` 头的请求，日志 `[9key捕获] account 17243 saved, total=1 (new)`，回读一致
- 签到：沙箱塞入 1 个真令牌 + 1 个假令牌运行，输出 `⚠️ 1/2 成功`，正文按账号分块：`账号 17243 ✅ 今日已签到 · 连续 1 天，本月 1 天` / `账号 99999 ❌ 请打开 9key.cc 重新登录`（假令牌测试后已清掉）
- 单账号（旧 `9key_at`）兼容路径：沙箱运行仍输出 `✅ 今日已签到 | 连续 1 天，本月 1 天`

### 跨天首跑记录（2027-01-01）

```
[9key] slider x=114 y=51 ps=52 id=znZ7o2PUfiWMe9n4UcfQ325yhZn7JbRt
9key 签到 | ✅ 签到成功 | 连续 1 天，本月 1 天
```

跨月（12-31 → 01-01）后 `streak` 与 `month_days` 都从 1 重新计数（`period=month, count_mode=streak`）。

## 更新日志

- 2026-12-31 初版：抓包定位签到/滑块接口，实现纯 JS PNG 解码解滑块 + cron 定时签到 + 凭证自动捕获
- 2027-01-01：多账号支持；账号密码自动登录续期（9key_creds / 插件参数 CREDS）；网络异常重试 2 次（0.6s/1.2s）

### 账号密码登录 & 重试验证（2027-01-01）

- 沙箱实测 5 个账号（lwn1886@gmail.com / 626024060@qq.com / zhuce_id_1@outlook.com / likewise_app@outlook.com / lz0525@vip.qq.com）密码 + 登录滑块 → `POST /api/auth/login` 全部 `success:true`，换到新 JWT（uid 17243 / 18126 / 18066 / 18073 / 18122，exp 7 天），随后 `GET /api/free-token/checkin` 均 200 `checked_today=true`
- 账号密码已写入本机 `9key_creds`（每行 `邮箱 密码 uid`），回读 5 行且 uid 与已存令牌 uid 一一对应
- 补丁后完整脚本沙箱实跑：5/5 `今日已签到 · 连续 1 天，本月 1 天`，推送合集一条
- 重试桩测：第 1、2 次 `timeout` → 第 3 次成功（共 3 次调用，日志 2 条重试）；持续失败 → 重试 2 次后返回 `err=timeout`；正常请求只调用 1 次
