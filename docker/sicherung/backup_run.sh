#!/bin/bash
# Täglicher Dump der Vink-Datenbank samt Geheimnissen, per Cron zum
# Beispiel um 03:10:
#
#   10 3 * * * root VINK_DIR=/opt/vink/docker VINK_BACKUP_ZIEL=/backup/vink bash /opt/vink/docker/sicherung/backup_run.sh
#
# Funktioniert mit allen Compose-Dateien aus diesem Repo. Vink und die
# Datenbank müssen dafür laufen.
#
# Ein pg_dump lässt sich einzeln zurückspielen, auch nur eine Tabelle, und
# ist beim Verdacht auf Datenfehler das bessere Mittel als eine Sicherung
# des ganzen Hosts im laufenden Betrieb. Läuft eine solche Sicherung auch,
# den Dump davor legen, damit er in derselben Nacht mitkommt.
#
# Mitgesichert werden /geheim (Datenbank-Passwort, VAPID-Schlüssel), .env
# und die Compose-Dateien. Ohne die VAPID-Schlüssel müssten nach einer
# Wiederherstellung alle Geräte die Mitteilungen neu erlauben.
#
# Einstellbar über die Umgebung:
#   VINK_DIR            Ordner mit docker-compose.yml (Standard: der über diesem Skript)
#   VINK_BACKUP_ZIEL    Ablage (Standard: $VINK_DIR/backup), gern ein Netzlaufwerk
#   VINK_BACKUP_LOG     Log (Standard: /var/log/vink-backup.log)
#   VINK_VORHALTETAGE   wie lange Sicherungen bleiben (Standard: 30)
#
# Probelauf ohne die echte Ablage:
#   VINK_BACKUP_ZIEL=/tmp/probe VINK_BACKUP_LOG=/tmp/probe.log ./backup_run.sh
set -uo pipefail

# Dumps und .env enthalten Tokens und Schlüssel: nur für den, der sichert.
umask 077

VINK_DIR=${VINK_DIR:-$(cd "$(dirname "$0")/.." && pwd)}
ZIEL=${VINK_BACKUP_ZIEL:-$VINK_DIR/backup}
LOG=${VINK_BACKUP_LOG:-/var/log/vink-backup.log}
VORHALTETAGE=${VINK_VORHALTETAGE:-30}

ts() { date '+%Y-%m-%d %H:%M:%S'; }
# Ins Log und auf die Fehlerausgabe, damit auch Cron es meldet.
fehler() {
  echo "$(ts) FEHLER: $*" | tee -a "$LOG" >&2
  exit 1
}
compose() { docker compose --project-directory "$VINK_DIR" "$@"; }

[ -f "$VINK_DIR/docker-compose.yml" ] || fehler "In $VINK_DIR liegt keine docker-compose.yml, VINK_DIR setzen"
mkdir -p "$ZIEL" || fehler "$ZIEL lässt sich nicht anlegen"

# Liegt das Ziel auf einem Netzlaufwerk oder lokal? Geprüft mit findmnt
# statt mountpoint: Bei x-systemd.automount meldet mountpoint auch den
# leeren Platzhalter als eingehängt.
ORT="lokal"
if findmnt -t cifs,nfs,nfs4 "$ZIEL" > /dev/null 2>&1; then
  ORT="Netzlaufwerk"
  timeout 15 stat "$ZIEL" > /dev/null 2>&1 || fehler "$ZIEL ist eingehängt, antwortet aber nicht"
fi

# Der Datenbank-Dienst heißt je nach Beispiel db oder vink-db.
DB=$(compose ps --services 2> /dev/null | grep -x -e db -e vink-db | head -n 1)
[ -n "$DB" ] || fehler "Die Datenbank läuft nicht (docker compose ps in $VINK_DIR)"

STEMPEL=$(date '+%Y%m%d-%H%M%S')
DUMP="$ZIEL/vink-db-$STEMPEL.sql.gz"
GEHEIM="$ZIEL/geheim-$STEMPEL.tar.gz"
# Erst unter anderem Namen schreiben: Eine halbe Datei soll nie wie ein
# Dump aussehen, auch nicht für push_backup_metrics.sh.
TEIL="$ZIEL/.vink-$STEMPEL.teil"
trap 'rm -f "$TEIL"' EXIT

# pipefail: Ohne prüfte das `if` nur den Status von gzip, und ein
# abgebrochener pg_dump galt als Erfolg.
compose exec -T "$DB" sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' 2>> "$LOG" | gzip > "$TEIL" ||
  fehler "pg_dump fehlgeschlagen"

# pg_dump schreibt die Schlusszeile erst, wenn alle Daten draußen sind.
# Fehlt sie, ist der Dump abgeschnitten, auch wenn alle Exit-Codes 0
# sind. Kein `grep -q` in diesen Pipes: Es hört beim ersten Treffer auf
# zu lesen, der Schreiber davor bekommt SIGPIPE, und mit pipefail gilt
# die ganze Pipe als gescheitert. `grep -c` liest bis zum Ende.
gzip -dc "$TEIL" | tail -n 8 | grep -c '^-- PostgreSQL database dump complete$' > /dev/null ||
  fehler "Dump ohne Schlusszeile, abgeschnitten"
# Ein Dump ohne CREATE TABLE wäre formal gültig und trotzdem wertlos.
gzip -dc "$TEIL" | grep -c 'CREATE TABLE' > /dev/null || fehler "Dump enthält keine Tabellen"
mv "$TEIL" "$DUMP"

# Aus dem Container gelesen: So ist es gleich, ob /geheim ein Volume oder
# ein Ordner auf dem Host ist. Wer alles über .env setzt, hat keins. Läuft
# Vink nicht, sähe das genauso aus, und die Schlüssel fehlten unbemerkt.
compose exec -T vink true 2>> "$LOG" || fehler "Vink läuft nicht, /geheim ist nicht gesichert"
if compose exec -T vink test -d /geheim 2>> "$LOG"; then
  compose exec -T vink tar czf - -C / geheim 2>> "$LOG" > "$TEIL" || fehler "/geheim nicht gesichert"
  mv "$TEIL" "$GEHEIM"
elif [ ! -f "$VINK_DIR/.env" ]; then
  fehler "Weder /geheim im Container noch eine .env gefunden, die Schlüssel fehlen in der Sicherung"
fi
[ -f "$VINK_DIR/.env" ] && cp "$VINK_DIR/.env" "$ZIEL/env-$STEMPEL.bak"
cp "$VINK_DIR/docker-compose.yml" "$ZIEL/docker-compose-$STEMPEL.yml.bak"
[ -f "$VINK_DIR/docker-compose.override.yml" ] && cp "$VINK_DIR/docker-compose.override.yml" "$ZIEL/docker-compose-$STEMPEL.override.yml.bak"

for muster in 'vink-db-*.sql.gz' 'geheim-*.tar.gz' 'env-*.bak' 'docker-compose-*.yml.bak'; do
  find "$ZIEL" -maxdepth 1 -name "$muster" -mtime +"$VORHALTETAGE" -delete
done

echo "$(ts) OK ($ORT): $DUMP ($(du -h "$DUMP" | cut -f1))" >> "$LOG"
