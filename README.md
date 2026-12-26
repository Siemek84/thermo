# Thermo

Web-App zum Drucken auf dem Nelko PM270 ohne Hersteller-App. Läuft komplett im Browser, sendet nichts an einen Server und braucht kein Konto.

- **iPhone:** Seite in der App [Bluefy](https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055) öffnen (Safari kann kein Web Bluetooth).
- **PC und Android:** Chrome oder Edge.

`js/printer.js` spricht mit dem Drucker (Bluetooth LE, TSPL), `js/render.js` macht aus dem Entwurf das Druckbild, `js/app.js` ist die Oberfläche. Kein Build-Schritt; lokal starten mit `python3 -m http.server`.

Das Druckprotokoll stammt aus den Notizen von [agiledivider/LabelPrinter-esp](https://github.com/agiledivider/LabelPrinter-esp/blob/main/NelkoProtocol.md) und [regularpooria/pm270-designer](https://github.com/regularpooria/pm270-designer). QR-Codes: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT).

Die Bildersammlung in `js/stickers.js` stammt von [OpenMoji](https://openmoji.org) und steht unter [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
