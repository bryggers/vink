#!/bin/sh
# Erzeugt die PNG-Fassungen des App-Symbols über Chrome headless.
#
# Aufruf aus app/:  sh werkzeuge/symbol-erzeugen.sh [alle|maskierbar|dunkel]
# Ohne Angabe nur die maskierbare Fassung, damit die übrigen Dateien
# gleich bleiben. Bei einem neuen Symbol: „alle“ und die Dateinamen in
# app.html und manifest.webmanifest ändern, sonst liefert ein
# Zwischenspeicher das alte.
set -eu
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

machen() { # quelle ziel groesse [skala]
	printf '<!doctype html><style>html,body{margin:0;background:#111113}svg{display:block;width:%spx;height:%spx;transform:scale(%s)}</style>%s' \
		"$3" "$3" "${4:-1}" "$(cat "$1")" > "$TMP/s.html"
	"$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
		--window-size="$3,$3" --screenshot="$2" "file://$TMP/s.html" >/dev/null 2>&1
	echo "  $2"
}

wahl=${1:-maskierbar}
if [ "$wahl" = dunkel ] || [ "$wahl" = alle ]; then
	for art in akzent farbe; do
		basis="static/dunkel/$art"
		for px in 180 192 512; do
			machen "$basis.svg" "$basis-$px.png" "$px"
		done
		machen "$basis.svg" "$basis-maskierbar.png" 512 0.8
	done
	if [ "$wahl" = dunkel ]; then exit 0; fi
fi
if [ "$wahl" = alle ]; then
	machen static/symbol.svg static/symbol-180.png 180
	machen static/symbol.svg static/symbol-192.png 192
	machen static/symbol.svg static/symbol-512.png 512
fi
machen werkzeuge/symbol-maskierbar.svg static/symbol-512-maskierbar.png 512
