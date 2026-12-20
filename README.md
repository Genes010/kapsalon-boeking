# Kapsalon-boeking

Website voor een kapsalon met twee delen:

- **Boekingspagina voor klanten** (`/`): kies een behandeling, een medewerker (of "geen voorkeur"), een dag en tijd, vul je gegevens in en klaar. De klant krijgt een eigen link (`/afspraak/...`) om de afspraak te bekijken of te annuleren.
- **Agenda voor de salon** (`/admin`): dag- en weekoverzicht per medewerker, zoals in Salonized. Klik in een leeg vak om een afspraak in te plannen, sleep een afspraak naar een andere tijd of medewerker, en klik erop om hem te wijzigen of te annuleren. Verder: klantenbestand (zie hieronder), behandelingen (duur en prijs), medewerkers (naam en kleur) en instellingen (openingstijden en regels voor online boeken).

- **Kassa** (`/admin` → Kassa): afrekenen vanuit een afspraak of los, met behandelingen, producten, cadeaubonnen en vrije regels. Korting per regel of op de hele bon (in euro of procent). Betalen met pin, contant (met wisselgeld) of cadeaubon, ook gecombineerd. Pinnen gebeurt op je eigen pinautomaat; de kassa registreert alleen dat er gepind is.
  - **Bonnen**: doorlopend genummerd per jaar (2026-00001, ...), met btw per tarief. Printen (ook op een bonprinter van 80 mm) of mailen naar de klant via je eigen mailprogramma.
  - **Creditbon**: een bon wordt nooit gewijzigd of verwijderd. Een fout herstel je met een creditbon. Het geld gaat terug via dezelfde betaalwijze en de producten komen terug op voorraad.
  - **Dagafsluiting**: omzet per betaalwijze, btw per tarief en omzet per medewerker. Controle van de kas (geteld versus verwacht) en van de pin (dagtotaal van de pinautomaat versus wat in de kassa als pin is afgerekend), elk met het verschil.
  - **Cadeaubonnen**: verkopen met een unieke code, inwisselen (ook gedeeltelijk) en het saldo bekijken. Btw wordt pas berekend bij het inwisselen.
  - **Producten** (eigen tabblad): artikelnummer, naam, categorie of lijn, inhoud (bv. 250 ml), inkoopprijs (excl. btw), verkoopprijs (incl. btw), btw en voorraad, met de marge per product en de voorraadwaarde. De voorraad gaat automatisch omlaag bij verkoop, en je kunt hem aanpassen met een reden (levering, breuk). Werkt ook met een barcodescanner.
  - **Excel importeren en exporteren**: upload je productenlijst als Excel (.xlsx of het oude .xls), CSV of pdf. Bij een pdf worden de kolommen afgeleid uit de opmaak (met pdf.js van Mozilla, alleen geladen als je een pdf kiest); kijk het voorbeeld dan extra goed na. De kolommen worden herkend aan de kop (Artikelnummer, Productnaam, Lijn, Inhoud, Inkoopprijs, Verkoopprijs, BTW, Voorraad, EAN) en zijn zelf te kiezen. Per prijskolom kies je of de bedragen in het bestand incl. of excl. btw zijn (staat het in de kolomkop, dan is dat al ingevuld), en zonder btw-kolom kies je één tarief voor alle producten. De kassa rekent om naar inkoop excl. btw en verkoop incl. btw. Je ziet eerst een voorbeeld, met de omgerekende bedragen: wat nieuw is, wat verandert en welke regels fout zijn. Bestaande producten worden herkend aan het artikelnummer. Voorraad kan als telling (overnemen) of als levering (optellen); elke wijziging staat in de voorraadhistorie. Lege cellen laten bestaande gegevens staan. **Foto van een pakbon**: met de knop *Foto pakbon* maak of kies je een foto van een afleverbon. De tekst wordt in de browser herkend (Tesseract, Nederlands; de foto gaat nergens naartoe) en als levering verwerkt: bestaande producten (herkend aan het artikelnummer) krijgen alleen de aantallen bij de voorraad, nieuwe producten worden aangemaakt maar komen pas in de kassa als je een verkoopprijs invult. Controleer het voorbeeld altijd even: tekstherkenning kan cijfers verkeerd lezen. **Terugdraaien**: na elke import verschijnt een balk met *Import terugdraaien*, en onder *Imports* staan alle eerdere imports. Terugdraaien verwijdert de nieuwe producten en zet bij bestaande producten de gegevens en de voorraad terug zoals ze vóór de import waren. Wat er sindsdien verkocht is blijft kloppen: een nieuw product dat al verkocht is blijft bestaan (niet in de kassa) en alleen de voorraad van de import gaat eraf. Raakten meerdere imports dezelfde producten, draai dan de nieuwste eerst terug. Exporteren geeft een Excel in hetzelfde formaat, dus je kunt exporteren, aanpassen en weer importeren. Prijslijsten van leveranciers werken ook: de koprij wordt opgezocht (ook onder een titel), Engelse koppen als CODE, CONTENT en RETAIL worden herkend (salonprijs = inkoop, retailprijs = verkoop), tussenkopjes met de naam van een productlijn worden de categorie, en bij meerdere tabbladen kies je welk tabblad. Dubbele artikelnummers in het bestand worden overgeslagen en gemeld.

- **Rooster** (`/admin` → Rooster): per medewerker een weekoverzicht met de werktijden en het aantal geplande uren, zoals in Salonized. Klik op een dag (of de +) om tijden toe te voegen, of op een tijd om die te wijzigen. Per dag kunnen meerdere tijdblokken (bv. 09:00–12:30 en 13:00–17:00). Herhalen: niet, wekelijks, tweewekelijks of elke 4 weken, eindigt nooit of op een datum. Bij een herhalend rooster kies je of een wijziging alleen voor die dag geldt of voor die dag en alle volgende.
  - **Afwezigheden**: vakantie, vrije dag, cursus of een afspraak tussendoor, een hele dag of van–tot een tijd, voor één medewerker of het hele bedrijf. Met één knop voeg je de Nederlandse feestdagen van een jaar toe (Goede Vrijdag en Bevrijdingsdag naar keuze).
  - De **online agenda** volgt het rooster min de afwezigheden: buiten de werktijden en tijdens afwezigheid kan niet online geboekt worden. In de agenda van de salon is die tijd gearceerd en staat de afwezigheid erbij (klik om te wijzigen). De oude vaste werkdagen per medewerker zijn bij de eerste start automatisch omgezet naar een wekelijks rooster met de openingstijden.

- **Klanten** (`/admin` → Klanten): klik op een klant voor de klantpagina, zoals in Salonized, met een foto (klik op de foto om er een te kiezen of te maken; hij wordt verkleind tot 320 px) en de tabbladen:
  - **Overzicht**: knoppen voor een afspraak, afrekenen in de kassa, WhatsApp en een kleurrecept; de gegevens (met mail-, bel-, WhatsApp- en kaartlink en de leeftijd); de tellers afspraken, verkopen, annuleringen, no-shows en omzet; de eerstvolgende afspraak; de laatste geschiedenis en de notities (met wie ze schreef en wanneer).
  - **Gegevens** (naam, mobiel, e-mail, adres, geboortedatum, foto; klant verwijderen), **Afspraken** (komend en eerder, met status en wie de afspraak maakte), **Aankopen** (producten), **Behandelingen**, **Facturen** (bonnen en creditbonnen) en **Kleurrecepten** (datum, medewerker, formule en opmerkingen; *vorig recept overnemen* als begin voor een nieuw recept).
  - **Geschiedenis**: alles wat er met de klant gebeurde, met tijdstip en wie het deed: online geboekt (door de klant) of in de salon ingepland, verplaatst, gewijzigd, geannuleerd, no-show, verkoop, creditbon, gegevens gewijzigd, WhatsApp-bericht geopend, import. Omdat er één gedeeld wachtwoord is, kies je rechtsboven bij **Wie werkt er?** je naam (per apparaat onthouden); die naam komt bij alles wat je doet. Afspraken en bonnen van vóór deze versie staan er ook in, maar zonder naam.
  - **No-show**: open een afspraak die begonnen is en klik *No-show*. De afspraak blijft in de agenda staan (doorgestreept, met label), telt mee bij de klant en is ongedaan te maken. Een no-show houdt de tijd niet bezet.
  - **WhatsApp**: bij een klant of afspraak met een mobiel nummer opent *WhatsApp* een chat (WhatsApp Web of de app) met het nummer en, bij een afspraak, een herinnering klaar om te versturen. Je verstuurt het bericht zelf; de site stuurt niets automatisch. De tekst van de herinnering stel je in bij Instellingen ({voornaam}, {datum}, {tijd}, {behandeling}, {medewerker}, {salon}).
  - **Importeren**: zet je klantenbestand over met *Importeren* (Excel .xlsx/.xls, CSV of pdf; *sjabloon downloaden* geeft een voorbeeld). Kolommen worden herkend aan de kop (Voornaam, Achternaam of Naam, Mobiel, E-mail, Adres, Postcode, Plaats, Geboortedatum, Notitie) en zijn zelf te kiezen. Bestaande klanten worden herkend aan het e-mailadres of het mobiele nummer en bijgewerkt; lege cellen laten bestaande gegevens staan. Je ziet eerst een voorbeeld met fouten en dubbele regels. Een import is terug te draaien (balk na de import, of *Imports*): nieuwe klanten worden verwijderd, tenzij ze inmiddels een afspraak of bon hebben, en bijgewerkte klanten krijgen hun oude gegevens terug.

**Medewerker verwijderen**: in het formulier van de medewerker. Zonder afspraken of bonnen wordt de medewerker echt verwijderd, samen met het rooster. Met historie wordt de medewerker op inactief gezet en stopt het rooster, zodat de agenda en de bonnen blijven kloppen. Staan er nog afspraken vanaf vandaag, dan moeten die eerst verzet of geannuleerd worden.

**Donkere modus**: met de knop ☾ / ☀ rechtsboven (in de agenda en op de boekingspagina). De keuze wordt per apparaat onthouden; zonder keuze volgt de site de instelling van het apparaat.

Btw-tarieven staan standaard op 9% voor behandelingen (kappersdiensten) en 21% voor producten. Dat is per behandeling en per product aan te passen. Laat je boekhouder dit even nakijken.

Online boekingen en afspraken van de salon zitten in dezelfde agenda, dus een tijd die de salon vult is online niet meer te boeken. Een afspraak zonder klant werkt als blokkade (pauze, vrije middag).

## Starten

Nodig: Node.js 22.13 of nieuwer.

```bash
npm install
npm start
```

Open http://localhost:3000 voor de boekingspagina en http://localhost:3000/admin voor de agenda. Lokaal is het wachtwoord `admin`.

De eerste keer wordt de database (`data/salon.db`) aangemaakt met voorbeeldmedewerkers en -behandelingen. Pas die aan via de agenda.

## Instellingen

Kopieer `.env.example` naar `.env` en vul in:

| Variabele | Betekenis |
|---|---|
| `ADMIN_PASSWORD` | Wachtwoord voor `/admin` (verplicht als `NODE_ENV=production`) |
| `SESSION_SECRET` | Lange willekeurige tekst voor de inlogcookie (verplicht in productie) |
| `PORT` | Poort, standaard 3000 |
| `DB_PATH` | Pad naar de database, standaard `./data/salon.db` |
| `TZ_SALON` | Tijdzone van de salon, standaard `Europe/Amsterdam` |

## Testen

```bash
npm test
```

## Demo op GitHub Pages

Er is ook een demoversie zonder server, handig om alles uit te proberen voordat je hosting regelt. Het zijn dezelfde schermen en dezelfde code (`src/api.js`), met SQLite in de browser via sql.js. De gegevens worden alleen in de browser van de bezoeker bewaard. Klanten en salon zien elkaars afspraken dus niet, en de agenda heeft geen wachtwoord. De demo begint met voorbeeldafspraken. Met "Demo opnieuw beginnen" in de gele balk zet je alles terug.

- Boekingspagina: `https://<gebruiker>.github.io/kapsalon-boeking/`
- Agenda: `https://<gebruiker>.github.io/kapsalon-boeking/admin/`

Bij elke push naar `main` wordt de demo opnieuw gepubliceerd (`.github/workflows/demo-pages.yml`). Lokaal bouwen doe je met `npm run demo`, de uitvoer komt in `dist-demo/`.

Eenmalig instellen: zet in GitHub bij **Settings → Pages** de **Source** op **GitHub Actions**. Met een gratis GitHub-account kan dat alleen als de repo openbaar is.

## Online zetten (Railway)

De repo bevat een `Dockerfile` en `railway.json`, dus Railway weet zelf hoe de app gebouwd en gestart moet worden.

1. Maak een account op [railway.com](https://railway.com) en log in met GitHub.
2. Kies **New Project → Deploy from GitHub repo** en kies `kapsalon-boeking`. Geef Railway toegang tot de repo als dat gevraagd wordt.
3. Open de service en ga naar **Variables**. Voeg toe:
   - `ADMIN_PASSWORD`: het wachtwoord voor de agenda
   - `SESSION_SECRET`: een lange willekeurige tekst (bijvoorbeeld 40 tekens van een wachtwoordgenerator)
4. Klik met rechts op de service en kies **Attach Volume**. Zet de **Mount path** op `/app/data`. Zonder volume gaan afspraken verloren bij elke nieuwe versie.
5. Ga naar **Settings → Networking** en klik op **Generate Domain**. Je krijgt dan een adres als `kapsalon-boeking-production.up.railway.app`.
6. Eigen domein (bijvoorbeeld `afspraak.jouwsalon.nl`)? Kies daar **Custom Domain** en zet het CNAME-record dat Railway laat zien bij je domeinprovider.

Elke push naar `main` zet automatisch een nieuwe versie online.

Een andere host kan ook. Het `Dockerfile` werkt overal waar Docker draait (Fly.io, Render met een betaalde disk, een eigen VPS). Zorg daar ook voor een blijvende schijf op `/app/data`.

**Back-up:** de hele database is één bestand, `/app/data/salon.db`. Railway kan van volumes back-ups maken (Volume → Backups).

## Nog niet gebouwd

- Bevestigings- en herinneringsmails of sms, of automatisch versturen via WhatsApp (dat vraagt een WhatsApp Business-account met de betaalde API)
- Meerdere inlogaccounts (nu één gedeeld wachtwoord)
- Welke medewerker welke behandeling doet (nu doet iedereen alles)
- Online betalen bij het boeken
- Pinautomaat koppelen (nu registreer je alleen dat er gepind is)
- Bonnen automatisch e-mailen (nu via je eigen mailprogramma)
- Export naar een boekhoudpakket of aanbetaling

## Opbouw

```
server.js              start de server
src/db.js              database openen (Node)
src/schema.js          tabellen, migraties en voorbeeldgegevens
src/availability.js    berekening van vrije tijden
src/roster.js          rooster: herhalingen, afwezigheden, feestdagen
src/checkout.js        kassa-rekenregels: korting, btw, wisselgeld
src/api.js             alle API-logica (server en demo)
src/app.js             Express: inloggen, API en statische bestanden
src/auth.js            inloggen voor de salon
public/                boekingspagina (index.html, book.js) en afspraakpagina
public/admin/          agenda, kassa, rooster en beheer
public/admin/xlsx.js   Excel (.xlsx) en CSV lezen en schrijven, zonder externe bibliotheek
public/admin/xls.js    oud Excel-formaat (.xls) lezen
public/admin/pdftable.js  tabel uit een pdf halen
public/admin/ocr.js    tekstherkenning op foto's (pakbon)
public/admin/vendor/   pdf.js (Mozilla, Apache-2.0) en tesseract.js (Apache-2.0, Nederlandse taaldata MIT)
src/seed.js            standaard medewerkers, behandelingen en instellingen
demo/                  demo: echte API met SQLite in de browser
scripts/build-demo.mjs bouwt de demo
test/                  tests
```
