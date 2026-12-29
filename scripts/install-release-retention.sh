#!/bin/bash
set -euo pipefail
umask 077
test "$(id -u)" = 0
cd "$(dirname "$0")"
test -x /usr/bin/borg
test -x /usr/bin/rsync
vault=/home/IMPORTADORA-backups/versiones-v1
secret=/root/.config/importadora-retention
[[ "$(realpath -e /home/IMPORTADORA-backups)" == /home/IMPORTADORA-backups ]]
[[ ! -L "$vault" && ! -L "$secret" && ! -L "$secret/passphrase" && ! -L "$vault/borg" ]]
install -d -m 700 "$vault" "$secret"
if [[ ! -e "$secret/passphrase" && ! -e "$vault/borg" ]]; then
  ( set -C; openssl rand -hex 48 > "$secret/passphrase" )
fi
test -s "$secret/passphrase"
export BORG_PASSCOMMAND="/bin/cat $secret/passphrase"
if [[ ! -e "$vault/borg" ]]; then
  borg init --encryption=repokey "$vault/borg" >/dev/null
fi
borg list --short "$vault/borg" >/dev/null
test "$(stat -c '%u:%a' "$secret/passphrase")" = 0:600
for unit in /usr/local/sbin/importadora-retention.py /etc/systemd/system/importadora-retention.{service,timer}; do
  if [[ -e "$unit" || -L "$unit" ]]; then
    echo "Existing file. Review and back it up before upgrading." >&2
    exit 1
  fi
done
/usr/bin/python3 -I -B release_retention.py
systemd-analyze verify importadora-retention.service importadora-retention.timer
install -m 700 release_retention.py /usr/local/sbin/importadora-retention.py
install -m 644 importadora-retention.service importadora-retention.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now importadora-retention.timer
systemctl is-enabled --quiet importadora-retention.timer
systemctl is-active --quiet importadora-retention.timer
