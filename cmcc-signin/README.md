# 📱 中国移动签到（Loon 插件）

中国移动 APP 每日自动签到 + 自动领累计签到奖励，结果推送通知。依据 2026-12-03 的 Loon 抓包逆向整理，适配 Loon 3.5.1 (983)+ 新版 Script 语法。

## 安装

```
https://raw.githubusercontent.com/Lwn666/loon-plugins/main/cmcc-signin/cmcc-signin.plugin
```

Loon → 配置 → 插件 → 添加，粘贴上面的地址。

## 抓包确认的链路

| 步骤 | 请求 | Body | 返回 |
|---|---|---|---|
| 签到 | `POST https://wx.10086.cn/qwhdhub/api/mark/mark31/domark` | `{"date":"20261203"}` | `code=SUCCESS`、`status=PRIZE_NO_CONFIG`，`data.taskAwardChance=[{id:"310080"}]` |
| 领奖 | `POST .../taskAward/310080` | `{}` | `code=SUCCESS`，奖品「3签500MB日包」 |
| 查状态 | `POST .../markstatus` | `{}` | 1/2/3 签 `status:"1"` |

`PRIZE_NO_CONFIG` 是服务端正常响应（当天已签或无当日奖品），`code=SUCCESS` 即算签到成功。奖励要从 `taskAwardChance` 里取任务 ID 再领一次，脚本已串好这条链。

## 参数

| 参数 | 默认 | 说明 |
|---|---|---|
| `Cookie` | 空 | **必填**。wx.10086.cn 的整段登录 Cookie |
| `来源页` | 签到页 URL | 一般无需改；服务端校验 referer token 时填带 token 的完整 URL |
| `自动领奖` | 开 | 签到后自动领取累计签到任务 |
| `执行时间` | `0 5 * * *` | 默认每天 00:05 |
| `推送结果` | 开 | 通知显示签到/领奖结果 |

## 获取 Cookie

HAR 由 Loon 导出时 **Cookie 值会被打码成 `***`**，请自行抓原值：

1. 浏览器登录 `wx.10086.cn` 签到页，或用 Charles / Stream / HTTPCanary 抓一次手动签到。
2. 复制 `wx.10086.cn` 请求的整段 `Cookie` 请求头，粘到插件参数里。
3. 重点包含 `QWHD_SESSION_TOKEN`、`cmjsSSOCookie`、`cmtokenid`；缺了会跳登录或 `code` 非 SUCCESS。
4. `QWHD_SESSION_TOKEN` 带当天时间戳，Cookie 失效就重新抓一次替换。

## 使用

- 定时：`执行时间` 到点自动跑。
- 手动：Loon 首页点「中国移动手动签到」立即跑一次。
- 通知显示 `签到成功 / 部分成功 / 签到失败`，附奖品名和失败原因。

## 注意

- 脚本用 `$httpClient` 自己发请求，**不需要 MitM**，也不用配 `[Mitm] hostname`。
- 请求头里的 `login-check: 1`、`origin`、`referer`、`x-requested-with` 是抓包原样，别删。
- Cookie 是登录凭据，分享插件前记得清空。
