// Standaardgegevens, gedeeld door de server en de demoversie (geen Node-imports hier)

export const DEFAULT_SETTINGS = {
  salon_name: 'Kapsalon De Schaar',
  address: 'Dorpsstraat 1, 1234 AB Ergens',
  phone: '010-123 45 67',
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
