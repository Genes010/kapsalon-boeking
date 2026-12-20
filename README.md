# Kapsalon-boeking

Website voor een kapsalon met twee delen:

- **Boekingspagina voor klanten** (`/`): kies een behandeling, een medewerker (of "geen voorkeur"), een dag en tijd, vul je gegevens in en klaar. De klant krijgt een eigen link (`/afspraak/...`) om de afspraak te bekijken of te annuleren.
- **Agenda voor de salon** (`/admin`): dag- en weekoverzicht per medewerker, zoals in Salonized. Klik in een leeg vak om een afspraak in te plannen, sleep een afspraak naar een andere tijd of medewerker, en klik erop om hem te wijzigen of te annuleren. Verder: klantenbestand met historie en notities, behandelingen (duur en prijs), medewerkers (werkdagen en kleur) en instellingen (openingstijden en regels voor online boeken).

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

Er is ook een demoversie zonder server, handig om alles uit te proberen voordat je hosting regelt. Het zijn dezelfde schermen, maar de gegevens worden alleen in de browser van de bezoeker bewaard. Klanten en salon zien elkaars afspraken dus niet, en de agenda heeft geen wachtwoord. De demo begint met voorbeeldafspraken. Met "Demo opnieuw beginnen" in de gele balk zet je alles terug.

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

- Bevestigings- en herinneringsmails of sms
- Meerdere inlogaccounts (nu één gedeeld wachtwoord)
- Per medewerker andere werktijden binnen een dag, en vrije dagen of vakanties
- Welke medewerker welke behandeling doet (nu doet iedereen alles)
- Online betalen of aanbetaling

## Opbouw

```
server.js              start de server
src/db.js              database, tabellen en voorbeeldgegevens
src/availability.js    berekening van vrije tijden
src/app.js             API voor klanten en salon
src/auth.js            inloggen voor de salon
public/                boekingspagina (index.html, book.js) en afspraakpagina
public/admin/          agenda en beheer
src/seed.js            standaard medewerkers, behandelingen en instellingen
demo/                  in-browser API voor de demo op GitHub Pages
scripts/build-demo.mjs bouwt de demo
test/                  tests
```
