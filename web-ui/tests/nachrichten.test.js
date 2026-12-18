// Pflicht-Tests der Oberflaeche (Spezifikation Oberflaeche, Abschnitt 5.1).
//
// Laufen mit dem Test-Werkzeug, das in Node eingebaut ist ("node --test"), ohne npm und ohne
// Bibliothek. Node laeuft dabei nur im Container:
//   docker compose run --rm web-ui-test
//
// Getestet wird die Logik aus nachrichten.js. Sie kommt ohne Browser aus. Wo sie ein
// "document" braucht, bekommt sie hier ein kleines Ersatz-Objekt.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
    baueNachrichtElement,
    istLeererText,
    pruefeUndMerke,
    fuegeVerlaufUndStreamZusammen
} from "../nachrichten.js";

// Baut ein Ersatz fuer das "document" des Browsers. Es kann nur createElement und merkt sich
// jedes Element, das damit gebaut wurde. So kann der Test danach alle Elemente durchgehen.
function erstelleErsatzDokument() {
    const dokument = {
        erstellteElemente: [],
        createElement: function (tagName) {
            const element = erstelleErsatzElement(tagName);
            dokument.erstellteElemente.push(element);
            return element;
        }
    };
    return dokument;
}

// Baut ein Ersatz-Element: ein gewoehnliches Objekt, in dem einfach stehen bleibt, was der
// Code hineinschreibt. Eine Eigenschaft innerHTML hat es absichtlich NICHT. Taucht sie nach dem
// Test trotzdem auf, hat der Code innerHTML gesetzt.
function erstelleErsatzElement(tagName) {
    const element = {
        tagName: tagName,
        className: "",
        textContent: "",
        kinder: [],
        appendChild: function (kind) {
            element.kinder.push(kind);
        }
    };
    return element;
}

// Sammelt den textContent aller gebauten Elemente in einer Liste, damit der Test pruefen kann,
// ob ein bestimmter Text irgendwo unveraendert drinsteht.
function sammleTexte(dokument) {
    const texte = [];
    for (const element of dokument.erstellteElemente) {
        texte.push(element.textContent);
    }
    return texte;
}

// Macht aus einer Liste von Nachrichten die Liste ihrer ids. Damit laesst sich das Ergebnis
// mit einer einfachen Zahlenliste vergleichen.
function nurIds(nachrichten) {
    const ids = [];
    for (const nachricht of nachrichten) {
        ids.push(nachricht.id);
    }
    return ids;
}

// S6: Fremder Text darf nie als HTML in die Seite. Waere er HTML, wuerde der Browser das <img>
// bauen und onerror ausfuehren, also fremden Code im eigenen Fenster laufen lassen.
test("S6: fremder Text landet unveraendert in textContent, nie in innerHTML", function () {
    const dokument = erstelleErsatzDokument();
    const gefaehrlicherText = "<img src=x onerror=alert(1)>";
    const nachricht = {
        id: "a1",
        sender: "mallory",
        text: gefaehrlicherText,
        sentAt: "2026-12-18T08:00:00Z"
    };

    baueNachrichtElement(dokument, nachricht, "anna");

    const texte = sammleTexte(dokument);
    assert.ok(texte.includes(gefaehrlicherText), "Der Text muss unveraendert in textContent stehen");
    for (const element of dokument.erstellteElemente) {
        assert.equal(element.innerHTML, undefined, "innerHTML darf bei keinem Element gesetzt sein");
    }
});

// S6: Eine leere Nachricht oder eine aus lauter Leerzeichen laesst sich nicht senden.
test("S6: leerer Text und reine Leerzeichen gelten als leer", function () {
    assert.equal(istLeererText(""), true);
    assert.equal(istLeererText("   "), true);
    assert.equal(istLeererText("a"), false);
});

// S5: Dieselbe Nachricht kann dreimal hereinkommen: als Antwort auf das eigene Senden, ueber
// den Stream und ueber den neu geladenen Verlauf. Angezeigt werden darf sie nur beim ersten Mal.
test("S5: dieselbe Nachricht wird nur beim ersten Mal durchgelassen", function () {
    const bekannteIds = new Set();
    const nachricht = { id: "a1", sender: "anna", text: "hallo", sentAt: "2026-12-18T08:00:00Z" };

    const ersterVersuch = pruefeUndMerke(bekannteIds, nachricht);
    const zweiterVersuch = pruefeUndMerke(bekannteIds, nachricht);
    const dritterVersuch = pruefeUndMerke(bekannteIds, nachricht);

    assert.equal(ersterVersuch, true);
    assert.equal(zweiterVersuch, false);
    assert.equal(dritterVersuch, false);
});

// S5: Nach einer Neuverbindung kommen Verlauf (neueste zuerst) und zurueckgehaltene
// Stream-Nachrichten zusammen. Jede id darf danach genau einmal vorkommen, aelteste zuerst.
test("S5: Verlauf und zurueckgehaltene Stream-Nachrichten ergeben jede id genau einmal", function () {
    const verlaufNeuesteZuerst = [{ id: 3 }, { id: 2 }, { id: 1 }];
    const zurueckgehalteneStreamNachrichten = [{ id: 3 }, { id: 4 }];
    const bekannteIds = new Set([1]);

    const neueNachrichten = fuegeVerlaufUndStreamZusammen(
        verlaufNeuesteZuerst,
        zurueckgehalteneStreamNachrichten,
        bekannteIds
    );

    assert.deepEqual(nurIds(neueNachrichten), [2, 3, 4]);
});

// S3: Eigene und fremde Nachrichten muessen auf einen Blick unterscheidbar sein. Die Klasse
// "eigen" oder "fremd" entscheidet in style.css ueber Seite und Farbe.
test("S3: eigene Nachricht bekommt die Klasse eigen, fremde die Klasse fremd", function () {
    const dokument = erstelleErsatzDokument();
    const eigeneNachricht = { id: "e1", sender: "anna", text: "von mir", sentAt: "2026-12-18T08:00:00Z" };
    const fremdeNachricht = { id: "f1", sender: "ben", text: "von ben", sentAt: "2026-12-18T08:01:00Z" };

    const eigenesElement = baueNachrichtElement(dokument, eigeneNachricht, "anna");
    const fremdesElement = baueNachrichtElement(dokument, fremdeNachricht, "anna");

    assert.equal(eigenesElement.className, "nachricht eigen");
    assert.equal(fremdesElement.className, "nachricht fremd");
});
