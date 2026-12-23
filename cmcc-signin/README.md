# 中国移动签到（自动获取 CK）— Loon 插件

中国移动 App 每日自动签到（`domark`）并自动领取累计签到奖励。**打开中国移动 App 签到页自动捕获登录凭证，不用手填**；每天定时执行并推送结果。

移植自 [ZenmoFeiShi/Qx](https://github.com/ZenmoFeiShi/Qx) 的 `cmcc_sign.js` v1.0.1（2026-12-23），逻辑与上游保持一致，仅把 Quantumult X 专有 API 换成 Loon API。

## 安装

Loon → 配置 → 插件 → 添加：

```
https://raw.githubusercontent.com/Lwn666/loon-plugins/main/cmcc-signin/cmcc-signin.plugin
```

插件已声明 MITM 域名（`wx.10086.cn`、`client.app.coc.10086.cn`），装好后确认 Loon 的证书已安装并信任（Loon → 设置 → MitM）。

## 使用

1. 装好插件后**打开一次中国移动 App → 我的 → 签到有礼**，进入签到页停留几秒，触发 `wx.10086.cn` 请求，凭证自动捕获并存入本机，首次成功会收到「CK 已获取」。
2. 之后默认每天 **08:05** 自动执行（时间可在插件参数里改）。
3. 想在 Loon 首页点一下立即执行，用「中国移动手动签到」这个 Generic 脚本。
4. 凭证失效会推送「CK 已失效，请重新获取」，重新进入签到页即可自动更新。

## 参数

| 参数 | 默认 | 说明 |
|---|---|---|
| 自动捕获CK | 开 | 打开中国移动 App 签到页时自动更新登录凭证（request / response 捕获脚本开关） |
| 推送通知 | 开 | 关闭后只写日志不推送通知 |
| 自动领奖 | 开 | 签到后自动领取 `taskAwardChance` 里的累计签到奖励 |
| 调试模式 | 关 | 输出请求与响应详情到 Loon 控制台 |
| 执行时间 | `5 8 * * *` | 任意 cron 表达式（沿用上游时间） |

## 功能与接口

接口基址：`https://wx.10086.cn/qwhdhub/api/mark/mark31/`

| 步骤 | 接口 | 说明 |
|---|---|---|
| 查询状态 | `POST markstatus` | 返回 `markstatus`（按日期）、`userinfo.accumulateTimes`、`taskAwardChance` |
| 签到 | `POST domark` | body `{"date":"YYYYMMDD"}`；`code=SUCCESS` 或 `status=HAVE_MARKED` 视为成功 |
| 领奖 | `POST taskAward/<任务ID>` | 逐个领取 `taskAwardChance` 中的奖励，间隔 1.2 秒 |

执行顺序（v1.0.1 起，降低 CK 被风控概率）：

1. **优先用上次保存的活动 CK**（`h5Cookie` + `referer`）直接查签到状态并签到，不先刷新 CK。
2. 今天**已签到**或**签到成功** → 不刷新 CK，直接领取累计奖励。
3. 只有状态查询失败 / 签到失败（CK 失效）时才刷新 CK 并重试；接口响应带 `Set-Cookie` 时同步轮换活动会话。

凭证链路（与上游一致）：

- **H5 会话**：`QWHD_SESSION_TOKEN`（从 `qwhdhub/api/mark/` 请求头或 `qwhdmark/` 响应头 Set-Cookie 捕获），已保存的直接复用，不再按 20 分钟过期强制刷新。
- **App 会话 / JWT**：`qwhdsso/appTokenLogin` 请求体的 `token`（`JSESSIONID=...`）、`jwtToken` 与基础参数（省份/城市/userCheckId 等）。
- **自动登录模板**：`biz-orange/LN/.../autoLogin` 请求体（AES 加密的 `xk`/`tel` 模板）与响应体（新 `JSESSIONID`），用于在 App 会话失效时自动换新 CK。
- H5 会话失效时依次尝试 JWT 登录 → App 会话登录 → 用模板自动换票，全失败才报错。

## 凭证与存储

- 状态存 `$persistentStore`（单 key `cmcc_sign_v1` 的 JSON：h5Cookie / h5Token / referer / jwt / appToken / tpl / xk / base / phone 等）。
- 凭证由 6 条捕获规则自动写入，**只保存在本机**。
- QX 与 Loon 的存储互相独立，切到 Loon 后需要重新进入一次签到页捕获。

## 与上游 QX 版的差异

| 项 | QX 版 | Loon 版 |
|---|---|---|
| 存储 | `$prefs.valueForKey` / `setValueForKey` | `$persistentStore.read` / `write`（key `cmcc_sign_qx_v1` → `cmcc_sign_v1`） |
| 通知 | `$notify(title, subtitle, body)` | `$notification.post(title, subtitle, body)` |
| 网络 | `$task.fetch(opts)`（Promise） | `cmccFetch`：`$httpClient.get/post` 包装为 Promise（timeout 20s，`auto-cookie:false`，返回 `{statusCode, headers, body}`） |
| 触发 | `[rewrite_local]` 6 条 + `[task_local]` 1 条 | Script v2：3 条 `request` + 3 条 `response`（与上游规则一一对应，含 `requires_body`）+ `cron` + `generic` |
| 参数 | 无 | 新增 推送通知 / 自动领奖 / 调试 / 执行时间（默认开箱即用） |
| 兼容 | — | 请求体 / 响应体经 `cmccToStr` 归一化（Loon 可能是 Uint8Array）；`cmccHeader` 兼容 HTTP/2 数组头 |

## 输出示例

日志（Loon 控制台，默认只输出摘要；请求/响应详情仅在「调试模式」开启时打印）：

```
[中国移动签到] 参数 · 通知开 · 领奖开 · 调试关
[中国移动签到] 签到成功（累计 6 天），获得：1元话费 | 领奖：10积分
```

通知（每次运行一条，副标题为首行结果）：

```
中国移动签到
138****8000 · 签到成功（累计 6 天），获得：1元话费
领奖：10积分
```

## 测试

```bash
node mock-test.js
```

本地桩测试（不联网、不发真实请求）：62 项断言全过，覆盖 6 条捕获规则（含 AES 加密的自动登录模板与响应解密）、未获取 CK、已签到、签到成功、领奖开关、已存 CK 直接复用不刷新、CK 失效后走登录页→登录→活动页刷新重试、接口响应 Set-Cookie 轮换会话、domark 失败但复查已签、参数四种形态、非 JSON 响应反向对照。

## 已知问题

- 未在真机 Loon 上做端到端验证（需要真实中国移动登录凭证）；本仓库验证范围为：`script_v2_convert.py lint` 通过 + `node mock-test.js` 全过。
- 自动登录模板的加解密参数来自上游常量（`CMCC_REQ_KEY` / `CMCC_RESP_KEY` / `CMCC_TOK_KEY` 等），若官方更换算法需同步上游更新。
- 上游声明「仅供学习与自用，请勿用于商业用途或传播」，本移植仅作个人自用适配。
