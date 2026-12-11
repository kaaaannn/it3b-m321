# Spezifikation: Chat-Oberfläche

Modul M321, Bewertung 3. Dieser Teil baut die Oberfläche der Chat-App: Name eintippen, Raum wählen, Verlauf lesen und live mitschreiben, im Browser unter `http://localhost:8080`.

## Zweck und Abgrenzung

Seit Bewertung 1 werden Nachrichten gespeichert (batch-writer), seit Bewertung 2 auch live per SSE verteilt (chat-service). Bedienen kann man das bisher nur mit curl von innen im Netz chat-net. Neu:

- Ein neuer Dienst `gateway` (nginx) ist der einzige Dienst mit einem Port auf dem Host, nämlich 8080.
- Er liefert die Seite aus und leitet alle Aufrufe unter `/api/…` an den chat-service weiter.
- Die Seite zeigt den Verlauf eines Raums, schickt Nachrichten und zeigt neue Nachrichten live über `/api/stream`.

| Nicht Teil | Warum |
|---|---|
| Login, Keycloak | Laut Auftrag ausgeschlossen; der Name wird einfach eingetippt |
| Räume anlegen, Mitglieder einladen | Laut Auftrag ausgeschlossen |
| JavaFX | Laut Auftrag ausgeschlossen |
| Umbau am Backend | Nur was die Oberfläche wirklich braucht; jede Änderung ist in dieser Spec begründet |

---

## 1. Technologie

Die Oberfläche besteht aus vier Dateien in `web-ui/` (`index.html`, `style.css`, `app.js` und `nachrichten.js` mit der getesteten Logik, siehe 5.1) in reinem HTML, CSS und JavaScript ohne Framework, ohne npm und ohne Build: Das sind die Web-Standards, die ich am besten kenne und deshalb Zeile für Zeile erklären kann, und ein aktueller Chrome führt sie direkt aus, inklusive `fetch` für Aufrufe und `EventSource` für den Live-Stream. Ausgeliefert werden die Dateien vom Dienst `gateway` (nginx, Variante A) unter `http://localhost:8080/`, und derselbe nginx leitet alle Aufrufe unter `/api/…` an den chat-service weiter. Das Dockerfile `gateway/Dockerfile` baut wie chat-service und batch-writer mit dem Wurzelverzeichnis als Kontext (`context: .`) und kopiert nur `web-ui/` und `gateway/nginx.conf` mit `COPY` ins Image `nginx:1.30-alpine`, eine Node-Stufe und einen Build-Schritt gibt es nicht.

---

## 2. Vertrag

### 2.1 Aufrufe der Seite an den Server

| Zweck | Methode und Pfad am gateway | Anfrage | Antwort |
|---|---|---|---|
| Seite laden | `GET /`, `GET /style.css`, `GET /app.js`, `GET /nachrichten.js` | – | 200, die Dateien aus `web-ui/`, direkt vom gateway ausgeliefert (`text/html`, `text/css`, `application/javascript`) |
| Verlauf (S2, S4, S5) | `GET /api/messages?roomId=<UUID>&limit=50` | – | 200: JSON-Liste `[{"id","roomId","sender","text","sentAt"}]`, neueste zuerst (`MessageController`); **die Seite dreht die Liste um**, damit die älteste oben steht. Jeder andere Code: Fehlermeldung über dem Verlauf |
| Senden (S3, S7) | `POST /api/messages` | `Content-Type: application/json`, Rumpf `{"roomId":"<UUID>","sender":"<Name>","text":"<Text>"}` | 202: die Nachricht mit `id` und `sentAt`. 400 (`roomId`, `sender` oder `text` fehlt): «Nachricht wurde vom Server abgelehnt.», der Text bleibt im Feld. Den Grund schickt Spring standardmässig nicht mit (`server.error.include-message` ist aus); von der Seite aus kommt 400 ohnehin kaum vor, weil sie Name und Text vorher prüft. 502/504 oder kein Netz: «Server nicht erreichbar», der Text bleibt im Feld |
| Live (S3, S4, S5) | `GET /api/stream?roomId=<UUID>` | bei seiner automatischen Neuverbindung schickt der Browser die Kopfzeile `Last-Event-ID` mit | 200 `text/event-stream`: zuerst der Kommentar `: verbunden`, dann pro Nachricht `id:` (Nachrichten-ID) und `data:` (dasselbe JSON wie beim Verlauf); ist die `Last-Event-ID` zu alt: `: last-event-id unbekannt` |
| Räume (S2, S4) | – (kein Aufruf) | – | feste Liste in `app.js`: «Allgemein» `11111111-1111-1111-1111-111111111111` und «Raum B» `22222222-2222-2222-2222-222222222222` |

Zur Raumliste: Es gibt heute keinen Aufruf, der Räume auflistet, und in der Datenbank steht nur «Allgemein». S4 braucht aber einen zweiten Raum. Die feste Liste kommt ohne Änderung am Backend aus. Das geht, weil die Tabelle `message` absichtlich keinen Fremdschlüssel auf `room` hat (`MessageSchema.java`): Eine Nachricht in Raum B wird also gespeichert, auch wenn Raum B nicht in der Tabelle `room` steht. Räume anlegen ist laut Auftrag ausgeschlossen, darum muss die Liste nicht wachsen.

Zwei Grenzen aus dem Backend, die die Seite einhält: Der Name hat höchstens 100 Zeichen, weil die Spalte `sender` `VARCHAR(100)` ist und ein längerer Name beim Speichern scheitern würde. Der Text hat keine Grenze (`TEXT`), 2000 Zeichen aus S6 sind also kein Problem.

**Änderungen am Backend: keine.**

### 2.2 Weg durch den gateway

- **Kein CORS:** Die Seite und alle `/api/…`-Aufrufe kommen von derselben Adresse `http://localhost:8080`. Für den Browser ist das ein einziger Ursprung, deshalb greift die CORS-Sperre nicht. Den chat-service kennt der Browser gar nicht: nginx erreicht ihn im Netz `chat-net` über den Dienstnamen `chat-service:8080`, der chat-service selbst veröffentlicht weiterhin keinen Port.
- **`/api` bleibt stehen:** `proxy_pass http://$chat_service;` steht ohne Pfad am Ende. Dann reicht nginx die Adresse unverändert weiter, aus `/api/messages` wird also nicht `/messages`. Der chat-service nimmt `/api/…` direkt an.
- **Stream hinter dem Proxy:** Für `/api/stream` gilt `proxy_buffering off`, sonst sammelt nginx die Ereignisse und schickt sie verspätet (S3 verlangt höchstens 2 s). Dazu `proxy_read_timeout 1h`, weil der Standard von 60 s den Stream sonst nach einer Minute ohne Nachricht trennt (der chat-service schickt keine Lebenszeichen), sowie `proxy_http_version 1.1` und `proxy_set_header Connection ""`, damit die Verbindung offen bleibt.
- **Neustart des chat-service:** `resolver 127.0.0.11 valid=10s` (der DNS von Docker) und der Dienstname in der Variablen `$chat_service`. So fragt nginx laufend neu nach, wo der chat-service ist, statt sich die Adresse vom Start zu merken. Nach `restart` (S5) oder `stop`/`start` (S7) kann der Container eine neue IP haben, und nginx startet auch dann, wenn der chat-service noch nicht läuft.

---

## 3. Bildschirme und Verhalten

### 3.1 Bildschirm: Start (Name und Raum)

```text
+--------------------------------------------------+
|                    Chat M321                     |
|                                                  |
|  Dein Name                                       |
|  [ lernende1                                 ]   |
|  hoechstens 100 Zeichen                          |
|                                                  |
|  Raum                                            |
|  [ Allgemein                               v ]   |
|      Allgemein                                   |
|      Raum B                                      |
|                                                  |
|                               [ Beitreten ]     |
+--------------------------------------------------+
```

- Das Namensfeld nimmt höchstens 100 Zeichen an (`maxlength="100"`, Grund in 2.1). Leerzeichen am Anfang und Ende werden entfernt.
- «Beitreten» ist gesperrt, solange der Name leer ist oder nur aus Leerzeichen besteht. Enter im Namensfeld wirkt wie «Beitreten».
- Vorausgewählt ist «Allgemein». «Beitreten» wechselt ohne Neuladen auf den Chat-Bildschirm (3.2).

### 3.2 Bildschirm: Chat

```text
+------------------------------------------------------------+
| Raum: [ Allgemein  v ]    Name: lernende1    * verbunden   |
+------------------------------------------------------------+
|                                                            |
|  lehrperson · 08:00                                        |
|  +----------------------------+                            |
|  | Guten Morgen               |                            |
|  +----------------------------+                            |
|                                                            |
|                                        lernende1 · 08:01   |
|                             +------------------------------+
|                             | Hallo zusammen               |
|                             +------------------------------+
|                                                            |
|  lehrperson · 08:02                                        |
|  +----------------------------+                            |
|  | <img src=x onerror=...>    |                            |
|  +----------------------------+                            |
|                                                            |
+------------------------------------------------------------+
| Server nicht erreichbar. Deine Nachricht ist noch da.      |
| [ Nachricht schreiben ...                    ] [ Senden ]  |
+------------------------------------------------------------+
```

- **Kopfzeile:** Raumauswahl (wechselt den Raum ohne Neuladen, S4), der eigene Name und die Verbindungsanzeige: «● verbunden» in Grün oder «○ Verbindung weg, verbinde neu …» in Orange (S5).
- **Verlauf:** älteste Nachricht oben, neueste unten. Jede Nachricht zeigt Absender und Uhrzeit (`HH:MM`, Ortszeit aus `sentAt`). Bei einer neuen Nachricht scrollt der Verlauf nach unten.
- **Eigen oder fremd (S3):** Eine Nachricht ist «eigen», wenn ihr `sender` genau dem Namen in diesem Fenster entspricht. Eigene stehen **rechts mit blauem Hintergrund**, fremde **links mit grauem Hintergrund**. So sieht man es auf einen Blick, auch ohne den Namen zu lesen.
- **Fehlerzeile:** Die Zeile über dem Eingabefeld ist nur sichtbar, wenn etwas schiefgeht (S7). Sie verschwindet beim nächsten erfolgreichen Senden.
- **Eingabe:** «Senden» ist gesperrt, solange das Feld leer ist oder nur Leerzeichen enthält (S6). Enter wirkt wie «Senden».

### 3.3 Verhalten je Szenario

#### S1 Start aus einem frischen Klon

Nach `cp .env.example .env` und `docker compose up -d --build` baut Docker das Image `gateway` aus `gateway/Dockerfile` (ohne Node, ohne Build) und startet es mit `ports: "8080:80"`. Alle anderen Dienste behalten `expose` und veröffentlichen keinen Port. Der Testdienst `web-ui-test` (5.1) hat das Profil `test` und startet bei `docker compose up` gar nicht. Unter `http://localhost:8080` liefert nginx `index.html` aus, und der Startbildschirm (3.1) erscheint.

Warum: Der gateway ist der einzige Eingang. Alles andere bleibt im Netz `chat-net`, wie seit Bewertung 1.

#### S2 Verlauf eines Raums

Nach «Beitreten» wechselt die Seite auf den Chat-Bildschirm, öffnet den Stream `GET /api/stream?roomId=…` und lädt, sobald er steht, den Verlauf mit `GET /api/messages?roomId=…&limit=50`. Die Liste kommt neueste zuerst, die Seite dreht sie um und zeigt jede Nachricht mit Absender und Uhrzeit (`HH:MM`). Ist der Raum leer, steht dort «Noch keine Nachrichten».

Warum: Umdrehen im Browser statt im SQL, weil `ORDER BY … ASC LIMIT 50` die ältesten statt der neuesten 50 liefern würde (siehe 7). Erst der Stream, dann der Verlauf, damit keine Nachricht in der Lücke dazwischen verloren geht. Es ist derselbe Ablauf wie in S5, also wartet die Seite auch hier nach `onopen` 1 s, bevor sie den Verlauf lädt. Eine Funktion für beide Fälle ist einfacher zu erklären, und S2 hat keine Zeitvorgabe.

#### S3 Zwei Fenster im selben Raum

Fenster A sendet mit `POST /api/messages`. Bei 202 zeigt A die eigene Nachricht sofort an (die Antwort enthält schon `id` und `sentAt`) und leert das Feld. Fenster B bekommt dieselbe Nachricht über seinen Stream, typischerweise nach weniger als einer Sekunde, ohne Neuladen. Eigene Nachrichten stehen rechts in Blau, fremde links in Grau (3.2).

Genau einmal: Die Seite führt eine Liste (`Set`) der `id`s, die sie schon zeigt. Jede Nachricht geht durch dieselbe Funktion, die zuerst in dieser Liste nachschaut. Kommt die eigene Nachricht in A ein zweites Mal über den Stream, ist ihre `id` schon bekannt, und sie wird nicht nochmals gezeigt.

Warum innerhalb von 2 s: Der chat-service schreibt jede Nachricht sofort in den Stream, und nginx gibt sie dank `proxy_buffering off` sofort weiter (2.2).

#### S4 Raumwechsel

Fenster C steht in Raum B. Dort erscheint nichts aus Raum A, weil der Stream nur Nachrichten mit der passenden `roomId` liefert und der Verlauf nach `roomId` gefiltert ist. Wählt C oben Raum A aus, schliesst die Seite zuerst den alten Stream mit `close()` und stoppt einen allfälligen Neuverbindungs-Timer. Danach leert sie den Verlauf und die Liste der bekannten `id`s und lädt Raum A wie in S2: neuer Stream, dann Verlauf. Alles ohne Neuladen der Seite.

Warum zuerst schliessen: Bliebe der Stream von Raum B offen, kämen dessen Nachrichten weiter an und würden im Verlauf von Raum A erscheinen.

#### S5 Neustart des chat-service

1. Bricht der Stream ab, ruft `EventSource` `onerror` auf. Die Kopfzeile zeigt «○ Verbindung weg, verbinde neu …».
2. Während des Neustarts antwortet nginx mit 502. Bei einer Antwort, die nicht 200 mit `text/event-stream` ist, gibt `EventSource` auf (`readyState` ist dann `CLOSED`) und versucht es nicht mehr selbst. Deshalb erstellt die Seite **alle 2 s** eine neue `EventSource`, bis eine davon `onopen` meldet.
3. Bei `onopen` zeigt die Kopfzeile «● verbunden». Die Seite hält Stream-Nachrichten zurück, wartet 1 s und lädt dann den Verlauf neu. Gezeigt werden nur Nachrichten, deren `id` noch nicht in der Liste steht, zuerst die aus dem Verlauf, dann die zurückgehaltenen aus dem Stream.

Warum der Verlauf und nicht die `Last-Event-ID`: Eine neu erstellte `EventSource` schickt keine `Last-Event-ID` mit, und der Zwischenspeicher des neu gestarteten chat-service ist ohnehin leer, weil er nur im Arbeitsspeicher liegt. Die Datenbank ist die einzige Quelle, die den Neustart überlebt.

Warum 1 s warten: Der batch-writer schreibt gebündelt (`BATCH_WRITER_BATCH_TIMEOUT_MS=200`). Eine Nachricht, die kurz vor dem neuen Stream gesendet wurde, steht sonst vielleicht noch nicht in der Datenbank.

Warum keine doppelt: Eine Nachricht kann im Stream und im Verlauf zugleich stehen. Die Liste der `id`s lässt jede nur einmal durch, auch nach mehreren Neuverbindungen. Dieselbe Regel gilt nach jedem `onopen`, auch wenn sich `EventSource` von selbst neu verbunden hat.

#### S6 Fremder Text, lange und leere Nachricht

- **`<img src=x onerror=alert(1)>`:** Absender und Text kommen ausschliesslich über `textContent` in die Seite, nie über `innerHTML`. `textContent` setzt die Zeichen als Text ein, der Browser liest darin kein HTML, und es gibt keinen Alarm. Über `innerHTML` würde der Browser das `<img>` bauen und `onerror` ausführen, und jeder im Raum könnte Code in fremden Fenstern laufen lassen.
- **2000 Zeichen ohne Leerzeichen:** Jede Nachrichtenblase hat `max-width: 70%` und `overflow-wrap: anywhere`. Der Browser bricht dann auch mitten im Wort um, statt die Blase über den Rand zu schieben.
- **Leere Nachricht:** Gesperrt an beiden Orten. Im Browser ist «Senden» gesperrt, solange der Text nach `trim()` leer ist (für die Bedienung). Im Server lehnt der `MessageController` mit 400 ab (zum Schutz, weil jeder mit curl auch ohne die Seite senden kann).

#### S7 chat-service gestoppt

Nach `docker compose stop chat-service` antwortet nginx auf `POST /api/messages` mit 502. Kommt eine Antwort ausser 202 oder scheitert `fetch` ganz, zeigt die Fehlerzeile über dem Eingabefeld: «Server nicht erreichbar. Deine Nachricht ist noch da, versuch es gleich nochmal.» Das Eingabefeld wird **nur bei 202 geleert**, der Text bleibt also stehen. Gleichzeitig zeigt die Kopfzeile «○ Verbindung weg» und der Stream versucht es alle 2 s neu (S5). Nach `docker compose start chat-service` geht «Senden» wieder, und die Fehlerzeile verschwindet beim ersten erfolgreichen Senden.

Warum nginx trotzdem antwortet: Dank `resolver` startet und läuft nginx auch ohne chat-service und findet ihn nach dem Start wieder (2.2).

#### S8 Quelltext und README

- **`web-ui/app.js`, `web-ui/nachrichten.js` und `web-ui/tests/nachrichten.test.js`:** Über jeder Funktion und jedem Test ein bis zwei Sätze auf Deutsch, was sie tut und warum es sie gibt. Sprechende Namen in ganzen Wörtern (`zeigeNachricht`, `verbindeStream`, `bekannteNachrichtenIds`), eine Anweisung pro Zeile, kurze Funktionen, kein Framework (Regeln aus `CLAUDE.md` sinngemäss für JavaScript).
- **`web-ui/index.html`, `web-ui/style.css`, `gateway/nginx.conf`, `gateway/Dockerfile`:** Über jedem Bereich ein Kommentar, besonders bei den Proxy-Einstellungen aus 2.2.
- **README:** Neuer Abschnitt «Oberfläche starten» mit `cp .env.example .env`, `docker compose up -d --build` und `http://localhost:8080`, dazu der Hinweis, dass nur der gateway einen Port veröffentlicht.
- **Nicht im Repo:** `.env` steht schon in `.gitignore`. `node_modules` entsteht ohne npm gar nicht, kommt aber zur Sicherheit trotzdem in `.gitignore`.

---

## 4. Extras

Keine. Die Oberfläche setzt genau S1 bis S8 um, der Vertrag aus Abschnitt 2 bleibt dadurch unverändert, und die Szenarien aus Bewertung 2 sind nicht betroffen.

---

## 5. Abnahmekriterien

Alle Befehle vom Wurzelverzeichnis des Forks, geprüft in einem aktuellen Chrome. «Fenster» heisst ein eigenes Chrome-Fenster mit `http://localhost:8080`. Die Befehle laufen in jeder Konsole (PowerShell, cmd, Git Bash).

### 5.1 Automatische Pflicht-Tests (S5 und S6)

- **Werkzeug:** der Test-Runner, der in Node eingebaut ist (`node --test` mit `node:test` und `node:assert`). Er braucht kein npm und keine Bibliothek.
- **Wo Node läuft:** nur im Container. In `docker-compose.yml` kommt der Dienst `web-ui-test` dazu: Image `node:24-alpine`, `web-ui/` nur lesbar eingebunden, `network_mode: none`, Profil `test`. Er hat keinen Port und startet bei `docker compose up` nicht mit.
- **Der eine Befehl:** `docker compose run --rm web-ui-test`
- **Was getestet wird:** Die Logik liegt in `web-ui/nachrichten.js` als Funktionen ohne Browser-Abhängigkeit. `app.js` ruft sie nur auf. Die Tests liegen in `web-ui/tests/nachrichten.test.js`.
  - **S6, fremder Text bleibt Text:** Die Funktion, die eine Nachricht in ein Element schreibt, bekommt `<img src=x onerror=alert(1)>`. Ein kleines Ersatz-Element (ein gewöhnliches Objekt) merkt sich, was gesetzt wurde. Erwartet: Der Text steht unverändert in `textContent`, und `innerHTML` wurde nie gesetzt.
  - **S5, keine Doppelten nach Neuverbindung:** Dieselbe Nachricht kommt dreimal herein, nach dem Senden (202), über den Stream und über den neu geladenen Verlauf. Erwartet: Sie wird genau einmal angezeigt. Ein zweiter Test mischt den Verlauf mit zurückgehaltenen Stream-Nachrichten. Erwartet: Jede `id` kommt einmal vor, älteste zuerst.

| Nr | Prüfung (Handgriff) | Erwartet |
|---|---|---|
| A1 (S1) | Frisch klonen, `cp .env.example .env`, `docker compose up -d --build`, dann `docker compose ps` und `http://localhost:8080` öffnen | Alle Dienste `running`. In der Spalte PORTS steht **nur beim gateway** `0.0.0.0:8080->80/tcp`, bei allen anderen kein `0.0.0.0:`. Der Startbildschirm (3.1) erscheint |
| A2 (S2) | In Fenster 1 die Nachrichten «eins», «zwei», «drei» senden. Fenster 2 öffnen, Name `ben`, Raum «Allgemein», «Beitreten» | Fenster 2 zeigt «eins» oben und «drei» unten, jede mit Absender und Uhrzeit `HH:MM` |
| A3 (S3) | Zwei Fenster nebeneinander, Namen `anna` und `ben`, beide «Allgemein». In jedem Fenster drei Nachrichten senden, Uhr mitlaufen lassen | Jede Nachricht erscheint im anderen Fenster nach höchstens 2 s, ohne F5. Jedes Fenster zeigt jede der sechs Nachrichten genau einmal. Eigene stehen rechts in Blau, fremde links in Grau |
| A4 (S4) | Drittes Fenster `carla` in «Raum B». In `anna` «nur A» senden. Dann in `carla` oben «Allgemein» wählen, danach in `anna` «nach Wechsel» senden | Solange `carla` in Raum B ist, erscheint «nur A» dort nicht. Nach dem Wechsel zeigt `carla` den Verlauf von «Allgemein» mit «nur A», ohne Neuladen (DevTools, Network: kein neuer Eintrag vom Typ `document`), und «nach Wechsel» erscheint live |
| A5 (S5) | `anna` und `ben` in «Allgemein», je zwei Nachrichten im Verlauf. `docker compose restart chat-service`. Sobald `ben` wieder senden kann, dort «nach1» und «nach2» senden. Nichts in `anna` anklicken | `anna` zeigt zuerst «○ Verbindung weg, verbinde neu …», danach von selbst «● verbunden». «nach1» und «nach2» stehen in `anna` je genau einmal, die vier alten Nachrichten ebenfalls je genau einmal. Zusätzlich automatisch: A10 |
| A6 (S6) | Senden: `<img src=x onerror=alert(1)>`. Dann einen Text aus 2000 × «a» senden (in der DevTools-Konsole mit `'a'.repeat(2000)` erzeugen und kopieren). Dann ein leeres Feld und ein Feld mit nur Leerzeichen | Der erste Text steht als Zeichen da, es kommt kein Alarm, und in DevTools (Elements) gibt es im Verlauf kein `<img>`-Element. Die zweite Nachricht bricht um, die Seite bekommt keine waagrechte Scrollleiste. Bei leer oder nur Leerzeichen ist «Senden» gesperrt, Enter tut nichts, in Network erscheint kein `POST`. Zusätzlich automatisch: A10 |
| A7 (S7) | `docker compose stop chat-service`, «Test S7» tippen, «Senden». Dann `docker compose start chat-service`, warten bis «● verbunden», nochmals «Senden» | Nach dem ersten Senden steht in der Fehlerzeile «Server nicht erreichbar. Deine Nachricht ist noch da, versuch es gleich nochmal.», und «Test S7» bleibt im Feld. Nach dem Start: Senden klappt, das Feld ist leer, die Fehlerzeile ist weg, «Test S7» erscheint genau einmal |
| A8 (S8) | `git ls-files ":(glob)**/.env" ":(glob)**/node_modules/**"` (fragt Git selbst, braucht kein `grep` und läuft deshalb auch in PowerShell und cmd), dann `web-ui/app.js`, `gateway/nginx.conf` und das README lesen | Der Befehl gibt nichts aus. Über jeder Funktion und jedem Bereich steht ein Kommentar, die Namen sind ganze Wörter. Das README hat den Abschnitt «Oberfläche starten» mit den drei Schritten aus A1 |
| A9 (Bewertung 2) | Für mich als Entwickler vor jedem Push, nicht für die Lehrperson (sie hat laut Auftrag kein Java): `mvn clean test` | `BUILD SUCCESS`, alle Tests grün. Weil das Backend unverändert ist, bleiben die Szenarien aus Bewertung 2 gültig |
| A10 (S5, S6, Pflicht-Tests) | `docker compose run --rm web-ui-test` | Am Ende `# fail 0`, und `# pass` zählt alle Tests aus 5.1. Braucht ausser Docker nichts |

---

## 6. Offene Punkte

- **Nur die letzten 50 Nachrichten.** Der Verlauf lädt `limit=50`. Ältere Nachrichten nachladen (zum Beispiel beim Hochscrollen) ist nicht Teil der Aufgabe.
- **Gleicher Name in zwei Fenstern.** «Eigen» heisst `sender` gleich dem eingetippten Namen. Zwei Fenster mit demselben Namen zeigen deshalb auch die Nachrichten des anderen als eigene. Ohne Login lässt sich das nicht sauber trennen.
- **Startwerte, nicht gemessen.** 2 s bis zum nächsten Verbindungsversuch, 1 s Warten vor dem Neuladen des Verlaufs und `proxy_read_timeout 1h`. Die 1 s hängt am Bündel-Zeitlimit des batch-writer (200 ms). Wird das grösser, muss diese Wartezeit mitwachsen.
- **Mehrere Instanzen.** Bei `--scale chat-service=2` liefert der Docker-DNS beide Adressen, und nginx verteilt die Anfragen. Das funktioniert, weil jede Instanz jede Nachricht bekommt (Bewertung 2). Für diese Bewertung ist es aber nicht verlangt und nicht geprüft.

---

## 7. Verworfene Varianten

| Verworfen | Grund |
|---|---|
| React (so steht es noch in `PLANUNG.md`) | Braucht npm und eine Build-Stufe im Dockerfile und bringt für diese kleine Oberfläche keinen Vorteil; ausserdem müsste ich im Code-Review Code erklären, den ich weniger gut kenne. Diese Spec weicht deshalb bewusst von `PLANUNG.md` ab. |
| Eigener Container für `web-ui/`, der gateway leitet `/` dorthin weiter | Ein Container mehr ohne Nutzen; bei Variante A liefert der gateway die Dateien selbst aus. |
| Neuer Aufruf `GET /api/rooms` im chat-service | Backend-Code, Test und Begründung für etwas, das eine feste Liste in `app.js` genauso löst; Räume anlegen ist ausgeschlossen, die Liste bleibt also fest. |
| Testseite `web-ui/test.html` im Chrome | Muss von Hand geöffnet werden und ist damit nicht automatisch. `node --test` im Container läuft mit einem Befehl und ohne Browser |
| Test-Bibliothek wie Jest oder jsdom | Braucht npm. Der eingebaute Test-Runner von Node reicht, wenn die Logik in `nachrichten.js` ohne Browser auskommt |
| Reihenfolge im SQL umdrehen (`ORDER BY sent_at ASC`) | Mit `LIMIT 50` kämen dann die 50 ältesten statt der 50 neuesten Nachrichten; die Seite dreht die Liste deshalb selbst um. |
