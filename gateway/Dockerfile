# Der gateway: ein nginx, der die Dateien der Oberflaeche ausliefert und alles unter /api/
# an den chat-service weiterleitet (docs/spec-chat-oberflaeche.md, Abschnitte 1 und 2.2).
#
# Nur EINE Stufe: Die Oberflaeche ist reines HTML, CSS und JavaScript ohne npm und ohne
# Build. Es gibt also nichts zu bauen, nur zwei Dinge zu kopieren.
#
# Der Bau-Kontext ist das Wurzelverzeichnis des Projekts, nicht dieser Ordner. Nur so kommt
# COPY sowohl an gateway/ als auch an web-ui/ heran. Festgelegt ist das in docker-compose.yml.

# Feste Version wie bei postgres und rabbitmq: Ohne Versionsangabe koennte beim naechsten
# Bauen ploetzlich eine neue Hauptversion kommen, die sich anders verhaelt.
FROM nginx:1.30-alpine

# Unsere Einstellungen ersetzen die Standard-Datei des Abbilds.
COPY gateway/nginx.conf /etc/nginx/conf.d/default.conf

# Die Dateien der Oberflaeche in den Ordner, aus dem nginx ausliefert.
COPY web-ui/ /usr/share/nginx/html/

# Nur eine Notiz im Abbild. Veroeffentlicht wird der Port erst durch "ports" in
# docker-compose.yml, und zwar als 8080 auf dem Rechner.
EXPOSE 80
