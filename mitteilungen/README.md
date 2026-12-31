# Mitteilungen für „Drei Übungen“

Ein kleiner Dienst für Cloudflare Workers. Die App meldet hier an, wann sie erinnern möchte. Der Dienst schickt die Mitteilung zur richtigen Zeit an das iPhone, auch wenn die App geschlossen ist.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/albo62/dreiuebungen/tree/main/mitteilungen)

**Gespeichert werden:** die Zustelladresse des Geräts, die Zeitpunkte und die Texte der Erinnerungen, zum Beispiel „Kniebeugen, Planks“. Keine Namen, Körperdaten oder Ergebnisse.
**Gelöscht wird:** beim Ausschalten in der App, wenn das Gerät nicht mehr erreichbar ist, oder nach der letzten geplanten Erinnerung.

Die Schlüssel für den Versand (VAPID) erzeugt der Dienst beim ersten Aufruf selbst. Es sind keine Passwörter einzutragen.
