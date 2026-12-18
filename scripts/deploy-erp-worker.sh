#!/usr/bin/env bash
set -euo pipefail

root=$(realpath -e "$2")
release=$(realpath -e "$3")
[[ "$root" =~ ^/[a-zA-Z0-9_./-]+$ && "$root" != "/" ]]
home="$root/.erp"
unit=importadora-erp.service
state=.erp-sync-scheduler-state.json
test -f "$release/.env"
test -f "$release/prisma/erp-sync-scheduler.ts"
test -x /usr/bin/node
test -x /usr/bin/flock
test -d /run/systemd/system

case "$1" in
  prepare)
    install -d -m 700 "$home"
    cat > "$home/$unit" <<UNIT
[Unit]
Description=Importadora Super ERP
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
WorkingDirectory=$home/current
Environment=NODE_ENV=production
Environment=ERP_WORKER_HOME=$home
ExecStart=/usr/bin/flock --no-fork --nonblock $home/worker.lock /usr/bin/node --env-file=.env --import tsx prisma/erp-sync-scheduler.ts
Restart=always
RestartSec=3
TimeoutStopSec=45min

[Install]
WantedBy=multi-user.target
UNIT
    if ! cmp -s "$home/$unit" "/etc/systemd/system/$unit"; then
      install -m 644 "$home/$unit" "/etc/systemd/system/$unit"
      systemctl daemon-reload
    fi
    # One-time handoff from the legacy web child. Leave the old web running
    # if its job doesn't finish. Independent CLI jobs don't need to drain.
    if [[ ! -f "$release/scripts/deploy-erp-worker.sh" ]]; then
      echo "Waiting for legacy ERP jobs to finish before switching PM2."
      cd "$release"
      node --env-file=.env <<'JS'
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();
const { setTimeout: sleep } = require("node:timers/promises");
(async () => {
  const deadline = Date.now() + 45 * 60000;
  while (Date.now() < deadline) {
    const active = await db.erpSyncLog.count({
      where: { status: "RUNNING", trigger: { in: ["AUTOMATIC", "MANUAL"] } }
    });
    const second = new Date().getSeconds();
    if (!active && second >= 8 && second <= 48) return;
    await sleep(2000);
  }
  throw new Error("ERP still busy. Leaving the previous release running.");
})().finally(() => db.$disconnect());
JS
      if [[ -s "$state" ]]; then
        node -e 'const fs=require("node:fs");const data=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));data.lastTick=Math.floor(Date.now()/60000);fs.writeFileSync(process.argv[2],JSON.stringify(data))' "$state" "$home/$state.tmp"
        mv -f "$home/$state.tmp" "$home/$state"
      fi
    fi
    ;;
  activate)
    [[ "$release" == "$root/"* ]]
    test -f "$release/scripts/deploy-erp-worker.sh"
    ln -s "$release" "$home/next.$$"
    mv -Tf "$home/next.$$" "$home/current"
    # Starting an active unit is a no-op. The old PID owns its release and
    # will exit at the next idle boundary, then systemd follows the new link.
    systemctl enable --now "$unit"
    last_pid=
    for attempt in {1..30}; do
      pid=$(systemctl show "$unit" -p MainPID --value)
      if [[ "$pid" != 0 && "$pid" == "$last_pid" ]] && systemctl is-active --quiet "$unit" &&
         [[ -f "/proc/$pid/cwd/prisma/erp-sync-scheduler.ts" ]] && ! flock -n "$home/worker.lock" true; then
        echo "ERP worker active (PID $pid)."
        exit 0
      fi
      last_pid=$pid
      sleep 2
    done
    echo "ERP worker did not acquire its lock" >&2
    exit 1
    ;;
  *) exit 2 ;;
esac
