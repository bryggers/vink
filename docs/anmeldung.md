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
Datenbank. Nach fünf Fehlversuchen ist für diesen Namen 15 Minuten Pause,
danach jeweils doppelt so lange. Dieselbe Bremse zählt je Adresse; damit sie
hinter einem Proxy die richtige sieht, braucht es
[`ADDRESS_HEADER`](installation.md#hinter-einem-reverse-proxy).

Das eigene Passwort ändert jede Person unter **Einstellungen › Profil**, mit
dem bisherigen. Danach sind alle anderen Geräte abgemeldet, und ein noch
offener Link zum neuen Passwort gilt nicht mehr.

### Niemand kommt mehr hinein

Hat die einzige Person ihr Passwort vergessen, entsteht der Link auf dem
Server, im Ordner mit der Compose-Datei:

```sh
T=$(openssl rand -hex 16)
docker compose exec -T db psql -U vink -d vink -c "insert into passwort_link (token_hash, benutzer_id, laeuft_ab_am) select encode(sha256('$T'), 'hex'), id, now() + interval '1 hour' from benutzer where lower(benutzername) = 'anna'" &&
echo "https://vink.example.org/passwort/$T"
```

`anna` und die Adresse anpassen, im Tailscale-Beispiel auch `db` in `vink-db`.
`INSERT 0 1` heißt, der Link gilt.

## OpenID Connect

Beim Anbieter einen Client anlegen:

| Einstellung | Wert |
|---|---|
| Art | vertraulich (mit Secret) oder öffentlich (nur PKCE) |
| Redirect-URI | `https://vink.example.org/anmelden/rueckruf` |
| Scopes | `openid profile email`, dazu `offline_access` |

Dann in `.env`:

```sh
OIDC_ISSUER=https://sso.example.org/realms/haushalt
OIDC_CLIENT_ID=vink
OIDC_CLIENT_SECRET=…
OIDC_NAME=Keycloak
```

`OIDC_ISSUER` ist die Adresse, unter der `/.well-known/openid-configuration`
liegt:

| Anbieter | Issuer |
|---|---|
| Authentik | `https://auth.example.org/application/o/vink/` (mit Schrägstrich am Ende) |
| Keycloak | `https://sso.example.org/realms/haushalt` |
| Pocket ID | `https://id.example.org` |

Sobald OIDC eingerichtet ist, sind lokale Konten aus, und „Anmelden“ führt
gleich zum Anbieter. Mit `LOKALE_KONTEN=an` gibt es beides.

### Wer ein Konto bekommt

Dass der Anbieter jemanden kennt, genügt nicht von selbst:

| `OIDC_ANMELDUNG` | Neu hinein darf |
|---|---|
| `eingeladen` (Standard) | wer eine Einladung hat |
| `alle` | jede Person, die der Anbieter zu Vink durchlässt |

Sind `OIDC_GRUPPEN` oder `OIDC_EMAILS` gesetzt, entscheiden in beiden Fällen
diese: Wer in einer der Gruppen ist oder zu einer Adresse oder Domain passt,
bekommt ein Konto, alle anderen brauchen eine Einladung. Gruppen liest Vink
aus dem Anspruch `groups`; manche Anbieter schicken ihn nur mit einem
eigenen Scope, der dann in `OIDC_SCOPES` gehört.

Geprüft wird das nur beim Anlegen des Kontos. Wer später aus der Gruppe fällt
oder beim Anbieter gesperrt wird, bleibt in Vink angemeldet. Sofort beendet
das nur **Entfernen** in Vink.

### Name und Bild

Name, E-Mail und Profilbild kommen vom Anbieter. Mit `offline_access` gleicht
Vink sie täglich ab, ohne nur beim Anmelden. Ein selbst hochgeladenes Bild
bleibt stehen.

### Wenn die Anmeldung scheitert

Vink zeigt eine eigene Seite, die sagt, woran es lag, zum Beispiel: Anbieter
nicht erreichbar, Redirect-URI nicht eingetragen, Secret falsch, kein Zugang.
Einzelheiten stehen im Log (`docker compose logs vink`), auch Gruppen und
Adresse einer abgewiesenen Person.

## Sitzungen

Eine Anmeldung gilt 90 Tage und verlängert sich, solange die App benutzt
wird. Abmelden beendet sie sofort und trägt das Gerät für Mitteilungen aus.
