# 什么值得买 每日签到（Loon 插件）

什么值得买（SMZDM）App 每日自动签到。**打开一次 App 自动抓 Cookie，不用手填**；每天定时签到，结果推送通知；支持多账号与手动触发。

## 安装

Loon → 配置 → 插件 → 添加：

```
https://raw.githubusercontent.com/Lwn666/loon-plugins/main/smzdm-signin/smzdm-signin.plugin
```

插件已声明 MITM 域名（`www.smzdm.com`、`user-api.smzdm.com`、`zhiyou.smzdm.com`），装好后确认 Loon 的证书已安装并信任（Loon → 设置 → MitM）。

## 使用

1. 装好插件后**打开一次什么值得买 App**（任意页面都会请求 `user-api.smzdm.com`），捕获成功会收到「Cookie 已自动获取 ✓」。
2. 之后每天 08:10 自动签到（时间可在插件参数里改）。
3. 想在 Loon 首页点一下立即签到，用「什么值得买 手动签到」这个 Generic 脚本。

## 参数

| 参数 | 默认 | 说明 |
|---|---|---|
| 自动捕获Cookie | 开 | 打开 App/网页时自动更新 Cookie |
| 手动Cookie(可选) | 空 | 自动捕获失效时兜底；可整段粘贴 Cookie，也可只填 `sess` 的值；多账号换行分隔 |
| 签到时间 | `10 8 * * *` | 任意 cron 表达式 |
| 忽略本机记录 | 关 | 本机记过今日已签也强制再请求一次 |
| 调试日志 | 关 | 输出详细日志 |

## 原理

- **凭证**：Cookie 中的 `sess`。抓包核验（2026-12-10）：只带 `sess` 一个键就能通过鉴权，不需要 `smzdm_id`、`token`、`sk`、`sign` 等其余字段。
- **签到接口**：`GET https://zhiyou.smzdm.com/user/checkin/jsonp_checkin`（网页端接口，纯净 JSON 返回，无 sign 校验）。
- **必须用浏览器 UA + Referer**：抓包里用 App UA 请求会返回 `{"error_code":1,"error_msg":{"public":"数据错误"}}`；换成 iPhone Safari UA + `Referer: https://zhiyou.smzdm.com/user/` 立刻通过（已实测同一 Cookie 两种 UA 对照）。
- **为什么不用 App 接口** `POST user-api.smzdm.com/checkin`：它强制校验 `sign`（乱写 → `check Sign Fail`，缺参 → `Sign param not enough`，改 `time` 用旧 sign 同样失败）。公开逆向文章给出的算法是「参数排序拼接 + `&key=` + 固定 key 后取大写 MD5」，但用该 key 对 v11.0.40 iOS 抓包的 6 个参数做了全子集 × 正倒序 × 5 种拼接后缀穷举，**无一命中**（key 或拼接规则已随版本变化），因此改走网页接口，稳定且无需逆签名。
- **幂等**：已签到时接口返回 `error_code: 0` + `今日已领 N 积分` 文案，脚本据此显示「今日已签到」，不会报错也不会重复加分。

## 验证记录（2026-12-10）

本地用 Loon 垫片（`selftest-harness.js` 模拟 `$persistentStore` / `$httpClient` / `$notification`）跑真实接口，16 项全过：

- 捕获脚本：写入 `smzdm_cookie`、含 `sess=`、首次通知、同账号去重、内容不变不重复通知、非目标域名跳过。
- 签到脚本：真实接口返回 `error_code 0` 并正确解析出连续天数/碎银/经验/补签卡；写入当日记录；二次执行命中本机记录跳过；坏 sess 明确报 `签到失败：请先登录` 且汇总显示 `1/2`；无 Cookie 时提示先打开 App。

```
cd smzdm-signin && SMZDM_COOKIE='sess=...' node selftest.js
```

## 已知限制

- **多账号**：Cookie 按行存储（最多 5 个），同 `smzdm_id` 自动覆盖为最新。切换账号时在新账号登录后打开一次 App 即可追加。
- **Cookie 失效**：网页登录态过期后接口会 302 跳登录，通知里会明确写「Cookie 已失效」，重新打开 App 即自动刷新。
- **证书校验**：极少数 App 版本若开启证书固定（pinning），MITM 可能导致 App 网络异常。此时关掉「自动捕获Cookie」，把手动 Cookie 填进参数即可。
- 签到成功与否以服务端返回为准；本插件不做「积分到账」二次校验。

## 文件

| 文件 | 作用 |
|---|---|
| `smzdm-signin.plugin` | 插件定义（Script v2 语法，Loon 3.5.1(983)+） |
| `smzdm-capture.js` | Cookie 自动捕获（http-request） |
| `smzdm-signin.js` | 签到主逻辑（cron + generic） |
| `selftest.js` / `selftest-harness.js` | 本地自测与 Loon 运行环境垫片（不参与线上运行） |
