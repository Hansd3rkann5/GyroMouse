# GyroMouse

Smartphone als Trackpad, Air-Mouse und Tastatur für den Mac.

- `mac/` – native Menüleisten-App (SwiftUI, Liquid Glass)
- `web/` – Web-App und Relay (Cloudflare Worker + Durable Object)

Jeder betreibt sein eigenes Relay. Es gibt keinen gemeinsamen Server.

Du brauchst: einen Mac mit macOS 26 oder neuer und Xcode, ein Smartphone (iPhone; Android sollte gehen, ist aber nicht getestet) und ein kostenloses Cloudflare-Konto.

## Einrichten

### 1. Server deployen

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Hansd3rkann5/GyroMouse/tree/main/web)

Der Button kopiert `web/` in dein GitHub- oder GitLab-Konto und deployt es. Oder im Terminal (Node 22.18+):

```bash
git clone https://github.com/Hansd3rkann5/GyroMouse.git
cd GyroMouse/web
npm install
npx cf auth login
npm run deploy
```

Am Ende steht die Adresse deines Servers, z. B. `https://gyromouse.dein-name.workers.dev`.

### 2. Mac-App bauen

```bash
git clone https://github.com/Hansd3rkann5/GyroMouse.git   # falls noch nicht geschehen
cd GyroMouse/mac
./build.sh --install
```

### 3. Koppeln

1. Unter Systemeinstellungen → Datenschutz & Sicherheit → **Bedienungshilfen** GyroMouse aktivieren.
2. Maus-Symbol in der Menüleiste anklicken und die Server-Adresse eintragen.
3. QR-Code mit der Handy-Kamera scannen.
4. Optional als App ablegen: in Safari „Teilen“ → „Zum Home-Bildschirm“, in Chrome ⋮ → „Zum Startbildschirm hinzufügen“.

## Gesten (Trackpad)

| Geste | Wirkung |
|---|---|
| 1 Finger ziehen / tippen | Zeiger bewegen / Klick |
| Doppeltippen | Doppelklick |
| Tippen und direkt ziehen, oder halten und ziehen | Drag & Drop |
| 2 Finger tippen / ziehen / spreizen | Rechtsklick / Scrollen / Zoom |
| 3 Finger tippen | Mittelklick |
| 3 Finger hoch / runter / seitlich | Mission Control / App-Fenster / Space wechseln |

Air Mouse: Fläche halten und das Handy bewegen, kurz tippen klickt.

Unter der Fläche: Wischstreifen für Spaces und Mission Control sowie die Leiste der offenen Apps.

## Sicherheit

Der QR-Code enthält einen 256-Bit-Schlüssel (im URL-Fragment, er erreicht den Server nie).
Alle Eingaben sind Ende-zu-Ende mit AES-GCM verschlüsselt, mit frischen Sitzungsschlüsseln je Verbindung
(kein Replay). Wer den Link hat, kann den Mac steuern: Bei Verdacht im Menü „Neuer Code…“.

## Entwickeln

```bash
cd web && npm install && npm run dev      # lokal
cd web && npm run deploy                  # veröffentlichen
cd mac && ./build.sh --install            # App bauen und installieren
```

Optional kann in `mac/server.txt` eine Server-Adresse stehen, die fest in die App gebaut wird.

Ohne Apple-Development-Zertifikat wird die App ad-hoc signiert. Dann muss die Bedienungshilfen-Freigabe
nach jedem Neubau neu erteilt werden:

```bash
tccutil reset Accessibility de.simonbader.gyromouse
```

Testmodus ohne echte Eingaben: `GYROMOUSE_DRYRUN=1 GYROMOUSE_HOME=/tmp/gm mac/build/GyroMouse.app/Contents/MacOS/GyroMouse`

## Lizenz

[MIT](LICENSE)
