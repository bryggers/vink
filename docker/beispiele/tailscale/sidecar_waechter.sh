#!/bin/bash
# Sidecar-Wächter für Vink, per Cron alle fünf Minuten:
#
#   */5 * * * * root /opt/vink/sidecar_waechter.sh
#
# Vink hängt mit network_mode: service:vink-ts am Sidecar. Startet der
# Sidecar neu (Host-Neustart, Tailscale-Update, Absturz), bleibt die App
# im alten, verwaisten Netz-Namensraum: Beide melden "Up", von außen
# ist Vink trotzdem tot.
#
# Erkennung: Ist der Sidecar später gestartet als die App, ist die App
# verwaist. Dann wird sie neu gestartet und das ins Log geschrieben.
#
# Nach einem Stromausfall startet Docker bis Fassung 28 die App manchmal vor
# dem Sidecar. Dann bleibt sie ganz aus, mit „cannot join network“. Wer sie
# selbst anhält, dem startet der Wächter sie nicht wieder.
set -u
LOG=${VINK_WAECHTER_LOG:-/var/log/vink-waechter.log}
APP=${VINK_APP:-vink}
TS=${VINK_TS:-vink-ts}

ts() { date '+%Y-%m-%d %H:%M:%S'; }
start() { docker inspect -f '{{.State.StartedAt}}' "$1" 2>/dev/null; }
laeuft() { [ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = "true" ]; }

exec 9>/run/vink-waechter.lock
flock -n 9 || exit 0

laeuft "$TS" || exit 0
if ! laeuft "$APP"; then
  case "$(docker inspect -f '{{.State.Error}}' "$APP" 2>/dev/null)" in
    *'cannot join network'*)
      echo "$(ts) $APP blieb nach dem Hochfahren aus - starte" >> "$LOG"
      docker start "$APP" >/dev/null 2>&1 || echo "$(ts) FEHLER: $APP liess sich nicht starten" >> "$LOG" ;;
  esac
  exit 0
fi

app_start=$(date -d "$(start "$APP")" +%s 2>/dev/null) || exit 0
ts_start=$(date -d "$(start "$TS")" +%s 2>/dev/null) || exit 0

if [ "$ts_start" -gt "$app_start" ]; then
  echo "$(ts) $TS ($(start "$TS")) juenger als $APP ($(start "$APP")) - starte $APP neu" >> "$LOG"
  if docker restart "$APP" >/dev/null 2>&1; then
    echo "$(ts) $APP neu gestartet" >> "$LOG"
  else
    echo "$(ts) FEHLER: $APP liess sich nicht neu starten" >> "$LOG"
  fi
fi
