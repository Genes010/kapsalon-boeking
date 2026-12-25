// Standaardgegevens, gedeeld door de server en de demoversie (geen Node-imports hier)

export const DEFAULT_SETTINGS = {
  salon_name: 'Anouk Sahner',
  address: 'Dorpsstraat 1, 1234 AB Ergens',
  phone: '010-123 45 67',
  salon_email: '', // antwoordadres voor e-mails aan klanten
  privacy_url: '', // link naar de privacyverklaring van de salon
  retention_months: 0, // klanten die zo lang niet geweest zijn automatisch anonimiseren (0 = uit)
  kvk_number: '',
  vat_number: '',
  receipt_footer: 'Bedankt voor je bezoek!',
  whatsapp_template: 'Hoi {voornaam}, ter herinnering: je hebt een afspraak bij {salon} op {datum} om {tijd} ({behandeling} bij {medewerker}). Tot dan!',
  intake_stop: false,      // klantenstop: nieuwe klanten kunnen niet online boeken
  intake_stop_until: '',   // tot en met deze datum (leeg = tot je hem uitzet)
  intake_stop_services: '', // alleen voor deze behandelingen (id's, komma's); leeg = alle
  intake_stop_message: 'Op dit moment hanteer ik een tijdelijke klantenstop voor nieuwe klanten, zodat ik al mijn vaste klanten goed kan blijven inplannen. Wil je op de wachtlijst? Stuur me gerust een berichtje via WhatsApp!',
  lookup_code: false,     // bekende klant moet een code uit de mail invullen voordat de gegevens verschijnen
  waitlist_enabled: true,  // klanten kunnen zich online op de wachtlijst zetten
  waitlist_auto: true,     // bericht sturen zodra een passende plek vrijkomt
  waitlist_subject: 'Er is een plek vrij bij {salon}',
  waitlist_template: 'Hoi {voornaam}, er is een plek vrijgekomen bij {salon} voor {behandeling} op {datum} ({tijden}). Wie het eerst boekt, krijgt de plek. Boeken kan hier: {link}',
  // Berichten aan klanten. Te gebruiken: {voornaam} {naam} {datum} {tijd} {behandeling} {medewerker} {salon} {telefoon} {link} {boeken}
  site_url: '', // adres van de site, voor links in berichten (wordt vanzelf onthouden)
  service_categories: [],
  logo: '',
  // Facturen
  iban: '',
  iban_name: '',
  invoice_due_days: 14,
  invoice_footer: '',
  invoice_subject: 'Factuur {nummer} van {salon}',
  invoice_template: 'Hoi {voornaam},\n\nHierbij de factuur {nummer} van {bedrag}. Je bekijkt en downloadt hem hier:\n{link}\n\nGraag betalen vóór {vervaldatum}.\n\nGroet,\n{salon}',
  deposit_enabled: false,
  deposit_who: 'new',
  deposit_type: 'fixed',
  deposit_amount_cents: 1000,
  deposit_percent: 25,
  deposit_minutes: 30,
  deposit_text: 'De aanbetaling wordt verrekend bij je bezoek. Annuleer je op tijd, dan krijg je hem terug.',
  payment_request_subject: 'Betaalverzoek van {salon}',
  payment_request_template: 'Hoi {voornaam},\n\nHierbij het betaalverzoek voor {omschrijving}: {bedrag}.\n\nBetalen kan via deze link:\n{link}\n\nGroet,\n{salon}',
  // Gemiste afspraak: 1e keer een waarschuwing, daarna een factuur voor het volledige bedrag
  missed_window_months: 12,
  missed_cancel_hours: 24,
  missed_warn_subject: 'Je afspraak bij {salon} op {datum}',
  missed_warn_template: 'Hoi {voornaam},\n\n{reden_zin}\n\nDeze keer brengen we niets in rekening. Let op: gebeurt dit binnen {periode} nog een keer, dan rekenen we het volledige bedrag van de afspraak af ({bedrag}).\n\nKun je een keer niet? Laat het ons dan minstens {termijn} uur van tevoren weten via {mijn_afspraken} of bel {telefoon}.\n\nGroet,\n{salon}',
  missed_invoice_subject: 'Factuur {nummer}: gemiste afspraak op {datum}',
  missed_invoice_template: 'Hoi {voornaam},\n\n{reden_zin}\n\nDit is de {keer}e keer binnen {periode}. Zoals we je eerder hebben laten weten, brengen we daarom het volledige bedrag van de afspraak in rekening: {bedrag}.\n\nJe factuur bekijk en betaal je hier: {link}\nGraag betalen vóór {vervaldatum}.\n\nGroet,\n{salon}',
  noshow_subject: 'We hebben je gemist bij {salon}',
  noshow_template: 'Hoi {voornaam},\n\nWe hadden je verwacht op {datum} om {tijd} voor {behandeling}, maar je was er helaas niet. Jammer! Wil je een nieuwe afspraak maken? Dat kan via {boeken} of bel ons op {telefoon}.\n\nGroet,\n{salon}',
  reminders_manual: true, // herinneringen klaarzetten om zelf te sturen als automatisch versturen niet is ingesteld
  reminder_email_enabled: true,
  reminder_email_days: 2,
  reminder_email_subject: 'Herinnering: je afspraak bij {salon} op {datum}',
  reminder_email_template: 'Hoi {voornaam},\n\nEen herinnering aan je afspraak bij {salon}:\n{datum} om {tijd}, {behandeling} bij {medewerker}.\n\nKun je niet? Bekijk of annuleer je afspraak hier: {link}\n\nTot dan!\n{salon}',
  reminder_wa_enabled: true,
  reminder_wa_days: 1,
  delay_template: 'Hoi {voornaam}, het loopt vandaag helaas wat uit bij {salon}. Je afspraak van {tijd} begint ongeveer {minuten} minuten later, rond {nieuwe_tijd}. Je mag dus gerust wat later komen. Sorry voor het wachten!',
  overview_subject: 'Je afspraken bij {salon}',
  overview_template: 'Hoi {voornaam},\n\nHierbij een overzicht van je afspraken bij {salon}:\n{afspraken}\n\nKun je een keer niet? Laat het ons op tijd weten.\n\nGroet,\n{salon}',
  mailing_subject: 'Tijd voor een nieuwe afspraak bij {salon}?',
  mailing_template: 'Hoi {voornaam},\n\nHet is alweer even geleden dat je bij ons was. Zin om je haar weer te laten doen? Je maakt makkelijk een afspraak via {boeken}.\n\nGroet,\n{salon}',
  cash_float_cents: 10000,  // standaard wisselgeld in de kassa: € 100
  slot_step_min: 15,
  slot_mode: 'strak',       // online tijden: 'strak' (aansluitend, geen dode gaten), 'slim' (strak, bij weinig keus aangevuld) of 'uit' (alle vrije tijden)
  slot_slim_min: 3,         // slim: aanvullen als er minder dan zoveel aansluitende tijden zijn
  slot_min_gap: 30,         // kleinste rest die nog mag overblijven (minuten); 0 = kortste behandeling
  slot_empty_day: true,     // lege dag: alleen begin van de ochtend en van de middag tonen
  slot_afternoon: '13:00',  // begin van de middag (als er geen pauze is)
  bar_color: '', // eigen kleur van de menubalk (#rrggbb); leeg = de standaardkleur
  agenda_color: 'service', // kleur van afspraken in de agenda: 'service' (behandeling) of 'staff' (medewerker)
  cancel_hours: 48,        // klanten kunnen tot zoveel uur van tevoren zelf annuleren of verzetten
  confirm_email_enabled: true,
  receipt_auto_email: false, // bon na afrekenen vanzelf mailen naar de klant (als die een e-mailadres heeft)
  confirm_subject: 'Je afspraak bij {salon} op {datum}',
  confirm_template: 'Hoi {voornaam},\n\nBedankt! Je afspraak bij {salon} staat vast:\n{datum} om {tijd}, {behandeling} bij {medewerker}.\n\nJe afspraken bekijken, verzetten of annuleren doe je via Mijn afspraken:\n{mijn_afspraken}\n\nAnnuleren of verzetten kan tot {annuleren_uren} uur van tevoren. Daarna graag even bellen: {telefoon}.\n\nTot dan!\n{salon}',
  moved_subject: 'Je afspraak bij {salon} is verplaatst',
  moved_template: 'Hoi {voornaam},\n\nJe afspraak bij {salon} is verplaatst.\nWas: {oude_datum} om {oude_tijd}\nNu: {datum} om {tijd}, {behandeling} bij {medewerker}.\n\nKomt dit niet uit? Bekijk, verzet of annuleer je afspraak via Mijn afspraken:\n{mijn_afspraken}\n\nOf bel ons: {telefoon}.\n\nGroet,\n{salon}',
  portal_subject: 'Je link naar Mijn afspraken bij {salon}',
  portal_template: 'Hoi {voornaam},\n\nMet deze link zie je je afspraken bij {salon} en kun je ze verzetten of annuleren:\n{mijn_afspraken}\n\nBewaar deze mail, dan heb je de link altijd bij de hand.\n\nGroet,\n{salon}',
  min_notice_min: 120,     // minimaal 2 uur van tevoren online boeken
  max_days_ahead: 60,
  // 0 = zondag ... 6 = zaterdag. null = gesloten
  opening_hours: {
    0: null,
    1: null,
    2: { open: '09:00', close: '18:00' },
    3: { open: '09:00', close: '18:00' },
    4: { open: '09:00', close: '21:00' },
    5: { open: '09:00', close: '18:00' },
    6: { open: '08:30', close: '16:00' },
  },
};

// [naam, kleur, werkdagen (0 = zondag), volgorde]
export const SEED_STAFF = [
  ['Sanne', '#c0846b', '2,3,4,5,6', 1],
  ['Mo', '#6b8fc0', '2,3,4,5', 2],
  ['Lisa', '#8bb07a', '3,4,6', 3],
];

// [naam, categorie, duur (min), prijs (cent), omschrijving, volgorde]
export const SEED_SERVICES = [
  ['Knippen dames', 'Dames', 45, 4250, 'Wassen, knippen en föhnen', 1],
  ['Knippen + kleuren', 'Dames', 120, 9500, 'Uitgroei of volledig kleuren, inclusief knippen', 2],
  ['Highlights', 'Dames', 150, 11500, 'Folies of balayage', 3],
  ['Wassen en föhnen', 'Dames', 30, 2750, '', 4],
  ['Knippen heren', 'Heren', 30, 2900, 'Wassen, knippen en stylen', 5],
  ['Tondeuse', 'Heren', 15, 1750, 'Alles op één lengte', 6],
  ['Baard trimmen', 'Heren', 15, 1500, '', 7],
  ['Knippen kinderen (t/m 11 jaar)', 'Kinderen', 30, 1950, '', 8],
];

// [artikelnummer, naam, categorie/lijn, inhoud, inkoop excl. btw (cent), verkoop incl. btw (cent), btw %, voorraad, volgorde]
export const SEED_PRODUCTS = [
  ['VZ-001', 'Shampoo herstellend', 'Verzorging', '250 ml', 795, 1895, 21, 12, 1],
  ['VZ-002', 'Conditioner', 'Verzorging', '250 ml', 845, 1995, 21, 10, 2],
  ['VZ-003', 'Haarolie', 'Verzorging', '100 ml', 1050, 2450, 21, 6, 3],
  ['ST-001', 'Wax matte finish', 'Styling', '75 ml', 690, 1650, 21, 15, 4],
  ['ST-002', 'Haarlak sterk', 'Styling', '300 ml', 560, 1395, 21, 8, 5],
  ['AC-001', 'Föhnborstel rond', 'Accessoires', '', 1250, 2995, 21, 4, 6],
];
