#!/usr/bin/env bash
set -euo pipefail
release=$(pwd -P)
[[ "$release" =~ ^/[a-zA-Z0-9_./-]+$ && -f .env && -d /run/systemd/system ]]
root=/opt/super-ventas-wa
install -d -m 755 "$root"
if [[ -x "$release/.sales-node" ]]; then
  install -m 755 "$release/.sales-node" "$root/node.next"
  mv -f "$root/node.next" "$root/node"
else
  ln -sfn "$(command -v node)" "$root/node"
fi
"$root/node" -e 'require("node:sqlite"); console.log("Ventas runtime",process.version)'
src=integrations/ventas-vps
version=$(cat "$src"/{package*.json,bridge.mjs,delivery.mjs} | sha256sum | cut -c1-20)
dir="$root/$version"
if [[ ! -f "$dir/.ready" ]]; then
  install -d -m 755 "$dir"
  install -m 644 "$src"/{package*.json,bridge.mjs,delivery.mjs} "$dir/"
  (cd "$dir"; npm ci --ignore-scripts --omit=dev --no-audit --no-fund
   "$root/node" --check bridge.mjs
   "$root/node" --input-type=module -e 'import {useSqliteAuthState} from "@whiskeysockets/baileys"; const db=await useSqliteAuthState({dbPath:":memory:",driver:"node:sqlite"}); await db.saveCreds(); db.close()')
  touch "$dir/.ready"
fi
cat > "$root/wa.unit" <<UNIT
[Unit]
Description=Super WhatsApp ventas
After=network-online.target
Wants=network-online.target

[Service]
DynamicUser=yes
User=super-ventas-wa
StateDirectory=super-ventas-wa
StateDirectoryMode=0700
RuntimeDirectory=super-ventas-wa
RuntimeDirectoryMode=0700
UMask=0077
WorkingDirectory=$dir
ExecStart=$root/node bridge.mjs
Restart=always
RestartSec=8
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
NoNewPrivileges=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
MemoryMax=512M
StandardOutput=null
StandardError=null

[Install]
WantedBy=multi-user.target
UNIT
cat > "$root/feed.unit" <<UNIT
[Unit]
Description=Super confirmed sales queue
After=network-online.target super-ventas-wa.service
Wants=super-ventas-wa.service

[Service]
StateDirectory=super-ventas-feed
StateDirectoryMode=0700
UMask=0077
WorkingDirectory=$release
Environment=NODE_ENV=production
Environment=NODE_PATH=$release/node_modules/next/dist/compiled
ExecStart=$root/node --env-file=.env --import tsx scripts/sales-vps-worker.ts
Restart=always
RestartSec=10
PrivateTmp=yes
NoNewPrivileges=yes
ProtectSystem=strict
MemoryMax=512M
Nice=8

[Install]
WantedBy=multi-user.target
UNIT
restart=0
if ! cmp -s "$root/wa.unit" /etc/systemd/system/super-ventas-wa.service; then restart=1; fi
install -m 644 "$root/wa.unit" /etc/systemd/system/super-ventas-wa.service
install -m 644 "$root/feed.unit" /etc/systemd/system/super-ventas-feed.service
systemctl daemon-reload
systemctl enable super-ventas-wa.service super-ventas-feed.service
if (( restart )); then systemctl restart super-ventas-wa; else systemctl start super-ventas-wa; fi
start=$(date +%s)
systemctl restart super-ventas-feed
for attempt in {1..45}; do
  if systemctl is-active --quiet super-ventas-wa && systemctl is-active --quiet super-ventas-feed &&
    [[ -s /var/lib/super-ventas-feed/status.json ]] && (( $(stat -c %Y /var/lib/super-ventas-feed/status.json) >= start )); then
    curl -fsS --max-time 4 --unix-socket /run/super-ventas-wa/bridge.sock -d '{"action":"status"}' http://localhost/ |
      "$root/node" -e 'let text=""; process.stdin.on("data",c=>text+=c).on("end",()=>{const s=JSON.parse(text);if(!s.status)process.exit(1); console.log("Sales service",s.status,"test",s.test)})'
    systemctl is-active super-ventas-wa super-ventas-feed
    exit 0
  fi
  sleep 2
done
systemctl show super-ventas-wa super-ventas-feed -p ActiveState -p SubState -p Result -p ExecMainStatus
exit 1
