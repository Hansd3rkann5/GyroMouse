# GyroMouse

iPhone als Trackpad, Air-Mouse und Tastatur für den Mac.

- `mac/` – native Menüleisten-App (SwiftUI, Liquid Glass, macOS 26+)
- `web/` – Web-App und Relay (Cloudflare Worker + Durable Object): <https://gyromouse.deltacapacity.workers.dev>

## Einrichten

1. `GyroMouse.app` starten (liegt in `/Applications`).
2. Unter Systemeinstellungen → Datenschutz & Sicherheit → **Bedienungshilfen** GyroMouse aktivieren.
3. Maus-Symbol in der Menüleiste anklicken, QR-Code mit der iPhone-Kamera scannen.
4. Optional in Safari: Teilen → „Zum Home-Bildschirm“.

## Gesten (Trackpad)

| Geste | Wirkung |
|---|---|
| 1 Finger ziehen / tippen | Zeiger bewegen / Klick |
| Doppeltippen | Doppelklick |
| Tippen und direkt ziehen, oder halten und ziehen | Drag & Drop |
| 2 Finger tippen / ziehen / spreizen | Rechtsklick / Scrollen / Zoom |
| 3 Finger tippen | Mittelklick |
| 3 Finger hoch / runter / seitlich | Mission Control / App-Fenster / Space wechseln |

Air Mouse: Fläche halten und das iPhone bewegen, kurz tippen klickt.

## Sicherheit

Der QR-Code enthält einen 256-Bit-Schlüssel (im URL-Fragment, er erreicht den Server nie).
Alle Eingaben sind Ende-zu-Ende mit AES-GCM verschlüsselt, mit frischen Sitzungsschlüsseln je Verbindung
(kein Replay). Wer den Link hat, kann den Mac steuern: Bei Verdacht im Menü „Neuer Code…“.

## Entwickeln

```bash
cd web && npm install && npm run deploy
cd mac && ./build.sh --install
```

Die Server-Adresse steht in `mac/server.txt`. Die App ist ad-hoc signiert: nach einem Neubau muss die
Bedienungshilfen-Freigabe neu erteilt werden (Eintrag entfernen und wieder hinzufügen).

Testmodus ohne echte Eingaben: `GYROMOUSE_DRYRUN=1 GYROMOUSE_HOME=/tmp/gm mac/build/GyroMouse.app/Contents/MacOS/GyroMouse`
