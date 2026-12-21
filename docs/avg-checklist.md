# AVG-checklist voor het aanbieden aan salons

Geen juridisch advies: laat de verwerkersovereenkomst en de voorwaarden eenmalig nakijken door een jurist of AVG-dienst.

## Rollen

- **De salon** is *verwerkingsverantwoordelijke* voor de gegevens van haar klanten.
- **Jij** (de aanbieder) bent *verwerker*: je slaat de gegevens op en verwerkt ze in opdracht van de salon.
- De partijen die jij inschakelt zijn *subverwerkers*.

## Te regelen per salon

- [ ] **Verwerkersovereenkomst** getekend. Er is een gangbaar model: de *Model Verwerkersovereenkomst* van Nederland ICT. Leg daarin onder meer vast:
  - wat je met de gegevens doet (alleen het afsprakensysteem leveren);
  - beveiliging (zie hieronder);
  - de lijst subverwerkers, en dat je wijzigingen vooraf meldt;
  - een datalek meld je de salon zonder onnodige vertraging (bijvoorbeeld binnen 24 uur);
  - na beëindiging geef je de salon een export (*Instellingen → Beheer → Alle gegevens downloaden*) en verwijder je daarna de database en back-ups (externe back-ups verlopen vanzelf na de bewaartermijn).
- [ ] De salon heeft een **privacyverklaring** (voorbeeld: [privacyverklaring-voorbeeld.md](privacyverklaring-voorbeeld.md)) en de link staat bij *Instellingen → Privacy*.
- [ ] De **bewaartermijn** staat aan (*Instellingen → Privacy*, bijvoorbeeld 2 of 3 jaar).
- [ ] Iedereen in de salon heeft een **eigen account**; het gedeelde wachtwoord is niet meer in gebruik.

## Subverwerkers (vul aan met wat je echt gebruikt)

| Partij | Waarvoor | Waar | Let op |
|---|---|---|---|
| Hosting (bv. Railway, Fly.io, Hetzner) | Server en database | Kies een EU-regio | Amerikaans bedrijf? Controleer het EU-VS-dataprivacykader (DPF) en hun DPA |
| Back-upopslag (Cloudflare R2, Backblaze B2) | Versleutelde back-ups | EU-bucket | Back-ups zijn versleuteld met `BACKUP_KEY` |
| E-maildienst (SMTP) | Berichten aan klanten | Bij voorkeur EU (bv. Brevo) | |
| Mollie | Online betalen | NL | De salon sluit zelf een contract met Mollie |
| WhatsApp Business (Meta) | Berichten via WhatsApp | VS | Alleen als ingesteld |

## Beveiliging die al in de app zit

- Eigen accounts met rollen; wachtwoorden met scrypt opgeslagen; rem op raden; sessies vervallen bij wachtwoordwijziging of uitzetten.
- Gegevens per salon in een eigen database; een account werkt alleen bij de eigen salon.
- Logboek: inloggen (ook mislukt), klant bekeken/gewijzigd/geëxporteerd/verwijderd, mailings, export, instellingen, accounts, back-ups terugzetten. Twee jaar bewaard.
- Elke nacht een versleutelde back-up (AES-256-GCM), lokaal en extern.
- Inzageverzoek: *klant → Gegevens exporteren*. Wissen: *klant → Gegevens bewerken → Klant verwijderen*, of automatisch na de bewaartermijn.
- Afmeldlink in elke mailing.

## Zelf nog doen

- [ ] HTTPS overal (Railway en de meeste hosts doen dit vanzelf).
- [ ] `SESSION_SECRET`, `PLATFORM_PASSWORD` en `BACKUP_KEY` lang en uniek; `BACKUP_KEY` ook buiten de server bewaren (wachtwoordkluis).
- [ ] Je eigen **register van verwerkingen** (als verwerker): welke salons, welke gegevens, welke subverwerkers.
- [ ] **Datalekprocedure**: wat te doen als er iets misgaat. De salon moet een lek binnen 72 uur bij de Autoriteit Persoonsgegevens melden, dus jij moet de salon snel informeren.
- [ ] Af en toe een back-up **terugzetten om te testen**, bijvoorbeeld in een testsalon.

## Gevoelige gegevens

Allergieën of huid- en gezondheidsklachten zijn *bijzondere persoonsgegevens*. Raad salons aan die alleen met toestemming van de klant en zo kort mogelijk in de notities te zetten.
