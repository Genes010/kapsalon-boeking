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

## Hosten

De app is één Node-proces met een SQLite-bestand. Dat past bij een host met een blijvende schijf, zoals een VPS, Railway of Render (met een volume voor de map `data/`). Zet `NODE_ENV=production`, `ADMIN_PASSWORD` en `SESSION_SECRET`.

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
test/                  tests
```
