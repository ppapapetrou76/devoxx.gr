// Helpers for the base path, so the site works both on devoxx.gr ("/")
// and on a github.io project URL ("/devoxx.gr/").
const base = import.meta.env.BASE_URL.replace(/\/$/, '');

export const url = (path) => (/^(https?:|mailto:|tel:|#)/.test(path) ? path : base + path);

export const withBase = (html) =>
  base
    ? html
        .replace(/\b(href|src)="\/(?!\/)/g, `$1="${base}/`)
        .replace(/url\(\/(?!\/)/g, `url(${base}/`)
    : html;

// Speakers (src/data/speakers.json). Card anchors on the Speakers page are prefixed so a slug can
// never clash with an id of the page itself; initials stand in for a missing photo.
export const speakerAnchor = (s) => `speaker-${s.slug}`;
export const speakerPath = (s) => `/speakers/${s.slug}/`;
export const speakerNetworks = [
  ['linkedin', 'LinkedIn'],
  ['x', 'X'],
  ['bluesky', 'Bluesky'],
  ['mastodon', 'Mastodon'],
];
// Talk titles still marked "TBA" in the CFP app are shown as "Talk title to be announced".
export const talkAnnounced = (title) => Boolean(title) && !/^\s*TBA\b/i.test(title);
export const speakerInitials = (s) =>
  [s.firstName, s.lastName].filter(Boolean).map((w) => w.match(/\p{L}/u)?.[0] ?? '').join('').toUpperCase();
// JSON for a <script type="application/ld+json"> element: "<" is escaped so speaker text can't close it.
export const jsonLdText = (data) => JSON.stringify(data).replace(/</g, '\\u003c');

export const isExternal = (path) => /^https?:/.test(path);

// Ticket price including Greek VAT, e.g. "223.20".
export const withVat = (price, vat) => (Number(price) * (1 + vat / 100)).toFixed(2);

// schema.org offers for the ticket batches (prices include VAT, as buyers pay them).
export const ticketOffers = (tickets, event) =>
  tickets.tiers.map((t) => ({
    '@type': 'Offer',
    name: `${t.name} ticket`,
    url: event.tickets,
    price: withVat(t.price, tickets.vat),
    priceCurrency: 'EUR',
    availability:
      t.state === 'on-sale' ? 'https://schema.org/InStock'
      : t.state === 'sold-out' ? 'https://schema.org/SoldOut'
      : 'https://schema.org/PreOrder',
    ...(t.validFrom ? { validFrom: t.validFrom } : {}),
  }));
