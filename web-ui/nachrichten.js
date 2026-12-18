// Die Logik der Oberflaeche, die ohne Browser auskommt (Spezifikation Oberflaeche, 5.1).
//
// Alles hier ist absichtlich von app.js getrennt: Diese Funktionen brauchen keinen Server,
// keinen Stream und kein echtes Fenster. Darum lassen sie sich mit "node --test" im Container
// pruefen (web-ui/tests/nachrichten.test.js). app.js ruft sie nur noch auf.
//
// "export" macht eine Funktion fuer andere Dateien sichtbar, die sie mit "import" holen.

// Baut die Anzeige einer einzelnen Nachricht: eine Blase mit Kopfzeile «Absender · HH:MM»
// und dem Text darunter. Gibt die Blase zurueck, eingefuegt wird sie in app.js.
// "dokument" ist im Browser das echte document, im Test ein Ersatz-Objekt.
export function baueNachrichtElement(dokument, nachricht, eigenerName) {
    const blase = dokument.createElement("div");
    blase.className = waehleKlasse(nachricht, eigenerName);

    const kopfzeile = dokument.createElement("div");
    kopfzeile.className = "kopfzeile";
    const uhrzeit = formatiereUhrzeit(nachricht.sentAt);
    // Absender und Text kommen NUR ueber textContent in die Seite, nie ueber innerHTML
    // (Spezifikation S6). textContent setzt die Zeichen als Text ein: Aus "<img ...>" wird
    // kein Bild und kein Code, sondern genau diese Zeichen.
    kopfzeile.textContent = nachricht.sender + " · " + uhrzeit;

    const text = dokument.createElement("div");
    text.className = "text";
    text.textContent = nachricht.text;

    blase.appendChild(kopfzeile);
    blase.appendChild(text);
    return blase;
}

// Entscheidet, ob eine Nachricht als eigene oder fremde angezeigt wird (Spezifikation S3).
// Eigen ist sie, wenn der Absender genau dem Namen in diesem Fenster entspricht.
function waehleKlasse(nachricht, eigenerName) {
    if (nachricht.sender === eigenerName) {
        return "nachricht eigen";
    }
    return "nachricht fremd";
}

// Macht aus dem Zeitstempel des Servers (zum Beispiel "2026-12-18T07:31:24Z") die Uhrzeit
// in Ortszeit als "HH:MM". Gebraucht fuer die Kopfzeile jeder Nachricht (Spezifikation S2).
export function formatiereUhrzeit(sentAt) {
    const zeitpunkt = new Date(sentAt);
    const stunden = String(zeitpunkt.getHours());
    const minuten = String(zeitpunkt.getMinutes());
    // padStart fuellt vorne mit "0" auf, damit 8:05 als "08:05" erscheint.
    const stundenZweistellig = stunden.padStart(2, "0");
    const minutenZweistellig = minuten.padStart(2, "0");
    return stundenZweistellig + ":" + minutenZweistellig;
}

// Prueft, ob ein Text leer ist oder nur aus Leerzeichen besteht. Solche Nachrichten lassen
// sich nicht senden (Spezifikation S6). trim() entfernt die Leerzeichen am Anfang und Ende.
export function istLeererText(text) {
    const ohneRandLeerzeichen = text.trim();
    return ohneRandLeerzeichen === "";
}

// Laesst jede Nachricht nur beim ersten Mal durch (Spezifikation S3 und S5).
// Gibt true zurueck, wenn die id neu ist, und merkt sie sich. Gibt false zurueck, wenn die
// Nachricht schon angezeigt wird, zum Beispiel weil sie nach dem Senden ein zweites Mal
// ueber den Stream kommt. Ein Set kann jede id nur einmal enthalten und findet sie schnell.
export function pruefeUndMerke(bekannteIds, nachricht) {
    if (bekannteIds.has(nachricht.id)) {
        return false;
    }
    bekannteIds.add(nachricht.id);
    return true;
}

// Fuegt nach einer Neuverbindung den neu geladenen Verlauf und die Nachrichten zusammen, die
// in der Zwischenzeit ueber den Stream kamen und zurueckgehalten wurden (Spezifikation S5).
// Gibt nur die Nachrichten zurueck, die noch nicht angezeigt werden, aelteste zuerst.
export function fuegeVerlaufUndStreamZusammen(verlaufNeuesteZuerst, zurueckgehalteneStreamNachrichten, bekannteIds) {
    // Der Server liefert den Verlauf neueste zuerst. slice() macht eine Kopie, damit
    // reverse() nicht die Liste des Aufrufers umdreht.
    const verlaufAeltesteZuerst = verlaufNeuesteZuerst.slice();
    verlaufAeltesteZuerst.reverse();

    const neueNachrichten = [];
    // Zuerst der Verlauf: Er enthaelt die aelteren Nachrichten.
    for (const nachricht of verlaufAeltesteZuerst) {
        const istNeu = pruefeUndMerke(bekannteIds, nachricht);
        if (istNeu) {
            neueNachrichten.push(nachricht);
        }
    }
    // Danach die zurueckgehaltenen Stream-Nachrichten. Was schon im Verlauf stand, kennt
    // bekannteIds inzwischen und wird hier uebersprungen.
    for (const nachricht of zurueckgehalteneStreamNachrichten) {
        const istNeu = pruefeUndMerke(bekannteIds, nachricht);
        if (istNeu) {
            neueNachrichten.push(nachricht);
        }
    }
    return neueNachrichten;
}
