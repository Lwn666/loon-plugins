# Readify 圣诞活动

Readify 阅读 App 圣诞活动 `christmas-2026` 自动抽奖 + 彩球兑换（优先圣诞大礼包）。

## 功能

- 打开 Readify App 任意页面自动捕获凭证（`x-token` / `x-user-id` / `x-device-id`），与 readify-signin 共用
- 默认每 4 小时检查一次：有圣诞硬币就自动抽奖（≥10 硬币十连，否则单抽）→ 按优先级兑换彩球 → 一条推送
- **兑换优先大礼包**（`GRAND_FIRST` 默认开）：抽奖期内且大礼包未兑时，四色各留 1 个：
  1. 四色齐 → 立即兑 `CHRISTMAS_BUNDLE`（HD 150 天 + 克隆位 10 个 + 书籍导出 20 本 + 圣诞徽章）
  2. 绿蓝红各有 ≥2 → 兑 `THREE_COLOR_CHOICE`（HD 90 天 或 导出 10 本，留 1 套给大礼包）
  3. 多余绿 → `HD_7D`（HD 7 天）；多余蓝 → `CLONE_2`（克隆位 2 个）
- 大礼包已兑 / 兑奖缓冲期（12-29 起）/ 关闭 `GRAND_FIRST` → 不再保留，按 三色自选 → 绿 → 蓝 清空
- 无事可做时静默不推送

## 安装

插件地址（Loon → 配置 → 插件 → 添加）：

```
https://raw.githubusercontent.com/Lwn666/loon-plugins/main/readify-christmas/readify-christmas.plugin
```

装好后打开一次 Readify App（任意页面）完成凭证捕获。之后自动执行，也可在 Loon 首页手动触发。

## 活动与接口说明（抓包 + H5 bundle 实测 2026-12-23）

活动 `christmas-2026`：抽奖期 12-22 00:00 → 12-28 23:59；兑奖缓冲期 12-29 → 1-4（只花不赚）；1-5 00:00 清空（Asia/Hong_Kong）。

| 动作 | 请求 | 说明 |
|---|---|---|
| 总览 | `GET /api/campaigns/christmas/overview` | 资产、任务、概率、兑换商品（含 `redeemed`） |
| 抽奖 | `POST /api/campaigns/christmas/draws` | body `{"requestId":"<uuid>","count":1\|10}`，返回 `assetsAfter` |
| 兑换 | `POST /api/campaigns/christmas/exchanges` | body `{"requestId","skuCode","quantity","optionCode"?}` |
| 记录 | `GET /api/campaigns/christmas/records/draws` 等 | 本插件不调用 |

商品 SKU：`HD_7D`（1 绿 → HD 7 天）、`CLONE_2`（1 蓝 → 克隆位 2）、`THREE_COLOR_CHOICE`（绿蓝红各 1 → `optionCode` `HD_90D` 或 `AI_EXPORT_10`）、`CHRISTMAS_BUNDLE`（四色各 1 → 大礼包，限 1 次）。

业务错误码：`240003` 未开始 / `240004` 已结束 / `240030` 资产不足 / `240032` 彩球不足 / `240033` 大礼包已兑 / `240040` 抽奖硬币不足。

任务：`DAILY_ACTIVE`（每天登录 +1，打开 App 自动到账，`autoReward`）、`DAILY_READING`（实为**听满 10 分钟**，`autoReward`，算听书时长不认阅读上报）、`INVITE`（+2/人）、`REVIEW` / `SHARE`（提交审核后领取 +5）。本插件只做抽奖和兑换，不刷任务。

## 安全设计（抽奖/兑换是状态变更请求）

- POST **不自动重试**；`requestId` 为随机 UUID（服务端幂等去重）
- 抽奖网络错误 → 标记「结果未知」并重新只读查总览对账，不重复提交
- 兑换被拒（如 240030）→ 记录错误并停止本轮兑换
- 凭证失效（HTTP 200 + `code:200000`）→ 推送提醒重新打开 App

## 参数

| 参数 | 默认 | 说明 |
|---|---|---|
| 自动抽奖 | 开 | 有硬币就抽（≥10 十连） |
| 自动兑换 | 开 | 彩球自动兑换 |
| 优先大礼包 | 开 | 四色各留 1 个给大礼包，多余才换小奖 |
| 三色兑换选项 | `HD_90D` | 绿蓝红三色换 `HD_90D`（90 天 HD）或 `AI_EXPORT_10`（导出 10 本） |
| 执行时间 | `0 */4 * * *` | cron 表达式 |
| 凭证自动捕获 | 开 | 打开 App 时更新 token |
| 推送通知 | 开 | 有抽奖/兑换/异常时推送 |
| 调试模式 | 关 | 输出详细日志 |

## 本地测试

```bash
node mock-test.js   # 14 个桩用例：单抽/十连/大礼包优先/保留四色/三色自选/缓冲期/全链路/凭证失效/网络错误/静默/被拒/参数形态
node selftest.js    # 真实接口只读自检（仅 GET overview，不产生写操作）
```
