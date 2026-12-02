# 📱 中国移动签到（Loon 插件）

中国移动 APP 每日自动签到 + 自动领累计签到奖励，**Cookie 自动捕获，无需手填**。依据 2026-12-03 的 Loon 抓包逆向整理，适配 Loon 3.5.1 (983)+ 新版 Script 语法。

## 安装

```
https://raw.githubusercontent.com/Lwn666/loon-plugins/main/cmcc-signin/cmcc-signin.plugin
```

Loon → 配置 → 插件 → 添加，粘贴上面的地址。

## 需要哪些 Cookie（爸爸 2026-12-03 贴的真实请求头）

签到接口 `markstatus` / `domark` / `taskAward` 都带同一整套 Cookie。逐项核对后：

| Cookie | 作用 | 必需？ |
|---|---|---|
| `QWHD_SESSION_TOKEN` | 签到会话令牌，服务端据此认登录态 | **核心**，必须有 |
| `cmjsSSOCookie` / `cmtokenid` | 移动统一登录 SSO 凭据 | **核心**，必须有 |
| `qwhd_center_router` | 签到中心路由 | 建议带上 |
| `9e4e5fa7244c6b6e_gdp_*` | 个推/统计埋点（cs1、gio_id、session_id、sequence_ids、user_key） | 非必需，原样带更稳 |
| `CM_ORG_LOG` / `userMobileForBigData` / `gdp_user_id` / `route` / `yx` / `grayscale` / `_zw_kvani5r` | 渠道、灰度、风控埋点 | 非必需，原样带更稳 |
| referer 里的 `token=QWHDSSOD...` | 签到页 SSO token | **建议带上**（脚本连 referer 一起存） |

结论：脚本**整段原样保存 + 原样发送**所有 Cookie（爸爸贴的 14 行全收），不做裁剪——服务端风控可能校验组合，少带反而翻车。判断是否登录态只看 `QWHD_SESSION_TOKEN` 或 `cmjsSSOCookie` 在不在，游客请求直接放行。

## Cookie 自动捕获（重点）

装好插件后，**打开中国移动 APP，进一次签到页**（就是抓包里 `wx.10086.cn/qwhdhub/qwhdmark/...` 那个页面）。`Cookie自动捕获` 开关默认开着，请求脚本会自动：

1. 拦下 `wx.10086.cn` 的请求，检查 Cookie 里有没有 `QWHD_SESSION_TOKEN` 或 `cmjsSSOCookie`（只认登录态，游客请求直接放行）。
2. 把登录 Cookie 和带 token 的 referer 存进 Loon 本地存储（`cmcc_cookie` / `cmcc_referer`）。
3. 收到「登录态已自动更新 ✓」通知，就成了。之后签到脚本每次自动读，不用再手填。
4. Cookie/来源页变化时才会再写、再通知，平时刷新页面不会一直弹。

Cookie 失效（抓包里的 `QWHD_SESSION_TOKEN` 带当天时间戳，过期常见）：**重新打开一次签到页**即可自动续上，不用改插件。

手动兜底：`cookie` / `referer` 两个参数留空即用捕获值；实在捕获不到，也可在里面粘贴整段 Cookie。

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
| `Cookie自动捕获` | 开 | 访问签到页时自动抓登录态，保持开启 |
| `Cookie（手动兜底）` | 空 | 留空用自动捕获值；捕获失败才手填整段 Cookie |
| `来源页（手动兜底）` | 空 | 留空用自动捕获的 referer（带登录 token） |
| `自动领奖` | 开 | 签到后自动领取累计签到任务 |
| `执行时间` | `0 5 * * *` | 默认每天 00:05 |
| `推送结果` | 开 | 通知显示签到/领奖/捕获结果 |

## 获取不到 CK 的排错步骤（重点）

捕获脚本是 `request` 类型，**必须让 wx.10086.cn 的 HTTPS 流量经过 Loon（开启 MitM + 安装 Loon CA 证书）**，否则 `$request.headers` 里根本没有 Cookie，脚本再怎么匹配也拿不到。爸爸既然能导出那份带完整 Header 的 HAR，MitM 这块应该是通的；如果换了网络/重装证书，先确认这一点。

按这个顺序查：

1. **看捕获开关**：`Cookie自动捕获` 必须开；改过开关后重新打开插件页面刷新一次。
2. **手动查状态**：Loon 首页点「移动CK状态」，通知会告诉你 `CK 已捕获 ✓ / CK 未捕获`、Cookie 字符数/项数、有没有 `QWHD_SESSION_TOKEN` 和 `cmjsSSOCookie`、referer 在不在、捕获时间。
3. **看日志**：打开 Loon 的请求日志，筛「移动捕获」，里面有 `命中 wx.10086.cn 请求`、`Header keys`、`Cookie 长度`、`QWHD_SESSION_TOKEN=true/false`。
   - 完全没有「命中」日志 → 脚本没触发：检查 MitM 域名、开关、脚本能否从 raw 下载（jsDelivr 备用：`https://cdn.jsdelivr.net/gh/Lwn666/loon-plugins@main/cmcc-signin/cmcc-capture.js`）。
   - 有「命中」但 `QWHD_SESSION_TOKEN=false` → 请求本身没带登录态：确认是在**已登录**的中国移动 APP 里打开签到页，不是浏览器游客访问。
   - 两项都 true 但仍提示未捕获 → 把日志反馈回来，小爱继续修。
4. **兜底**：实在捕获不到，把整段 Cookie 粘到 `Cookie（手动兜底）` 参数里，签到脚本会优先用它。

## 使用

- 定时：`执行时间` 到点自动跑。
- 手动：Loon 首页点「中国移动手动签到」立即跑一次。
- 通知显示 `签到成功 / 部分成功 / 签到失败`，附奖品名和失败原因。

## 注意

- 捕获脚本只从请求头读登录态并存到本地，**放行原请求**，不改流量，不需要 MitM 证书。
- 签到脚本的 `$httpClient` 自己发请求，也不需要配 `[Mitm] hostname`。
- 请求头里的 `login-check: 1`、`origin`、`referer`、`x-requested-with` 是抓包原样，别删。
- 登录 Cookie 只存在手机 Loon 的 `$persistentStore` 里，不会上传；分享插件前把两个兜底参数留空。
