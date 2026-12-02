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

**借鉴仓库其他捕获插件的做法**（1A2X / 小黑盒 / Readify 都是这套）：`http-request` 从请求头截登录态、存 `$persistentStore`、主脚本读取，参数用 `CAPTURE_ENABLE` + `NOTICE` + `DEBUG` 三件套，`[MITM]` 节点放插件末尾。中国移动特殊在 Cookie 被拆成十几行同名 header，Loon 有时只暴露其中一行，所以捕获脚本做了**跨请求累积合并**：每次请求拿到的 cookie 项按 key 合并进已存值（新值覆盖旧值），凑齐关键登录项才算捕获成功——多刷新几次签到页就能攒齐。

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

捕获脚本是 `request` 类型，**必须让 wx.10086.cn 的 HTTPS 流量经过 Loon 的 MitM 解密**，否则 `$request.headers` 里根本没有 Cookie，脚本再怎么匹配也拿不到。本插件已内置 `[MITM] hostname = wx.10086.cn`，不用手动加域名；**前提是手机已安装并信任 Loon 的 CA 证书**（爸爸能导出带完整 Header 的 HAR，说明证书装过；重装 App/换机后要重新装）。

按这个顺序查：

1. **看捕获开关**：`Cookie自动捕获` 必须开；改过开关后重新打开插件页面刷新一次。
2. **手动查状态**：Loon 首页点「移动CK状态」，通知会告诉你 `CK 已捕获 ✓ / CK 未捕获`、Cookie 字符数/项数、有没有 `QWHD_SESSION_TOKEN` 和 `cmjsSSOCookie`、referer、捕获时间，以及**脚本命中次数和最后命中的 URL**：

   - `脚本命中=0 次` → 请求脚本根本没跑：检查开关、MitM 证书、插件是否启用、脚本能否下载。
   - `脚本命中>0 次` 但 `QWHD_SESSION_TOKEN=无` → 请求跑到了但没登录态：确认在**已登录**的中国移动 APP 里打开签到页，或主配置里把 wx.10086.cn 设成 DIRECT/走代理都过 MitM。
   - 命中次数会累积，排错时可先在 Loon 里清除该脚本的持久化存储再重新试。
3. **看日志**：打开 Loon 的请求日志，筛「移动捕获」，里面有 `命中 wx.10086.cn 请求`、`Header keys`、`Cookie 长度`、`QWHD_SESSION_TOKEN=true/false`。
   - 完全没有「命中」日志 → 脚本没触发：检查 MitM 域名、开关、脚本能否从 raw 下载（jsDelivr 备用：`https://cdn.jsdelivr.net/gh/Lwn666/loon-plugins@main/cmcc-signin/cmcc-capture.js`）。
   - 有「命中」但 `QWHD_SESSION_TOKEN=false` → 请求本身没带登录态：确认是在**已登录**的中国移动 APP 里打开签到页，不是浏览器游客访问。
   - 两项都 true 但仍提示未捕获 → 把日志反馈回来，小爱继续修。
4. **兜底**：实在捕获不到，把整段 Cookie 粘到 `Cookie（手动兜底）` 参数里，签到脚本会优先用它。

## 脚本输出（仿仓库 THTV 插件的分步报告）

每次执行会打印五段（同时汇总推一条通知）：

```
#### 1. 初始化检查
- 目标站点 / 凭证状态 / 自动领奖开关
#### 2. 查询签到状态与用户信息
- 账号 / 本月已签 N 次 / 连续签到 N 天 / 今日签到 待签 or 已签 / 未使用奖品 / 补签机会
#### 3. 发起每日签到请求
- ✅ 签到成功
#### 4. 领取累计签到奖励
- ✅ 领奖成功：3签500MB日包
#### 5. 任务汇总完成
- 本月已签 / 连续天数 / 缺签日期 / 补签记录 / 补签机会+方式 / 已完成档位 / 未使用奖品 / 下一档奖励
```

字段来源（抓包 2026-12-03 实测，爸爸问的几项都在这）：

| 爸爸关心的 | 数据字段 | 抓包那天的实际值 |
|---|---|---|
| 连续签到多少天 | `markstatus` 日历(status=1/2 算已签) 往前数 | 12-01 补签 + 12-02/12-03 已签 = **3 天** |
| 本月累计签几次 | `userinfo.accumulateTimes` | **3 次** |
| 有没有缺签/被扣 | 日历里 status=0 的已过日期 | **无缺签** |
| 补签记录 | 日历里 status=2 的日期 | **12-01 补签过** |
| 能不能补签 | `redoMarkTimes` 机会 + `redoCard` 补签卡 | 机会 1 次、卡 0 张，有缺签才可补 |
| 补签方式 | `baseConfig.redoMarkType` + `redoMarkGoldFee` | 类型2=签到专属AI豆，**20/次**（类型1=补签卡） |
| 签到奖励（当日） | `todayPrizeType` + `domark.data.taskAwardChance` | 流量类，3签任务 → 500MB |
| 之前领了什么 | `accumulateTaskInfo` status=1 的档位 | **1签/2签/3签已完成** |
| 未使用奖品 | `commonInfo.unUsedPrizeNum` | **2 个** |
| 下一档 | `accumulateTaskInfo` 里 lackDay 最小的 | **4签1GB日包，还差 1 天** |

抓包里确实领到的奖品：`3签500MB日包`（2026-12-03 00:01:53，prizeId 2021022095，`status=UNUSED` 未使用）。

## 🚀 长效换票方案（逆向 10086.js，终极免开 APP）

从开源项目 `ChinaTelecomOperators/ChinaMobile` 的 `10086.js`（已脱壳，见 `references` 或 workspace 的 `10086.deob3.js`）扒出的核心机制：不靠保活续命，而是**用一批长效设备参数每天重放 APP 的 `autoLogin` 接口，服务端直接吐一个新 Cookie**。设备参数（imei/sn/xk/ak/appKey）是长期不变的，所以从此彻底不用打开 APP。

**加密链路（全部用爸爸 HAR 的真实数据逐字节验证过）**：

```
AES-128-CBC + PKCS7，IV 默认 9791027341711819：
  x-qen=2  → key bAIgvwAuA4tbDr9d
  x-qen=12 → key V0dSUFZtS1NWRnJa, IV UkdWMVpWTVVWaGVq
  x-qen=14 → key tVkdaRWRY0ZkV1Vr, IV VjFSQ1ZtVkQxRTlQ
RSA-1024 公钥加密 cellNum = "leadeon"+手机号+yyyyMMddHHmmss
x-token = AES(xk_path_time_nonce, REQUEST_CRYPT_2)
xs      = MD5(url + "_" + body明文 + "_Leadeon/SecurityOrganization")
x-sign  = MD5(x-token + "_" + time + "_" + nonce + "_" + JSESSIONID)
```

验证结果：从 HAR 的 x-qen=14 autoLogin 解出的参数，重建的 `x-token`/`xs`/`x-sign` 与抓包原值**完全一致**。

**用法**：

1. 装好插件（含三条新规则：参数捕获 / 定时换票 / 原签到）。
2. **只需一次**：在已登录的中国移动 APP 里触发一次登录（下拉刷新签到页、或退出重进 APP），`cmcc-app-capture.js` 会拦下 `autoLogin` 请求、AES 解出参数存本地，弹「登录参数已捕获 ✓」。
3. 之后每天 08:00 `cmcc-ticket.js` 自动重放换票，拿到新 Cookie；00:05（或设定时间）签到脚本用新 Cookie 签到领奖。**全程不用打开 APP**。
4. Loon 首页点「移动CK状态」可看捕获时间、签发时间、有效期。

**注意**：
- 换票需要 Loon Build 988+（用内置 `$crypto.aes`）和 JS BigInt（RSA 加密 cellNum）。
- 若 APP 触发的是滑块风险用户（带 devToken），捕获会跳过——正常登录账号不受影响。
- 原「Cookie 自动捕获 + 保活」方案保留作兜底，两条路都通。

## CK 有效期（抓包 Set-Cookie 实测）

| Cookie | 有效期 | 含义 |
|---|---|---|
| `QWHD_SESSION_TOKEN` | **Max-Age=1800（30 分钟）** | 核心会话令牌。值里内嵌签发时间：`365881D20261203T000146076D5873` → `2026-12-03 00:01:46`，与抓包时刻精确吻合 |
| `qwhd_center_router` | Max-Age=2592000（30 天） | 路由 |
| `cmjsSSOCookie` / `cmtokenid` | session（浏览器会话） | SSO 登录态，值里也带时间戳 `...20261203 000150...` |
| `route` | Expires 次日 00:01:47（北京） | 网关路由 |
| `yx` | Max-Age=300（5 分钟） | 渠道 |

**关键**：`QWHD_SESSION_TOKEN` 是 **30 分钟滑动续期**——APP 每次请求服务端都回同一个 token 并把 Max-Age 重置为 1800。抓包 277 条请求里这个 token 被服务端反复下发 **18 次**、值始终不变，证明只要每 30 分钟内有一次请求，会话就永不过期。**关掉 APP 超过 30 分钟没有请求，才会过期**。

## 免开 APP：CK 保活（核心功能）

爸爸不想天天打开 APP——插件内置了**保活机制**解决这个痛点：

- `CK保活（免开APP）` 开关（默认开）+ `保活频率`（默认 `*/20 * * * *`，每 20 分钟）
- 保活脚本 `cmcc-keepalive.js` 每 20 分钟发一次轻量的 `markstatus` 查询，服务端就持续续期那个 30 分钟的会话令牌
- **只要 Loon 在跑（iOS 上保持 VPN/配置打开），CK 就一直新鲜，捕获一次后再也不用手动打开中国移动 APP**
- 保活成功静默不弹通知；只有失败（CK 真失效）才通知一次提醒重新捕获，且同一错误只通知一次不轰炸

**日常用法**：装好插件 → 打开一次中国移动 APP 签到页完成捕获 → 之后 Loon 常开即可，签到和保活全自动。Loon 完全关掉超过 30 分钟（比如手机重启、切换配置）才需要重新打开一次 APP 捕获。

**为什么 APP 不是每天打开也不用登录**（爸爸的疑问，抓包揭晓）：中国移动有三层凭证——

| 层级 | 凭证 | 有效期 | 谁维护 |
|---|---|---|---|
| 1. APP 登录态 | `wap.js.10086.cn` 的 `accessToken` + `refreshToken` | **12h / 12.5h**（抓包 exp 实测 12:01:50 / 12:31:50） | APP 内部自动刷新 |
| 2. 签到 SSO | `wx.10086.cn/qwhdsso` 的 `sid=QWHDSSOD...` + `appTokenLogin(jwtToken)` | 每次打开 APP 静默换票 | APP 内部 |
| 3. 签到会话 | `QWHD_SESSION_TOKEN` | **30 分钟滑动续期** | 脚本保活接管 |

APP 之所以"不用天天登录"，是靠第 1、2 层在后台静默续期；第 2 层的 `jwtToken` 是 560 字节加密票 + 设备信息签名（`getBigNetToken`），脚本复现难度高且易失效。所以小爱的策略是**接管第 3 层**：用保活 cron 让 30 分钟的会话令牌永不过期——这层完全由脚本掌控，最稳。

**想延长得更久？** 把 `保活频率` 调小（如 `*/15 * * * *` 每 15 分钟）更保险；或保持默认 20 分钟即可（小于 30 分钟就不断）。代价是每 20 分钟一次轻量 GET 请求，流量可忽略。

**查看有效期**：Loon 首页点「移动CK状态」，通知里会显示：
- `令牌签发=2026-12-03 00:01:46` —— 从 token 值解析出的签发时间
- `有效期=已签发 N 分钟 · 30分钟内有效 / 理论已过期(30分钟)` —— 实时评估

捕获脚本会在每次命中时刷新这个签发时间。想要签到稳，每天定时跑之前让 APP 打开一次签到页刷新 CK，或者把签到时间设在你平常玩手机的点。

补签接口（本插件只报告、不自动补签——补签要花 AI 豆/补签卡，得爸爸点头）：
`POST /qwhdhub/api/mark/mark31/redomark`，body `{"date":"YYYYMMDD","redoMarkType":"1"(卡)/"2"(豆)}`。

## 使用

- 定时：`执行时间` 到点自动跑。
- 手动：Loon 首页点「中国移动手动签到」立即跑一次。
- 通知显示 `签到成功 / 今日已签到 / 部分成功 / 签到失败`，附奖品名和失败原因。
- **幂等处理**：服务端回 `HAVE_MARKED`（今日已签到过）算正常状态，显示「今日已签到 · 已经签到过了，无需重复签到」，不再甩一坨 JSON；其他失败只显示服务端中文提示。

## 注意

- 捕获脚本只从请求头读登录态并存到本地，**放行原请求**，不改流量，不需要 MitM 证书。
- 签到脚本的 `$httpClient` 自己发请求，也不需要配 `[Mitm] hostname`。
- 请求头里的 `login-check: 1`、`origin`、`referer`、`x-requested-with` 是抓包原样，别删。
- 登录 Cookie 只存在手机 Loon 的 `$persistentStore` 里，不会上传；分享插件前把两个兜底参数留空。
