// Standaardgegevens, gedeeld door de server en de demoversie (geen Node-imports hier)

export const DEFAULT_SETTINGS = {
  salon_name: 'Anouk Sahner',
  address: 'Dorpsstraat 1, 1234 AB Ergens',
  phone: '010-123 45 67',
  kvk_number: '',
  vat_number: '',
  receipt_footer: 'Bedankt voor je bezoek!',
  whatsapp_template: 'Hoi {voornaam}, ter herinnering: je hebt een afspraak bij {salon} op {datum} om {tijd} ({behandeling} bij {medewerker}). Tot dan!',
  waitlist_enabled: true,  // klanten kunnen zich online op de wachtlijst zetten
  waitlist_auto: true,     // bericht sturen zodra een passende plek vrijkomt
  waitlist_subject: 'Er is een plek vrij bij {salon}',
  waitlist_template: 'Hoi {voornaam}, er is een plek vrijgekomen bij {salon} voor {behandeling} op {datum} ({tijden}). Wie het eerst boekt, krijgt de plek. Boeken kan hier: {link}',
  cash_float_cents: 10000,  // standaard wisselgeld in de kassa: € 100
  slot_step_min: 15,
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
