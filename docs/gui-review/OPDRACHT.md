# Visuele review van de site (GUI)

Doel: de site visueel verbeteren (rustiger, consistenter, professioneler), zonder functies te veranderen.
De eigenaar communiceert in het **Nederlands**; antwoord ook in het Nederlands.

## Schermafbeeldingen (stand van 21-12-2026)

In deze map, per variant: `desktop-licht/`, `desktop-donker/` (1366×860), `mobiel-licht/`, `mobiel-donker/` (iPhone 13).
`lijst.txt` noemt alle 118 bestanden. Nummering:

- `01–04` klantkant: boekingspagina (stap 1 en 2), Mijn afspraken, wachtlijst
- `10–14` agenda: dag, week, maand, afspraakvenster, nieuwe afspraak, (mobiel) menu *Meer*
- `20–21` kassa: afrekenen (met een behandeling op de bon), bonnen, dagafsluiting, cadeaubonnen
- `30–31` klanten (31 toont de lijst; de klantpagina opent met een klik op een naam)
- `40–41` producten en productvenster, `50` behandelingen, `60–61` rooster en medewerkers, `70` rapportage
- `80` instellingen: salon, agenda, berichten, kassa, accounts
- `90–92` centrale inlogsite (HaarHub), salon aanmelden, inlog platformbeheer

Al opgemerkt: op 1366 px breed past de bovenbalk van de agenda niet meer (het tabblad *Rapportage* valt half weg).

## Waar de stijl zit

- `public/style.css`: basisstijl, kleuren (CSS-variabelen), lichte/donkere modus, klantpagina's. Ook gebruikt door de centrale inlogsite.
- `public/admin/admin.css`: de agenda/beheeromgeving (bovenbalk, agenda, kassa, vensters, tabellen, telefoonweergave onderaan het bestand).
- `public/index.html` + `public/book.js`: boekingspagina. `public/admin/index.html`: opbouw van het beheer.
- `hub-ui/index.html`: centrale inlogsite (eigen `<style>` bovenin). `platform-ui/index.html`: platformbeheer.
- Donkere modus: `[data-theme="dark"]` op `<html>`; keuze in localStorage `theme`.
- Geen bouwstap: gewone CSS en klassieke scripts. Geen frameworks toevoegen.

## Bekijken en testen

- Demo zonder server (zelfde schermen, data in de browser): `node scripts/build-demo.mjs`, kopieer `dist-demo/` naar een lege map als `<map>/kapsalon-boeking/`, start `python3 -m http.server 3300` in `<map>` en open http://localhost:3300/kapsalon-boeking/ (beheer op `admin/`).
- Live demo: https://genes010.github.io/kapsalon-boeking/ (beheer op `/admin/`).
- Tests: `npm test` (moet 146 keer slagen). Teksten die je toevoegt of wijzigt: Engelse vertaling in `i18n/en.tsv` (Nederlands TAB Engels), daarna `node scripts/build-i18n.mjs`.
- Controleer na elke wijziging met Playwright (Chromium staat klaar): computer én telefoon, licht én donker, en dat geen pagina breder is dan het scherm (`document.documentElement.scrollWidth`). Op telefoon: menubalk onderin moet blijven werken, en afspraken slepen kan pas na even vasthouden.

## Werkwijze

1. Bekijk de schermafbeeldingen en geef eerst een korte lijst met voorstellen (wat, waarom, welke schermen), gerangschikt op effect. Wacht op akkoord.
2. Werk daarna op een eigen branch, met voor/na-schermafbeeldingen per wijziging.
3. Zet pas iets op `main` (wat de live demo en de server bij Render bijwerkt) als de eigenaar akkoord geeft.
4. Commits eindigen met de attributieregels die de sessie opgeeft.
