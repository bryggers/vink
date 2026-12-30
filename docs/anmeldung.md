# Anmeldung

Vink kennt zwei Wege hinein, einzeln oder zusammen:

- **Lokale Konten** mit Benutzername und Passwort. Das ist der Standard.
- **OpenID Connect** (OIDC) mit einem Anbieter wie Authentik, Keycloak oder
  Pocket ID. Vink spricht OIDC selbst, ein Proxy davor ist nicht nötig.

Es gibt keine Rollen: Wer ein Konto hat, sieht alle Alarme, darf
stummschalten, Quellen ändern, einladen und andere entfernen. Für einen
Haushalt oder ein kleines Team ist das gewollt.

## Das erste Konto

Ein leeres Vink führt auf jeder Seite zum Einrichten. Wer dort zuerst ein
Konto anlegt oder sich zuerst über OIDC anmeldet, ist drin; danach ist diese
Seite zu.

## Weitere Personen

**Einstellungen › Personen › Person einladen** ergibt einen Link. Er gilt
sieben Tage und einmal. Wer ihn öffnet, legt sein Konto an, je nach
Einrichtung mit Passwort oder über OIDC.

Ebenfalls dort:

- **Link zum neuen Passwort**, 24 Stunden gültig, für alle, die ihres
  vergessen haben. Verschickt wird nichts, den Link gibst du selbst weiter.
- **Entfernen:** Die Person ist überall abgemeldet, ihre Geräte bekommen
  nichts mehr, und anmelden kann sie sich nicht mehr. Auch Einladungen und
  Links, die sie erzeugt hat, gelten nicht mehr. „Zurückholen“ lässt sie
  wieder herein.

Schlüssel für Programme gehören der Instanz, nicht der Person, und gelten
weiter. Unter **Einstellungen › Schlüssel** steht, wer sie angelegt hat; wer
jemandem den Zugang entzieht, widerruft dort, was die Person kennt.

## Lokale Konten

Passwörter haben mindestens zehn Zeichen und liegen als Argon2id-Hash in der
Datenbank. Nach fünf Fehlversuchen von einem Gerät ist dort für diesen Namen 15 Minuten Pause,
danach jeweils doppelt so lange. Dieselbe Bremse zählt je Adresse; damit sie
hinter einem Proxy die richtige sieht, braucht es
[`ADDRESS_HEADER`](installation.md#hinter-einem-reverse-proxy).

Das eigene Passwort ändert jede Person unter **Einstellungen › Profil**, mit
dem bisherigen. Danach sind alle anderen Geräte abgemeldet und bekommen keine
Mitteilungen mehr, und ein noch offener Link zum neuen Passwort gilt nicht mehr.
Auf den eigenen meldest du dich neu an, schaltest die Mitteilungen wieder ein und
schickst dir eine Probe.

### Niemand kommt mehr hinein

Hat die einzige Person ihr Passwort vergessen, entsteht der Link auf dem Server,
im Ordner mit der Compose-Datei. `anna` und die Adresse vorher anpassen:

```sh
docker compose exec -T db psql -U vink -d vink -Atc "
with t as (select replace(gen_random_uuid()::text, '-', '') t),
p as (update benutzer set entfernt_am = null where lower(benutzername) = lower('anna') and passwort_hash is not null returning id),
l as (insert into passwort_link (token_hash, benutzer_id, laeuft_ab_am)
  select encode(sha256(t::bytea), 'hex'), id, now() + interval '1 hour' from t, p returning 1)
select 'https://vink.example.org/passwort/' || t from t, l"
```

Der Link gilt einmal und eine Stunde. Hatte jemand die Person entfernt, ist sie
damit wieder da. Bleibt die Ausgabe leer, stimmt der Benutzername nicht, oder die
Person hat kein Passwort. Ist OIDC eingerichtet, gilt der Link nur mit
`LOKALE_KONTEN=an` in der `.env`. Im alten Aufbau mit `vink-ts` heißt `db` dort `vink-db`.
Welche Namen es gibt, zeigt

```sh
docker compose exec -T db psql -U vink -d vink -Atc 'select benutzername from benutzer'
```

Hat niemand ein Passwort, weil es den OIDC-Anbieter nicht mehr gibt, lädst du dich auf
demselben Weg selbst ein. Steht noch OIDC in der `.env`, nimmst du diese Zeilen vorher
heraus und führst `docker compose up -d` aus, sonst zeigt der Link kein Formular. Auch hier die
Adresse anpassen:

```sh
docker compose exec -T db psql -U vink -d vink -Atc "
with t as (select replace(gen_random_uuid()::text, '-', '') t),
e as (insert into einladung (token_hash, angelegt_von, laeuft_ab_am)
  select encode(sha256(t::bytea), 'hex'), b.id, now() + interval '1 hour'
  from t, (select id from benutzer where entfernt_am is null limit 1) b returning 1)
select 'https://vink.example.org/einladung/' || t from t, e"
```

Unter dem Link legst du ein Konto mit Passwort an. Das alte entfernst du danach unter
**Einstellungen › Personen**.

Heißt es dort „Diesen Benutzernamen gibt es schon“, gehört der Name deinem früheren Konto mit
Passwort. Der erste Befehl oben holt es zurück.

## OpenID Connect

Beim Anbieter einen Client anlegen:

| Einstellung | Wert |
|---|---|
| Art | vertraulich (mit Secret) oder öffentlich (nur PKCE) |
| Redirect-URI | `https://vink.example.org/anmelden/rueckruf` |
| Scopes | `openid profile email`, dazu `offline_access` und für `OIDC_GRUPPEN` auch `groups` |

Dann in `.env`:

```sh
OIDC_ISSUER=https://sso.example.org/realms/haushalt
OIDC_CLIENT_ID=vink
OIDC_CLIENT_SECRET=…
OIDC_NAME=Keycloak
```

Enthält ein Wert `$` oder ein Leerzeichen mit `#`, setzt du ihn in einfache
Anführungszeichen. `OIDC_ISSUER` ist die Adresse, unter der `/.well-known/openid-configuration`
liegt:

| Anbieter | Issuer |
|---|---|
| Authentik | `https://auth.example.org/application/o/vink/` (mit Schrägstrich am Ende) |
| Authelia | `https://auth.example.org` |
| Keycloak | `https://sso.example.org/realms/haushalt` |
| Pocket ID | `https://id.example.org` |

Sobald OIDC eingerichtet ist, sind lokale Konten aus, und „Anmelden“ führt
gleich zum Anbieter. Mit `LOKALE_KONTEN=an` gibt es beides.

**Gibt es schon Konten mit Passwort,** ordnet Vink sie dem Anbieter nicht zu.
Wer sich darüber anmeldet, bekommt ein neues Konto. So steigt ihr um:

1. Setze neben den Werten für OIDC auch `LOKALE_KONTEN=an`. Sonst kommt niemand
   mehr hinein.
2. Lade unter **Einstellungen › Personen** jede Person noch einmal ein, auch
   dich selbst.
3. Jede meldet sich ab, öffnet ihren Link und tippt unter dem Formular auf
   **Mit … annehmen**. Das Formular selbst legt wieder ein Konto mit Passwort
   an. Danach schaltet jede auf ihren Geräten die Mitteilungen wieder ein und schickt sich eine
   Probe.
4. Sind alle drin, entfernst du die alten Konten und nimmst `LOKALE_KONTEN=an`
   wieder heraus.

### Wer ein Konto bekommt

Dass der Anbieter jemanden kennt, genügt nicht von selbst:

| `OIDC_ANMELDUNG` | Neu hinein darf |
|---|---|
| `eingeladen` (Standard) | wer eine Einladung hat |
| `alle` | jede Person, die der Anbieter zu Vink durchlässt |

Sind `OIDC_GRUPPEN` oder `OIDC_EMAILS` gesetzt, entscheiden in beiden Fällen
diese: Wer in einer der Gruppen ist oder zu einer Adresse oder Domain passt,
bekommt ein Konto, alle anderen brauchen eine Einladung. Gruppen liest Vink
aus dem Anspruch `groups`. Bietet der Anbieter dafür einen Scope `groups` an,
fragt Vink ihn mit ab. Heißt er dort anders, gehört er in `OIDC_SCOPES`.

Geprüft wird das nur beim Anlegen des Kontos. Wer später aus der Gruppe fällt
oder beim Anbieter gesperrt wird, bleibt in Vink angemeldet. Sofort beendet
das nur **Entfernen** in Vink.

**Abmelden** gilt nur für Vink. Beim Anbieter bleibst du angemeldet, und wer Vink auf
diesem Gerät wieder öffnet, ist je nach Anbieter ohne Passwort als du drin. Auf einem
gemeinsamen Gerät meldest du dich deshalb auch beim Anbieter ab.

### Name und Bild

Name, E-Mail und Profilbild kommen vom Anbieter. Mit `offline_access` gleicht
Vink sie täglich ab, ohne nur beim Anmelden. Ein selbst hochgeladenes Bild
bleibt stehen.

### Eigene Zertifizierungsstelle

Kommen die Zertifikate im Haus aus einer eigenen Stelle, etwa von Caddy mit `tls internal`,
kennt Vink sie nicht und erreicht nichts, was dahinter liegt: Alertmanager, den Anbieter für die
Anmeldung und die anderen Apps. Lege ihr Stammzertifikat als `ca.crt` neben die Compose-Datei
(bei Caddy liegt es unter `/data/caddy/pki/authorities/local/root.crt`) und führe dort aus:

```sh
chmod 644 ca.crt
docker compose cp ca.crt vink:/geheim/ca.crt
printf '\nNODE_EXTRA_CA_CERTS=/geheim/ca.crt\n' >> .env
docker compose up -d
```

Die Sicherung spielt `ca.crt` nicht zurück. Nach einem Umzug auf einen neuen Rechner führst du
dort die Zeile mit `docker compose cp` und danach `docker compose restart vink` noch einmal aus.

### Wenn die Anmeldung scheitert

Vink zeigt eine eigene Seite, die sagt, woran es lag, zum Beispiel: Anbieter
nicht erreichbar, Redirect-URI nicht eingetragen, Secret falsch, kein Zugang.
Einzelheiten stehen im Log (`docker compose logs vink`), auch Gruppen und
Adresse einer abgewiesenen Person.

## Sitzungen

Eine Anmeldung gilt 90 Tage und verlängert sich, solange die App benutzt
wird. Abmelden beendet sie sofort und trägt das Gerät für Mitteilungen aus.
