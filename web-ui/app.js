// Steuerung der Chat-Oberflaeche im Browser (docs/spec-chat-oberflaeche.md).
//
// Diese Datei verbindet die Seite mit dem Server: Sie reagiert auf Klicks und Eingaben, ruft
// /api/messages ueber fetch auf und zeigt die Nachrichten an. Die eigentliche Logik (Anzeige
// bauen, Doppelte erkennen, leere Texte erkennen) kommt aus nachrichten.js und ist dort getestet.
//
// Alle Aufrufe gehen an dieselbe Adresse, von der auch die Seite kommt (http://localhost:8080).
// Der gateway leitet /api/... an den chat-service weiter. Darum braucht es kein CORS.

import {
    baueNachrichtElement,
    istLeererText,
    pruefeUndMerke,
    fuegeVerlaufUndStreamZusammen
} from "./nachrichten.js";

// Die feste Raumliste (Spezifikation 2.1). Es gibt keinen Aufruf, der Raeume auflistet, und
// Raeume anlegen ist nicht Teil der Aufgabe. Darum stehen die zwei Raeume direkt hier.
const RAEUME = [
    { name: "Allgemein", id: "11111111-1111-1111-1111-111111111111" },
    { name: "Raum B", id: "22222222-2222-2222-2222-222222222222" }
];

// So viele Nachrichten laedt der Verlauf (Spezifikation 2.1).
const VERLAUF_LIMIT = 50;

// Wartezeit nach dem Oeffnen des Streams, bevor der Verlauf geladen wird (Spezifikation S5).
// Der batch-writer speichert gebuendelt, spaetestens nach 200 ms. Mit 1 s Abstand steht eine
// Nachricht, die kurz vor dem neuen Stream gesendet wurde, sicher schon in der Datenbank.
const WARTEZEIT_VOR_VERLAUF_MS = 1000;

// Abstand zwischen zwei Verbindungsversuchen, wenn der Stream ganz aufgegeben hat (Spezifikation S5).
const WARTEZEIT_NEUVERBINDUNG_MS = 2000;

// Texte der Verbindungsanzeige oben rechts (Spezifikation 3.2).
const ANZEIGE_VERBUNDEN = "● verbunden";
const ANZEIGE_GETRENNT = "○ Verbindung weg, verbinde neu …";

// Die zwei Fehlermeldungen beim Senden (Spezifikation 2.1 und S7).
const MELDUNG_ABGELEHNT = "Nachricht wurde vom Server abgelehnt.";
const MELDUNG_NICHT_ERREICHBAR = "Server nicht erreichbar. Deine Nachricht ist noch da, versuch es gleich nochmal.";

// Die Elemente der Seite, einmal am Anfang geholt. Weil app.js ein Modul ist, laeuft es erst,
// wenn die ganze Seite gelesen ist. Darum gibt es alle Elemente hier schon.
const startBildschirm = document.getElementById("startBildschirm");
const namensFeld = document.getElementById("namensFeld");
const startRaumAuswahl = document.getElementById("startRaumAuswahl");
const beitretenKnopf = document.getElementById("beitretenKnopf");
const chatBildschirm = document.getElementById("chatBildschirm");
const chatRaumAuswahl = document.getElementById("chatRaumAuswahl");
const eigenerNameAnzeige = document.getElementById("eigenerNameAnzeige");
const verlauf = document.getElementById("verlauf");
const fehlerZeile = document.getElementById("fehlerZeile");
const sendeFormular = document.getElementById("sendeFormular");
const nachrichtenFeld = document.getElementById("nachrichtenFeld");
const sendenKnopf = document.getElementById("sendenKnopf");
const verbindungsAnzeige = document.getElementById("verbindungsAnzeige");

// Der Zustand dieses Fensters.
// eigenerName: der eingetippte Name, entscheidet ueber «eigen» oder «fremd».
// aktuelleRaumId: der Raum, der gerade angezeigt wird.
// bekannteNachrichtenIds: die ids aller Nachrichten, die schon im Verlauf stehen. Damit
// erscheint jede Nachricht genau einmal (Spezifikation S3 und S5).
let eigenerName = "";
let aktuelleRaumId = RAEUME[0].id;
const bekannteNachrichtenIds = new Set();

// Der Zustand des Live-Streams (Spezifikation S4 und S5).
// aktuelleQuelle: die EventSource, die gerade gilt. Jede aeltere ist veraltet, und ihre
// Ereignisse werden ignoriert. null heisst: kein Stream offen.
// neuverbindungsTimer: der Timer fuer den naechsten Verbindungsversuch. null heisst: keiner
// geplant. Es gibt nie zwei gleichzeitig, sonst entstuenden zwei Streams.
// haltStreamZurueck: true, solange nach dem Verbinden der Verlauf noch nicht geladen ist. In
// dieser Zeit landen Stream-Nachrichten in zurueckgehalteneNachrichten statt im Verlauf, damit
// die Reihenfolge stimmt.
let aktuelleQuelle = null;
let neuverbindungsTimer = null;
let haltStreamZurueck = false;
let zurueckgehalteneNachrichten = [];

// Traegt die Raeume aus der festen Liste in eine Auswahlliste ein. Gebraucht fuer die
// Auswahl auf dem Start-Bildschirm und die in der Kopfzeile des Chats.
function fuelleRaumAuswahl(auswahl) {
    for (const raum of RAEUME) {
        const eintrag = document.createElement("option");
        eintrag.value = raum.id;
        eintrag.textContent = raum.name;
        auswahl.appendChild(eintrag);
    }
}

// Sperrt «Beitreten», solange der Name leer ist oder nur aus Leerzeichen besteht (Spezifikation 3.1).
function aktualisiereBeitretenKnopf() {
    const nameIstLeer = istLeererText(namensFeld.value);
    beitretenKnopf.disabled = nameIstLeer;
}

// Sperrt «Senden», solange das Eingabefeld leer ist oder nur Leerzeichen enthaelt (Spezifikation S6).
function aktualisiereSendenKnopf() {
    const textIstLeer = istLeererText(nachrichtenFeld.value);
    sendenKnopf.disabled = textIstLeer;
}

// Wird bei «Beitreten» (oder Enter im Namensfeld) aufgerufen: merkt sich Name und Raum,
// wechselt auf den Chat-Bildschirm und laedt den Verlauf.
function beitreten(ereignis) {
    // Ein <form> wuerde die Seite sonst neu laden. preventDefault verhindert das.
    ereignis.preventDefault();
    if (istLeererText(namensFeld.value)) {
        return;
    }
    // trim() entfernt Leerzeichen am Anfang und Ende des Namens (Spezifikation 3.1).
    eigenerName = namensFeld.value.trim();
    aktuelleRaumId = startRaumAuswahl.value;

    eigenerNameAnzeige.textContent = eigenerName;
    chatRaumAuswahl.value = aktuelleRaumId;
    zeigeChatBildschirm();
    oeffneRaum(aktuelleRaumId);
}

// Blendet den Start-Bildschirm aus und den Chat ein, ohne die Seite neu zu laden.
function zeigeChatBildschirm() {
    startBildschirm.hidden = true;
    chatBildschirm.hidden = false;
    nachrichtenFeld.focus();
}

// Zeigt einen Raum von vorne an (Spezifikation S2 und S4): schliesst den alten Stream, leert
// den Verlauf und die bekannten ids und oeffnet den Stream des neuen Raums. Den Verlauf laedt
// verbindeStream selbst, sobald der Stream steht: erst Stream, dann Verlauf.
function oeffneRaum(raumId) {
    schliesseStream();
    leereVerlauf();
    verbindeStream(raumId);
}

// Wird aufgerufen, wenn oben im Chat ein anderer Raum gewaehlt wird (Spezifikation S4).
function wechsleRaum() {
    aktuelleRaumId = chatRaumAuswahl.value;
    oeffneRaum(aktuelleRaumId);
}

// Entfernt alle Nachrichten aus dem Verlauf und vergisst ihre ids. Sonst wuerden Nachrichten
// des alten Raums im neuen stehen bleiben, oder eine Nachricht gaelte faelschlich als bekannt.
function leereVerlauf() {
    verlauf.replaceChildren();
    bekannteNachrichtenIds.clear();
}

// Oeffnet den Live-Stream eines Raums mit EventSource (Spezifikation S3, S5 und S7).
// EventSource ist im Browser eingebaut: Sie haelt eine Verbindung zu GET /api/stream offen
// und ruft fuer jede Nachricht, die der Server schickt, onmessage auf.
function verbindeStream(raumId) {
    const adresse = "/api/stream?roomId=" + encodeURIComponent(raumId);
    const quelle = new EventSource(adresse);
    // Ab jetzt gilt nur noch diese Quelle. Ereignisse aelterer Quellen werden ignoriert.
    aktuelleQuelle = quelle;

    // Jeder Handler prueft zuerst, ob seine Quelle noch die aktuelle ist. Eine geschlossene
    // oder ersetzte Quelle kann noch ein letztes Ereignis liefern, das darf nichts mehr anrichten.
    quelle.onopen = function () {
        if (quelle !== aktuelleQuelle) {
            return;
        }
        beiStreamOffen(quelle, raumId);
    };
    quelle.onmessage = function (ereignis) {
        if (quelle !== aktuelleQuelle) {
            return;
        }
        beiStreamNachricht(ereignis);
    };
    quelle.onerror = function () {
        if (quelle !== aktuelleQuelle) {
            return;
        }
        beiStreamFehler(quelle, raumId);
    };
}

// Der Stream steht (wieder). Ab jetzt werden Stream-Nachrichten zurueckgehalten, und nach
// einer Sekunde wird der Verlauf geladen. So geht in der Luecke zwischen Abbruch und neuer
// Verbindung nichts verloren (Spezifikation S5).
function beiStreamOffen(quelle, raumId) {
    zeigeVerbindung(ANZEIGE_VERBUNDEN, "verbunden");
    haltStreamZurueck = true;
    // setTimeout ruft die Funktion einmal auf, nach der angegebenen Zeit in Millisekunden.
    setTimeout(function () {
        ladeVerlaufNachVerbindung(quelle, raumId);
    }, WARTEZEIT_VOR_VERLAUF_MS);
}

// Eine Nachricht kam ueber den Stream. event.data ist der JSON-Text der Nachricht.
// Solange der Verlauf noch laedt, wird sie zurueckgehalten, sonst sofort angezeigt.
function beiStreamNachricht(ereignis) {
    const nachricht = JSON.parse(ereignis.data);
    if (haltStreamZurueck) {
        zurueckgehalteneNachrichten.push(nachricht);
        return;
    }
    zeigeNachrichtWennNeu(nachricht);
}

// Der Stream ist abgebrochen (Spezifikation S5 und S7). Bei einem Netzabbruch versucht es die
// EventSource selbst nochmals. Antwortet der gateway aber mit einem Fehler wie 502, gibt sie
// ganz auf: readyState ist dann CLOSED. Nur in diesem Fall planen wir selbst einen neuen Versuch.
function beiStreamFehler(quelle, raumId) {
    zeigeVerbindung(ANZEIGE_GETRENNT, "getrennt");
    if (quelle.readyState === EventSource.CLOSED) {
        planeNeuverbindung(raumId);
    }
}

// Plant in 2 s einen neuen Stream fuer den Raum. Ist schon ein Versuch geplant, passiert nichts:
// Zwei Timer wuerden zwei Streams oeffnen, und jede Nachricht kaeme doppelt herein.
function planeNeuverbindung(raumId) {
    if (neuverbindungsTimer !== null) {
        return;
    }
    neuverbindungsTimer = setTimeout(function () {
        neuverbindungsTimer = null;
        verbindeStream(raumId);
    }, WARTEZEIT_NEUVERBINDUNG_MS);
}

// Schliesst den aktuellen Stream und stoppt einen geplanten Verbindungsversuch (Spezifikation S4).
// Bliebe der alte Stream offen, kaemen seine Nachrichten weiter an und landeten im neuen Raum.
function schliesseStream() {
    if (aktuelleQuelle !== null) {
        aktuelleQuelle.close();
        aktuelleQuelle = null;
    }
    if (neuverbindungsTimer !== null) {
        // clearTimeout bricht einen geplanten Aufruf ab, bevor er passiert.
        clearTimeout(neuverbindungsTimer);
        neuverbindungsTimer = null;
    }
    haltStreamZurueck = false;
    zurueckgehalteneNachrichten = [];
}

// Setzt Text und Farbe der Verbindungsanzeige oben rechts.
function zeigeVerbindung(text, klasse) {
    verbindungsAnzeige.textContent = text;
    verbindungsAnzeige.className = "verbindung " + klasse;
}

// Laedt nach dem (Neu-)Verbinden den Verlauf und fuegt ihn mit den zurueckgehaltenen
// Stream-Nachrichten zusammen (Spezifikation S2 und S5). Jede Nachricht erscheint genau einmal.
async function ladeVerlaufNachVerbindung(quelle, raumId) {
    const verlaufNeuesteZuerst = await holeVerlauf(raumId);
    // Waehrend wir gewartet haben, kann der Raum gewechselt oder der Stream ersetzt worden sein.
    // Dann gehoert dieser Verlauf nicht mehr auf den Bildschirm.
    if (quelle !== aktuelleQuelle) {
        return;
    }
    let verlaufListe = verlaufNeuesteZuerst;
    if (verlaufListe === null) {
        zeigeHinweisImVerlauf("Verlauf konnte nicht geladen werden.");
        verlaufListe = [];
    }
    // Ab hier kommen Stream-Nachrichten wieder direkt in den Verlauf.
    const zurueckgehalten = zurueckgehalteneNachrichten;
    zurueckgehalteneNachrichten = [];
    haltStreamZurueck = false;

    const neueNachrichten = fuegeVerlaufUndStreamZusammen(verlaufListe, zurueckgehalten, bekannteNachrichtenIds);
    for (const nachricht of neueNachrichten) {
        haengeNachrichtAn(nachricht);
    }
    if (bekannteNachrichtenIds.size === 0 && verlaufNeuesteZuerst !== null) {
        zeigeHinweisImVerlauf("Noch keine Nachrichten");
    }
}

// Holt den Verlauf eines Raums mit GET /api/messages. Gibt die Liste zurueck (neueste zuerst)
// oder null, wenn es nicht geklappt hat.
// "async" heisst: Die Funktion wartet mit "await" auf den Server, ohne die Seite zu blockieren.
async function holeVerlauf(raumId) {
    const adresse = "/api/messages?roomId=" + encodeURIComponent(raumId) + "&limit=" + VERLAUF_LIMIT;
    let antwort;
    try {
        antwort = await fetch(adresse);
    } catch (fehler) {
        // fetch scheitert ganz, wenn der gateway gar nicht erreichbar ist.
        return null;
    }
    if (antwort.status !== 200) {
        return null;
    }
    const verlaufNeuesteZuerst = await antwort.json();
    return verlaufNeuesteZuerst;
}

// Zeigt eine einzelne Nachricht an, aber nur, wenn sie noch nicht im Verlauf steht.
// Gebraucht nach dem eigenen Senden und ab Schritt 4 fuer jede Nachricht aus dem Stream.
function zeigeNachrichtWennNeu(nachricht) {
    const istNeu = pruefeUndMerke(bekannteNachrichtenIds, nachricht);
    if (istNeu) {
        haengeNachrichtAn(nachricht);
    }
}

// Haengt eine Nachricht unten an den Verlauf und scrollt nach unten, damit sie sichtbar ist.
function haengeNachrichtAn(nachricht) {
    entferneHinweisImVerlauf();
    const element = baueNachrichtElement(document, nachricht, eigenerName);
    verlauf.appendChild(element);
    // scrollHeight ist die ganze Hoehe des Inhalts. Wer so weit scrollt, steht ganz unten.
    verlauf.scrollTop = verlauf.scrollHeight;
}

// Zeigt einen grauen Hinweis im Verlauf, zum Beispiel «Noch keine Nachrichten».
// Der Text kommt ueber textContent, wie jeder andere Text auf der Seite.
function zeigeHinweisImVerlauf(text) {
    entferneHinweisImVerlauf();
    const hinweis = document.createElement("p");
    hinweis.className = "hinweis";
    hinweis.textContent = text;
    verlauf.appendChild(hinweis);
}

// Entfernt einen allfaelligen Hinweis, sobald eine echte Nachricht dazukommt.
function entferneHinweisImVerlauf() {
    const hinweis = verlauf.querySelector(".hinweis");
    if (hinweis !== null) {
        hinweis.remove();
    }
}

// Sendet den Text aus dem Eingabefeld mit POST /api/messages (Spezifikation S3, S6 und S7).
// Das Feld wird NUR bei 202 geleert. Bei jedem Fehler bleibt der Text stehen, damit man ihn
// nochmals senden kann.
async function sendeNachricht(ereignis) {
    // Ein <form> wuerde die Seite sonst neu laden. preventDefault verhindert das.
    ereignis.preventDefault();
    const text = nachrichtenFeld.value;
    if (istLeererText(text)) {
        return;
    }
    const neueNachricht = { roomId: aktuelleRaumId, sender: eigenerName, text: text };
    const anfrage = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(neueNachricht)
    };

    let antwort;
    try {
        antwort = await fetch("/api/messages", anfrage);
    } catch (fehler) {
        // fetch scheitert ganz, wenn keine Verbindung zum gateway besteht.
        zeigeFehler(MELDUNG_NICHT_ERREICHBAR);
        return;
    }
    if (antwort.status === 202) {
        await nimmGesendeteNachrichtAn(antwort);
        return;
    }
    if (antwort.status === 400) {
        zeigeFehler(MELDUNG_ABGELEHNT);
        return;
    }
    // Alles andere, zum Beispiel 502, wenn der chat-service gestoppt ist (Spezifikation S7).
    zeigeFehler(MELDUNG_NICHT_ERREICHBAR);
}

// Wird nach 202 aufgerufen: Die Antwort enthaelt die Nachricht schon mit id und sentAt.
// Sie erscheint sofort im eigenen Fenster. Kommt sie spaeter nochmals ueber den Stream, erkennt
// pruefeUndMerke ihre id und zeigt sie kein zweites Mal.
async function nimmGesendeteNachrichtAn(antwort) {
    const gesendeteNachricht = await antwort.json();
    // Wurde waehrend des Sendens der Raum gewechselt, gehoert die Nachricht nicht in diesen Verlauf.
    if (gesendeteNachricht.roomId === aktuelleRaumId) {
        zeigeNachrichtWennNeu(gesendeteNachricht);
    }
    nachrichtenFeld.value = "";
    aktualisiereSendenKnopf();
    versteckeFehler();
}

// Zeigt eine Fehlermeldung in der roten Zeile ueber dem Eingabefeld.
function zeigeFehler(meldung) {
    fehlerZeile.textContent = meldung;
    fehlerZeile.hidden = false;
}

// Blendet die Fehlerzeile wieder aus, sobald das Senden geklappt hat.
function versteckeFehler() {
    fehlerZeile.hidden = true;
    fehlerZeile.textContent = "";
}

// Startet die Seite: Raumlisten fuellen und alle Ereignisse mit ihren Funktionen verbinden.
function starteSeite() {
    fuelleRaumAuswahl(startRaumAuswahl);
    fuelleRaumAuswahl(chatRaumAuswahl);

    // "input" meldet jede Aenderung im Feld, auch Einfuegen mit der Maus.
    namensFeld.addEventListener("input", aktualisiereBeitretenKnopf);
    nachrichtenFeld.addEventListener("input", aktualisiereSendenKnopf);

    // "submit" kommt beim Klick auf den Knopf und bei Enter im Feld.
    startBildschirm.addEventListener("submit", beitreten);
    sendeFormular.addEventListener("submit", sendeNachricht);

    // "change" kommt, sobald ein anderer Raum ausgewaehlt ist.
    chatRaumAuswahl.addEventListener("change", wechsleRaum);

    aktualisiereBeitretenKnopf();
}

starteSeite();
