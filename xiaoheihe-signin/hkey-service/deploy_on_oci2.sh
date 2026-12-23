#!/bin/sh
# 在 OCI2 上执行（用户 opc）：把 sub-http.service 换成带 /hkey 的 Python 服务
set -e
mkdir -p "$HOME/hkey-service"
cd "$HOME/hkey-service"
# 静态目录仍是 /home/opc/sub（原 sub-http 行为），/hkey 走签名
cat > /tmp/sub-http.service.new <<'EOF'
[Unit]
Description=subscription HTTP (1G) + hkey sign service
After=network.target
[Service]
Type=simple
User=opc
Environment=HKEY_STATIC_DIR=/home/opc/sub
Environment=HKEY_PORT=8081
ExecStart=/usr/bin/python3 /home/opc/hkey-service/hkey_http.py
Restart=on-failure
[Install]
WantedBy=multi-user.target
EOF
sudo cp /tmp/sub-http.service.new /etc/systemd/system/sub-http.service
sudo systemctl daemon-reload
sudo systemctl restart sub-http.service
sleep 1
echo "active=$(systemctl is-active sub-http.service)"
echo "lwn_head=$(curl -s -m 5 http://127.0.0.1:8081/lwn.txt | head -c 30)"
echo
echo "hkey_resp=$(curl -s -m 8 'http://127.0.0.1:8081/hkey?mode=request&path=/task/sign_v3/get_sign_state&time=1766450000&imei=4187fb55b1be198a&heybox_id=88854293&os_version=9')"
echo
echo "report_resp=$(curl -s -m 8 -X POST -H 'Content-Type: application/json' -d '{"mode":"report","path":"/account/data_report/","time":"1766450000","imei":"4187fb55b1be198a","heybox_id":"88854293","os_version":"9","text":"{\"events\":[]}"}' http://127.0.0.1:8081/hkey | head -c 160)"
