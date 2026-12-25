# Kapsalon-boeking

Website voor een kapsalon met twee delen:

- **Boekingspagina voor klanten** (`/`): kies een behandeling, een medewerker (of "geen voorkeur"), een dag en tijd, vul je gegevens in en klaar. De klant krijgt een eigen link (`/afspraak/...`) om de afspraak te bekijken, te verzetten of te annuleren.
- **Agenda voor de salon** (`/admin`): dag- en weekoverzicht per medewerker, zoals in Salonized. Klik in een leeg vak om een afspraak in te plannen, sleep een afspraak naar een andere tijd of medewerker, en klik erop om hem te wijzigen of te annuleren. Verder: klantenbestand (zie hieronder), behandelingen (duur en prijs), medewerkers (naam en kleur) en instellingen (openingstijden en regels voor online boeken).

- **Kassa** (`/admin` → Kassa): afrekenen vanuit een afspraak of los, met behandelingen, producten, cadeaubonnen en vrije regels. Korting per regel of op de hele bon, als bedrag of als percentage (typ bij een regel bv. `10%`, of kies bij de bon 5–25%). Betalen met pin, contant (met wisselgeld) of cadeaubon, ook gecombineerd. Pinnen gebeurt op je eigen pinautomaat; de kassa registreert alleen dat er gepind is.
  - **Samen afrekenen**: komen twee (of meer) klanten samen, elk met een eigen afspraak en klantprofiel? Kies bij *Afrekenen* de andere afspraak bij *Samen afrekenen met* (afspraken rond dezelfde tijd worden voorgesteld) of via *+ Afspraak toevoegen*. Alles komt op één bon en wordt één keer betaald. Elke regel blijft bij de juiste klant: in de klantpagina ziet iedere klant zijn eigen behandeling, en de bon staat bij beiden.
  - **Fooi**: vul bij het afrekenen de fooi in (of +€ 1 / +€ 2 / +€ 5 / *afronden*) en kies voor wie hij is. De klant betaalt totaal plus fooi in één keer. Fooi telt niet mee als omzet of btw, maar zit wel in de kas en in het pintotaal, zodat de dagafsluiting klopt; in de dagafsluiting staat de fooi per medewerker apart. Laat je boekhouder even meekijken hoe je fooi verdeelt en verwerkt.
  - **Bonnen**: doorlopend genummerd per jaar (2026-00001, ...), met btw per tarief. Printen (ook op een bonprinter van 80 mm) of mailen naar de klant: met e-mail ingesteld verstuurt de site de bon zelf (en desgewenst vanzelf na elk afrekenen: *Instellingen → Kassa → Bon na het afrekenen vanzelf mailen*), anders via je eigen mailprogramma.
  - **Creditbon**: een bon wordt nooit gewijzigd of verwijderd. Een fout herstel je met een creditbon. Het geld gaat terug via dezelfde betaalwijze en de producten komen terug op voorraad.
  - **Dagafsluiting**: omzet per betaalwijze, btw per tarief en omzet per medewerker. Controle van de kas (geteld versus verwacht) en van de pin (dagtotaal van de pinautomaat versus wat in de kassa als pin is afgerekend), elk met het verschil.
  - **Cadeaubonnen**: verkopen met een unieke code, inwisselen (ook gedeeltelijk) en het saldo bekijken. Btw wordt pas berekend bij het inwisselen.
  - **Producten** (eigen tabblad): artikelnummer, naam, categorie of lijn, inhoud (bv. 250 ml), inkoopprijs (excl. btw), verkoopprijs (incl. btw), btw en voorraad, met de marge per product en de voorraadwaarde. De voorraad gaat automatisch omlaag bij verkoop, en je kunt hem aanpassen met een reden (levering, breuk). Werkt ook met een barcodescanner.
  - **Verf en oxidant (verbruik)**: zet bij een product *Verf of oxidant* aan en geef het een korte **code** (bijv. `7.1`, `OX6`) en de inhoud per tube of fles (bijv. 60 g of 1000 ml). Zo'n product staat niet in de kassa; de voorraad wordt in gram/ml bijgehouden en getoond als *4 tubes + 20 g*. Een levering boek je in tubes/flessen of in gram. Onder de 2 tubes/flessen telt hij als *bijna op*.
  - **Kleurrecept → voorraad**: in het kleurrecept vul je bij *Verf en oxidant* de vaste notering in: code en hoeveelheid, gescheiden door `+`, bijv. `7.1 30 + 7.0 30 + OX6 60` (de hoeveelheid mag ook vooraan, met of zonder g/ml: `30g 7.1`). Tijdens het typen stelt de site codes voor en laat hij zien wat hij leest (✓ of ⚠️ onbekend). Opslaan kan pas als alles herkend is, of bewust *zonder van de voorraad af te boeken*. **Bij het afrekenen** van de klant gaat de verf van het recept (van die dag of de twee weken ervoor) van de voorraad, één keer, met de bon erbij in de voorraadhistorie. Voer je het recept pas na het afrekenen in, dan gaat het meteen van de voorraad. Pas je een afgeboekt recept aan, dan wordt alleen het verschil bijgewerkt; een verwijderd recept zet de verf terug. Een creditbon zet de verf niet terug (die is echt gebruikt). Werkwijze (verhouding, inwerktijd) en notities staan in aparte velden.
  - **Excel importeren en exporteren**: upload je productenlijst als Excel (.xlsx of het oude .xls), CSV of pdf. Bij een pdf worden de kolommen afgeleid uit de opmaak (met pdf.js van Mozilla, alleen geladen als je een pdf kiest); kijk het voorbeeld dan extra goed na. De kolommen worden herkend aan de kop (Artikelnummer, Productnaam, Lijn, Inhoud, Inkoopprijs, Verkoopprijs, BTW, Voorraad, EAN) en zijn zelf te kiezen. Per prijskolom kies je of de bedragen in het bestand incl. of excl. btw zijn (staat het in de kolomkop, dan is dat al ingevuld), en zonder btw-kolom kies je één tarief voor alle producten. De kassa rekent om naar inkoop excl. btw en verkoop incl. btw. Je ziet eerst een voorbeeld, met de omgerekende bedragen: wat nieuw is, wat verandert en welke regels fout zijn. Bestaande producten worden herkend aan het artikelnummer. Voorraad kan als telling (overnemen) of als levering (optellen); elke wijziging staat in de voorraadhistorie. Lege cellen laten bestaande gegevens staan. **Foto van een pakbon**: met de knop *Foto pakbon* maak of kies je een foto van een afleverbon. De tekst wordt in de browser herkend (Tesseract, Nederlands; de foto gaat nergens naartoe) en als levering verwerkt: bestaande producten (herkend aan het artikelnummer) krijgen alleen de aantallen bij de voorraad, nieuwe producten worden aangemaakt maar komen pas in de kassa als je een verkoopprijs invult. Controleer het voorbeeld altijd even: tekstherkenning kan cijfers verkeerd lezen. **Terugdraaien**: na elke import verschijnt een balk met *Import terugdraaien*, en onder *Imports* staan alle eerdere imports. Terugdraaien verwijdert de nieuwe producten en zet bij bestaande producten de gegevens en de voorraad terug zoals ze vóór de import waren. Wat er sindsdien verkocht is blijft kloppen: een nieuw product dat al verkocht is blijft bestaan (niet in de kassa) en alleen de voorraad van de import gaat eraf. Raakten meerdere imports dezelfde producten, draai dan de nieuwste eerst terug. Exporteren geeft een Excel in hetzelfde formaat, dus je kunt exporteren, aanpassen en weer importeren. Prijslijsten van leveranciers werken ook: de koprij wordt opgezocht (ook onder een titel), Engelse koppen als CODE, CONTENT en RETAIL worden herkend (salonprijs = inkoop, retailprijs = verkoop), tussenkopjes met de naam van een productlijn worden de categorie, en bij meerdere tabbladen kies je welk tabblad. Dubbele artikelnummers in het bestand worden overgeslagen en gemeld.

- **Rooster** (`/admin` → Rooster): per medewerker een weekoverzicht met de werktijden en het aantal geplande uren, zoals in Salonized. Klik op een dag (of de +) om tijden toe te voegen, of op een tijd om die te wijzigen. Per dag kunnen meerdere tijdblokken (bv. 09:00–12:30 en 13:00–17:00). Herhalen: niet, wekelijks, tweewekelijks of elke 4 weken, eindigt nooit of op een datum. Bij een herhalend rooster kies je of een wijziging alleen voor die dag geldt of voor die dag en alle volgende.
  - **Eén of twee weken**: met *1 week / 2 weken* naast de datum zie je één week of twee weken onder elkaar. Staat er iemand om de week of elke 4 weken ingeroosterd, dan opent het rooster vanzelf met twee weken, zodat je beide weken van het ritme ziet. De pijltjes springen zoveel weken verder als je ziet. Je keuze wordt onthouden. In de tijden: ↻ = elke week, ↻2 = om de week, ↻4 = elke 4 weken.
  - **Slepen**: sleep een werktijd naar een andere dag of medewerker (ook naar de tweede week) en hij staat er meteen, zonder vragen. Een herhalend rooster gaat met hetzelfde ritme mee (bv. om de week) vanaf die dag; eerdere weken blijven zoals ze waren. Met Alt of Ctrl ingedrukt kopieer je in plaats van verplaatsen. Daarna verschijnt een melding met **Ongedaan maken** en **Kopiëren** (voor als je wilde kopiëren, bv. op een telefoon). Alleen één dag wijzigen? Klik op de tijd en kies *Alleen deze dag*. Op een telefoon houd je de tijd eerst even vast, net als in de agenda; gewoon vegen blijft scrollen.
  - **Afwezigheden**: vakantie, vrije dag, cursus of een afspraak tussendoor, een hele dag of van–tot een tijd, voor één medewerker of het hele bedrijf. Met één knop voeg je de Nederlandse feestdagen van een jaar toe (Goede Vrijdag en Bevrijdingsdag naar keuze).
  - De **online agenda** volgt het rooster min de afwezigheden: buiten de werktijden en tijdens afwezigheid kan niet online geboekt worden. In de agenda van de salon is die tijd gearceerd en staat de afwezigheid erbij (klik om te wijzigen). De oude vaste werkdagen per medewerker zijn bij de eerste start automatisch omgezet naar een wekelijks rooster met de openingstijden.

- **Klanten** (`/admin` → Klanten): klik op een klant voor de klantpagina, zoals in Salonized, met een foto (klik op de foto om er een te kiezen of te maken; hij wordt verkleind tot 320 px) en de tabbladen:
  - **Overzicht**: knoppen voor een afspraak, afrekenen in de kassa, WhatsApp en een kleurrecept; de gegevens (met mail-, bel-, WhatsApp- en kaartlink en de leeftijd); de tellers afspraken, verkopen, annuleringen, no-shows en omzet; de eerstvolgende afspraak; de laatste geschiedenis en de notities (met wie ze schreef en wanneer).
  - **Gegevens** (naam, mobiel, e-mail, adres, geboortedatum, foto; klant verwijderen), **Afspraken** (komend en eerder, met status en wie de afspraak maakte), **Aankopen** (producten), **Behandelingen**, **Facturen** (bonnen en creditbonnen) en **Kleurrecepten** (datum, medewerker, verf en oxidant in vaste notering, werkwijze en opmerkingen; *vorig recept overnemen* als begin voor een nieuw recept).
  - **Geschiedenis**: alles wat er met de klant gebeurde, met tijdstip en wie het deed: online geboekt (door de klant) of in de salon ingepland, verplaatst, gewijzigd, geannuleerd, no-show, verkoop, creditbon, gegevens gewijzigd, WhatsApp-bericht geopend, import. Omdat er één gedeeld wachtwoord is, kies je rechtsboven bij **Wie werkt er?** je naam (per apparaat onthouden); die naam komt bij alles wat je doet. Afspraken en bonnen van vóór deze versie staan er ook in, maar zonder naam.
  - **Afspraakvenster**: klik je op een afspraak, dan zie je een overzicht in twee kolommen (op de telefoon onder elkaar). Links de datum en tijd, de behandelingen van het bezoek (aansluitende afspraken van dezelfde klant op die dag samen, met prijs, duur en inwerktijd), de notitie, de laatste kleurrecepten en de geschiedenis. Rechts de klant (telefoon, mail, knoppen naar klantpagina, WhatsApp en mail, labels zoals laatste bezoek, vaste termijn en aantal keer gemist), de knop *Afrekenen* met het totaal, en de acties: *Bewerken* (het bekende formulier, met *Terug naar het overzicht*), *Verplaatsen* (kies zoals altijd een nieuwe plek in de agenda zelf), *Kleurrecept schrijven*, *Volgende afspraak plannen* (+2 tot +10 weken, daarna een plek kiezen), *Herhalen…*, *Afsprakenoverzicht sturen*, *Gemist / te laat* en *Afspraak annuleren*. Een nieuwe afspraak maken gaat met het formulier zoals voorheen.
  - **Gemist / te laat**: open een afspraak en klik *⚠️ Gemist / te laat*. Kies wat er gebeurde: *Te laat gekomen* of *Niet gekomen (no-show)* (als de afspraak begonnen is), *Te laat afgezegd* (binnen 24 uur voor de afspraak, in te stellen) of *Overmacht / coulance* (telt niet mee, geen mail). Per klant wordt geteld binnen 12 maanden (in te stellen). De **1e keer** staat er een waarschuwingsmail klaar met de reden: nu kosteloos, de volgende keer het volledige bedrag. Je kiest *Verstuur* of *Sla over*. De **2e keer of vaker** staat er een conceptfactuur klaar voor 100% van de afspraak (met het btw-percentage van de behandeling en de datum van de afspraak) met een mail erbij. Je kiest *Verstuur factuur* (de factuur wordt definitief, met nummer en betaallink) of *Alleen loggen / coulance* (concept vervalt). Te laat / no-show blijft doorgestreept in de agenda staan; te laat afgezegd wordt geannuleerd en de plek komt vrij. Wat nog wacht op afhandeling staat bovenaan de klantpagina, met de teller *Gemist (12 mnd)*. *Ongedaan maken* kan zolang er geen definitieve factuur is (anders eerst een creditfactuur). De teksten staan bij *Instellingen → Berichten → Gemiste afspraak*.
  - **WhatsApp**: bij een klant of afspraak met een mobiel nummer opent *WhatsApp* een chat (WhatsApp Web of de app) met het nummer en, bij een afspraak, een herinnering klaar om te versturen. Je verstuurt het bericht zelf; de site stuurt niets automatisch. De tekst van de herinnering stel je in bij Instellingen ({voornaam}, {datum}, {tijd}, {behandeling}, {medewerker}, {salon}).
  - **Importeren**: zet je klantenbestand over met *Importeren* (Excel .xlsx/.xls, CSV of pdf; *sjabloon downloaden* geeft een voorbeeld). Kolommen worden herkend aan de kop (Voornaam, Achternaam of Naam, Mobiel, E-mail, Adres, Postcode, Plaats, Geboortedatum, Notitie) en zijn zelf te kiezen. Bestaande klanten worden herkend aan het e-mailadres of het mobiele nummer en bijgewerkt; lege cellen laten bestaande gegevens staan. Je ziet eerst een voorbeeld met fouten en dubbele regels. Een import is terug te draaien (balk na de import, of *Imports*): nieuwe klanten worden verwijderd, tenzij ze inmiddels een afspraak of bon hebben, en bijgewerkte klanten krijgen hun oude gegevens terug.

- **Variaties**: een behandeling kan variaties hebben (bijvoorbeeld kort haar, lang of dik haar, zonder föhnen), elk met een eigen prijs, duur, btw en inwerktijd. Open een behandeling bij *Behandelingen* en kies *+ Variatie toevoegen*; de huidige prijs en duur blijven bestaan als variatie *Standaard* (naam aan te passen). Op de boekingspagina klapt de behandeling open en kiest de klant de variatie; de prijs staat als *vanaf*. In de agenda, de kassa en op de bon heet een variatie "Behandeling · Variatie". Een variatie die al gebruikt is, wordt bij verwijderen alleen uitgezet, zodat de geschiedenis klopt. In de voorbeeldgegevens heeft *Uitgroei kleuren* drie variaties.

- **Inwerktijd (bv. bij kleuren)**: zet bij *Behandelingen* een behandeling op *Met inwerktijd* en vul aanbrengtijd, inwerktijd en afrondtijd in (samen de duur). Tijdens de inwerktijd is de medewerker vrij: daar kan een andere afspraak tussen, in de agenda en bij online boeken. In de agenda zie je de inwerktijd als gestreept vlak, en een afspraak die erin valt staat eroverheen. Per afspraak kun je de inwerktijd aanpassen of uitzetten in het afspraakvenster. In de voorbeeldgegevens hebben *Knippen + kleuren* (30 + 45 + 45 min) en *Highlights* (45 + 45 + 60 min) een inwerktijd; bestaande afspraken krijgen hem niet vanzelf.

- **Terugkerende afspraken**: open een afspraak en kies *🔁 Herhalen…*: elke zoveel weken (zelf te kiezen), alleen de volgende afspraak of een reeks tot een einddatum (bv. een jaar). Je ziet eerst per datum of het past: vrij, bezet (door wie), of de medewerker werkt dan niet / is afwezig. Wat niet past staat uit; vink het aan om toch in te plannen. De tussenperiode wordt onthouden bij de klant (ook in te vullen bij Gegevens). Daarna staat er bij elke afspraak van die klant, en op de klantpagina, een knop **Volgende over 6 weken**: één klik en de volgende afspraak staat erin, op dezelfde tijd, bij dezelfde medewerker en met dezelfde behandeling (is die plek niet vrij, dan krijg je de keuze). Afspraken uit een reeks hebben 🔁 in de agenda, en *deze en alle volgende annuleren* stopt een reeks.

- **Wachtlijst**: op de boekingspagina staat onder de kalender *Op de wachtlijst* (extra opvallend als er die maand niets meer vrij is). De klant kiest een periode, dagen, ochtend/middag/avond, en of hij bericht wil via e-mail, WhatsApp of allebei. Is er nu al iets vrij dat past, dan ziet de klant dat meteen. Met de link in de bevestiging kan de klant zich afmelden.
  - Komt er een plek vrij (geannuleerd, online geannuleerd, verplaatst) die past bij iemands voorkeur, dan krijgt die klant **automatisch** een bericht met de tijden en een link die meteen die dag opent om te boeken. Staan er meerdere mensen op de lijst bij wie het past, dan krijgen ze allemaal bericht: wie het eerst boekt, heeft de plek. Dezelfde plek wordt niet twee keer aangeboden. Wie boekt, gaat vanzelf van de wachtlijst af.
  - In de agenda staat de knop **Wachtlijst** met het aantal wachtenden: per klant de voorkeuren en de plekken die nu vrij zijn (klik om direct in te plannen), *Plek aanbieden* en *Verwijderen*, en *+ Klant op de wachtlijst* om zelf iemand toe te voegen. Onder **Berichten** zie je wat er verstuurd is.
  - **Automatisch versturen** gebeurt door de server (niet in de demo) zodra je het instelt, zie *Berichten instellen* hieronder. Is een kanaal niet ingesteld, dan zet de site het bericht klaar onder *Wachtlijst → Berichten* met een knop die WhatsApp of je mailprogramma opent met het bericht erin (het teken ✉ bij de knop Wachtlijst laat zien hoeveel er klaarstaan). De tekst van het bericht pas je aan bij Instellingen.

- **Online boeken voor terugkerende klanten**: de boekingspagina begint met de vraag *Ben je al eerder bij ons geweest?* Een nieuwe klant gaat meteen door naar de behandelingen. Een bekende klant vult zijn e-mailadres in en krijgt een mail met een code van 6 cijfers; pas met die code ziet hij zijn gegevens. Zo kan niemand met andermans e-mailadres diens naam of behandelingen bekijken. Het antwoord is hetzelfde of het adres bekend is of niet (niet uit te proberen wie er klant is); een code werkt 15 minuten en één keer, na 5 foute pogingen vervalt hij, en er kunnen hooguit 3 codes per uur per adres (en 30 per uur per salon) worden gevraagd. Verstuurt de salon geen mail, dan vult de klant zijn gegevens zelf in; in de demo staat de code op het scherm. Het telefoonnummer wordt nooit getoond. Na inloggen staat bovenaan *Welkom terug* met de vorige behandeling, bij wie en wanneer, de volgende afspraak en eerdere behandelingen; met *Dezelfde behandeling boeken* ga je meteen naar de kalender, en de gegevens zijn al ingevuld. Niet gevonden? Dan kan de klant verder als nieuwe klant; de afspraak komt toch bij het juiste klantprofiel als het e-mailadres bekend is. Na een online boeking onthoudt de browser de klant (alleen op dat apparaat), dan komt de vraag niet meer; met *Vergeet mij* wist de klant dit.

- **Berichten aan klanten**: alle teksten pas je aan bij *Instellingen → Berichten aan klanten* (met woorden als {voornaam}, {datum}, {tijd}, {behandeling}, {link}). Elk bericht heeft een eigen tabblad (Bevestiging, Verplaatst, Herinnering, No-show, Mailing …); de uitleg over de {woorden} staat er één keer boven en *Opslaan* bewaart alle tabbladen tegelijk.
  - **Herinneringen**: automatisch een e-mail 2 dagen en een WhatsApp 1 dag voor de afspraak (aantal dagen zelf te kiezen, of uit te zetten). Elke afspraak krijgt per kanaal één herinnering; wordt de afspraak verplaatst, dan komt er een nieuwe. Klanten op de zwarte lijst, en afspraken die vandaag voor vandaag gemaakt zijn, krijgen er geen. De server kijkt elke 5 minuten en bij het openen van de agenda. Automatisch versturen kan alleen als e-mail en/of WhatsApp is ingesteld (zie *Berichten instellen*); anders staan de herinneringen klaar onder *Wachtlijst → Berichten* om met één klik zelf te versturen (uit te zetten in de instellingen).
  - **No-show**: zet je een afspraak op no-show, dan opent meteen een mail aan de klant met het no-show-sjabloon, die je nog kunt aanpassen of niet versturen. Later kan het ook via *Mail sturen* bij de no-show in het afspraakvenster.
  - **Uitloop**: met **⏱ Uitloop** in de agenda kies je de dag, de medewerker (of iedereen), vanaf welke tijd en hoeveel minuten later. Je ziet wie er nog komt en hoe laat ongeveer; vink aan wie bericht krijgt. Met de WhatsApp-koppeling gaat het in één keer; zonder koppeling open je de berichten één voor één in WhatsApp (één klik per klant). Bij één bericht aan iedereen tegelijk via de gewone WhatsApp-app helpt een *verzendlijst* in WhatsApp zelf.
  - **Afsprakenoverzicht**: op de klantpagina en in het afspraakvenster staat *📋 Afsprakenoverzicht*: alle komende afspraken van de klant in één bericht, via e-mail of WhatsApp.
  - Alles wat verstuurd of klaargezet is, staat onder *Wachtlijst → Berichten* (met het soort bericht), en in de geschiedenis van de klant.
- **Mailing** (*Klanten → ✉ Mailing*): kies wie de mail krijgt, bijvoorbeeld: laatste bezoek langer geleden dan 8 weken, minimaal een aantal bezoeken, een behandeling gehad, en alleen klanten zonder geplande afspraak. Je ziet meteen hoeveel klanten en wie. Het onderwerp en de tekst komen uit de instellingen en kun je per mailing aanpassen. Met e-mail ingesteld gaat de mailing automatisch, elke klant een eigen mail met naam. Zonder e-mail kun je de adressen kopiëren of je mailprogramma openen met iedereen in BCC (dan zonder naam in de tekst), of per klant een mail klaarzetten. Bij een klant kun je *Geen mailings sturen* aanvinken (Gegevens). Stuur mailings alleen aan klanten die daar toestemming voor gaven (AVG). Onder elke mailing staat automatisch een afmeldlink.
- **Zwarte lijst**: op de klantpagina *🚫 Op de zwarte lijst* (met een reden, alleen voor de salon). Die klant kan dan niet meer online boeken of zich op de wachtlijst zetten (herkend aan het e-mailadres of het mobiele nummer) en krijgt de melding om de salon te bellen. In de klantenlijst en bij het kiezen van een klant staat *zwarte lijst*; maak je zelf een afspraak voor zo'n klant, dan krijg je een waarschuwing. Opheffen kan op de klantpagina.
- **Slepen in de weekweergave**: een afspraak kun je over de hele week slepen, naar elke dag.
- **Verplaatsen door een plek in de agenda te kiezen**: open een afspraak en kies *↔ Verplaatsen: kies een nieuwe plek in de agenda*. Bovenin verschijnt een gele balk en de agenda gaat naar de weekweergave. Beweeg over de agenda: een stippelblok laat zien waar de afspraak komt (met de duur). Ga met ‹ › of *>>* naar een andere week, en klik op de nieuwe plek (ook bij een andere medewerker in de dagweergave). Bevestig bij *Afspraak naar deze tijd verplaatsen?*. Met *Stoppen* of Esc breek je af. Liever een lijst met vrije tijden? Kies in de balk *Vrije tijden in een lijst*.
- **Maandweergave**: knop *Maand* in de agenda. Per dag zie je wie er werkt (met de tijden), het aantal afspraken, gesloten dagen en vrije dagen. Klik op een dag om naar die dag te gaan.
- **Vooruit springen**: met *>>* naast de datum spring je vanaf vandaag 1, 2, … tot 12 weken vooruit.
- **Kleur per behandeling**: open een behandeling en kies een kleur (variaties krijgen de kleur van de hoofdbehandeling). Afspraken in de agenda krijgen die kleur. Bij *Instellingen → Agenda en online boeken* kies je of de agenda kleurt per behandeling of per medewerker.
- **Eerste vrije tijd zoeken**: bij een nieuwe afspraak zoekt *⚡ Eerste vrije tijd zoeken* de eerstvolgende vrije plekken voor de gekozen behandeling (bij iedereen, of alleen bij één medewerker). Klik een tijd en datum, tijd en medewerker staan ingevuld.
- **Tijdstappen online boeken**: bij *Instellingen → Agenda en online boeken* stel je in om de hoeveel minuten een klant online kan kiezen (5 t/m 120, bv. 15, 30 of 45). Per medewerker kan het anders: open de medewerker en vul *Tijdstappen online* in (leeg = die van de salon). Met 45 minuten ziet de klant bij die medewerker 09:00, 09:45, 10:30, …
- **Pauzes** (*Behandelingen → ☕ Pauzes*): met *+ Pauze* zet je een vaste pauze in de agenda. Kies een snelle keuze (koffie 10:30, lunch 12:30, thee 15:30) of vul zelf omschrijving, begintijd en duur in; kies de dagen (ma t/m zo), voor wie (één of meer medewerkers), herhaling (elke week, om de week, elke 4 weken of eenmalig), vanaf wanneer en eventueel tot wanneer. Meerdere pauzes per dag kan: voeg ze gewoon apart toe. In de lijst staan de pauzes per medewerker (bv. *Lunchpauze 12:30–13:00, elke week op di, wo, do, vr*); klik om tijd, duur of dagen te wijzigen of de pauze te verwijderen. De pauze staat als blok in de agenda en is online niet te boeken; in het rooster zie je hem ook (☕). Eén dag overslaan of verschuiven: klik in de agenda op die pauze en kies voor alleen die dag, die dag en alle volgende, of de hele reeks. Plan je zelf een afspraak in de pauze, dan krijg je een waarschuwing.
- **Inwerktijd in de agenda**: een afspraak met inwerktijd staat als twee delen (*1/2* en *2/2*), allebei met de naam, de behandeling en de tijden, in de kleur van de medewerker en verbonden door een stippellijn met de inwerktijd erop. De tijd ertussen is vrij: daar kun je in klikken om een afspraak te maken.
- **Categorieën en volgorde van behandelingen**: bij *Behandelingen → Categorieën aanpassen* (naast *+ Behandeling*) hernoem, sorteer, voeg toe en verwijder je categorieën (bij verwijderen kies je waar de behandelingen heen gaan). Behandelingen zet je op volgorde door ze aan het handvat ⋮⋮ te slepen, ook naar een andere categorie; de variaties gaan mee. Die volgorde geldt voor de boekingspagina, de kassa en de lijsten. (Het oude veld *Volgorde* is daarmee vervallen.)
- **Klant kiezen**: overal waar je een klant kiest (afspraak, kassa, wachtlijst, factuur) kun je zoeken op naam, telefoon of e-mail, of door het hele klantenbestand scrollen; de lijst laadt vanzelf bij. In de kassa en bij een factuur verschijnt de lijst als je in het zoekveld klikt.
- **Rapportage** (hoofdscherm *Rapportage*):
  - **Omzet en btw**: per maand, kwartaal of jaar de omzet incl. en excl. btw, de btw per tarief (9%, 21%) en het btw-totaal, apart wat via facturen ging, en de fooi. Bovenaan de totalen; de huidige maand/het huidige kwartaal is gemarkeerd. Met *⬇ Excel* download je het overzicht (handig voor de btw-aangifte). Omzet telt kassabonnen en facturen (op factuurdatum), na korting en creditbonnen; verkochte cadeaubonnen tellen pas mee als ze besteed worden.
  - **Inzichten** over een gekozen periode (deze week, deze of vorige maand, dit kwartaal, dit of vorig jaar, laatste 30/90 dagen of zelf kiezen): aantal afspraken (en hoeveel online), omzet (behandelingen en producten), gemiddelde omzet per klant, gemiddelde bon, nieuwe en terugkerende klanten, annuleringen en no-shows; de meest geboekte behandelingen, de populairste behandelingen op omzet, de meest verkochte producten, de drukste momenten (per weekdag en uur, plus de drukste dag en datum), omzet en afspraken per medewerker, en de beste klanten.
- **Prijzen wijzigen op een datum**: *Instellingen → Prijswijzigingen* (eigen tabblad, met alle huidige en geplande prijzen van behandelingen en producten, en wat er eerder is gewijzigd) → *Nieuwe prijswijziging…*: kies de ingangsdatum (vandaag = meteen) en *Behandelingen*, *Producten* of allebei. Dan:
  - **Prijzen invullen**: per behandeling of product een nieuwe prijs (leeg = blijft gelijk), met een zoekveld.
  - **Prijslijst uploaden**: een Excel- of CSV-bestand met naam, artikelnummer of barcode en de prijs (bv. de nieuwe lijst van de leverancier). De prijzen worden ingevuld; je ziet wat niet gevonden is. Met *Huidige prijzen downloaden* krijg je een Excel met alle prijzen en een lege kolom *Nieuwe prijs*: invullen en weer uploaden.
  - **Alles met een percentage**, met afronden op 10 of 50 cent of hele euro's.

  Je ziet eerst oud en nieuw. Tot de ingangsdatum gelden de huidige prijzen; in de lijsten (behandelingen, producten) staat *→ € 45,00 per 01-01-2027*. Op de ingangsdatum gaan de nieuwe prijzen vanzelf in, ook in de productlijst en de kassa. Een geplande wijziging is te annuleren.
- **Instellingen in tabbladen**: Salon, Uiterlijk, Agenda en online boeken, Berichten, Wachtlijst, Kassa, Online betalen, Prijswijzigingen en Export. (Behandelingen en categorieën beheer je in het hoofdscherm *Behandelingen*.)
- **Uiterlijk**: kies de kleur van de menubalk (kleurkiezer of voorbeelden). Bij een donkere kleur wordt de tekst vanzelf wit. In de donkere modus krijgt de balk dezelfde kleur: een donkere kleur blijft precies zo, een lichte kleur wordt een donkere tint van dezelfde kleur.
- **Logo**: bij *Instellingen → Salon* upload je een logo (wordt verkleind tot max. 480 × 160 px). Het staat bovenaan de boekingspagina, de afspraak- en betaalpagina, en bovenaan elke e-mail die de server verstuurt (die e-mails zijn nu ook opgemaakt, met klikbare links).
- **Export voor de boekhouder**: *Instellingen → Export*: kies een periode (vorige maand, kwartaal, jaar of zelf) en download een Excel-bestand met de tabbladen *Overzicht* (omzet, btw per tarief, betaalwijzen, fooi, cadeaubonnen), *Bonnen* (per bon totaal, excl. btw, btw per tarief, betaalwijze), *Bonregels*, *Per dag*, *Dagafsluitingen* en (als die er zijn) *Facturen*. Of de bonnen als CSV (met puntkomma's, opent goed in Nederlandse Excel en in de meeste boekhoudpakketten).
- **Online betalen** (Mollie, zie *Online betalen met Mollie* hieronder):
  - **Aanbetaling bij online boeken**: bij *Instellingen → Online betalen* zet je de aanbetaling aan, voor alleen nieuwe klanten of voor iedereen, als vast bedrag of als percentage van de prijs. Op de boekingspagina ziet de klant vóór het bevestigen hoeveel het is. Na het bevestigen gaat de klant naar de betaalpagina (iDEAL, Bancontact, creditcard, …). Betaalt de klant niet binnen de ingestelde tijd (standaard 30 minuten), dan vervalt de afspraak en komt de plek weer vrij. *Nieuwe klant* betekent: nog nooit geweest en geen andere vaststaande afspraak. In de agenda staat *aanbetaling open* of *✓ € 10,00 vooraf*.
  - **Verrekenen in de kassa**: reken je af voor een klant met een betaalde aanbetaling (of betaalverzoek), dan staat er een knop *Online betaald € 10,00*. Die zet het bedrag op de bon; de rest betaalt de klant met pin of contant. Een online betaling kan maar op één bon. In de dagafsluiting en de export staat het als *online*.
  - **Betaalverzoek**: op de klantpagina *💶 Betaalverzoek sturen*: bedrag en omschrijving, per e-mail of WhatsApp. De klant krijgt een betaallink. Je ziet de status (open, betaald, …) in hetzelfde venster en in de geschiedenis van de klant; een open verzoek kun je intrekken of de link kopiëren.
  - **Eigen betaallink (bank-app, zonder Mollie)**: maak in je bank-app een betaalverzoek of paylink (bijvoorbeeld *Rabo Smart Pay* of *Tikkie*) en plak die bij het betaalverzoek in *Eigen betaallink*. De klant krijgt dan jouw link. Of er betaald is, ziet de site niet: dat zie je in je bank-app; klik dan op *betaald*. Daarna kun je het bedrag in de kassa verrekenen. Dit werkt ook zonder Mollie.
  - Een aanbetaling **terugstorten** (bijvoorbeeld als de klant op tijd annuleert): open de afspraak in de agenda en kies *Terugstorten* bij de aanbetaling. Een deel mag ook; de rest kan later. Alleen de eigenaar kan dit, het gaat via Mollie terug naar de rekening van de klant en het staat in de klantgeschiedenis en het logboek. Is de aanbetaling al op een bon verrekend, doe dan een retour in de kassa. Betaald via je eigen betaallink? Dan stort je zelf terug via je bank.

- **Facturen** (*Kassa → Facturen*): maak een factuur voor een behandeling, product of een vrije regel, voor een klant uit het bestand of voor iemand anders (bedrijf, naam, adres, e-mail, kenmerk of btw-nummer). Aantal, prijs, korting en btw per regel; nummering per jaar (F2026-0001, …); betaaltermijn (standaard 14 dagen). Een product op een factuur gaat van de voorraad af.
  - **Concept (tussentijds opslaan)**: met *Concept opslaan* bewaar je een factuur die nog niet af is. Een concept heeft nog geen factuurnummer, telt niet mee in de omzet en kan nog niet gemaild of betaald worden; de klant ziet hem ook niet via de link. Je vindt concepten onder *Facturen → Concepten* (en bij de klant); klik erop om verder te gaan. Je kunt alles nog aanpassen, het concept verwijderen, of met *Factuur maken* definitief maken: dan krijgt hij het volgende nummer (en de datum van vandaag als het concept ouder is) en kun je hem versturen. **Producten op een concept gaan meteen van de voorraad** (zo raakt de salon ze niet kwijt aan een andere klant). Pas je het aantal aan, dan schuift de voorraad mee; verwijder je het concept, dan komen ze terug.
  - **Niet zomaar kwijt**: klik je naast de factuur, op ×, op *Annuleren* of druk je op Esc terwijl je iets hebt ingevuld, dan vraagt de site wat je wilt: *Opslaan als concept*, *Weggooien* of *Verder bewerken*. Ook de browser waarschuwt als je de pagina sluit of herlaadt.
  - De factuur zelf is een nette pagina met je logo, gegevens, btw per tarief en *overmaken naar (IBAN) o.v.v. het factuurnummer*. *Mailen* stuurt de klant een mail met de link; *Link kopiëren* om hem zelf te sturen.
  - **Waar staan de facturen?** In de database van de site (bij de demo: alleen in je eigen browser), dus altijd terug te vinden onder *Kassa → Facturen* en bij de klant. Daarnaast bewaar je met **⬇ Pdf opslaan…** een echt pdf-bestand (A4, met je logo) waar je wilt, bijvoorbeeld in een map voor de boekhouding. In Chrome en Edge vraagt de site waar het bestand moet komen en onthoudt hij de laatst gekozen map; andere browsers zetten het in je downloadmap (of vragen het, als je dat in de browser hebt ingesteld). Bij het maken van een factuur kun je aanvinken dat meteen gevraagd wordt waar de pdf moet komen. Ook de klant kan op de factuurpagina de pdf downloaden. Het logo stel je in bij *Instellingen → Salon*.
  - Met Mollie kan de klant vanaf de factuur meteen online betalen; de factuur gaat dan vanzelf op betaald. Je kunt ook een eigen betaallink (Rabo Smart Pay, Tikkie) op de factuur zetten.
  - *Op betaald zetten* met bank, pin, contant of betaallink en de datum; *Toch niet betaald* zet hem weer open. Een factuur wijzig of verwijder je niet: met *Creditfactuur maken* draai je hem terug (zelfde nummering, de voorraad komt terug).
  - In de lijst: open, betaald, concepten of alle facturen, het openstaande bedrag en wat over de vervaldatum is. Bij de klant staan de facturen onder *Facturen*.
  - IBAN, betaaltermijn, tekst onderaan en de factuurmail stel je in bij *Instellingen → Kassa*.

**Medewerker verwijderen**: in het formulier van de medewerker. Zonder afspraken of bonnen wordt de medewerker echt verwijderd, samen met het rooster. Met historie wordt de medewerker op inactief gezet en stopt het rooster, zodat de agenda en de bonnen blijven kloppen. Staan er nog afspraken vanaf vandaag, dan moeten die eerst verzet of geannuleerd worden.

**Donkere modus**: met de knop ☾ / ☀ rechtsboven (in de agenda en op de boekingspagina). Fris nachtblauw met een vrolijke framboosroze accentkleur. De keuze wordt per apparaat onthouden; zonder keuze volgt de site de instelling van het apparaat.

Btw-tarieven staan standaard op 9% voor behandelingen (kappersdiensten) en 21% voor producten. Dat is per behandeling en per product aan te passen. Laat je boekhouder dit even nakijken.

Online boekingen en afspraken van de salon zitten in dezelfde agenda, dus een tijd die de salon vult is online niet meer te boeken. Een afspraak zonder klant werkt als blokkade (eenmalig); voor een vaste pauze gebruik je een *terugkerende pauze* (in het rooster).

- **Mijn afspraken** (`/mijn-afspraken.html`, link bovenaan de boekingspagina): de klant ziet alle komende afspraken en de laatste 5 eerdere, en kan ze zelf **verzetten** (andere dag/tijd, standaard bij dezelfde medewerker) of **annuleren**. Dat kan tot **48 uur** van tevoren (instelbaar bij *Instellingen → Online boeken*); daarna staat er dat de klant moet bellen, met het telefoonnummer. Inloggen gaat zonder wachtwoord: de klant vult het e-mailadres in en krijgt een persoonlijke link per mail (max. 3 per uur). Die link staat ook in de **bevestigingsmail** na het boeken (`{mijn_afspraken}`). Om veiligheidsredenen gaat de link alleen per mail; de pagina laat nooit zien of een e-mailadres bekend is. In de demo (geen mail) wordt de link direct getoond.
- **Bevestigingsmail**: na online boeken automatisch (als SMTP is ingesteld, *Instellingen → Berichten → Bevestiging per e-mail*). In de agenda zet je bij een nieuwe afspraak het vinkje *Bevestiging mailen*.
- **Afspraak verplaatst**: sleep je een afspraak in de agenda naar een andere dag/tijd (of wijzig je die in het venster), dan vraagt de site of de klant een bericht krijgt. Je ziet eerst de mail (was/nu, nieuwe datum en tijd, link naar Mijn afspraken), kunt hem aanpassen en hij gaat pas weg als je op *Versturen* klikt. Zonder SMTP open je hem in je mailprogramma of via WhatsApp.
- **Strakke agenda (geen gaten)**: online ziet de klant standaard alleen tijden die direct aansluiten op het begin of einde van de werkdag, een pauze of een andere afspraak (ook op de inwerktijd van een kleuring), en die geen *dood gat* achterlaten: een rest kleiner dan het kleinste gat (standaard 30 min). Voorbeeld: werkdag 09:00–17:00, afspraak 10:30–12:00, knippen 45 min → 09:00, 09:45, 12:00 en 16:15. Is er op een dag geen aansluitende tijd meer, dan komen tijden zonder dood gat erbij (en als het echt niet anders kan, aansluitende tijden met een klein gat). Op een lege dag alleen het begin van de ochtend en van de middag (einde van de pauze, anders 13:00). Kies je *Slim*, dan komen de tijden zonder dood gat er al bij als een medewerker op die dag minder aansluitende tijden heeft dan het ingestelde aantal (standaard 3). Aan/uit en de minuten bij *Instellingen → Agenda en online boeken*. Geldt voor online boeken, verzetten in Mijn afspraken en de wachtlijst; in de agenda plan je zelf altijd elke tijd in.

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
| `ADMIN_PASSWORD` | Gedeeld wachtwoord voor `/admin`, alleen zolang de salon nog geen accounts heeft (zie *Accounts*) |
| `SESSION_SECRET` | Lange willekeurige tekst voor de inlogcookie (verplicht in productie) |
| `PORT` | Poort, standaard 3000 |
| `DB_PATH` | Pad naar de database, standaard `./data/salon.db` |
| `TZ_SALON` | Tijdzone van de salon, standaard `Europe/Amsterdam` |
| `PUBLIC_URL` | Adres van de site voor links in berichten, bv. `https://afspraak.jouwsalon.nl` (anders het adres waarmee de agenda geopend is) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Berichten (wachtlijst, herinneringen, no-show, mailing) automatisch per e-mail versturen (zie hieronder) |
| `MAIL_SECRET_KEY` | Sleutel waarmee wachtwoorden van eigen mailservers van salons versleuteld worden (standaard: `SESSION_SECRET`) |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_TEMPLATE`, `WHATSAPP_LANG` | Berichten (wachtlijst, herinneringen, uitloop) automatisch via WhatsApp versturen (zie hieronder) |
| `MOLLIE_API_KEY` | Online betalen via Mollie voor de eerste salon (andere salons: sleutel bij *Instellingen → Online betalen*) |
| `PLATFORM_PASSWORD` | Wachtwoord voor het platformbeheer op `/platform/` (meerdere salons, zie hieronder) |
| `PLATFORM_DOMAIN` | Hoofddomein voor salons op een subdomein, bv. `kapperagenda.nl` → `bella.kapperagenda.nl` |
| `BACKUP_KEY` | Wachtwoordzin om back-ups te versleutelen. Bewaar hem ook buiten de server: zonder deze zin is een back-up niet terug te zetten |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`, `BACKUP_S3_REGION`, `BACKUP_S3_PREFIX` | Back-ups ook naar externe opslag (zie *Back-ups*) |
| `BACKUP_HOUR`, `BACKUP_KEEP_LOCAL`, `BACKUP_KEEP_DAYS` | Uur van de nachtelijke back-up (3), aantal kopieën op de server (14), dagen extern bewaren (30) |

### Accounts

Iedereen logt in met een eigen e-mailadres en wachtwoord. Bij *Instellingen → Accounts* maak je accounts aan en kies je de rol:

- **Eigenaar**: alles.
- **Medewerker**: agenda, kassa, klanten, producten en rooster. Geen rapportage, instellingen, export, accounts, en geen wijzigingen aan medewerkers, behandelingen en prijzen. Dat wordt ook door de server afgedwongen.

Een nieuw account krijgt een link om zelf een wachtwoord te kiezen (7 dagen geldig, één keer te gebruiken). Met e-mail ingesteld gaat die link per mail; anders kopieer je hem en stuur je hem zelf, bijvoorbeeld via WhatsApp. Koppel een account aan een medewerker, dan staat die vooraf ingevuld bij *Wie werkt er?*. *Wachtwoord vergeten?* op het inlogscherm stuurt een link die 2 uur werkt. Na 10 foute pogingen moet je een kwartier wachten.

**Overstappen:** zolang er geen accounts zijn, log je in met `ADMIN_PASSWORD`. Maak dan eerst een account voor jezelf (het eerste account is altijd eigenaar) en kies via de link je wachtwoord. Vanaf dat moment werkt het gedeelde wachtwoord niet meer.

Antwoordt een klant op een e-mail, dan gaat het antwoord naar het *E-mailadres van de salon* (Instellingen → Salon). De afzender is `MAIL_FROM` met de naam van de salon ervoor.


### Berichten instellen (wachtlijst, herinneringen, mailing)

Zonder instellingen werkt de wachtlijst ook: berichten staan dan klaar om met één klik zelf te versturen.

**E-mail**: gebruik de SMTP-gegevens van je mailprovider of van een verzenddienst (bijvoorbeeld Brevo, Mailgun of het mailadres van je eigen domein). Vul `SMTP_HOST` (bv. `smtp-relay.brevo.com`), `SMTP_PORT` (meestal 587), `SMTP_USER`, `SMTP_PASS` en `MAIL_FROM` (bv. `Anouk Sahner <afspraken@jouwsalon.nl>`) in.

**Mailen vanaf het eigen adres van de salon**: standaard gaan alle mails via de mailserver van het platform (`SMTP_...`), met de naam van de salon als afzender en het e-mailadres van de salon als antwoordadres. Wil een salon dat klanten mail krijgen van bijvoorbeeld `info@salonbella.nl`, dan vult de eigenaar bij *Instellingen → Berichten → Mailen vanaf je eigen e-mailadres* de gegevens van de eigen mailbox in. Voor Strato, TransIP en Gmail staan server en poort al klaar (bij Gmail een *app-wachtwoord* gebruiken). Na *Opslaan en testmail sturen* maakt de server verbinding, logt in en stuurt een testmail; pas als dat lukt, gaan mails aan klanten via de eigen mailserver.

- Het wachtwoord wordt versleuteld opgeslagen (AES-256-GCM) met `MAIL_SECRET_KEY`, of met `SESSION_SECRET` als die niet is ingesteld. Verander je die sleutel, dan moet de salon het wachtwoord opnieuw invullen.
- Werkt de eigen mailserver later niet meer (wachtwoord gewijzigd, server onbereikbaar), dan gaat de mail toch weg via de mailserver van het platform, en ziet de salon boven de agenda een melding met de reden en een knop naar de instellingen. Lukt het later weer, dan verdwijnt de melding vanzelf.
- *Uitzetten* wist het opgeslagen wachtwoord; de mails gaan dan weer via het platform.

**WhatsApp**: automatisch versturen kan alleen via de **WhatsApp Business Platform (Cloud API)** van Meta, niet via de gewone WhatsApp-app. Je hebt een Meta Business-account nodig met een telefoonnummer dat nog niet in de WhatsApp-app gebruikt wordt, en Meta rekent per gesprek (enkele centen). Een bericht dat de salon begint moet een door Meta goedgekeurd **sjabloon** zijn: maak in WhatsApp Manager een sjabloon (categorie *Utility*, taal Nederlands) met als tekst alleen `{{1}}`, of een eigen tekst met `{{1}}` erin; het hele bericht (wachtlijst, herinnering, uitloop) komt op die plek. Vul daarna `WHATSAPP_TOKEN` (een permanente toegangstoken), `WHATSAPP_PHONE_ID` (de *Phone number ID*), `WHATSAPP_TEMPLATE` (naam van het sjabloon) en eventueel `WHATSAPP_LANG` (standaard `nl`) in. Dit is nog niet met een echt account getest; probeer het eerst met je eigen nummer op de wachtlijst.

Na een herstart laat de server in het log zien welke kanalen aan staan; in de agenda zie je het bij Instellingen → Wachtlijst. Mislukt een bericht, dan probeert de server het nog een paar keer en staat het daarna als *mislukt* onder Berichten, met de reden en een knop om het zelf te versturen.

### Online betalen met Mollie

Online betalen loopt via [Mollie](https://www.mollie.com), een Nederlandse betaaldienst. De salon heeft dan geen aparte koppeling met de eigen bank nodig: Mollie ontvangt de betaling (iDEAL, Bancontact, creditcard, Apple Pay, …) en stort het geld door naar de bankrekening van de salon. Mollie rekent per betaling een klein bedrag (iDEAL rond de € 0,30); er is geen abonnement.

1. Maak een account op mollie.com en rond de controle van je bedrijf af (KvK, bankrekening).
2. Kopieer in het Mollie-dashboard bij *Developers → API keys* de **test-sleutel** (`test_...`).
3. Zet die als `MOLLIE_API_KEY` bij de server (bij Railway: *Variables*), en zet `PUBLIC_URL` op het adres van de site (bv. `https://afspraak.jouwsalon.nl`). Mollie meldt via dat adres dat er betaald is (de webhook `/api/mollie/webhook`).
4. Herstart. Het log meldt *Online betalen (Mollie): aan (testmodus)* en bij *Instellingen → Online betalen* staat *gekoppeld in de testmodus*. Zet de aanbetaling aan en boek zelf een afspraak: op de testpagina van Mollie kies je of de betaling lukt.
5. Werkt alles, vervang de sleutel door de **live-sleutel** (`live_...`).

Zonder `MOLLIE_API_KEY` wordt er nooit een aanbetaling gevraagd, ook als die aan staat. In de demo op GitHub Pages wordt het betalen nagebootst (daar staat de aanbetaling voor nieuwe klanten aan): op de betaalpagina kies je *Betaling gelukt* of *mislukt*.

### Privacy (AVG)

Bij *Instellingen → Privacy* (alleen de eigenaar):

- **Link naar de privacyverklaring**: staat onderaan de boekingspagina en bij het formulier. Een voorbeeld om aan te passen staat in [docs/privacyverklaring-voorbeeld.md](docs/privacyverklaring-voorbeeld.md).
- **Bewaartermijn**: klanten die zo lang niet geweest zijn, worden elke nacht automatisch gewist (naam, contactgegevens, notities, kleurrecepten, geschiedenis). Afspraken en bonnen blijven zonder naam bewaard voor de boekhouding. Klanten op de zwarte lijst of met een geplande afspraak blijven staan. Je ziet vooraf hoeveel klanten eronder vallen.
- **Logboek**: wie wanneer inlogde (ook mislukte pogingen), klantgegevens bekeek, wijzigde, exporteerde of verwijderde, mailings verstuurde, de export voor de boekhouder maakte, instellingen of accounts wijzigde en back-ups terugzette. Twee jaar bewaard.

**Inzageverzoek:** open de klant en kies *Gegevens exporteren*: een bestand met alles wat er van die klant is vastgelegd. **Mailings** krijgen automatisch een afmeldlink; wie zich afmeldt krijgt geen mailings meer, wel berichten over eigen afspraken.

Wie dit aan meerdere salons aanbiedt: zie [docs/avg-checklist.md](docs/avg-checklist.md) (verwerkersovereenkomst, subverwerkers, datalekken).

### Welke medewerker doet welke behandeling

Bij *Behandelingen* open je een behandeling en vink je bij **Wie doet deze behandeling?** aan wie hem doet (standaard iedereen). Online kan de klant dan alleen die medewerkers kiezen, *Geen voorkeur* zoekt alleen bij hen, en de vrije tijden en de wachtlijst houden er rekening mee. Variaties volgen de behandeling erboven. In de agenda kun je zelf nog steeds iedereen inplannen.

### Boeken op je eigen website (inbouwcode)

Bij *Instellingen → Agenda en online boeken → Op je eigen website* staan de codes om te kopiëren. Plak er een op je eigen site: bij WordPress in een blok *Eigen HTML*, bij Wix via *Insluiten → Code insluiten*, bij Squarespace in een *Code*-blok.

```html
<!-- De boekingspagina op de plek van de code -->
<script src="https://JOUW-ADRES/embed.js" async></script>

<!-- Of: een knop rechtsonder die het boeken in een venster opent -->
<script src="https://JOUW-ADRES/embed.js" data-button="Afspraak maken" async></script>
```

| Optie | Wat |
|---|---|
| `data-page="mijn-afspraken"` | *Mijn afspraken* (zien, verzetten, annuleren); ook `wachtlijst` |
| `data-button="Afspraak maken"` | knop met venster in plaats van een ingebouwde pagina |
| `data-target="#boeken"` | in dit element in plaats van op de plek van de code (bij een knop: de knop staat daar, niet zwevend) |
| `data-theme="light"` | `light` of `dark`; standaard zoals de bezoeker het heeft ingesteld |
| `data-lang="en"` | `nl` of `en`; standaard de taal van de browser |
| `data-color="#9c5f4a"` | kleur van de knop |

Het kader groeit mee met de inhoud, dus geen tweede schuifbalk. De balk met de salonnaam wordt in het kader rustig (de site heeft al een eigen kop). Online betalen opent in het hele venster, want betaalpagina's mogen niet in een kader; na het betalen komt de klant op de betaalpagina van het boeksysteem. Kan je site geen scripts aan, gebruik dan gewoon een link of knop naar het adres van de boekingspagina. De beheerpagina's kunnen niet in een andere site worden ingebouwd (beveiliging).

### Klantenstop (alleen bestaande klanten online)

Bij *Instellingen → Klantenstop* zet je met één vinkje een stop op nieuwe klanten, zodat vaste klanten voorrang houden als de agenda volloopt.

- **Einddatum (optioneel)**: tot en met die dag geldt de stop, daarna gaat hij vanzelf weer open.
- **Wat de klant ziet**: de boekingspagina begint al met *Ben je al eerder bij ons geweest?*. Kiest iemand *Nee, ik ben nieuw*, dan verschijnt meteen jouw melding (zelf aan te passen), met een knop om de salon te WhatsAppen (bij een mobiel nummer bij *Salon*) of te bellen.
- **Niet te omzeilen**: bij het boeken (en bij aanmelden voor de wachtlijst) controleert de server of het e-mailadres of telefoonnummer echt in je klantenbestand staat (telefoonnummers ook in een andere schrijfwijze, zoals +31 6…). Zo niet, dan gaat de boeking niet door en krijgt ze dezelfde melding.
- **Alleen voor bepaalde behandelingen**: kies *Alleen de aangevinkte behandelingen*, bv. de grote kleurbehandelingen. Nieuwe klanten zien die dan als *nu niet voor nieuwe klanten*; knippen kunnen ze gewoon boeken.
- **Uitzondering**: zelf kun je in de agenda altijd een nieuwe klant inboeken. Of maak bij *Persoonlijke link* een link die één keer werkt (standaard 14 dagen geldig) en stuur die via WhatsApp: wie hem opent, kan als nieuwe klant boeken. In de lijst zie je of en door wie hij gebruikt is, en je kunt hem intrekken.

### Agenda ververst vanzelf

Verzet of annuleert een klant een afspraak via de link in de mail, boekt iemand online, of past een collega iets aan op een ander apparaat, dan staat het binnen een paar seconden in de open agenda, zonder verversen. De agenda vraagt daarvoor elke 5 seconden aan de server of er iets veranderd is (een heel klein verzoek) en laadt alleen dan opnieuw. Dat gebeurt alleen als de agenda zichtbaar open staat: niet op een ander tabblad (kassa, klanten), niet als het venster op de achtergrond staat, en niet tijdens het slepen van een afspraak.

### Open bonnen op alle apparaten

Een bon die nog niet is afgerekend wordt binnen een paar tellen op de server bewaard. Zo zie je hem op elk apparaat van de salon (laptop, telefoon, tablet), ook na verversen:

- Bovenaan de bon staat de rij **Open bonnen**: elke bon met de naam van de klant (of het eerste product) en het bedrag. Tik op een bon om ermee verder te gaan; met **+ Nieuwe bon** begin je een volgende, de huidige blijft bewaard. Handig met meerdere klanten tegelijk in de stoel.
- Wijzig je een bon op het ene apparaat, dan ziet het andere apparaat dat binnen een paar seconden (niet terwijl je daar iets aan het typen bent). Wijzigen twee apparaten tegelijk dezelfde bon, dan krijgt de tweede de melding *Deze bon is net op een ander apparaat gewijzigd* en de nieuwste versie.
- **Afrekenen** op het ene apparaat haalt de bon weg bij alle apparaten. *Leegmaken* verwijdert hem ook.
- Afrekenen vanuit de agenda: staat die afspraak al op een open bon, dan ga je naar die bon.
- Open bonnen die 14 dagen niet gewijzigd zijn, worden opgeruimd.

### Telefoon als barcodescanner

In *Kassa → Afrekenen* staat naast het zoekveld de knop **📷 Scan product**. Die opent de achtercamera; houd de barcode (EAN) in het kader en het product komt op de bon (piepje en trilling). Herkennen gebeurt in de browser zelf: Chrome op Android heeft daar een ingebouwde functie voor, op de iPhone en elders wordt `zxing` gebruikt (meegeleverd, geen internet nodig). Lukt de camera niet, typ dan de cijfers onder de barcode in het veld onderaan.

- **Op deze bon**: je scant en rekent af op hetzelfde apparaat, bv. met de webcam van de laptop. Na een goede scan gaat het scanscherm vanzelf dicht en sta je weer bij de bon.
- **Spiegelen**: het beeld van een webcam (naar je toe) wordt gespiegeld, zodat het product meebeweegt zoals in een spiegel en makkelijk in het kader komt. De achtercamera van een telefoon niet. Met de knop *⇋ Spiegelen* zet je het zelf om; dat wordt onthouden.
- **Naar de kassa**: je scant met je telefoon, en het product komt op de bon die openstaat op de kassa (bv. de Surface). De kassa kijkt elke paar seconden of er iets gescand is en meldt "📱 Gescand: …". Op de telefoon zie je in het scanscherm of er een kassa openstaat (*✓ Kassa gevonden: Windows-computer*) of niet (*⚠ Geen kassa gevonden*: open dan op de laptop *Kassa → Afrekenen* en laat dat scherm openstaan). Heb je op de telefoon nog niet zelf gekozen en staat er een kassa open, dan staat de scanner vanzelf op *Naar de kassa*; staat hij op *Op deze bon* terwijl er een kassa openstaat, dan meldt hij dat. Beide apparaten moeten ingelogd zijn op hetzelfde salonadres. (Dit werkt via de server; in de demo op GitHub Pages heeft elk apparaat zijn eigen gegevens, dus daar kan het niet tussen twee apparaten.)
- **Onbekende barcode**: kies *Bestaand product koppelen* om met zoeken en scrollen een product uit je voorraad te kiezen; de barcode wordt dan aan dat product gekoppeld (verder verandert er niets) en het gaat op de bon. Of kies *Nieuw product* voor een formulier (naam, verkoopprijs, inkoopprijs, voorraad, categorie); opslaan zet het bij *Producten* en op de bon.
- **Voorraad**: gaat er bij het afrekenen af, zoals altijd (niet al bij het scannen, zodat een product dat van de bon gaat de voorraad niet verstoort).
- De camera werkt alleen via **https** (dus op je echte adres; `http://` werkt alleen op de computer zelf).

### Volgende afspraak plannen bij het afrekenen

Rekent een klant af, dan staan op de bon en in het venster *Betaald* (met *Bon printen*) de knoppen **+2**, **+4**, **+6**, **+8** en **+10 weken** en **Zelf kiezen**. Vooraan, met een ★, staat haar eigen termijn: de *vaste tussenperiode* van de klant als die is ingevuld, anders de tijd tussen haar laatste twee bezoeken. Eén tik:

- de agenda springt naar die week, bij dezelfde medewerker; het rooster (ook diensten om de week) telt mee;
- de behandeling(en) van vandaag staan klaar, met de duur en inwerktijd die ze vandaag hadden; stond er geen afspraak uit de agenda op de bon, maar wel een klant met een behandeling, dan staat die behandeling klaar met haar gewone duur;
- handige, aansluitende tijden in die week worden groen gemarkeerd (zoals de strakke/slimme agenda online). ★ = op haar vaste dag, zo dicht mogelijk bij haar gewone tijd (berekend uit haar vorige afspraken);
- klik op een gemarkeerde tijd (of een andere plek in de agenda) en bevestig. Met *‹ week* / *week ›* kijk je een week eerder of later; *Stoppen* of Esc breekt af.

Heeft de klant nog geen vaste tussenperiode, dan wordt die ingevuld met het gekozen aantal weken.

### Engelse versie (NL/EN-knop)

Zowel de boekingssite als de salonkant (agenda, kassa, instellingen…) zijn er ook in het Engels. Rechtsboven staat een knop **EN** / **NL** naast de knop voor donker/licht; de keuze wordt per browser onthouden. Wie nog niets gekozen heeft, krijgt Nederlands als de browser Nederlands als taal heeft, anders Engels.

- **Behandelingen**: geef bij *Behandelingen → behandeling bewerken* een *Naam in het Engels* en *Omschrijving in het Engels* op (ook per variatie). Leeg = de Nederlandse naam.
- **E-mails en WhatsApp-berichten** blijven Nederlands: die teksten stel je zelf in bij *Instellingen → Berichten*.
- **Hoe het werkt**: de site is in het Nederlands geschreven; in het Engels vertaalt `public/common.js` de teksten op de pagina met het woordenboek `i18n/en.tsv` (één regel per tekst: Nederlands, tab, Engels; `{0}`, `{1}` staan voor namen, getallen of datums). Tekst aanpassen of toevoegen: wijzig `i18n/en.tsv` en draai `npm run i18n`, dat maakt `public/i18n-en.js` opnieuw.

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

### Op de telefoon

Op een telefoon staat het menu van de agenda **onderin**: *Agenda, Kassa, Klanten, Producten* en *☰ Meer* (Behandelingen, Rooster, Medewerkers, Rapportage, Instellingen en de boekingspagina). Brede tabellen (klanten, producten, behandelingen) schuif je binnen hun eigen vak opzij; de pagina zelf blijft schermbreed.

**Afspraken verplaatsen op een aanraakscherm**: vegen over een afspraak scrolt gewoon door de agenda en verplaatst niets. Om te slepen houd je de afspraak even vast (± een halve seconde) tot hij oplicht en "loskomt"; daarna sleep je hem naar de nieuwe tijd of medewerker. Bij loslaten volgt nog de vraag *Afspraak naar deze tijd verplaatsen?*. Kort tikken opent de afspraak. Met de muis sleep je direct, zoals altijd.

## Logo en huisstijl van het platform

Het logo van HaarHub (het hh-monogram) staat in `brand/`: `logo-mark.svg` (het teken), `logo.svg` en `logo-licht.svg` (teken met naam, voor lichte en donkere achtergrond), `logo-mail.png` (voor e-mails), de favicons, app-iconen en `site.webmanifest`. De server biedt ze op elk adres aan onder `/brand/`. Het hoofdadres (inloggen, aanmelden) en platformbeheer gebruiken de HaarHub-kleuren uit `brand/brand.css` (donker blauwgrijs `#33354D`, lila `#B5B9EC`, violet `#5D60A8`, licht `#F3F4F9`); de pagina's van de salons houden hun eigen kleuren en logo.

## Online zetten (Render, Frankfurt)

De repo bevat `render.yaml`: daarin staat hoe Render de site bouwt (met het `Dockerfile`), in welke regio (Frankfurt) en met welke blijvende schijf (`/app/data`, voor alle databases).

1. Maak een account op [render.com](https://render.com) (inloggen met GitHub) en voeg een betaalmethode toe. Een betaald abonnement is nodig: de gratis versie heeft geen blijvende schijf en verliest alle gegevens bij een herstart.
2. Kies **New → Blueprint** en kies de repo `kapsalon-boeking`. Render leest `render.yaml` en vraagt om:
   - `BACKUP_KEY`: een lange wachtwoordzin voor de versleutelde back-ups. **Bewaar hem ook in je wachtwoordkluis**: zonder deze zin is een back-up niet terug te zetten.
   - `PLATFORM_PASSWORD`: wachtwoord voor `/platform/` (salons aanmaken en beheren).
   - `PLATFORM_DOMAIN`: het hoofddomein, bv. `kapperagenda.nl`.
   - `HUB_SIGNUP`: `aan` als salons zich zelf mogen aanmelden, anders leeg laten.
   `SESSION_SECRET` maakt Render zelf aan.
3. Klik **Apply**. Render bouwt de site (een paar minuten) en geeft een adres als `kapsalon-boeking.onrender.com`. Open `/platform/` op dat adres om te kijken of alles werkt.
4. **Domein koppelen**: open de service → **Settings → Custom Domains** en voeg toe: `kapperagenda.nl`, `www.kapperagenda.nl` en `*.kapperagenda.nl`. Render laat per domein zien welke DNS-records nodig zijn. Bij je domeinprovider (bv. Mijndomein) vul je die in; meestal:

   | Type | Naam | Waarde |
   |---|---|---|
   | A (of ALIAS) | `@` | het IP-adres dat Render noemt |
   | CNAME | `www` | `kapsalon-boeking.onrender.com` |
   | CNAME | `*` | `kapsalon-boeking.onrender.com` |
   | CNAME | `_acme-challenge` | het adres dat Render noemt (voor het https-certificaat van `*`) |

   Na het invullen kan het tot een paar uur duren voor alles groen is; https regelt Render zelf.
5. Eigen domein van een salon (bv. `afspraak.salonbella.nl`): voeg het bij Render toe als Custom Domain, laat de salon een CNAME naar `kapsalon-boeking.onrender.com` maken en vul het adres in bij die salon in `/platform/`. Let op: het aantal eigen domeinen per Render-abonnement is beperkt.

Elke push naar `main` zet automatisch een nieuwe versie online. Render maakt daarnaast elke dag zelf een kopie van de schijf; de eigen nachtelijke back-up (zie *Back-ups*) blijft aanbevolen, het liefst naar externe opslag.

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

Een andere host kan ook. Het `Dockerfile` werkt overal waar Docker draait (Render, Fly.io, een eigen VPS). Zorg daar ook voor een blijvende schijf op `/app/data`.

## Back-ups

Elke nacht (standaard om 3:00) maakt de server van elke salon een back-up: een samenhangende kopie van de database, ingepakt en met `BACKUP_KEY` versleuteld (AES-256). De laatste 14 blijven op de server in `data/backups/<salon>/`. Met externe opslag gaat er ook een kopie naar buiten; daar blijven ze 30 dagen, en van elke maand de eerste een jaar lang.

**Externe opslag** (aanrader: een back-up bij dezelfde partij helpt niet als die partij een probleem heeft). Elke S3-compatibele opslag werkt, bijvoorbeeld:

- *Cloudflare R2*: maak een bucket en een API-token met *Object Read & Write* voor die bucket. `BACKUP_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `BACKUP_S3_REGION=auto`. Kies bij de bucket de EU-jurisdictie.
- *Backblaze B2*: maak een bucket in de regio EU Central en een application key voor die bucket. `BACKUP_S3_ENDPOINT=https://s3.eu-central-003.backblazeb2.com`, `BACKUP_S3_REGION=eu-central-003`.

Zet daarnaast `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY` en `BACKUP_S3_SECRET_KEY`. Het log meldt bij het starten waar de back-ups heen gaan.

**In de salon:** bij *Instellingen → Beheer* (alleen de eigenaar) zie je wanneer de laatste back-up gelukt is, of hij versleuteld is en of externe opslag werkt. Je kunt er een back-up maken, alle gegevens als databasebestand downloaden en een back-up terugzetten (ook vanaf een gedownload bestand). Bij terugzetten wordt de huidige stand eerst zelf nog bewaard, en je moet de naam van de salon overtypen.

Railway kan daarnaast zelf back-ups van het volume maken (Volume → Backups).

## Meerdere salons

Eén server kan meerdere salons bedienen, elk met een eigen database (klanten, agenda, kassa, producten, accounts) en een eigen adres. De bestaande salon wordt automatisch de eerste (korte naam `salon`).

1. Zet `PLATFORM_PASSWORD` en open `/platform/`. Daar maak je een salon aan met naam, korte naam en de eigenaar. De eigenaar krijgt een link om een wachtwoord te kiezen. Een nieuwe salon begint met de standaardbehandelingen en de eigenaar als medewerker, zonder producten.
2. **Adres van de salon**, één van beide:
   - *Subdomein*: zet `PLATFORM_DOMAIN` (bv. `kapperagenda.nl`) en maak bij je domein een wildcard-record `*.kapperagenda.nl` naar de server. De salon staat dan op `bella.kapperagenda.nl`.
   - *Eigen domein van de salon*: de salon maakt bij de eigen domeinprovider een CNAME-record (bv. `afspraak.salonbella.nl`) naar het adres van de server. Vul dat adres in bij de salon in `/platform/` en voeg het bij Railway toe als *Custom Domain*.
3. De agenda staat op `/admin` van dat adres. Inloggen gebeurt per salon: een account van de ene salon werkt niet bij een andere.

In `/platform/` zie je per salon het aantal klanten, komende afspraken, accounts en de laatste back-up. Je kunt er een salon blokkeren (site en agenda niet bereikbaar), een nieuwe link voor de eigenaar maken, de Mollie-sleutel invullen en back-ups maken of downloaden.

Per salon apart: Mollie-sleutel (de eigenaar vult hem zelf in bij *Instellingen → Online betalen*), naam en antwoordadres in e-mails. Gedeeld: de e-mailserver (`SMTP_...`, `MAIL_FROM`; een salon kan ook een eigen mailserver instellen, zie *Berichten instellen*) en WhatsApp (`WHATSAPP_...`). Lokaal proberen kan met `http://<korte naam>.localhost:3000`.

Zolang er maar één salon is, werkt elk adres zoals voorheen.

### Centrale inlogsite

Met `PLATFORM_DOMAIN` (bv. `kapperagenda.nl`) is het hoofdadres zelf de **centrale inlogsite**: iedereen logt daar elke dag in met e-mailadres en wachtwoord en komt meteen in de agenda van de eigen salon (op het adres van die salon). Wie accounts bij meer salons heeft, kiest eerst de salon. Op dit apparaat onthoudt de pagina de laatst gebruikte salons (*Verder waar je was*); inloggen blijft per salon 14 dagen geldig. *Wachtwoord vergeten* werkt ook vanaf hier.

- Hoe het werkt: het hoofdadres controleert het wachtwoord in de database van elke salon waar het e-mailadres een account heeft, en stuurt de browser met een eenmalig bewijs (2 minuten geldig) naar `<salon>/admin/sso`; de salon zet dan zelf de inlogcookie. Geblokkeerde salons doen niet mee.
- Optioneel: `HUB_NAME` (naam bovenaan, standaard *Kapperagenda*) en `HUB_CONTACT_EMAIL` (link *Nog geen account voor je salon?*).
- Ook `www.` voor het hoofdadres werkt. Lokaal proberen: met meer dan één salon is `http://localhost:3000` de centrale inlogsite.
- Inloggen op het adres van de salon zelf (`/admin`) blijft gewoon werken.

#### Salons melden zich zelf aan

Zet `HUB_SIGNUP=aan`, dan staat op de centrale inlogsite de knop *Nieuw hier? Meld je salon aan* (of ga direct naar `/#aanmelden`). De salon vult in: naam van de salon, webadres (voorgesteld uit de naam, met direct ✓ *Beschikbaar* of de reden waarom niet), eigen naam, e-mailadres en wachtwoord, en vinkt de voorwaarden aan. De salon wordt aangemaakt (met de standaardbehandelingen en de eigenaar als medewerker), maar staat eerst op *wacht op bevestiging*: de eigenaar krijgt een mail in de HaarHub-huisstijl (met logo) met een knop *E-mailadres bevestigen*. Die link werkt 7 dagen; daarna is de salon actief, start de proefperiode en gaat de eigenaar ingelogd naar de eigen agenda. Wie inlogt zonder te bevestigen, ziet *Check je mail* met een knop om de mail opnieuw te sturen. Zonder mailserver (lokaal testen) wordt de bevestiging overgeslagen en start de proefperiode meteen.

- In `/platform/` staat bij zo'n salon de notitie *Zelf aangemeld op … door …*; je kunt hem daar blokkeren.
- Rem op misbruik: hoogstens 3 aanmeldingen per uur per internetadres, hoogstens `HUB_SIGNUP_MAX_PER_DAY` (standaard 20) per dag op het hele platform, en een verborgen veld dat alleen robots invullen.
- `HUB_TERMS_URL` en `HUB_PRIVACY_URL`: links naar je algemene voorwaarden en verwerkersovereenkomst in het vinkje.
- `HUB_TRIAL_DAYS`: lengte van de proefperiode (standaard 30 dagen). `HUB_CONTACT_EMAIL`: adres waar salons naar kunnen mailen om door te gaan (in de mails, de balk en het slot-scherm, en als antwoordadres).

#### Proefperiode en abonnement

Elke salon heeft in `/platform/` een abonnement: *Gratis / eigen afspraak* (geen einddatum; zo starten salons die je zelf aanmaakt), *Proefperiode* (t/m een datum) of *Betaald* (t/m een datum). Met de knoppen *+14 dagen*, *+1 maand* en *+1 jaar* verleng je; een salon die wacht op bevestiging zet je met status *Actief* zelf aan.

- In de agenda staat tijdens de proefperiode een balk *Proefperiode: nog N dagen (t/m …)*; bij een betaald abonnement alleen de laatste 14 dagen.
- De eigenaar krijgt 7 dagen en 1 dag voor het einde een mail, en één als het voorbij is (elk uur bekeken, elke mail één keer; verlengen zet ze opnieuw klaar).
- Na de einddatum gaat de agenda op slot: de eigenaar ziet een scherm met contactgegevens en een knop om alle gegevens te downloaden. Klanten kunnen niet meer online boeken; bestaande afspraken verzetten of annuleren kan nog. Er gaat niets verloren: verlengen zet alles direct weer aan.
- Automatisch betalen (bijvoorbeeld een Mollie-abonnement) zit er nog niet in: je zet de datum na betaling zelf vooruit.

#### Domein en hosting

Het domein (bv. `kapperagenda.nl`) kan bij elke domeinprovider staan, ook bij een goedkope zoals Mijndomein of TransIP. Wat je daar instelt (DNS):

| Record | Naam | Wijst naar |
|---|---|---|
| CNAME (of ALIAS/A) | `@` en `www` | de server (bv. het adres dat Railway geeft) |
| CNAME | `*` | dezelfde server (alle salons: `bella.kapperagenda.nl`, …) |

De server zelf moet Node.js draaien en blijvend opslag hebben voor de databases (bv. Railway met een volume, of een VPS). Gewone webhosting (PHP, alleen bestanden) is daarvoor níet geschikt. De host moet ook https-certificaten voor de subdomeinen regelen (een wildcard-certificaat of per subdomein automatisch).

### Nieuwe salon begint leeg

Een salon die je in `/platform/` aanmaakt (of die zich zelf aanmeldt) begint helemaal leeg: geen voorbeeldbehandelingen, -producten of -medewerkers. Alleen de eigenaar staat er als medewerker in, met een rooster volgens de openingstijden. Heeft een bestaande salon nog voorbeeldgegevens, dan maakt de eigenaar hem leeg bij **Instellingen → Beheer → Salon leegmaken** (of jij bij de salon in `/platform/`). Er wordt eerst een back-up gemaakt. Staan er al klanten, afspraken of bonnen in (bijvoorbeeld testgegevens), dan vraagt de salon om **WISSEN** te typen; dan gaan die ook weg. Accounts, instellingen en het rooster blijven. Bij Beheer staat ook welk abonnement de salon heeft (gratis, proefperiode of betaald, met einddatum).

### Importeren (Instellingen → Import)

Alle imports staan op één plek: behandelingen, klanten, producten en nieuwe prijzen. Bedoeld voor bestanden die ergens anders gemaakt zijn, door mensen die er niet technisch mee bezig willen zijn:

- **Behandelingen** uit Excel, CSV, pdf of geplakte tekst (bv. van de oude website). Titelregels en lege rijen worden overgeslagen, de koprij en kolommen worden zelf gevonden (ook zonder kop), tussenkopjes worden categorieën, *Knippen - kort / lang* wordt één behandeling met variaties, duur als `45`, `45 min`, `1u30`, `1,5 uur` of een Excel-tijd, prijzen als `€ 35,-`, `vanaf 55` of `35 - 45`. Meerdere tabbladen kunnen in één keer (tabbladnaam = categorie). Ontbrekende duur of prijs is geen fout maar een waarschuwing. Bestaande behandelingen worden herkend aan de naam en bijgewerkt; je ziet eerst een voorbeeld en kunt elke import terugdraaien.
- Op de pagina's Klanten, Producten en Behandelingen brengt de knop **Importeren** je naar dit tabblad (Foto pakbon blijft bij Producten).

Leegmaken van een salon kan alleen in `/platform/` (Beheren → Leegmaken; heeft de salon al klanten of afspraken, dan kun je met WISSEN alles wissen). Er wordt altijd eerst een back-up gemaakt.

In `/platform/` staat bij elke salon onder **Back-ups** per back-up: *download*, *wat zit erin?* (aantal accounts, klanten, afspraken, behandelingen, producten en bonnen, om de juiste te kiezen) en *terugzetten*. Voor het terugzetten wordt de huidige stand nog als back-up bewaard (gemarkeerd *vóór terugzetten*), dus terugzetten is altijd terug te draaien.

Voorbeeldgegevens komen alleen in een gloednieuwe database; een salon die leeg is gemaakt, blijft ook na een herstart van de server leeg.

Behandelingen en producten hebben een knop **Verwijderen** in het bewerkvenster. Is een behandeling al eens geboekt of afgerekend, of een product al verkocht, dan verdwijnt hij uit de lijst maar blijft hij op de achtergrond bewaard, zodat oude afspraken, bonnen en de omzet blijven kloppen.

Bij Producten staat een zoekbalk: zoek op naam, artikelnummer, barcode, merk/lijn, inhoud, verfcode of prijs. Meerdere woorden mogen (bv. `shampoo 250`), hoofdletters en accenten maken niet uit. Met `/` spring je naar de zoekbalk, met Esc maak je hem leeg.

## Nog niet gebouwd

- Sms (berichten gaan via e-mail of WhatsApp)
- Automatisch betalen van het abonnement door salons (bv. Mollie-abonnement); de proefperiode, einddatum en het slot zijn er wel
- Pinautomaat koppelen (nu registreer je alleen dat er gepind is)
- Rechtstreekse koppeling met een boekhoudpakket (nu via de Excel/CSV-export)
- Andere betaaldiensten dan Mollie. Een rechtstreekse bankkoppeling (bv. de *Rabo Betaalverzoek API* of *Rabo Smart Pay API*) vraagt een aanmelding en contract bij de bank; tot die tijd gebruik je de *eigen betaallink* uit je bank-app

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
src/auth.js            inlogcookie en rem op raden
src/passwords.js       wachtwoorden opslaan (scrypt)
src/platform.js        meerdere salons: register, database per salon, salon kiezen op adres
src/platform-routes.js back-ups en Mollie-sleutel per salon, platformbeheer
src/backup.js          nachtelijke versleutelde back-ups, terugzetten
src/s3.js              S3-compatibele opslag (R2, B2) zonder extra pakket
platform-ui/           pagina /platform/ voor het beheer van alle salons
hub-ui/                centrale inlogsite op het hoofdadres (src/hub.js)
src/notify.js          berichten versturen (e-mail met logo, WhatsApp)
src/mollie.js          online betalen via Mollie
public/                boekingspagina (index.html, book.js), afspraak-, betaal-, factuur- en afmeldpagina
public/embed.js        inbouwcode voor de website van de salon
docs/                  voorbeeld-privacyverklaring en AVG-checklist
public/admin/          agenda, kassa, rooster en beheer
public/admin/xlsx.js   Excel (.xlsx) en CSV lezen en schrijven, zonder externe bibliotheek
public/admin/xls.js    oud Excel-formaat (.xls) lezen
public/admin/pdftable.js  tabel uit een pdf halen
public/admin/ocr.js    tekstherkenning op foto's (pakbon)
public/admin/vendor/   pdf.js (Mozilla, Apache-2.0), tesseract.js (Apache-2.0, Nederlandse taaldata MIT) en zxing (barcodes, Apache-2.0)
src/seed.js            standaard medewerkers, behandelingen en instellingen
demo/                  demo: echte API met SQLite in de browser
scripts/build-demo.mjs bouwt de demo
test/                  tests
```
