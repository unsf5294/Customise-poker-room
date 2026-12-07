#!/usr/bin/env bash
# Rebuild and restart after new code was copied to /opt/poker-room. Run as root.
# A restart cancels a hand in progress (chips go back to before it) and pauses running games:
# update between sessions, or press Resume in the admin view afterwards.
set -euo pipefail
cd /opt/poker-room
npm ci --no-audit --no-fund
npm run build
install -m 644 deploy/poker-room.service /etc/systemd/system/poker-room.service
install -m 644 deploy/poker-backup.service /etc/systemd/system/poker-backup.service
install -m 644 deploy/poker-backup.timer /etc/systemd/system/poker-backup.timer
systemctl daemon-reload
systemctl restart poker-room.service
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3000/healthz >/dev/null; then echo "Updated and running."; exit 0; fi
  sleep 1
done
echo "The server did not come back. Check: journalctl -u poker-room -n 50" >&2
exit 1
