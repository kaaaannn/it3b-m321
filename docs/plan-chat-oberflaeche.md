# Umsetzungsplan: Chat-Oberfläche

Modul M321, Bewertung 3. Grundlage: `docs/spec-chat-oberflaeche.md`. Jeder Schritt hat ein Ziel, den Auftrag an
die KI im Wortlaut, einen Test und – nach dem Schritt – das Feld «Geprüft und korrigiert». Ein Commit pro Schritt.

Dieser Plan wird gepusht, bevor der erste Schritt beginnt. Änderungen danach nur mit Änderungsgrund in einem
eigenen Commit.

Regeln für jeden Auftrag:

- `CLAUDE.md` gilt, für JavaScript sinngemäss: eine Anweisung pro Zeile, keine verschachtelten Ketten, kurze
  Funktionen mit genau einer Aufgabe, sprechende Namen in ganzen Wörtern, deutsche Kommentare über jeder Funktion
  (was und warum) und bei jedem nicht offensichtlichen Schritt.
- Kein npm, kein Framework, keine Bibliothek. Node läuft nur im Container `web-ui-test`.
- Text aus Nachrichten kommt nur über `textContent` in die Seite, nie über `innerHTML` (Spec S6).
- Am Backend (chat-service, batch-writer, Datenbank) wird nichts geändert (Spec 2.1).
- Nach jedem Schritt, **bevor** committet wird, stellt die KI 2–3 Fragen zum Code dieses Schritts (`AGENTS.md`).
  Die Antworten kommen als Stichwort ins Feld «Geprüft und korrigiert».
- Commit-Nachricht mit zweiter Zeile `Co-Authored-By: <Modell, das den Schritt umsetzt> <noreply@anthropic.com>`.

---

## Schritt 1 – gateway: Dateien ausliefern und `/api` weiterleiten

**Ziel:** Ein neuer Dienst `gateway` (nginx) ist der einzige mit einem Port auf dem Host (8080). Er liefert eine
Platzhalter-Seite aus `web-ui/` aus und leitet `/api/…` unverändert an den chat-service weiter, der Stream ohne
Pufferung.

**Warum an dieser Stelle:** Ohne den gateway kann der Browser den chat-service gar nicht erreichen. Steht der Weg
zuerst, lässt sich jeder weitere Schritt im Browser unter `http://localhost:8080` prüfen.

**Auftrag an die KI:**
> Lege `gateway/Dockerfile` an: `FROM nginx:1.30-alpine`, dann `COPY gateway/nginx.conf
> /etc/nginx/conf.d/default.conf` und `COPY web-ui/ /usr/share/nginx/html/`. Keine Node-Stufe, kein Build.
> Lege `gateway/nginx.conf` an mit einem `server` auf Port 80: `resolver 127.0.0.11 valid=10s;` und
> `set $chat_service chat-service:8080;`. `location /` liefert Dateien aus `/usr/share/nginx/html` mit
> `index index.html`. `location /api/stream` mit `proxy_pass http://$chat_service;` (ohne Pfad am Ende),
> `proxy_http_version 1.1`, `proxy_set_header Connection ""`, `proxy_buffering off`, `proxy_cache off`,
> `proxy_read_timeout 1h`. `location /api/` mit `proxy_pass http://$chat_service;`, `proxy_http_version 1.1`,
> `proxy_set_header Connection ""`. Über jedem Block ein deutscher Kommentar, warum er so ist (Spec 2.2: kein CORS,
> `/api` bleibt stehen, Stream ohne Pufferung, Docker-DNS nach Neustart).
> Lege `web-ui/index.html` als Platzhalter an («Chat M321 – Oberfläche folgt»).
> Ergänze `docker-compose.yml` um den Dienst `gateway`: `build` mit `context: .` und
> `dockerfile: gateway/Dockerfile`, `ports: ["8080:80"]`, Netz `chat-net`, ohne `depends_on` (der `resolver`
> macht das unnötig). Passe den Kommentar oben in `docker-compose.yml` an: Der gateway ist die einzige Ausnahme
> von «kein Port nach aussen». Sonst nichts an den anderen Diensten ändern.

**Test:** In PowerShell:

```
docker compose up -d --build
docker compose ps
curl.exe "http://localhost:8080/api/messages?roomId=11111111-1111-1111-1111-111111111111"
curl.exe -N "http://localhost:8080/api/stream?roomId=11111111-1111-1111-1111-111111111111"
```

Erwartet: Nur beim gateway steht `0.0.0.0:8080->80/tcp`. `http://localhost:8080` zeigt den Platzhalter. Der
Verlauf kommt als JSON. Der Stream zeigt sofort `: verbunden`, eine Nachricht aus einem zweiten Fenster erscheint
sofort, und der Stream ist nach 2 Minuten ohne Nachricht immer noch offen. Nach `docker compose restart
chat-service` antwortet `/api/messages` nach ein paar Sekunden wieder, ohne den gateway neu zu starten.

**Commit:** `feat(gateway): nginx liefert web-ui aus und leitet /api an den chat-service weiter`

**Geprüft und korrigiert:** Erster Start (11.12.2026): gateway startete nicht, «Bind for 127.0.0.1:8080 failed: port
is already allocated». Ursache: ein anderer lokaler Container (`freqtrade`) belegte 8080, die Antwort
`{"detail":"Not Found"}` kam von ihm. Gestoppt, kein Fehler im Code. Zusätzlich fehlten in der lokalen `.env` (noch
von Bewertung 1) die drei `LIVE_*`-Variablen, der chat-service stürzte ab; die Zeilen aus `.env.example` angehängt,
`.env.example` war schon richtig. Von Hand im Stack, 18.12.2026: `docker compose ps` → nur der gateway mit
`0.0.0.0:8080->80/tcp`, alle anderen ohne `0.0.0.0:`. `GET /api/messages` über den gateway → JSON, neueste zuerst.
`curl.exe -N …/api/stream` → `:verbunden`; `POST` aus einem zweiten Fenster («hallo gateway») kam sofort mit
derselben `id` an. Nach rund 4 Minuten ohne Nachricht kam «nach 2 Minuten» im selben Stream noch an
(`proxy_read_timeout`). Nach `docker compose restart chat-service` antwortete `/api/messages` wieder, ohne den gateway
neu zu starten (`resolver` + Variable). Plan und Code unverändert. Fragen: (1) Dienstname direkt hinter
`proxy_pass`? → nginx behält die alte IP, Anfragen gehen ins Leere, 502, nur ein Neustart des gateway hilft – richtig.
(2) Ohne `proxy_buffering off`? → zuerst nichts zu sehen – ergänzt: danach mehrere Nachrichten gebündelt, S3 (2 s)
scheitert. (3) Warum kein CORS? → für den Browser läuft alles über dieselbe Adresse – richtig.

---

## Schritt 2 – Logik und Pflicht-Tests (S5, S6)

**Ziel:** Die Logik, die die Pflicht-Tests brauchen, liegt in `web-ui/nachrichten.js` ohne Browser-Abhängigkeit.
`docker compose run --rm web-ui-test` führt die Tests mit `node --test` im Container aus und ist grün.

**Warum an dieser Stelle:** Die zwei schwierigsten Stellen (keine Doppelten, fremder Text bleibt Text) werden
zuerst als Test festgehalten. Die Oberfläche in Schritt 3 und 4 ruft dann nur noch geprüfte Funktionen auf.

**Auftrag an die KI:**
> Ergänze `docker-compose.yml` um den Dienst `web-ui-test`: `image: node:24-alpine`, `profiles: ["test"]`,
> `volumes: ["./web-ui:/web-ui:ro"]`, `working_dir: /web-ui`, `network_mode: none`,
> `command: ["node", "--test"]`. Kein Port, kein `build`.
> Schreibe **zuerst** `web-ui/tests/nachrichten.test.js` mit `node:test` und `node:assert/strict`, als
> ES-Modul (`import`). Tests:
> 1. S6: `baueNachrichtElement(dokument, nachricht, eigenerName)` mit dem Text `<img src=x onerror=alert(1)>`.
>    `dokument` ist ein kleines Ersatz-Objekt, dessen `createElement` gewöhnliche Objekte liefert, die sich
>    merken, was gesetzt wurde. Erwartet: Der Text steht unverändert in `textContent`, `innerHTML` wurde bei
>    keinem Element gesetzt.
> 2. S6: `istLeererText("")` und `istLeererText("   ")` sind `true`, `istLeererText("a")` ist `false`.
> 3. S5: `pruefeUndMerke(bekannteIds, nachricht)` mit derselben Nachricht dreimal: `true`, `false`, `false`.
> 4. S5: `fuegeVerlaufUndStreamZusammen(verlaufNeuesteZuerst, zurueckgehalteneStreamNachrichten, bekannteIds)`
>    mit Verlauf `[3, 2, 1]` (neueste zuerst), bekannt `{1}`, zurückgehalten `[3, 4]`. Erwartet: `[2, 3, 4]`.
> 5. S3: `baueNachrichtElement` setzt die Klasse `eigen`, wenn `sender` gleich `eigenerName` ist, sonst `fremd`.
> Lauf → rot, weil `nachrichten.js` fehlt. Dann `web-ui/nachrichten.js` als ES-Modul mit genau diesen
> Funktionen (mit `export`), dazu `formatiereUhrzeit(sentAt)` → `HH:MM`. Kopfzeile der Blase:
> «Absender · HH:MM». Alles über `textContent`, kein `innerHTML`. Lauf → grün.

**Test:** `docker compose run --rm web-ui-test` → am Ende `# fail 0`, `# pass 5`. Gegenprobe: In
`baueNachrichtElement` `textContent` durch `innerHTML` ersetzen → Test 1 rot; zurück → grün.

**Commit:** `feat(web-ui): Logik in nachrichten.js mit Pflicht-Tests (node --test im Container)`

**Geprüft und korrigiert:** 18.12.2026. Zuerst die Tests geschrieben, Lauf rot (`ERR_MODULE_NOT_FOUND`, weil
`nachrichten.js` fehlte). Dann `nachrichten.js`, Lauf grün: `# pass 5`, `# fail 0`. Gegenprobe: `textContent`
durch `innerHTML` ersetzt → `not ok 1 - S6 …`, zurück → wieder grün. Abweichung vom Auftrag: Im Terminal zeigt
Node ein anderes Format (`ℹ pass 5` statt `# pass 5`). Darum steht im Dienst `web-ui-test` zusätzlich
`--test-reporter=tap`, damit die Ausgabe immer zu Spec A10 passt. Fragen: (1) Warum hat das Ersatz-Element
kein `innerHTML`? → «sonst undefined» – ergänzt: Setzt der Code `innerHTML`, entsteht die Eigenschaft und ist
nicht mehr `undefined`, der Test wird rot. Hätte das Ersatz-Element von Anfang an `innerHTML: ""`, könnte der
Test das nicht unterscheiden. (2) Warum `slice()` vor `reverse()`? → sonst wäre die Liste von `app.js`
umgedreht – richtig, `reverse()` ändert die Liste an Ort und Stelle. (3) Wozu das Profil `test`? → sonst läuft
er bei `up` immer mit – richtig, ergänzt: er würde bei jedem Start die Tests laufen lassen und als beendeter
Container in `docker compose ps` stehen.

---

## Schritt 3 – Bildschirme, Verlauf, Senden (S2, S3 ohne Live, S6, S7)

**Ziel:** Start- und Chat-Bildschirm wie in Spec 3.1 und 3.2. Der Verlauf erscheint älteste oben, Senden
funktioniert, eigene und fremde Nachrichten sind unterscheidbar, lange Wörter brechen um, leere Nachrichten lassen
sich nicht senden, bei Fehlern bleibt der Text im Feld. Noch ohne Stream.

**Warum an dieser Stelle:** Die sichtbare Oberfläche steht, bevor das Schwierigste (Live und Neuverbindung) dazukommt.
So lässt sich ein Fehler in Schritt 4 klar dem Stream zuordnen.

**Auftrag an die KI:**
> Ersetze den Platzhalter `web-ui/index.html` durch zwei Bereiche: Start (Namensfeld mit `maxlength="100"`,
> Raumauswahl, «Beitreten») und Chat (Kopfzeile mit Raumauswahl, Name und Verbindungsanzeige, Verlauf,
> Fehlerzeile, Eingabefeld, «Senden»). Umschalten über das Attribut `hidden`, ohne Neuladen. Skript als
> `<script type="module" src="app.js">`.
> `web-ui/style.css`: Blasen mit `max-width: 70%` und `overflow-wrap: anywhere`, Klasse `eigen` rechts mit blauem
> Hintergrund, `fremd` links mit grauem; Fehlerzeile rot; Kommentar über jedem Bereich.
> `web-ui/app.js` (ES-Modul, importiert aus `nachrichten.js`): feste Raumliste «Allgemein»
> `11111111-1111-1111-1111-111111111111` und «Raum B» `22222222-2222-2222-2222-222222222222`. «Beitreten» und
> «Senden» sind gesperrt, solange `istLeererText` `true` liefert; Enter wirkt wie der Knopf. Nach «Beitreten»
> `GET /api/messages?roomId=…&limit=50`, Liste umdrehen, jede Nachricht über `pruefeUndMerke` und
> `baueNachrichtElement` anzeigen, leerer Raum: «Noch keine Nachrichten». Senden mit `fetch` `POST /api/messages`:
> bei 202 die Antwort sofort anzeigen (über `pruefeUndMerke`), Feld leeren, Fehlerzeile ausblenden; bei 400
> «Nachricht wurde vom Server abgelehnt.»; bei jeder anderen Antwort oder wenn `fetch` scheitert «Server nicht
> erreichbar. Deine Nachricht ist noch da, versuch es gleich nochmal.» – das Feld wird nur bei 202 geleert.
> Raumwechsel lädt vorerst nur den Verlauf neu (Stream folgt in Schritt 4).

**Test:** `docker compose up -d --build`, dann im Chrome A2 und A6 aus der Spec. Senden aus Fenster 1 erscheint in
Fenster 2 erst nach Raumwechsel hin und zurück (Live folgt in Schritt 4). A7 ohne die Verbindungsanzeige.
`docker compose run --rm web-ui-test` weiterhin grün.

**Commit:** `feat(web-ui): Start- und Chat-Bildschirm, Verlauf laden, Nachrichten senden`

**Geprüft und korrigiert:** 18.12.2026, im Chrome über einen Probe-gateway auf `127.0.0.1:8081` am laufenden
chat-service (danach wieder entfernt). «Beitreten» gesperrt bei leerem Namen und bei nur Leerzeichen, Enter tritt
bei. S2: Verlauf älteste oben, mit Absender und `HH:MM`. S3 ohne Live: eigene rechts blau, fremde links grau. S6:
`<img src=x onerror=alert(1)>` steht als Text da, kein `<img>` im Verlauf; ein Text aus über 2000 «a» bricht um,
keine waagrechte Scrollleiste; leer und nur Leerzeichen: «Senden» gesperrt, kein `POST` im Network-Tab. S7:
`docker compose stop chat-service` → 502, Fehlerzeile «Server nicht erreichbar …», «Test S7» bleibt im Feld; nach
`start` gesendet, genau einmal im Verlauf, Feld leer, Fehlerzeile weg. Beobachtung: Bei gestopptem chat-service
kommt die 502 erst nach rund 4 s, weil der Docker-DNS so lange braucht, bis er «nicht gefunden» meldet; S7 verlangt
keine Zeitgrenze. Raumwechsel ohne Neuladen: Raum B zeigt «Noch keine Nachrichten», zurück zu «Allgemein» wieder der
Verlauf. `web-ui-test` weiterhin `# pass 5`. Ergänzt gegenüber dem Auftrag: Eine späte Antwort (Verlauf oder
gesendete Nachricht) für einen inzwischen gewechselten Raum wird nicht angezeigt. Fragen: (1) Wozu
`preventDefault()`? → sonst lädt das `<form>` die Seite neu, Name und Verlauf sind weg, das laufende `fetch` bricht
ab – richtig. (2) Wann greift `raumId !== aktuelleRaumId`? → Raumwechsel während eines laufenden `fetch` – richtig,
ergänzt: Der alte Verlauf würde nicht überschrieben, sondern angehängt und mit dem neuen Raum gemischt (S4). (3)
Warum das Feld nur bei 202 leeren? → sonst wäre der Text bei 502 weg, S7 verlangt ihn im Feld – richtig.

---

## Schritt 4 – Live, Raumwechsel, Neuverbindung (S3, S4, S5, S7)

**Ziel:** Neue Nachrichten erscheinen live und genau einmal. Beim Raumwechsel wird der alte Stream geschlossen.
Nach einem Neustart des chat-service verbindet sich die Seite selbst neu und zeigt alle Nachrichten ohne Doppelte.

**Warum an dieser Stelle:** Das ist der schwierigste Teil und baut auf allem davor auf: auf dem Stream ohne
Pufferung (Schritt 1), auf `pruefeUndMerke` und `fuegeVerlaufUndStreamZusammen` (Schritt 2) und auf den
Bildschirmen (Schritt 3).

**Auftrag an die KI:**
> Erweitere `web-ui/app.js` um eine Funktion `verbindeStream(raumId)` nach Spec S5: neue
> `EventSource("/api/stream?roomId=…")`, als aktuelle Quelle merken. `onopen`: Anzeige «● verbunden», Stream-
> Nachrichten ab jetzt zurückhalten, nach 1 s den Verlauf laden und mit `fuegeVerlaufUndStreamZusammen` anzeigen,
> danach nicht mehr zurückhalten. `onmessage`: `JSON.parse(event.data)`, zurückhalten oder über `pruefeUndMerke`
> anzeigen. `onerror`: Anzeige «○ Verbindung weg, verbinde neu …»; ist `readyState` gleich
> `EventSource.CLOSED`, nach 2 s eine neue `EventSource` (Timer merken, nie zwei Timer gleichzeitig). Jeder
> Handler prüft zuerst, ob seine Quelle noch die aktuelle ist, sonst tut er nichts. «Beitreten» ruft jetzt
> `verbindeStream` statt direkt den Verlauf zu laden (Spec S2: erst Stream, dann Verlauf). Raumwechsel (Spec S4):
> alte Quelle mit `close()` schliessen, Timer stoppen, Verlauf und bekannte IDs leeren, `verbindeStream` für den
> neuen Raum. Kommentare besonders bei allem, was mit Timern und der Neuverbindung zu tun hat.

**Test:** Im Chrome A3 (höchstens 2 s, keine Doppelten), A4, A5 und A7 aus der Spec. Bei A5 in DevTools, Network,
die neuen `stream`-Anfragen alle 2 s sehen, bis der chat-service wieder läuft. `docker compose run --rm
web-ui-test` weiterhin grün.

**Commit:** `feat(web-ui): Live-Nachrichten, Raumwechsel und Neuverbindung ohne Doppelte`

**Geprüft und korrigiert:** 18.12.2026, im Chrome mit zwei Fenstern (`anna`, `ben`) über einen Probe-gateway auf
`127.0.0.1:8081` am laufenden chat-service (danach entfernt). A3: je drei Nachrichten, jede in beiden Fenstern genau
einmal, nach rund 0,1 s, eigene und fremde richtig. A4 (`ben` als drittes Fenster): in Raum B kam «nur A» nicht an;
nach dem Wechsel zu «Allgemein» genau einmal, ohne Neuladen; «nach Wechsel» kam live; im Network-Tab wurde jeder
alte Stream beim Wechsel abgebrochen (`ERR_ABORTED` durch `close()`), nur einer blieb offen. A5: nach `docker compose
restart chat-service` zeigte `anna` «○ Verbindung weg, verbinde neu …», dann zwei Stream-Versuche mit 502 im
Abstand von 2 s, dann 200 und «● verbunden»; «nach1» und «nach2» je einmal, kein doppelter Text im Verlauf. A7: bei
gestopptem chat-service Fehlerzeile, Text im Feld, Anzeige «Verbindung weg»; nach `start` «● verbunden», «Test A7»
gesendet und in beiden Fenstern genau einmal. `web-ui-test` weiterhin `# pass 5`. Plan unverändert umgesetzt;
`ladeVerlauf` aus Schritt 3 heisst jetzt `holeVerlauf` und gibt nur noch die Liste zurück, angezeigt wird in
`ladeVerlaufNachVerbindung`. Fragen: (1) Warum neuer Versuch nur bei `CLOSED`? → sonst doppelte Verbindungen –
richtig, ergänzt: Bei `CONNECTING` versucht es die EventSource selbst; bei `CLOSED` (Antwort 502) versucht es
niemand mehr, darum wir. (2) Warum zurückhalten? → ältere Nachrichten landen sonst unten – richtig, ergänzt: das
verletzt S2 (älteste oben). (3) Wozu `quelle !== aktuelleQuelle`? → sonst mischt sich der alte Raum hinein –
richtig, ergänzt: das verletzt S4.

---

## Schritt 5 – README, Abnahme, Abgabe

**Ziel:** README erklärt den Start, `node_modules/` steht in `.gitignore`, alle Abnahmen A1 bis A10 sind einmal
durchgespielt, Tag `bewertung-3` gesetzt.

**Auftrag an die KI:**
> Ergänze `README.md` um den Abschnitt «Oberfläche starten» (`cp .env.example .env`, `docker compose up -d
> --build`, `http://localhost:8080`, Hinweis: nur der gateway veröffentlicht einen Port) und um den Befehl für die
> Pflicht-Tests `docker compose run --rm web-ui-test`. Trage in der Tabelle «Stand» die Oberfläche ein und verlinke
> Spezifikation und Plan. Ergänze `.gitignore` um `node_modules/` mit Kommentar. Keine Änderung am Code.

**Test:** Frischer Klon in einem neuen Ordner, dann A1 bis A10 aus der Spec der Reihe nach. A9 (`mvn clean test`)
im eigenen Repo vor dem Push.

**Commit:** `docs: Oberflaeche im README, Abgabe bewertung-3`

**Danach:**

```
git tag bewertung-3
git push origin main --tags
```

**Geprüft und korrigiert:** 18.12.2026. Frischer Klon von `main` (Stand nach Schritt 4, dazu README und `.gitignore`
aus diesem Schritt) in einem eigenen Ordner, mein Stack dafür mit `docker compose down` angehalten (ohne `-v`, Daten
blieben). A1: `cp .env.example .env`, `up -d --build`, nur der gateway mit `0.0.0.0:8080->80/tcp`, Startbildschirm
da. A2: «eins» oben, «drei» unten, mit Absender und `HH:MM`. A3: je drei Nachrichten aus `anna` und `ben`, jede
überall genau einmal, eigen und fremd richtig. A4: «nur A» nicht in Raum B, nach dem Wechsel einmal da, ohne
Neuladen, «nach Wechsel» live. A5: nach `restart` 502, dann neu verbunden, «nach1» und «nach2» je einmal, kein
doppelter Text. A6: kein Alarm, kein `<img>` im Verlauf, 2000 «a» brechen um, bei nur Leerzeichen «Senden» gesperrt.
A7: Fehlerzeile, Text im Feld, Anzeige «Verbindung weg»; nach `start` gesendet, genau einmal. A8: In PowerShell gibt
es kein `grep`, darum mit `git ls-files | Select-String -Pattern '(^|/)\.env$|node_modules'` geprüft → kein Treffer.
A9: `mvn clean test` → Exitcode 0. A10: `docker compose run --rm web-ui-test` → `# pass 5`, `# fail 0`. Bei A3 bis A7
im Klon wurde der Text per Skript ins Feld geschrieben und über das echte Formular abgeschickt; mit echtem Tippen und
Klicken waren dieselben Fälle schon in Schritt 3 und 4 geprüft. Danach Klon mit `down -v` entfernt und mein Stack
wieder gestartet. Fragen: (1) Warum `node_modules/` in `.gitignore`? → Schutz, falls jemand doch `npm install` und
`git add .` macht; erfüllt S8; kostet nichts – richtig. (2) Warum ein frischer Klon? → gleiche Lage wie bei der
Bewertung; sonst übersieht man nicht committete Dateien, Variablen, die nur in der eigenen `.env` stehen, und
lokal gebaute Images – richtig. (3) `8080/tcp` gegen `0.0.0.0:8080->80/tcp`? → ohne Pfeil nur im Netz `chat-net`
(`expose`), mit Pfeil auf dem Rechner veröffentlicht (`ports`); den chat-service erreicht nur der gateway – richtig.

---

## Was dieser Plan bewusst nicht enthält

Login und Keycloak, Räume anlegen, Mitglieder einladen, JavaFX: laut Auftrag nicht Teil der Bewertung. Keine
Extras (Spec 4). Keine Änderung an chat-service, batch-writer oder Datenbank (Spec 2.1). Kein React, kein npm
(Spec 7).
