# Frag mal

Eine kleine private Chat-App mit Claude Opus 5.5, gebaut für zwei Personen.
Sie läuft im Browser und lässt sich auf dem Handy wie eine App auf den
Home-Bildschirm legen. Bezahlt wird über das API-Guthaben in der Anthropic
Console, nicht über ein Claude-Abo.

**Adresse:** https://finanzdienste.github.io/Amy/

## Was die App kann

- **Einführung:** Beim ersten Öffnen auf einem Gerät begrüßt die App und
  zeigt auf dem Handy, wie man sie auf den Home-Bildschirm legt. Das kommt
  absichtlich *vor* der Anmeldung: Auf dem iPhone hat die App auf dem
  Home-Bildschirm einen eigenen Speicher, getrennt von Safari. Nach der ersten
  Anmeldung eines Kontos folgen vier Seiten: was man mit Claude machen kann,
  wie die App funktioniert, was man wissen sollte (Fehler, kein Internet,
  Datenschutz), und „Über mich“ zum gleich Ausfüllen. Unter „Über mich &
  Einstellungen“ lässt sie sich wieder aufrufen.
- **Aufbau wie die Claude-App (seit 27.12.2026):** Am Handy unten die Leiste
  Chats, Projekte, Artefakte; am Rechner stehen dieselben Bereiche oben in der
  Seitenleiste. Runde Knöpfe oben, Bereichsseiten mit großer Überschrift über
  einem Blatt. Die Startseite zeigt nur eine Begrüßung nach Tageszeit mit dem
  Namen (aus der E-Mail, änderbar unter „Wie soll Claude dich nennen?“).
  Oben rechts: Suche (eine eigene Seite), im Winter die Schneeflocke (Schnee
  an/aus, `js/schnee.js`) und der Geist für einen **Inkognito-Chat**: Der wird
  nicht gespeichert, steht nicht in der Liste, und Claude hat kein Gedächtnis
  darin.
- **Sprechen (`js/sprache.js`):** Mit dem Mikrofon im Eingabefeld diktiert
  man; der runde Knopf rechts startet bei leerem Feld den **Sprachmodus**:
  zuhören, fragen, Antwort vorlesen, wieder zuhören. Beides nutzt, was der
  Browser kann (Web Speech API); ohne Erkennung zeigt die App die Knöpfe
  nicht.
- **Artefakte als eigener Bereich:** alles, was Claude in irgendeinem Chat
  als Artefakt angelegt hat, als Kacheln mit Vorschau (von jedem die neueste
  Version), mit Suche. Ein Tipp öffnet den Chat mit dem Artefakt; „Neues
  Artefakt“ unten beginnt einen Chat mit „Erstelle dafür ein Artefakt: …“.
- **Gespräche** wie im gewohnten Chat. Die Antwort erscheint, während sie
  entsteht, und lässt sich mit dem Stopp-Knopf anhalten.
- **Seitenleiste wie bei Claude:** Gespräche nach Heute, Gestern, Letzte
  7 Tage, Letzte 30 Tage und Monaten, eine Suche über Titel und Text und
  zum Umbenennen der Stift (oder ein Tipp auf den Titel oben). Auf dem Handy
  zieht man sie über ☰ heraus, am Rechner steht sie links.
- **Bearbeiten und neu erzeugen:** Eine Frage lässt sich bearbeiten, eine
  Antwort neu erzeugen. Beides gibt eine neue Version ab dieser Stelle; die
  alte bleibt und kommt mit ‹ › zurück (`js/verlauf.js`). Für die API ist
  jeder Weg ein normales Gespräch, vorne unverändert.
- **Websuche wie bei Claude:** Claude kann im Netz suchen (`web_search`)
  und Seiten lesen (`web_fetch`), wenn eine Frage aktuelle Angaben braucht.
  Während der Suche steht „sucht im Netz“ da, unter der Antwort die Quellen
  (Zitate, sonst gelesene Seiten, sonst die ersten Treffer). Unter ＋ lässt
  sie sich ausschalten; das gilt im Gespräch ab der nächsten Frage und für
  neue Gespräche. Eine Suche kostet 1 Cent extra; Haiku nutzt die einfachen
  Fassungen der Werkzeuge.
- **Gedanken zum Aufklappen:** Die Funktion holt eine Zusammenfassung von
  Claudes Denken (`display: "summarized"`) und schickt sie mit; die App zeigt
  sie wie Claude über der Antwort, zugeklappt.
- **Über mich:** Ein paar Sätze über sich, die Claude zu Beginn jedes neuen
  Gesprächs mitbekommt, etwa den Namen oder wie man Antworten am liebsten hat.
- **Fotos und PDFs:** Über ＋ im Eingabefeld (oder Einfügen und
  Hineinziehen) gehen bis zu 10 Anhänge mit einer Nachricht. Fotos werden vor
  dem Senden verkleinert (längste Seite 1568 Pixel, JPEG), PDFs gehen bis
  10 MB so, wie sie sind (`js/anhaenge.js`). Sie liegen als `image`- und
  `document`-Blöcke in der Nachricht und mit dem Gespräch auf dem Gerät.
- **Code ausführen** wie bei Claude: Claude hat das Werkzeug
  `code_execution_20260521` und rechnet in einer abgeschotteten Umgebung bei
  Anthropic (Python mit pandas, matplotlib usw., ohne Internet). Über ＋ gehen
  auch CSV-, Excel-, JSON- und Textdateien bis 20 MB: Die App lädt sie beim
  Anhängen über die Funktion bei der Files API hoch (`art: "datei-hochladen"`)
  und schickt nur einen `container_upload`-Verweis mit. Den Code zeigt die
  App unter „Code ausgeführt“ zum Aufklappen; Diagramme und Dateien, die der
  Code erzeugt, holt die Funktion ab und schickt sie mit „fertig“ (je bis
  8 MB, zusammen bis 20 MB). Die App speichert sie mit dem Gespräch und nutzt
  die Umgebung beim nächsten Mal wieder, solange sie gilt (etwa eine Stunde).
  Mit der Websuche kostet das nichts extra, sonst 0,05 $ pro Stunde nach
  1 550 freien Stunden im Monat. Schalter unter ＋, Vorgabe an.
- **Modellwahl im Eingabefeld**, wie bei Claude: eine Liste mit Haken (am
  Handy als Blatt von unten), darunter Aufwand zum Aufklappen und der
  Schalter Ultracode. Alles gilt im offenen Gespräch ab der nächsten Frage
  und für neue Gespräche.
- **Ultracode:** Claude bekommt das Werkzeug `helfer` und kann große Aufgaben
  auf bis zu 5 Helfer verteilen. Jeder Helfer ist eine eigene Anfrage an
  dasselbe Modell (mit Websuche, wenn sie an ist); die Funktion lässt sie
  gleichzeitig laufen und gibt Claude die Ergebnisse zum Zusammenfügen.
  Gründlicher, aber langsamer und ein Vielfaches teurer; Vorgabe aus.
- **Markdown:** Überschriften, Listen, Tabellen, Code und Links werden
  ordentlich dargestellt.
- **Verbrauch:** Unter „Über mich & Einstellungen“ steht, was die Antworten
  auf diesem Gerät im laufenden Monat ungefähr gekostet haben.

- **Gedächtnis:** Claude kann sich mit dem Werkzeug `erinnerung` Dinge über
  dich merken („Merk dir …“) und wieder vergessen. Die Erinnerungen liegen in
  Supabase (Tabelle `fragmal_gedaechtnis`, nur für die Funktion lesbar) und
  gehen zu Beginn jedes neuen Gesprächs mit. Unter „Über mich &
  Einstellungen“ stehen sie zum Ansehen und Löschen; dort lässt sich das
  Gedächtnis auch ausschalten.
- **Projekte:** Gespräche lassen sich in Projekte mit eigenen Anweisungen und
  Dateien (Text, Fotos, PDFs) ordnen (`js/projekte.js`). Anweisungen und
  Dateien bekommt jedes neue Gespräch im Projekt mit. Projekte liegen wie die
  Gespräche auf dem Gerät.
- **Artefakte:** Längere Texte, Briefe, Pläne, Code, kleine Webseiten oder
  SVG-Bilder legt Claude mit dem Werkzeug `artefakt` an. Sie erscheinen als
  Karte im Gespräch und öffnen sich in einer eigenen Ansicht (am Rechner
  rechts, am Handy groß) mit Versionen, Kopieren und Herunterladen
  (`js/artefakt.js`). Webseiten laufen in einem abgeschotteten Rahmen.
- **Code: Aufgaben für Claude** (27.12.2026, Tobi: „Bei Claude gibt's doch
  ultrcd, advisor und Agenten. Können wir das nicht genauso bei Amy
  einbauen?“ – „Einfach alles möglichst exakt so wie in der richtigen
  Claude app“). Der Bereich „Code“ unten zwischen Projekte und Artefakte:
  Man gibt Claude eine Aufgabe, und Claude arbeitet selbstständig daran, mit
  eigenem Computer (Befehle, Dateien, Pakete) und Internet, so lange es
  braucht. Das sind Sitzungen von Anthropic **Managed Agents** (Beta,
  `supabase/functions/amy-chat/agenten.ts`, Oberfläche in `js/aufgaben.js`).
  - Die Liste zeigt jede Aufgabe mit Statuspunkt (blau läuft, gelb wartet
    auf dich, grün fertig, rot Fehler oder Kostengrenze), über ⋮ „Alle“ oder
    „Archiviert“ und „Gruppieren nach“ Datum, Status oder keine.
  - Eine Aufgabe sieht aus wie ein Chat: deine Nachrichten, Claudes Text,
    jeder Werkzeugschritt zum Aufklappen (Befehl und Ausgabe). Nachfragen
    gehen in dieselbe Aufgabe; der runde Knopf hält Claude an, solange es
    arbeitet. Die App fragt alle 3 Sekunden nach, solange sie offen ist –
    keine Anfrage dauert lange, die 150 Sekunden von Supabase spielen keine
    Rolle. Die App darf zu sein; die Aufgabe läuft bei Anthropic weiter.
  - Fragt Claude um Erlaubnis (bei uns ist alles erlaubt, Anthropic kann
    trotzdem fragen), erscheint eine Karte mit „Erlauben“ und „Ablehnen“.
  - Dateien, die Claude unter `/mnt/session/outputs/` ablegt, stehen am Ende
    zum Herunterladen da (bis 20 MB).
  - Modell und Aufwand kommen aus dem Modellmenü; „Über mich“, Datum und
    Projekt gehen als Anweisung mit. Anhänge und Werkzeugwahl gibt es hier
    nicht.
  - Jede Aufgabe hat eine Kostengrenze von 5 $ (geplante Läufe ebenso).
  - **Ohne Netz** bleibt eine neue Aufgabe als „wartet auf Netz“ stehen (mit
    „Nicht senden“) und startet von selbst, sobald wieder Netz da ist – beim
    Ereignis `online`, beim Öffnen von „Code“ und beim nächsten Start. Die
    Liste vom letzten Mal bleibt auf dem Gerät.
  - **Jede Aufgabe startet genau einmal (Fassung 26, 31.12.2026).** Auf „Eine
    Aufgabe, die ohne Netz gestellt wurde, kann doppelt starten. … Soll ich
    das in Frag mal auch beheben?“ sagte Tobi: „Ja mach“. Hier stand bis dahin
    „nie doppelt“, und das stimmte nicht: Ging die App genau beim Abschicken
    zu oder kam nur die Antwort nicht an, schickte sie die Aufgabe beim
    nächsten Mal wieder, und es liefen zwei, jede bis 5 $. Jetzt bekommt jede
    Aufgabe beim ersten Versuch eine zufällige Kennung, und jeder weitere trägt
    dieselbe. Die Funktion merkt sie in `fragmal_starts` vor, bevor sie etwas
    anlegt (`aufgabeStarten()` in `agenten.ts`); ein zweiter Versuch bekommt
    die Aufgabe zurück, die schon läuft. Ist der erste mittendrin abgebrochen,
    zeigt die Liste bei Anthropic, ob es sie gibt (`metadata.kennung`). Lässt
    es sich gerade nicht klären, startet nichts, und die Antwort heißt
    `spaeter`: Die Aufgabe bleibt stehen, und die App fragt alle 15 Sekunden
    wieder (`AUFGABE_NOCHMAL`). Auch neu: Tippt man bei einer wartenden Aufgabe
    „Nicht senden“, während eine andere hinausgeht, startet sie wirklich nicht
    mehr. Im Protokoll steht bei einem zweiten Versuch `lief schon`, und
    `ohne Vermerk`, falls die Tabelle fehlt – dann startet sie wie früher ohne
    den Schutz. Geprüft in `tests/agenten.test.mjs` und `tests/app.test.mjs`
    („Genau einmal …“).
- **Geplante Aufgaben** (über ⋮ im Bereich Code): Claude erledigt etwas zu
  festen Zeiten von selbst – stündlich, täglich, werktags oder wöchentlich,
  Zeit in Deutschland (`Europe/Berlin`). Das sind „Deployments“ von Managed
  Agents; jeder Lauf erscheint als Aufgabe (mit Uhr) in der Liste. „Jetzt
  ausführen“, „Pausieren“/„Fortsetzen“ und „Löschen“ (archiviert das
  Deployment; schon gelaufene Aufgaben bleiben). Neue geplante Aufgaben
  brauchen Netz.

## Einrichten

Einmalig, in dieser Reihenfolge.

**1. API-Schlüssel in der Anthropic Console**
([platform.claude.com](https://platform.claude.com))

- Unter *Workspaces* einen eigenen Workspace anlegen, etwa „Frag mal“, und
  dort ein **Monatslimit** setzen. So kann die App nie mehr verbrauchen als
  das, und ihr Verbrauch steht getrennt da.
- In diesem Workspace einen API-Schlüssel erzeugen und kopieren. Er wird nur
  einmal angezeigt.

**2. Konten in Supabase anlegen**

Im Projekt „Finanzdienste's Project“ unter *Authentication → Users → Add
user → Create new user*. Für jede Person E-Mail und Passwort eintragen und
*Auto Confirm User* anhaken. Eine Registrierung gibt es in der App nicht.

**3. Secrets für die Funktion setzen**

Unter *Edge Functions → Secrets*:

| Name | Inhalt |
|---|---|
| `ANTHROPIC_API_KEY` | der Schlüssel aus Schritt 1 |
| `ERLAUBTE_NUTZER` | die *User UID* der beiden Konten aus Schritt 2, durch Komma getrennt |
| `ERLAUBTE_SCHLUESSEL` | nur für `api-kosten`, `produkt-bild` und `rezept-web`, wenn nötig: die Prüfsummen weiterer Anthropic-Schlüssel, die Kosten melden und Bilder holen dürfen (etwa der von Boxenstopp, wenn er ein anderer ist als `ANTHROPIC_API_KEY`), durch Komma getrennt – Boxenstopp zeigt seine unter Einstellungen → KI-Schlüssel (für `rezept-web` geht auch die eines Gemini-Schlüssels) |
| `TAVILY_API_KEY` | nur für `rezept-web`: der Schlüssel von tavily.com (Gratis-Plan, 1000 Credits im Monat; Tavily hat die private Nutzung erlaubt) – ohne ihn sucht `rezept-web` nicht, liest aber Seiten |

Nur wer in `ERLAUBTE_NUTZER` steht, bekommt Antworten. Eine gültige Anmeldung
allein reicht nicht, denn im selben Supabase-Projekt könnten auch andere
Konten liegen.

**4. GitHub Pages einschalten**

Im Repository unter *Settings → Pages → Build and deployment*: Source *Deploy
from a branch*, Branch `main`, Ordner `/ (root)`. Nach ein, zwei Minuten ist
die App unter der Adresse oben erreichbar.

**5. Auf dem Handy**

Die Adresse in Safari öffnen, anmelden, dann *Teilen → Zum Home-Bildschirm*.
Das ist mehr als Bequemlichkeit: Bei einer Seite, die nur im Browser offen
war, darf Safari die gespeicherten Gespräche nach einer Woche ohne Besuch
löschen. Bei einer App auf dem Home-Bildschirm tut es das nicht.

## Wie es funktioniert

```
Handy / Browser  ──►  Supabase-Funktion amy-chat  ──►  Anthropic API
  (GitHub Pages)        prüft die Anmeldung,             Claude Opus 5.5
  Gespräche liegen      hält den API-Schlüssel,
  nur hier              merkt sich nur die Kosten
```

Die App selbst ist eine statische Seite ohne Abhängigkeiten und ohne
Bauschritt. Sie meldet sich bei Supabase Auth an und schickt bei jeder Frage
das ganze Gespräch an die Funktion `amy-chat`. Die Funktion prüft, wem die
Anmeldung gehört, fragt Claude und reicht die Antwort Stück für Stück weiter.

Der API-Schlüssel steht nur als Secret in Supabase. In der App steht er nie,
denn alles auf GitHub Pages ist öffentlich lesbar. Der „publishable key“ in
`js/config.js` darf öffentlich sein: Er erlaubt nur die Anmeldung.

Einige Einzelheiten haben Gründe, die man dem Code nicht ansieht:

- **Gespräche wachsen nur hinten.** Claudes Antworten werden mit allen
  Blöcken gespeichert, wie die API sie liefert, auch mit den unsichtbaren
  Denkschritten, und gehen beim nächsten Mal unverändert mit. Der Systemtext
  wird beim Anlegen eines Gesprächs festgehalten (`kontext`) und danach nie
  geändert; deshalb gilt ein neues „Über mich“ erst ab dem nächsten neuen
  Gespräch. Würde sich davor etwas ändern, verlöre Claude seine früheren
  Denkschritte, und der Zwischenspeicher bei Anthropic griffe nicht mehr.
- **Zwischenspeicher (Prompt Caching).** Der schon bekannte Teil eines
  Gesprächs kostet beim nächsten Mal nur ein Zwanzigstel, solange zwischen
  zwei Fragen nicht mehr als ein paar Minuten liegen.
- **Ausweichmodell.** Lehnt Opus eine Anfrage aus Sicherheitsgründen ab,
  beantwortet ein anderes Claude-Modell sie im selben Aufruf
  (`fallbacks: "default"`), statt dass die Antwort leer bleibt.
- **Advisor als Schalter.** Im Modellmenü unter Ultracode: Opus 5.5 oder
  Sonnet 5.5 fragen bei schwierigen Stellen Fable 5.2 um Rat
  (`advisor_20260301`, `kontext.advisor`), live wie im Hintergrund (gegen die
  echte API geprüft). Vorgabe aus; mit anderen Modellen ausgegraut.
  Gespräche, in denen der Advisor schon geantwortet hat, behalten das
  Werkzeug, damit der verschlüsselte Rat gültig bleibt.
- **Modell und Aufwand wählbar.** Das Menü unter dem Eingabefeld sieht aus wie
  in der Claude-App: Opus 5.5 (Vorgabe), Fable 5.2, Sonnet 5.5 und Haiku 5.5
  mit Claudes Beschreibungen, darunter Aufwand, Ultracode („Bei älteren
  Modellen nicht verfügbar“) und „Weitere Modelle“ (Opus 5, Sonnet 5,
  Opus 4.8). Dasselbe steht unter „Über mich & Einstellungen“; Aufwand von „Niedrig“ bis „Maximal“ (Vorgabe „Mittel“). Die
  Wahl wird mit dem Gespräch festgehalten wie „Über mich“ und gilt ab dem
  nächsten neuen Gespräch. Die Funktion prüft beides gegen eine feste Liste.
- **Erst live, dann im Hintergrund** (seit 21.12.2026). Jede Antwort läuft
  zuerst live. Ist sie nach 2 Minuten (`UMSTIEG_MS`) nicht fertig, bricht die
  Funktion sie ab, bevor Supabase es tut, und gibt dieselbe Frage an
  Anthropics Stapel-Schnittstelle (Message Batches): ohne Zeitgrenze und zum
  halben Preis, aber ohne Live-Text. Fertige Werkzeugrunden gehen mit, der
  angefangene Text wird verworfen; der abgebrochene Live-Teil kostet trotzdem
  und fehlt in der Kostenanzeige. Im Strom kommt dann `{ t: "hintergrund",
  stapel, nachrichten }`; die App merkt sich die Nummer
  im Gespräch, zeigt „arbeitet im Hintergrund“ und fragt alle 10 Sekunden
  nach (`art: "hintergrund"`), auch nach einem Neustart und ohne Netz, bis
  die Antwort da ist. Benutzt Claude ein eigenes Werkzeug (Gedächtnis,
  Artefakt) oder pausiert, führt die Funktion es aus und die App schickt das
  Gespräch gleich wieder los. „Stopp“ bricht den Auftrag ab. Die Kosten
  zählen einmal (Spalte `stapel` in `fragmal_kosten`,
  `supabase/sql/kosten-stapel.sql`). Ultracode und das Ausweichmodell gibt es
  dabei nicht. Anlass: Amy, 18.12.2026 – Fable mit sehr hohem Aufwand brach
  dreimal nach 150 Sekunden ab.
- **API-Guthaben in Prozent.** Unten in der Gesprächsliste und in den
  Einstellungen steht, wie viel vom monatlichen API-Guthaben schon weg ist.
  Die Funktion schreibt nach jeder Antwort auf, was sie ungefähr gekostet hat
  (Tabelle `fragmal_kosten`: Zeit, Nutzer-ID, Modell, Betrag, kein Inhalt;
  gesperrt für alle außer der Funktion), und zählt das seit Beginn des
  Abrechnungsmonats zusammen, über alle Geräte. Boxenstopp meldet seine
  Kosten über die Funktion `api-kosten` in dieselbe Tabelle (`app`). Den
  Schlüssel bekommt die Funktion dabei nicht: Die App schickt nur seine
  Prüfsumme (SHA-256) im Kopf `x-schluessel-hash`, und melden darf, wessen
  Prüfsumme zum eigenen Schlüssel der Funktion passt oder in
  `ERLAUBTE_SCHLUESSEL` steht. Den Kopf mit dem Schlüssel selbst
  (`x-anthropic-key`, so meldeten ältere Fassungen) lässt die Funktion nicht
  mehr zu – der Browser schickt ihn dann gar nicht erst. Andere Apps zählen nicht mit; Anthropics Kostenbericht
  (Admin-API) gibt es für Einzelkonten nicht. Einstellbar über `API_GUTHABEN_USD` (Vorgabe 100)
  und `ABRECHNUNG_TAG` (Tag, an dem das Guthaben neu beginnt, Vorgabe 1).
- **Rezepte aus dem Netz für Boxenstopp** (Funktion `rezept-web`, ohne
  Claude): `{ art: "seite", seite }` holt eine Rezeptseite – erst robots.txt
  (verbietet sie die Seite für „*“ oder eigens für Boxenstopp, wird nichts
  geholt; geht sie gar nicht, lieber nicht) – und gibt das Rezept aus ihrem
  JSON-LD („Recipe“: Name, Zutaten, Schritte, Portionen, Minuten, Bild)
  und den sichtbaren Text zurück. `{ art: "suche", q, max, seiten }` sucht
  mit Tavily (`TAVILY_API_KEY`) und gibt Titel, Adresse und Text der Treffer
  zurück; die Suchanfrage kommt nicht ins Protokoll. Dieselben Grenzen und
  dieselbe Anmeldung wie `produkt-bild`, Kennung „Boxenstopp-Rezeptleser“.
- **Bilder für Boxenstopp** (Funktion `produkt-bild`, hat mit „Frag mal“
  nichts zu tun, nutzt nur dasselbe Projekt): Findet Claude in Boxenstopp zu
  einem Strichcode eine Shopseite, holt die Funktion deren Hauptbild – wie
  eine Linkvorschau im Messenger (`og:image`, `twitter:image`, das Bild im
  Produkt-JSON-LD, `link rel="image_src"`). Fragen darf, wer die Prüfsumme
  eines erlaubten Schlüssels schickt (wie bei `api-kosten`). Nur https,
  keine IP-Adressen und nichts Internes (auch nicht über Weiterleitungen
  oder einen Namen, der auf eine private Adresse zeigt), höchstens drei
  Weiterleitungen, die Seite bis 1,5 MB, das Bild bis 8 MB und nur als
  JPEG, PNG, WebP, GIF oder AVIF. Sie nennt sich ehrlich
  (`Boxenstopp-Linkvorschau`), versucht es nach einer Abweisung nicht
  anders, liest bei Rossmann nichts und speichert nichts; ins Protokoll
  kommt bei Fehlern nur die Website und der Status.
- **Mitteilungen für die Sachen-App von Boxenstopp** (Funktion `sachen-push`,
  hat mit „Frag mal“ nichts zu tun, nutzt nur dasselbe Projekt; Dezember
  2026, Tobi: „Ja, bau Push für ihre Sachen-App ein“ – für Marielle, deren
  Liste keine Push-Nachrichten hatte). Die Sachen-App
  (`Boxenstopp/sachen/push.js`) meldet ein Gerät über
  `sachen_push_melden` an (Abo beim Push-Dienst, für wen – der Name klein –,
  die Farbe der App) oder ab; die Tabellen und Funktionen stehen in
  `supabase/sql/sachen-push.sql`. Nachrichten schreibt nur der Betreiber, per
  SQL in `sachen_nachricht` (`an`, `titel`, `text`); ein Auslöser stößt die
  Funktion sofort an, dazu stündlich pg_cron (`sachen-push`, Minute 17).
  Jede Nachricht geht an jedes Gerät dieser Person, nie doppelt (erst
  `sachen_push_nehmen`, dann senden; schlägt es vorübergehend fehl,
  `sachen_push_zurueck`), und wartet 14 Tage auch auf ein Gerät, das sich
  erst später anmeldet. Ein Abo, das der Dienst nicht mehr kennt (404/410),
  wird gelöscht; nur die Dienste von Google, Apple, Mozilla und Microsoft.
  `POST { art: "probe", kennung }` schickt eine Probe an ein Gerät (höchstens
  fünf am Tag), `GET` gibt den öffentlichen VAPID-Schlüssel. Das
  Schlüsselpaar ist das von Freizeit (`freizeit_push_schluessel()`, nur für
  die Service-Rolle). Ins Protokoll kommen nur Zahlen.
- **Neuigkeiten.** Nach einer Neuerung zeigt die App einmal je Konto und Gerät
  ein kleines Fenster (`NEUIGKEIT` in `js/app.js`); wer gerade die Einführung
  gesehen hat, bekommt es nicht.
- **Eine neue Fassung kommt von selbst (Fassung 24, 29.12.2026).** Tobi: „Ja
  mach dass Frag mal sich selbst aktualisiert“. Vorher lud die App nur neu,
  wenn das Handy sie ganz neu startete – das iPhone hält sie aber tagelang im
  Speicher, und Fassung 23 wäre bei Amy erst angekommen, wenn sie die App
  weggewischt hätte. Jetzt wie in Mahlzeit und „Meine Apps“: Beim
  Zurückkommen und wenn das Netz wiederkommt fragt die App den Browser nach
  einem neuen `sw.js` (höchstens alle zehn Minuten). Übernimmt ein neuer
  Worker (`skipWaiting`, `clients.claim`), lädt die Seite einmal neu
  (`neuLadenWennFrei()` in `js/app.js`) – aber nur, wenn nichts verloren geht
  (`darfNeuLaden()`): keine entstehende Antwort, nichts getippt oder
  angehängt, kein Inkognito-Chat (der ist nirgends gespeichert), kein offenes
  Fenster oder Artefakt, kein Diktat, und nur aus einem Gespräch oder von der
  Startseite. Sonst wartet das Neuladen auf den nächsten Wechsel in den
  Hintergrund oder zurück. Danach ist dasselbe Gespräch an derselben Stelle
  wieder auf (`platzMerken()`, `platzHolen()`, `sessionStorage`, gilt eine
  Minute). Dafür zählt `VERSION` in `sw.js` mit jeder Fassung mit, und der
  Worker wird auch lokal angemeldet (vorher nur unter https – die Tests
  liefen ohne ihn). Geprüft in `tests/app.test.mjs` („Neue Fassung kommt von
  selbst …“, mit einem echten Worker und einer vom Testserver ausgetauschten
  Fassung) und `tests/einheit.test.mjs` („VERSION im Service Worker …“).
- **Seite und Code aus einer Fassung (Fassung 25, 31.12.2026).** Auf „Frag mal
  hat diesen Fehler auch. … Soll ich das in Frag mal auch beheben?“ sagte Tobi:
  „Ja“. Bis v24 holte der Worker jede Datei einzeln zuerst vom Netz und legte
  sie gleich in den Vorrat. Brach das Netz mitten in einem Update weg, passten
  neue und alte Dateien nicht zusammen, und die App blieb leer, bis sie mit
  Netz wieder aufging (mit den ausgelieferten Dateien von v24 nachgestellt).
  Jetzt kommt alles aus `SHELL`, auch die Seite, nur aus dem Vorrat einer
  Fassung. Ein neuer Worker holt erst alle Dateien, am Zwischenspeicher des
  Browsers vorbei, prüft an `KENNUNG`, dass Seite und Code dieselbe Fassung
  nennen, und legt sie dann ab (`fuellen()` in `sw.js`). Fehlt eine, bleibt
  alles beim Alten, und der Browser versucht es beim nächsten Öffnen wieder.
  Die App geht damit auch bei schlechtem Netz sofort auf; hat der Browser den
  Vorrat weggeräumt, füllt der nächste Aufruf ihn wieder.
  Beim ersten Öffnen nach einem Update kommt also zuerst die vorige Fassung.
  Das Skript ganz oben in `index.html` sieht gleich nach einer neuen, und sie
  lädt sich nach einem Moment selbst: Solange die App nicht angelaufen ist,
  sofort (das hilft auch, wenn eine Fassung gar nicht anläuft), danach
  entscheidet `darfNeuLaden()` wie seit Fassung 24. Weil das Neuladen jetzt
  meist kurz nach dem Öffnen käme, wartet es zusätzlich, solange ein Gespräch
  gespeichert wird (`schreibt`) oder eine Aufgabe hinausgeht, die auf Netz
  gewartet hat (`sendetWartende`) – sie startete sonst ein zweites Mal, und
  jede kostet Geld. Der neue Worker bittet nach zwei Sekunden noch einmal ums
  Übernehmen: Chromium überhörte die erste Bitte im Versuch bei 6 von 30
  Updates und ließ ihn dann fünf Minuten warten (mit der zweiten kamen 60 von
  60 gleich). Sonst derselbe Aufbau wie in Tobis anderen Apps. Geprüft in
  `tests/update.test.mjs` (Abbruch mitten im Update, halbe Auslieferung, von
  einem Worker bis v24, weggeräumter Vorrat, ohne Netz, Vorräte der anderen
  Apps) und in `tests/app.test.mjs` („Neue Fassung mitten im Senden …“), dazu
  von Hand mit den ausgelieferten Dateien von v24, angemeldet und mit einem
  Gespräch, in Chromium und WebKit.

## Was es kostet

Opus 5.5 kostet 4 $ pro Million Eingabe-Tokens und 20 $ pro Million
Ausgabe-Tokens; die Denkschritte zählen zur Ausgabe. Eine kurze Frage mit
Antwort liegt bei 1 bis 3 Cent, ein Gespräch mit zehn Nachrichten bei 20 bis
40 Cent. Lange Gespräche werden teurer, weil jedes Mal der ganze Verlauf
mitgeht; der Zwischenspeicher dämpft das.

Sonnet 5.5 kostet die Hälfte von Opus (2 $ / 10 $), Haiku 5.5 fast nichts
(0,10 $ / 0,50 $). Fable 5.2 kostet doppelt so viel wie Opus (8 $ / 40 $).
Opus 5 und Opus 4.8 kosten 5 $ / 25 $, Sonnet 5 2 $ / 10 $.

Aufgaben im Bereich Code kosten die Tokens zu Listenpreisen plus 0,08 $ pro
Stunde Laufzeit (nur solange Claude arbeitet), Websuche 1 Cent pro Suche;
jede Aufgabe höchstens 5 $. Die Funktion schreibt die Kosten jeder Aufgabe
laufend in `fragmal_kosten` (Modell `agent:…`), sie zählen also zum
Guthaben in der Anzeige.

Das monatliche API-Guthaben aus dem Abo verfällt am Ende jedes
Abrechnungszeitraums. Ist es aufgebraucht, sagt die App das, und es geht
erst im nächsten Monat weiter, sofern in der Console kein weiteres Guthaben
liegt.

## Datenschutz

- Gespräche, Projekte und „Über mich“ liegen nur auf dem Gerät, im Speicher
  des Browsers (IndexedDB), getrennt nach Konto.
- Was Claude sich merkt (Gedächtnis), liegt in Supabase, damit es auf allen
  Geräten gilt; jeder sieht und löscht nur seine eigenen Erinnerungen.
- Für jede Antwort geht das Gespräch über die Funktion an Anthropic. Die
  Funktion speichert keine Gesprächsinhalte und schreibt keine ins
  Protokoll. Sie
  merkt sich nur, was jede Antwort gekostet hat (Zeit, Nutzer-ID, Modell,
  Betrag).
- **Seit 17.12.2026 auch, wann die App benutzt wird** – Tobi: „ich will
  sehen können zu welchen Uhrzeiten Amy die KI app nutzt“. Je Anfrage an die
  Funktion eine Zeile in `fragmal_nutzung` (`supabase/sql/nutzung.sql`):
  Zeit, Nutzer-ID und `offen` (Abfrage des Guthabens beim Start und beim
  Zurückkommen) oder `frage` (ein Gespräch geht an Claude); kein Text. Tobis
  Übersicht „Meine Apps“ zeigt daraus die Uhrzeiten. Die App sagt das einmal
  als Neuigkeit („Gut zu wissen: Tobi sieht die Uhrzeiten“, Kennung
  `nutzung-1`) und dauerhaft in den Einstellungen unter „Konto“. Geprüft in
  `tests/funktion.test.mjs` („Nutzung: …“) und `tests/app.test.mjs`
  („Neuigkeit: …“).
  **Seit Fassung 23 (29.12.2026) auch beim Zurückkommen** – Tobi: „Eigentlich
  hat sie die app eben benutzt“ (in seiner Übersicht stand der 27.12.). Im
  Protokoll von Supabase kam in 24 Stunden keine einzige Anfrage der App an:
  Sie fragte das Guthaben nur beim Laden der Seite ab (dazu nach einer
  Antwort und in den Einstellungen) – „beim Zurückkommen“ stand hier, war
  aber nie gebaut. Das iPhone hält die App tagelang im Speicher; wer sie nach
  vorn holt und nur liest oder tippt, lädt nichts neu. Jetzt fragt
  `ladeGuthaben()` auch bei `visibilitychange` (wieder vorn), bei `pageshow`
  aus dem Seitenspeicher und alle fünf Minuten, solange die App vorn ist und
  jemand tippt oder blättert (`OFFEN_TAKT`, `daGewesen()`; im Hintergrund
  nie, höchstens alle zwei Minuten – eine App, die bloß offen daliegt, zählt
  nicht). **Ohne Netz** merkt sie sich die Zeit (IndexedDB, Einstellung
  `besuche` je Konto, höchstens 50) und schickt sie mit der nächsten Abfrage
  als `nachtrag` – auch gleich beim Ereignis `online`; die Funktion nimmt nur
  gültige Zeiten der letzten 30 Tage (`nachtragZeiten()`) und bestätigt sie
  mit `nachgetragen`, erst dann vergisst die App sie. Der zuletzt gezeigte
  Stand des Guthabens bleibt ohne Netz stehen. Tobis Übersicht fasst die
  Zeiten zu Besuchen zusammen (30 Minuten Pause trennen), mehr Zeilen machen
  dort also keinen Besuch mehr. Seitdem zählt `VERSION` in `sw.js` mit `FASSUNG`
  mit. Geprüft in `tests/app.test.mjs` („Lebenszeichen …“, mit gestellter
  Uhr) und `tests/funktion.test.mjs` („Nutzung: Zeiten ohne Netz …“). Seit v19 (21.12.2026) löscht `sw.js` beim Aktivieren nur
  noch eigene alte Vorräte (`fragmal-…`); vorher hätte jeder neue Worker die
  der anderen Apps unter finanzdienste.github.io mitgelöscht (v17 und v18
  haben das getan).
- **Seit 21.12.2026 ein Protokoll des Ablaufs** – Tobi: „detaillierter loggen
  wie genau es bei Amy läuft“. Tabelle `fragmal_protokoll`
  (`supabase/sql/protokoll.sql`), auch im Funktionsprotokoll: je Frage ein
  Kennzeichen und Ereignisse `start`, `erstes-zeichen`, `laeuft` (alle 30 s),
  `fertig`, `fehler`, `geraet-weg`, bei Aufträgen im Hintergrund
  `stapel-angelegt` und `stapel-fertig`/`stapel-fehler`, dazu abgelaufene
  Anmeldungen. Die App meldet selbst (`app:fehler`, `app:stopp`,
  `app:app-verlassen`, `app:app-zurueck`) und schickt ihre Fassung mit. Nur
  Ablauf, Zeiten und technische Fehlertexte, nie Inhalte. Endet ein Lauf ohne
  `fertig`, `fehler` oder `geraet-weg`, hat Supabase die Funktion beendet.
- **Aufgaben im Bereich Code** (Managed Agents) liegen samt Verlauf und
  Dateien bei Anthropic, bis man sie dort löscht. In Supabase steht nur, welche
  Aufgabe wem gehört (`fragmal_aufgaben`: Sitzungs-ID, Nutzer-ID, Titel,
  Modell, Status, Kosten, archiviert), welche geplanten Aufgaben es gibt
  (`fragmal_plaene`: ID, Nutzer-ID, Name), welche schon gestartet sind
  (`fragmal_starts`: zufällige Kennung, Nutzer-ID, Zeit, Sitzungs-ID) und die
  IDs von Umgebung und Agent (`fragmal_einstellung`); alle vier nur für die
  Funktion lesbar. Jeder sieht
  und steuert nur seine eigenen Aufgaben. Die Umgebung hat freies Internet.
- Dateien zum Auswerten (CSV, Excel …) liegen bei Anthropic in der Files API,
  damit Claude sie beim Code ausführen lesen kann.
- Ein Gespräch, das auf dem Handy geführt wurde, ist auf dem Rechner nicht
  zu sehen, und umgekehrt.

## Grenzen

- **Laufzeit:** Supabase beendet eine Funktion im kostenlosen Tarif nach 150
  Sekunden (am 20.12.2026 nachgemessen). Darum steigt eine Antwort nach 2
  Minuten in den Hintergrund um (siehe oben). Nur mit Ultracode gibt es den
  Umstieg nicht – die Helfer kann ein Stapel nicht ausführen; dort kann eine
  sehr lange Antwort mittendrin abbrechen, was bis dahin angekommen ist,
  bleibt stehen, und „weiter“ setzt fort. Die alte App (ohne `fassung`)
  bekommt bei „Sehr hoch“ und „Maximal“ weiter gleich einen Stapel-Auftrag.
- **Internet:** Im Chat schlägt Claude nur über die Websuche nach (wenn sie
  an ist); im Bereich Code hat Claude freies Internet.

## Entwickeln und testen

```
npm install
npm test
```

Die Tests brauchen kein Guthaben und kein Netz zu Anthropic. `tests/attrappe.mjs`
spielt Supabase Auth und die Anthropic-API nach; die Funktion läuft dabei
echt, mit Deno, wie bei Supabase.

- `tests/einheit.test.mjs`: Markdown (auch dass HTML in Antworten nichts
  ausführen kann), der Antwortstrom, die Kostenrechnung
- `tests/produkt-bild.test.mjs`: die Bilder für Boxenstopp gegen ein
  nachgebautes Internet – wer fragen darf, og:image, JSON-LD, Weiterleitung,
  was abgewiesen wird (http, IP-Adressen, Internes, Rossmann, zu groß)
- `tests/rezept-web.test.mjs`: Rezeptseiten (JSON-LD, Text, robots.txt,
  Grenzen) und die Suche mit Tavily gegen ein nachgebautes Internet
- `tests/sachen-push.test.mjs`: die Mitteilungen der Sachen-App gegen ein
  nachgebautes Supabase und einen nachgebauten Push-Dienst – an alle Geräte
  der Person (verschlüsselt, VAPID), nie doppelt (auch gleichzeitig), ein
  später angemeldetes Gerät, Abgelaufenes, tote Abos, Proben
- `tests/funktion.test.mjs`: die Funktion allein – wer fragen darf, was an
  die API geht, Fehler, Abbruch
- `tests/app.test.mjs`: die ganze App im Browser, vom Anmelden bis zum
  Abmelden, auch in der schmalen Ansicht
- `tests/update.test.mjs`: eine neue Fassung kommt auf Geräte, die schon eine
  haben, mit echtem Service Worker – auch wenn das Netz mittendrin wegbricht

`npm run serve` zeigt die App lokal unter http://localhost:8299/ (mit der
echten Konfiguration).

**Funktion neu veröffentlichen:** mit der Supabase CLI
`supabase functions deploy amy-chat --no-verify-jwt` (und genauso
`supabase functions deploy api-kosten --no-verify-jwt` und
`supabase functions deploy produkt-bild --no-verify-jwt`,
`supabase functions deploy rezept-web --no-verify-jwt`,
`supabase functions deploy sachen-push --no-verify-jwt` – dazu einmal
`supabase/sql/sachen-push.sql` im SQL-Editor). Die Funktion prüft die
Anmeldung selbst, deshalb ist die Prüfung durch die Plattform aus
(siehe `supabase/config.toml`). Ändert sich mehreres, dann in dieser
Reihenfolge: erst die Tabellen (`supabase/sql/`), dann die Funktion, dann die
App.

**Neue Fassung der App:** An drei Stellen zusammen hochzählen: `FASSUNG` in
`js/app.js` (`'26'`), `VERSION` in `sw.js` (`'v26'`) und die Fassung ganz oben
in `index.html` (`'v26'`). An der neuen `VERSION` merkt der Browser, dass es
eine neue Fassung gibt; passt eine der drei nicht, richtet sie sich auf keinem
Gerät ein (`tests/einheit.test.mjs` vergleicht sie). Kommen Dateien dazu oder
fallen weg, auch `SHELL` in `sw.js` anpassen. Nach dem Veröffentlichen mit
einem Browser nachsehen, der die vorige Fassung schon hat – ein frischer merkt
Fehler beim Update nicht.

## Dateien

| Datei | Inhalt |
|---|---|
| `index.html`, `css/app.css` | Gerüst und Aussehen |
| `js/app.js` | die Oberfläche |
| `js/einfuehrung.js` | Einführung vor und nach der ersten Anmeldung |
| `js/api.js` | Anfrage an die Funktion, Antwortstrom lesen |
| `js/auth.js` | Anmeldung bei Supabase |
| `js/store.js` | Speicher auf dem Gerät |
| `js/markdown.js` | Markdown zu sicherem HTML |
| `js/kosten.js` | Kostenrechnung |
| `js/projekte.js`, `js/artefakt.js`, `js/verlauf.js`, `js/anhaenge.js` | Projekte, Artefakte, Versionen, Anhänge |
| `js/aufgaben.js`, `supabase/functions/amy-chat/agenten.ts` | Bereich Code: Aufgaben und geplante Aufgaben (Managed Agents) |
| `js/sprache.js`, `js/schnee.js` | Diktieren und Sprachmodus, Schnee auf der Startseite |
| `js/config.js` | Adressen von Supabase und der Funktion |
| `sw.js`, `manifest.webmanifest`, Icons | App auf dem Home-Bildschirm, Start ohne Netz |
| `supabase/functions/amy-chat/` | die Funktion |
| `supabase/functions/sachen-push/`, `supabase/sql/sachen-push.sql` | Mitteilungen für die Sachen-App von Boxenstopp |
| `tests/` | die Tests |
