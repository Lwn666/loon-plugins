# 中国移动 App 净化（Loon 插件）

去除中国移动 App 的开屏广告、首页弹窗与悬浮广告、推荐区块，精简底部导航与「我的」页，清除红点角标、推送、Toast 与搜索热词。

适配自 QX 片段 **[ZenmoFeiShi/Qx · cmcc-ad-clean.snippet](https://github.com/ZenmoFeiShi/Qx/blob/main/cmcc-ad-clean.snippet)**（作者 TG@ZenMoFiShi，2026-12-19，v1.0.0）。

## 安装

```
https://raw.githubusercontent.com/Lwn666/loon-plugins/main/cmcc-ad-clean/cmcc-ad-clean.plugin
```

Loon → 配置 → 插件 → `+` → 粘贴地址。装好后开启 MITM（插件已带 `client.app.coc.10086.cn`、`res.app.coc.10086.cn`），然后**完全退出并重开**中国移动 App。

## 做了什么

| 类型 | 目标 | 动作 |
|---|---|---|
| Rewrite | `client.app.coc.10086.cn/biz-orange/DN/init/startInit` | `reject(404)` 拦掉开屏初始化 |
| Rewrite | `res.app.coc.10086.cn/zmfs/blank.png` | `reject_img(200)` 返回空白图 |
| Rewrite | `res.app.coc.10086.cn/zmfs/blank.html` | `reject(200)` 返回空页 |
| Script | 12 个首页/导航/我的页/消息/搜索接口 | 解密 AES 响应 → 清洗字段 → 重新加密并重算 `r-token` 签名 |

被封装的 12 个接口（路径均在 `client.app.coc.10086.cn/biz-orange/` 下）：

```
DN/init/getNavigation
DN/bottomNavigationService/getNavigationInfo
DN/homePage/getTopAreaList
DN/multipleInterfaces/aggregationData
DN/myPageNew/getMyPageNew
DN/mypage/getMyPageWaterFall
SHS/codeTable/getHomeCodeTableList
SHS/codeTable/getPointConfiqUration
DH/toast/august/getToast
DH/message_query/index/getLatestPushMsg
DH/msg/ph/unReadTotal
DN/searchWord/getSearchWordInfo
```

## QX → Loon 适配点

| QX 写法 | Loon 新语法 |
|---|---|
| `url script-response-body <js>` | `response if ${url} ~= /…/ then script("…") with requires_body=true` |
| `url reject` | `request if … then reject(404)` |
| `url reject-img` | `request if … then reject_img(200)` |
| `url reject-200` | `request if … then reject(200)` |

脚本本体只改了一处：`$response.body` 在 Loon 里可能是 `Uint8Array`（`requires_body=true` 时），加了 4 行归一化成字符串，其余逻辑（自带的 AES / Base64 / MD5 / UTF-8 实现、`r-token` 重算、`xd` 头跳过）原样保留，不依赖 `atob`/`Buffer`/`crypto`，可直接跑在 Loon 的 JSCore 沙箱里。

## 验证（2026-12-23，WebKit JSCore = 与 Loon 同引擎）

| 用例 | 结果 |
|---|---|
| 非目标 URL | 原样放行 `{}` |
| 目标 URL 但 body 不是合法密文 | 原样放行 `{}` |
| 首页顶部区块过滤（2 个保留模块 + 1 个广告） | 改写成功，仅保留 `XBMB01`/`XBZB01`，`lastPage:true` |
| 红点清零（`msgunread/actunread`） | 改写为 0 |
| 响应带 `r-token` 但请求缺 `x-nonce` | 放弃修改（签名无法重算） |
| 响应无 `x-pen` / 已带 `xd` 标记 | 放弃修改 |
| `content-length` | 随新 body 长度重算 |
| `r-token` 签名头 | 随新 body 重算（MD5） |

**未验证**：真机中国移动 App 实测（需要已安装该 App 的设备）；若 App 升级改了接口路径或密钥表（脚本内 `CM_KEYS`），需要重新抓包更新。

## 排障

| 现象 | 处理 |
|---|---|
| 装了没效果 | 确认 MITM 已开、证书已信任；彻底杀掉 App 重开（首页接口有缓存） |
| 只去掉了广告但红点还在 | 红点接口是 `DH/msg/ph/unReadTotal`，确认它在 MITM 列表内 |
| App 空白/闪退 | 先关插件确认是净化导致；可能 App 更新改了响应格式，反馈给我重新抓包 |

## 更新日志

- 2026-12-23 首版：适配 cmcc-ad-clean v1.0.0
