# 拼多多打卡（自动获取 CK）— Loon 插件

拼多多每日自动打卡 + 百亿补贴消费券点亮。**打开拼多多 App 自动捕获登录凭证，不用手填**；每天定时执行并推送结果。

移植自 [ZenmoFeiShi/Qx](https://github.com/ZenmoFeiShi/Qx) 的 `pdddk.js` v1.2.0（2026-12-21），逻辑与上游保持一致，仅把 Quantumult X 专有 API 换成 Loon API。

## 安装

Loon → 配置 → 插件 → 添加：

```
https://raw.githubusercontent.com/Lwn666/loon-plugins/main/pdd-signin/pdd-signin.plugin
```

插件已声明 MITM 域名（`m.pinduoduo.net`、`api.pinduoduo.com`、`mobile.yangkeduo.com`），装好后确认 Loon 的证书已安装并信任（Loon → 设置 → MitM）。

## 使用

1. 装好插件后**打开一次拼多多 App**（百亿补贴 / 会员打卡页 / 任意页面），触发 `m.pinduoduo.net`、`api.pinduoduo.com`、`mobile.yangkeduo.com` 的请求，凭证自动捕获并存入本机，首次成功会收到「CK 获取成功」。
2. 之后默认每天 **08:18** 自动执行（时间可在插件参数里改）。
3. 想在 Loon 首页点一下立即执行，用「拼多多手动打卡」这个 Generic 脚本。
4. 凭证失效会推送「拼多多 CK 已失效」，重新打开拼多多 App 即可自动更新。

## 参数

| 参数 | 默认 | 说明 |
|---|---|---|
| 自动捕获CK | 开 | 打开拼多多 App 时自动更新登录凭证（request 脚本开关） |
| 推送通知 | 开 | 关闭后只写日志不推送通知 |
| 消费券点亮 | 开 | 打卡后执行百亿补贴消费券点亮任务（浏览任务） |
| 调试模式 | 关 | 输出请求与响应详情到 Loon 控制台 |
| 执行时间 | `18 8 * * *` | 任意 cron 表达式（沿用上游时间） |

## 功能与接口

接口基址：`https://m.pinduoduo.net/proxy/api/api`（带 `pdduid` 查询参数）

| 步骤 | 接口 | 说明 |
|---|---|---|
| 打卡状态 | `POST /brand-burberry/bybt_point/index` | 返回签到模块、积分、连续天数 |
| 手动打卡 | `POST /brand-burberry/bybt_point/manual_sign` | 仅在状态可打卡时调用 |
| 点亮状态 | `POST /brand-sega/special-sale-coupon/index` | 消费券点亮模块进度 |
| 点亮开始 | `POST /brand-sega/light-up/start_task` | 返回 taskId / taskDuration |
| 点亮完成 | `POST /brand-sega/light-up/end_task` | 等待任务时长后上报完成 |

行为：

- 状态为已打卡 / 抽奖日 / 不可打卡 → 只推送对应提示，不提交签到。
- 可打卡 → `manual_sign` → 1 秒后复查 → 推送积分变化与连续天数。
- 打卡成功后再做消费券点亮：等待 `taskDuration` 秒（上限 55 秒）后 `end_task`，最多重试 3 次。
- CK 失效（40001/40003/43058）→ 推送「CK 已失效」并停止后续点亮。
- 风控错误码（54001/54002/54003/43042/10018）→ 推送「打卡被风控」。

## 输出示例

日志（Loon 控制台，默认只输出摘要；原始请求/响应 body 仅在「调试模式」开启时打印）：

```
[拼多多打卡] 参数 · 通知开 · 点亮开 · 调试关
[拼多多打卡] 开始打卡 · 账号 5509111760
[拼多多打卡] 打卡状态：可打卡 · 积分 1891
[拼多多打卡] 签到成功 · 恭喜获得10积分，明日可继续打卡 · 积分：1891 → 1901（+10） · 连续打卡：1 天
[拼多多打卡] 消费券点亮：需解锁（28） · 进度 0/6 · 未捕获入口参数
[拼多多打卡] 跳过点亮 · 请打开拼多多 → 百亿补贴 → 消费券页一次
[拼多多打卡] 完成
```

通知（每次运行合并成一条：副标题为各项状态，正文分块列出）：

```
拼多多打卡
打卡成功 · 点亮未解锁

【打卡成功】
恭喜获得10积分，明日可继续打卡
积分：1891 → 1901（+10）
连续打卡：1 天

【点亮未解锁】
请打开拼多多 → 百亿补贴 → 消费券页一次，再运行任务
```

## 凭证与存储

- 状态存 `$persistentStore`（单 key JSON：token / uid / uin / cookies / apiCookies / antiToken / etag / ua / pageUrl 等）。
- 凭证由 request 脚本从请求头 Cookie / `accesstoken` / `anti-token` / URL `pdduid` 自动捕获，**只保存在本机**。
- QX 与 Loon 的存储互相独立，切到 Loon 后需要重新打开一次拼多多 App 捕获。

## 与上游 QX 版的差异

| 项 | QX 版 | Loon 版 |
|---|---|---|
| 存储 | `$prefs.valueForKey` / `setValueForKey` | `$persistentStore.read` / `write` |
| 通知 | `$notify(title, subtitle, body)` | `$notification.post(title, subtitle, body)` |
| 网络 | `$task.fetch(opts)`（Promise） | `$httpClient.post/get`（回调包装为 Promise，timeout 20s，关闭 auto-cookie） |
| 触发 | `[rewrite_local]` 3 条 + `[task_local]` 1 条 | Script v2：1 条 `request`（三域名正则合并）+ `cron` + `generic` |
| 设备绑定 | `require-devices=...` | Loon 无对应项，已去掉 |
| 参数 | 无 | 新增 通知 / 消费券点亮 / 调试 / 执行时间（默认开箱即用） |
| 兼容 | — | `padStart` 改用 `pddPad2`（旧版 JavaScriptCore 兜底）；`pddHeader` 兼容 HTTP/2 数组头 |

## 测试

```bash
node mock-test.js
```

本地桩测试（不联网、不发真实请求）：43 项断言全过，覆盖凭证捕获（首捕 / 重复 / 更新 / API 分桶）、未捕获凭证、已打卡、打卡成功、CK 失效、风控、网络错误、消费券点亮成功、参数四种形态、坏状态 / 非 JSON 响应反向对照。

## 已知问题

- 未在真机 Loon 上做端到端验证（需要真实拼多多登录凭证）；本仓库验证范围为：`script_v2_convert.py lint` 通过 + `node mock-test.js` 43/43。
- 消费券点亮可能返回 `99`（设备限制：同一设备仅限一个账号）或 `28/29`（需解锁），此时会推送提示并跳过，属上游接口行为。
- 上游声明「仅供学习与自用，请勿用于商业用途或传播」，本移植仅作个人自用适配。
