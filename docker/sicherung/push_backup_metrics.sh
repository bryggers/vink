#!/bin/bash
# Meldet, wie alt die jüngste Vink-Sicherung ist und ob sie auf einem
# Netzlaufwerk liegt, im Prometheus-Textformat an
# VINK_BACKUP_METRIK_URL (etwa VictoriaMetrics oder ein Pushgateway).
# Stündlich per Cron:
#
#   0 * * * * root VINK_BACKUP_METRIK_URL=http://victoriametrics:8428/api/v1/import/prometheus /opt/vink/docker/sicherung/push_backup_metrics.sh
#
# Getrennt vom Sicherungslauf: Ein Skript, das nicht läuft, kann sich
# nicht selbst als fehlend melden.
set -u

# Dieselbe Ablage wie in backup_run.sh.
ZIEL=${VINK_BACKUP_ZIEL:-${VINK_DIR:-$(cd "$(dirname "$0")/.." && pwd)}/backup}
URL=${VINK_BACKUP_METRIK_URL:?VINK_BACKUP_METRIK_URL setzen}

juengste=$(find "$ZIEL" -maxdepth 1 -name 'vink-db-*.sql.gz' -printf '%T@\n' 2>/dev/null | sort -rn | head -1)

if [ -z "${juengste:-}" ]; then
  alter=-1
  groesse=0
else
  alter=$(awk -v j="$juengste" 'BEGIN { print int(systime() - j) }')
  groesse=$(find "$ZIEL" -maxdepth 1 -name 'vink-db-*.sql.gz' -printf '%T@ %s\n' 2>/dev/null | sort -rn | head -1 | cut -d' ' -f2)
fi

anzahl=$(find "$ZIEL" -maxdepth 1 -name 'vink-db-*.sql.gz' 2>/dev/null | wc -l)
auf_nas=0
findmnt -t cifs,nfs,nfs4 "$ZIEL" > /dev/null 2>&1 && auf_nas=1

printf 'vink_backup_age_seconds %s\nvink_backup_size_bytes %s\nvink_backup_count %s\nvink_backup_on_nas %s\n' \
  "$alter" "${groesse:-0}" "$anzahl" "$auf_nas" \
  | curl -s --max-time 20 --data-binary @- "$URL" > /dev/null
