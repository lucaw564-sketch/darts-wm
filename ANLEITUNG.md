# Darts-WM 2027 als eigene App online stellen

Danach hat die App eine eigene Adresse wie `https://deinname.github.io/darts-wm/`. Jeder kann sie öffnen und auf den Startbildschirm legen, ganz ohne Claude. Die Ergebnisse aktualisieren sich alle 15 Minuten von selbst. Kosten: keine. Zeitaufwand: etwa 15 Minuten.

## 1. GitHub-Konto anlegen

Auf https://github.com/signup ein kostenloses Konto erstellen. Der Benutzername steht später in der Adresse der App.

## 2. Projekt (Repository) anlegen

1. Oben rechts auf **+** und dann **New repository** klicken.
2. Bei **Repository name** `darts-wm` eintragen.
3. **Public** auswählen. Bei kostenlosen Konten ist das für eigene Websites nötig.
4. Auf **Create repository** klicken.

## 3. Dateien hochladen

1. Im neuen Projekt auf **uploading an existing file** klicken.
2. Im Finder den Ordner `darts-wm-app` öffnen und alles **außer** dem Ordner `.github` markieren:
   `index.html`, `manifest.webmanifest`, `sw.js`, `ANLEITUNG.md` sowie die Ordner `icons`, `data` und `scripts`.
3. Alles zusammen in das Browserfenster ziehen und unten auf **Commit changes** klicken.

## 4. Automatik einrichten

Der Ordner `.github` ist im Finder normalerweise unsichtbar. Deshalb legst du diese Datei direkt auf GitHub an:

1. Im Projekt auf **Add file** und dann **Create new file** klicken.
2. Als Dateinamen genau `.github/workflows/update.yml` eintippen. Die Schrägstriche legen die Ordner automatisch an.
3. Den Inhalt der Datei `update.yml` aus dem Ordner `darts-wm-app/.github/workflows/` hineinkopieren.
   Tipp: Im Finder zeigt die Tastenkombination **Cmd + Umschalt + Punkt** unsichtbare Ordner an. Die Datei lässt sich dann mit TextEdit öffnen.
4. Auf **Commit changes** klicken.

## 5. Website einschalten

1. Im Projekt auf **Settings** und dann links auf **Pages** klicken.
2. Bei **Source** die Option **GitHub Actions** wählen.
3. Oben auf den Reiter **Actions** klicken, links **Ergebnisse aktualisieren und Website bereitstellen** wählen, dann **Run workflow** und noch einmal **Run workflow**.
4. Nach etwa einer Minute erscheint ein grüner Haken. Die Adresse der App steht dann unter **Settings → Pages**, z. B. `https://deinname.github.io/darts-wm/`.

Ab jetzt läuft alles automatisch: Alle 15 Minuten liest GitHub die neuen Ergebnisse von Wikipedia und aktualisiert die Website.

## 6. App weitergeben und installieren

Schick die Adresse per WhatsApp, Mail oder auf anderem Weg weiter.

- **iPhone/iPad:** Adresse in **Safari** öffnen, unten auf **Teilen** (Quadrat mit Pfeil) und dann **Zum Home-Bildschirm** tippen.
- **Android:** Adresse in **Chrome** öffnen und auf **Installieren** tippen (Hinweis in der App oder im Menü ⋮ → **App installieren**).
- **Computer:** In Chrome oder Edge rechts in der Adressleiste auf das Installieren-Symbol klicken.

Die App erscheint dann mit dem Dartscheiben-Icon auf dem Startbildschirm und öffnet sich ohne Browserleiste.

## Falls etwas nicht klappt

- **Rotes Kreuz im Reiter Actions:** Darauf klicken und die Fehlermeldung lesen. Steht dort etwas von „permission“, unter **Settings → Actions → General → Workflow permissions** die Option **Read and write permissions** wählen und speichern.
- **Ergebnisse kommen verspätet:** GitHub startet geplante Läufe manchmal 5 bis 20 Minuten später. Außerdem trägt Wikipedia die Ergebnisse meist erst wenige Minuten nach Spielende ein.
- **Nach der WM:** Unter **Actions** den Ablauf mit **…** und dann **Disable workflow** abschalten. GitHub stoppt ihn sonst ohnehin nach 60 Tagen ohne Änderungen.
