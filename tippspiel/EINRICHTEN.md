# Tippspiel einrichten

Das Tippspiel braucht eine kleine Datenbank im Internet, damit alle dieselbe Tabelle sehen.
Dafür ist Supabase vorgesehen (kostenloser Tarif reicht).

1. Auf https://supabase.com mit „Continue with GitHub“ anmelden.
2. Neues Projekt anlegen: Name `darts-wm`, Region Frankfurt, kostenloser Tarif. Das Datenbank-Passwort erzeugen lassen und selbst aufbewahren.
3. Links „SQL Editor“ öffnen, den ganzen Inhalt von `datenbank.sql` einfügen und auf „Run“ klicken.
4. In den Projekteinstellungen unter „API Keys“ die Projekt-Adresse und den öffentlichen Schlüssel („publishable“ oder „anon“) kopieren.
   Niemals den geheimen Schlüssel („secret“ oder „service_role“) verwenden.
5. In `index.html` die Zeile `const TIPP={url:'',key:''};` mit beiden Werten ausfüllen und die Datei hochladen.
   Erst dann erscheint der Reiter „Tippspiel“.

## Verwalten

- Benutzer entfernen (z. B. wegen eines unpassenden Namens), im SQL Editor: `delete from tipp.benutzer where name = 'NAME';`
- Nach der WM alles löschen: das Supabase-Projekt löschen.

## Benachrichtigungen

Eingerichtet mit `benachrichtigung.sql` (nach `datenbank.sql` ausführen) und der Edge Function `push` (Inhalt: `push.js`).
Die Reihenfolge steht am Ende von `benachrichtigung.sql`. „Verify JWT“ bleibt bei der Funktion eingeschaltet.

Ganz abschalten: im SQL Editor `select cron.unschedule('tippspiel-melden');` ausführen.
