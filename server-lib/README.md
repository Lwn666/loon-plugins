# 服务器端共用模块

## `yc_solve.py`

YesCaptcha 客户端（Cloudflare Turnstile 的付费兜底）。`1a2x-signin/server/daily.py` 与
`xc-login/xc-signin.py` 都会在本地 cfsolve 求解失败时用它。

- 密钥读取顺序：环境变量 `YESCAPTCHA_KEY` → `~/.yescaptcha_key`（权限 600）
- 仓库里不含任何密钥
- 部署位置：`/data/home/lib/yc_solve.py`，调用方需 `export PYTHONPATH=/data/home/lib`

```bash
python3 -c "import yc_solve; print(yc_solve.balance())"   # 查余额（需已配密钥）
```
