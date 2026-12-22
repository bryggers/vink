# Lizenzen

Vink steht unter der **GNU Affero General Public License 3.0 oder später**
(`AGPL-3.0-or-later`, Text in [LICENSE](../LICENSE), Feld `license` in
`app/package.json`). Wer Vink verändert und anderen über das Netz anbietet,
muss ihnen den Quelltext seiner Fassung geben. Dafür steht unten in den
Einstellungen der Verweis „Quelltext“; er kommt aus `homepage` in
`app/package.json`.

Geprüft am 2026-12-22. Alle Abhängigkeiten und die Symbole vertragen sich mit
der AGPL.

## Aus Styr übernommen

Gestaltung, Konten, Einladungen und Teile der Oberfläche stammen aus
[Styr](https://github.com/sty-re/styr), ebenfalls AGPL-3.0-or-later.

## Abhängigkeiten

Aus `app/package-lock.json` (Feld `license` je Paket), getrennt nach dem, was
im Abbild landet, und dem, was nur zum Bauen und Testen dient:

| Lizenz | Laufzeit (24) | Bauen und Testen (192) |
|---|---|---|
| MIT | 16, darunter `openid-client`, `hash-wasm` | 163 |
| Apache-2.0 | 3: `drizzle-orm`, `@electric-sql/pglite`, `ecdsa-sig-formatter` | 14 |
| MPL-2.0 | 1: `web-push` | 12: `lightningcss` mit seinen Plattform-Paketen |
| ISC | 2: `inherits`, `minimalistic-assert` | 1: `picocolors` |
| BSD-3-Clause | 1: `buffer-equal-constant-time` | 2: `source-map`, `source-map-js` |
| Unlicense | 1: `postgres` | – |

- MIT, ISC, BSD und Unlicense sind freizügig und mit der AGPL verträglich.
- Apache-2.0 ist mit der AGPL ab Version 3 verträglich.
- MPL-2.0 gilt je Datei und erlaubt die Verbindung mit GPL-Lizenzen
  (Abschnitt 3.3). Änderungen an Dateien von `web-push` selbst blieben
  MPL-2.0.

Im Browser landen über das Bundle nur `svelte` und `@sveltejs/kit`, beide MIT.

Die Abbilder darunter, `node:26-alpine` und `postgres:18-alpine`, bringen ihre
eigenen Lizenzen mit und sind mit Vink nicht verbunden.

Neu prüfen, wenn eine Abhängigkeit dazukommt:

```sh
cd app
node -e "const l=require('./package-lock.json');const z={};for(const[k,p]of Object.entries(l.packages))if(k){const a=(p.dev?'dev ':'prod ')+(p.license||'UNBEKANNT');z[a]=(z[a]||0)+1}console.log(z)"
```

## Symbole und Bilder

- **Symbole der Oberfläche:** [Framework7 Icons](https://github.com/framework7io/framework7-icons)
  v5.0.5, © 2016 Vladimir Kharlampidi, MIT. `app/werkzeuge/symbole.ts`
  übernimmt nur die Pfade der benutzten Symbole nach
  `app/src/lib/symbole.ts`; der Lizenztext steht im Kopf dieser Datei und
  muss dort bleiben.
- **App-Symbol** (`app/static/symbol*.png`, `symbol.svg`): die Glocke aus
  Framework7 Icons auf rotem Grund.
- **Startbilder** (`app/static/start/`): erzeugt von
  `app/werkzeuge/startbilder-erzeugen.py`, nur Flächen.
- **Bildschirmfotos** (`docs/bilder/`): aus der Probewelt, alle Namen und
  Werte erfunden.

## Schriften

Vink liefert keine Schrift aus, `app.css` nennt nur Systemschriften.
