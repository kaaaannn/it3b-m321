# M321 — Chat-App (Klasse IT3b)

Lernprojekt zum Modul **M321 Verteilte Systeme / Microservices**. Wir bauen gemeinsam eine
Chat-Anwendung aus mehreren Services, die über eine Message Queue miteinander reden und mit
docker-compose gestartet werden.

## Für Lernende: so startest du

1. Dieses Repository **forken** (Button «Fork» oben rechts).
2. Deinen Fork klonen:
   ```bash
   git clone https://github.com/<dein-benutzername>/it3b-m321.git
   cd it3b-m321
   ```
3. Voraussetzungen installieren: **Java 21**, **Maven**, **Docker Desktop**, **Git**.
4. Die Planung lesen (siehe unten) — erst verstehen, dann programmieren.

Alle Aufgaben werden in **deinem Fork** gelöst. Das Original-Repository bleibt die Referenz.

## Was gebaut wird

| Baustein | Technologie | Aufgabe |
|---|---|---|
| chat-service | Spring Boot 3, Java 21 | REST-API, liefert Nachrichten live per SSE, prüft das Login-Token |
| batch-writer | Spring Boot 3, Java 21 | Einziger Schreiber in die Datenbank, speichert Nachrichten gebündelt. In `PLANUNG.md` heisst dieser Dienst noch `batch-service`; gebaut ist er unter dem Namen aus dem Auftrag der Bewertung |
| gateway | nginx | Einziger nach aussen offener Port, Reverse Proxy |
| keycloak | Keycloak | Login (OIDC) |
| rabbitmq | RabbitMQ | Message Queue zwischen den Services |
| postgres | PostgreSQL | Speichert den Chat-Verlauf |
| Web-UI | HTML, CSS, JavaScript (ohne Framework) | Browser-Client, vom gateway ausgeliefert. In `PLANUNG.md` steht noch React; warum es anders gebaut ist, steht in `docs/spec-chat-oberflaeche.md` |
| Desktop-UI | JavaFX | Zweiter Client gegen dieselbe API |

Alles unterhalb des Gateways läuft in einem internen Docker-Netzwerk und ist von aussen nicht
erreichbar.

## Dokumente

- [`PLANUNG.md`](PLANUNG.md) — Stack, Architektur, Nachrichtenfluss, Datenmodell, offene Punkte.
  Das ist die Grundlage für alles Weitere.
- [`docs/design/2026-08-28-chat-app-architektur.html`](docs/design/2026-08-28-chat-app-architektur.html)
  — grafische Fassung der Architekturdiagramme, lokal im Browser öffnen (funktioniert ohne Internet).
- [`docs/plan/2026-09-04-chat-service-bootstrap.md`](docs/plan/2026-09-04-chat-service-bootstrap.md)
  — Schritt-für-Schritt-Plan für den ersten Service: Projekt anlegen, Datenbank und Broker
  anbinden, Nachrichten lesen und senden. Jeder Schritt mit Test.
- [`docs/spec-batch-writer.md`](docs/spec-batch-writer.md) — Spezifikation des `batch-writer`:
  Vertrag mit der Queue, Verhalten in jedem Fehlerfall, Datenmodell, Abnahmekriterien mit Befehl.
- [`docs/plan-batch-writer.md`](docs/plan-batch-writer.md) — Umsetzungsplan des `batch-writer` in
  elf Schritten, jeder mit Test und eigenem Commit.
- [`docs/spec-live-zustellung.md`](docs/spec-live-zustellung.md) — Spezifikation der
  Live-Zustellung: Vertrag am Stream, Verhalten je Szenario, Queues, Abnahmekriterien.
- [`docs/plan-live-zustellung.md`](docs/plan-live-zustellung.md) — Umsetzungsplan der
  Live-Zustellung in fünf Schritten, jeder mit Test, eigenem Commit und «Geprüft und korrigiert».
- [`docs/spec-chat-oberflaeche.md`](docs/spec-chat-oberflaeche.md) — Spezifikation der
  Chat-Oberfläche: Technologie, Vertrag am gateway, Bildschirme, Verhalten in S1 bis S8, Abnahmekriterien.
- [`docs/plan-chat-oberflaeche.md`](docs/plan-chat-oberflaeche.md) — Umsetzungsplan der
  Chat-Oberfläche in fünf Schritten, jeder mit Test, eigenem Commit und «Geprüft und korrigiert».
- [`CLAUDE.md`](CLAUDE.md) — Codestil-Regeln für dieses Projekt. Gelten auch für dich.
- `docs/skizze-architektur.heic` — die Handskizze aus dem Unterricht, von der die Planung ausgeht.

## Codestil, kurz

Der Massstab ist: **kann eine lernende Person jede Zeile vorlesen und sagen, was sie tut?**

- Eine Anweisung pro Zeile, Zwischenresultate in benannte Variablen.
- `for`-Schleife statt Stream, `if` statt verschachteltem Ternary.
- Sprechende Namen in ganzen Wörtern.
- Über jeder Methode ein bis zwei Sätze: was sie tut und warum es sie gibt.
- Kommentare auf Deutsch, als Erklärung an eine Mitlernende.

Die vollständigen Regeln stehen in [`CLAUDE.md`](CLAUDE.md).

## Stand

| Baustein | Stand | Was läuft |
|---|---|---|
| Planung und Dokumente | fertig | `PLANUNG.md`, Architekturdiagramme, Codestil-Regeln |
| `chat-service` | läuft | `POST /messages` und `POST /api/messages` nehmen Nachrichten an und publizieren auf den Fanout-Exchange. `GET /messages` liest den Verlauf. `GET /stream?roomId=…` liefert die Nachrichten eines Raums live. Swagger UI unter `/swagger-ui.html`. Skalierbar mit `--scale chat-service=2` |
| Live-Zustellung (SSE) | läuft | Jede Instanz hat ihre eigene Queue `chat.live.<zufällige ID>` am Fanout-Exchange (nicht dauerhaft, exklusiv, selbstlöschend, höchstens 1000 Nachrichten / 30 s) und schreibt jede Nachricht als Ereignis (`id:` = Nachrichten-ID, `data:` = JSON) in die offenen Streams des Raums. Nach einem Abbruch holt `Last-Event-ID` die verpassten Nachrichten aus einem Zwischenspeicher im Arbeitsspeicher nach, ohne Datenbank |
| `batch-writer` | läuft | Hört auf `chat.persist`, schreibt gebündelt in PostgreSQL, hält Dubletten und Datenbankausfälle aus. Legt die Tabelle `message` selbst an |
| `postgres` | läuft | Tabellen `room`, `room_member` aus `db/`, Tabelle `message` vom `batch-writer` |
| `rabbitmq` | läuft | Fanout-Exchange `chat.messages`, Queues `chat.persist`, `chat.dlq` und je laufender chat-service-Instanz eine `chat.live.*` |
| `gateway` (nginx) | läuft | Einziger Dienst mit einem Port auf dem Rechner (8080). Liefert die Web-UI aus `web-ui/` aus und leitet `/api/…` unverändert an den chat-service weiter, den Stream ohne Pufferung. Findet den chat-service nach einem Neustart über den Docker-DNS wieder |
| Web-UI | läuft | Unter `http://localhost:8080`: Name eintippen, Raum wählen («Allgemein», «Raum B»), Verlauf lesen, senden und live mitlesen. Verbindet sich nach einem Neustart des chat-service selbst neu, ohne doppelte Nachrichten. Pflicht-Tests mit `docker compose run --rm web-ui-test` |
| `keycloak` | offen | Noch nicht gebaut, der Name wird in der Web-UI eingetippt und steht im Request-Body |
| Raumverwaltung | offen | Noch nicht gebaut, die Web-UI hat eine feste Raumliste |
| Desktop-UI | offen | Noch nicht gebaut |

## Oberfläche starten

Auf dem Rechner braucht es dafür nur **Docker**, kein Java, kein Node und kein npm.

```bash
cp .env.example .env
docker compose up -d --build
```

Dann im Browser **http://localhost:8080** öffnen, einen Namen eintippen, einen Raum wählen und
«Beitreten». Zum Ausprobieren ein zweites Fenster mit einem anderen Namen daneben öffnen: Was in
einem Fenster gesendet wird, erscheint im anderen sofort.

Nur der `gateway` veröffentlicht einen Port, nämlich 8080. Alle anderen Dienste sind nur im
internen Netz `chat-net` erreichbar. Prüfen lässt sich das mit `docker compose ps`: In der Spalte
PORTS steht nur beim gateway `0.0.0.0:8080->80/tcp`.

Die Pflicht-Tests der Oberfläche (fremder Text bleibt Text, keine Doppelten nach einer
Neuverbindung) laufen mit einem Befehl in einem Node-Container, ebenfalls ohne Installation:

```bash
docker compose run --rm web-ui-test
```

Erwartet am Ende: `# pass 5` und `# fail 0`.

## So startest du den Stack

Gestartet wird der Stack wie oben unter «Oberfläche starten». Ausser dem gateway veröffentlicht
kein Dienst einen Port auf dem Rechner. Gemessen und geprüft wird deshalb **von innen**, zum
Beispiel so:

```bash
docker compose exec postgres psql -U chat -d chat -c "SELECT count(*) FROM message;"
docker compose exec rabbitmq rabbitmqctl list_queues name messages consumers
docker compose exec chat-service curl -s -X POST http://localhost:8080/messages -H "Content-Type: application/json" -d '{"roomId":"11111111-1111-1111-1111-111111111111","sender":"lernende1","text":"Hallo"}'
```

Den Live-Stream eines Raums prüfst du ebenfalls von innen. Der Befehl bleibt offen und zeigt jede
neue Nachricht des Raums als Ereignis an, bis du ihn mit `Ctrl+C` beendest. `-N` schaltet den
Puffer von curl aus, damit jedes Ereignis sofort erscheint:

```bash
docker compose exec chat-service curl -N "http://localhost:8080/stream?roomId=11111111-1111-1111-1111-111111111111"
```

Nach einem Abbruch holt dieselbe Anfrage mit der ID des zuletzt empfangenen Ereignisses alles nach,
was dazwischen kam:

```bash
docker compose exec chat-service curl -N -H "Last-Event-ID: <id des letzten Ereignisses>" "http://localhost:8080/stream?roomId=11111111-1111-1111-1111-111111111111"
```

Läuft der chat-service mehrfach (`--scale chat-service=2`), wählt `--index` die Instanz, zum
Beispiel `docker compose exec --index 2 chat-service curl -N …`.

Die Tests laufen ohne den Stack, weil sie ihre eigene Datenbank und ihren eigenen Broker starten:

```bash
mvn clean test
```

### Umgebungsvariablen

Alle Werte stehen in `.env.example`. Die echte `.env` wird nie eingecheckt.

| Variable | Wofür |
|---|---|
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Datenbank und Zugang dazu |
| `RABBITMQ_DEFAULT_USER`, `RABBITMQ_DEFAULT_PASS` | Zugang zum Broker |
| `BATCH_WRITER_BATCH_SIZE` | Wie viele Nachrichten höchstens in ein Paket gehen |
| `BATCH_WRITER_BATCH_TIMEOUT_MS` | Wie lange auf ein volles Paket gewartet wird |
| `BATCH_WRITER_RETRY_BACKOFF_MS` | Pause nach einem Datenbankfehler, bevor erneut versucht wird |
| `LIVE_QUEUE_MAX_LENGTH` | Obergrenze der Live-Queue jeder chat-service-Instanz (Standard 1000); darüber wird die älteste Nachricht verworfen |
| `LIVE_QUEUE_TTL_MS` | Wie lange eine Live-Nachricht in der Queue bleibt, bevor sie verfällt (Standard 30000 ms) |
| `LIVE_REPLAY_BUFFER_SIZE` | Wie viele Nachrichten pro Raum für das Nachholen mit `Last-Event-ID` im Arbeitsspeicher bleiben (Standard 500) |
