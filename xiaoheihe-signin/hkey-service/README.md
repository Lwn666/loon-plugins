# hkey-service（小黑盒 App 签名服务）

替代 2026-12-18 停服的第三方 `hkey.qcciii.com/hkey`，接口完全兼容：

- `GET /hkey?mode=request&path=..&time=..&imei=..&heybox_id=..&os_version=..`
  → `{"status":"ok","result":{"hkey","_rnd","version","build","time","nonce"}}`
- `POST /hkey` `{mode:"report", path, text, time, imei, heybox_id, os_version}`
  → 额外带 `data` / `key` / `sid`（gzip + AES-128-CBC + RSA 上报加密）
- 其他路径：静态文件从 `HKEY_STATIC_DIR`（默认 `/home/opc/sub`）提供，保留原 `sub-http` 的 `/lwn.txt` 订阅。

## 算法来源

本地 App 签名 + 上报加密移植自 MIT 许可的 [`renaxm/heybox-sign-local`](https://github.com/renaxm/heybox-sign-local)
（其算法参考 [`Cansiny0320/heybox-daily`](https://github.com/Cansiny0320/heybox-daily)），
已与 Node 参考实现交叉验证：`customSHA512` / `customHmac` / `eE2` / `eE3` / `hkey` / `_rnd` 逐字节一致。
绑定 App `1.3.398` / build `1142` / shader `14`。

## 部署（OCI2，opc 用户）

```
/home/opc/hkey-service/{hkey_server.py,hkey_http.py}
systemd unit: sub-http.service
  ExecStart=/usr/bin/python3 /home/opc/hkey-service/hkey_http.py
  Environment=HKEY_STATIC_DIR=/home/opc/sub
  Environment=HKEY_PORT=8081
```

- 端口 8081，同时服务 `/lwn.txt` 与 `/hkey`
- 经 CF 隧道暴露：`https://sub.lwn666.dpdns.org/hkey`
- 依赖：python3（3.9）、openssl（仅 report 模式用 AES-CBC / RSA）

部署脚本：`deploy_on_oci2.sh`（在 OCI2 上 `sh deploy_on_oci2.sh`）。
本机自测：`python3 hkey_server.py selftest`。

## 验证记录（2026-12-23）

1. 签名算法：Python 与 Node 参考实现对同一输入输出一致（`hkey=5499586E`、`_rnd=14:1DB69555`）。
2. 公网隧道：`GET https://sub.lwn666.dpdns.org/hkey?...` 返回 `status:"ok"`；`/lwn.txt` 仍 200。
3. 服务端接受度：带自建签名 + 假 Cookie 调 `api.xiaoheihe.cn/task/sign_v3/get_sign_state`
   → `{"msg":"请重新登录","status":"relogin"}`（签名校验通过，只是假 Cookie）；
   对照组不带 `hkey` → `{"msg":"缺少必要参数[hkey]","status":"failed"}`。
