# syntax=docker/dockerfile:1
# Vink – Abbild für amd64 und arm64. Fertig gebaut unter
# ghcr.io/bryggers/vink, Start mit docker/docker-compose.yml.
FROM node:26-alpine AS bau

WORKDIR /bau
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# SvelteKit 3 prüft die Umgebung schon beim Bauen (src/env.ts). Beim Bau
# gibt es die echten Werte noch nicht, also steht hier ein Platzhalter.
# Weil alle Variablen `static: false` sind, landet davon nichts im Bundle:
# Die echten Werte liest der Server beim Start und prüft sie dann erneut.
ENV DATABASE_URL=postgres://bau@bau/bau

RUN npm run build && npm prune --omit=dev

FROM node:26-alpine

LABEL org.opencontainers.image.title="Vink" \
      org.opencontainers.image.description="Alarme aus Alertmanager, Grafana und eigenen Apps als Mitteilung und Ansicht auf dem Handy" \
      org.opencontainers.image.source="https://github.com/bryggers/vink" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"

WORKDIR /app

# TZ gilt für Uhrzeiten, Tage und die Nachtruhe. 4 MB genügen für 500
# Alarme mit langen Texten; der Standard von SvelteKit sind 512 kB.
ENV NODE_ENV=production \
    TZ=Europe/Berlin \
    BODY_SIZE_LIMIT=4M

# Nicht als root laufen. uid und gid 1001 sind fest, die Compose-Datei
# vergibt danach die Rechte am Volume mit den Geheimnissen.
RUN apk add --no-cache tzdata \
    && addgroup -g 1001 vink && adduser -D -u 1001 -G vink vink

COPY --from=bau --chown=vink:vink /bau/build ./build
COPY --from=bau --chown=vink:vink /bau/node_modules ./node_modules
COPY --from=bau --chown=vink:vink /bau/drizzle ./drizzle
COPY --from=bau --chown=vink:vink /bau/package.json ./
COPY --from=bau --chown=vink:vink /bau/src/lib/server/db/migrate.ts ./src/lib/server/db/migrate.ts
COPY --chown=vink:vink --chmod=755 start.sh ./

USER vink
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s --retries=3 \
    CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-3000}/gesundheit" || exit 1

CMD ["./start.sh"]
