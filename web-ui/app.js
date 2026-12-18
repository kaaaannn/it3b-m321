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

// Der Zustand dieses Fensters.
// eigenerName: der eingetippte Name, entscheidet ueber «eigen» oder «fremd».
// aktuelleRaumId: der Raum, der gerade angezeigt wird.
// bekannteNachrichtenIds: die ids aller Nachrichten, die schon im Verlauf stehen. Damit
// erscheint jede Nachricht genau einmal (Spezifikation S3 und S5).
let eigenerName = "";
let aktuelleRaumId = RAEUME[0].id;
const bekannteNachrichtenIds = new Set();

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

// Zeigt einen Raum von vorne an: leert den Verlauf und die bekannten ids und laedt dann den
// Verlauf des Raums. In Schritt 4 kommt hier der Live-Stream dazu.
function oeffneRaum(raumId) {
    leereVerlauf();
    ladeVerlauf(raumId);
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

// Laedt den Verlauf eines Raums mit GET /api/messages und zeigt ihn an (Spezifikation S2).
// "async" heisst: Die Funktion wartet mit "await" auf den Server, ohne die Seite zu blockieren.
async function ladeVerlauf(raumId) {
    const adresse = "/api/messages?roomId=" + encodeURIComponent(raumId) + "&limit=" + VERLAUF_LIMIT;
    let antwort;
    try {
        antwort = await fetch(adresse);
    } catch (fehler) {
        // fetch scheitert ganz, wenn der gateway gar nicht erreichbar ist.
        zeigeHinweisImVerlauf("Verlauf konnte nicht geladen werden.");
        return;
    }
    // Waehrend wir gewartet haben, kann der Raum gewechselt worden sein. Dann gehoert diese
    // Antwort zum alten Raum und darf nicht angezeigt werden.
    if (raumId !== aktuelleRaumId) {
        return;
    }
    if (antwort.status !== 200) {
        zeigeHinweisImVerlauf("Verlauf konnte nicht geladen werden.");
        return;
    }
    const verlaufNeuesteZuerst = await antwort.json();
    zeigeVerlauf(verlaufNeuesteZuerst);
}

// Zeigt den geladenen Verlauf an, aelteste Nachricht oben. Der Server liefert neueste zuerst.
// fuegeVerlaufUndStreamZusammen dreht die Liste um und laesst nur unbekannte Nachrichten durch.
// Zurueckgehaltene Stream-Nachrichten gibt es hier noch keine, darum die leere Liste.
function zeigeVerlauf(verlaufNeuesteZuerst) {
    const neueNachrichten = fuegeVerlaufUndStreamZusammen(verlaufNeuesteZuerst, [], bekannteNachrichtenIds);
    if (bekannteNachrichtenIds.size === 0) {
        zeigeHinweisImVerlauf("Noch keine Nachrichten");
        return;
    }
    for (const nachricht of neueNachrichten) {
        haengeNachrichtAn(nachricht);
    }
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
