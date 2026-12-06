/**
 * Draws the pictures chat apps show under a Travyy link (1200×630, the Open Graph size).
 * Run: node scripts/make-link-previews.js
 *
 * One per kind of link, written to public/og/. The link's own name ("Goa weekend · 12 spots") goes
 * in the preview's title, set by netlify/edge-functions/link-preview.ts, so the picture only has to
 * say what kind of thing was shared. Drawn as SVG in the app's font and colours, rendered by resvg.
 */
const fs = require('node:fs');
const path = require('node:path');
const { Resvg } = require('@resvg/resvg-js');

const OUT = path.join(__dirname, '..', 'public', 'og');
const FONTS = path.join(__dirname, '..', 'node_modules', '@expo-google-fonts', 'plus-jakarta-sans');
const font = (weight) => {
  const dir = fs.readdirSync(FONTS).find((d) => d === weight);
  const file = fs.readdirSync(path.join(FONTS, dir)).find((f) => f.endsWith('.ttf'));
  return path.join(FONTS, dir, file);
};

// From src/shared/theme/tokens.ts.
const PAPER = '#F6F5F2';
const INK = '#1A1917';
const MUTED = '#6E6A63';
const EMBER = '#D14318';
const EMBER_SOFT = '#FFE4D9';
const CATEGORY = ['#E0532A', '#2F6FE0', '#22945F', '#7B5BE0', '#C98A0C', '#D2457E'];

const CARDS = {
  vault: {
    badge: 'SHARED VAULT',
    title: ['Spots worth a trip', 'shared with you'],
    body: 'Open it on a map. Save it to your own Travyy.',
  },
  trip: {
    badge: 'TRIP PLAN',
    title: ['A trip, planned', 'day by day'],
    body: 'See every stop on a map, then split the costs together.',
  },
  invite: {
    badge: 'YOU’RE INVITED',
    title: ['Join the vault', 'and add your spots'],
    body: 'Save places together and see them all on one map.',
  },
  default: {
    badge: 'THE GROUP TRIP APP',
    title: ['Every reel', 'becomes a pin'],
    body: 'Save spots from reels, plan the days together, split the costs.',
  },
};

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** A map pin with a dot, pointing at (x, y). */
function pin(x, y, color, scale = 1) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">
    <ellipse cx="0" cy="4" rx="14" ry="5" fill="${INK}" opacity="0.12"/>
    <path d="M0 0 C -6 -14 -26 -26 -26 -46 A 26 26 0 1 1 26 -46 C 26 -26 6 -14 0 0 Z" fill="${color}"/>
    <circle cx="0" cy="-46" r="10" fill="#FFFFFF"/>
  </g>`;
}

/** The right half: a little map with a dashed route through pins, on a tilted card. */
function mapCard() {
  const roads = [
    'M0 120 C 120 100 220 170 420 140',
    'M60 0 C 90 120 60 260 120 420',
    'M0 300 C 140 280 260 330 420 300',
    'M300 0 C 280 140 330 260 300 420',
  ]
    .map((d) => `<path d="${d}" stroke="#E6E3DC" stroke-width="14" fill="none" stroke-linecap="round"/>`)
    .join('');
  const route =
    '<path d="M110 300 C 160 220 200 250 230 190 S 300 120 320 110" stroke="' +
    EMBER +
    '" stroke-width="5" stroke-dasharray="2 12" stroke-linecap="round" fill="none"/>';
  return `<g transform="translate(700 95) rotate(4 210 220)">
    <rect x="0" y="0" width="420" height="440" rx="36" fill="#FFFFFF"/>
    <clipPath id="c"><rect x="0" y="0" width="420" height="440" rx="36"/></clipPath>
    <g clip-path="url(#c)">
      <rect width="420" height="440" fill="#F1EFEA"/>
      <path d="M250 330 C 300 300 380 320 420 360 L 420 440 L 230 440 Z" fill="#DCEBF2"/>
      <path d="M20 20 C 80 10 140 60 120 90 C 100 120 30 110 20 70 Z" fill="#E3EEDF"/>
      ${roads}
      ${route}
      ${pin(110, 300, CATEGORY[2])}
      ${pin(230, 190, CATEGORY[1])}
      ${pin(320, 110, EMBER, 1.15)}
      ${pin(330, 330, CATEGORY[3], 0.9)}
    </g>
  </g>`;
}

function svg({ badge, title, body }) {
  const badgeWidth = 28 + badge.length * 11.5;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="${PAPER}"/>
  <circle cx="1080" cy="-40" r="260" fill="${EMBER_SOFT}"/>
  <circle cx="660" cy="700" r="160" fill="${EMBER_SOFT}" opacity="0.6"/>
  ${mapCard()}
  <g font-family="Plus Jakarta Sans">
    <text x="80" y="118" font-size="44" font-weight="800" fill="${EMBER}" letter-spacing="-1">travyy</text>
    <rect x="80" y="182" width="${badgeWidth}" height="40" rx="20" fill="${EMBER_SOFT}"/>
    <text x="${80 + badgeWidth / 2}" y="208" font-size="17" font-weight="700" fill="${EMBER}" text-anchor="middle" letter-spacing="1.5">${escape(badge)}</text>
    <text x="80" y="310" font-size="68" font-weight="800" fill="${INK}" letter-spacing="-2.5">${escape(title[0])}</text>
    <text x="80" y="390" font-size="68" font-weight="800" fill="${INK}" letter-spacing="-2.5">${escape(title[1])}</text>
    <text x="80" y="460" font-size="26" font-weight="500" fill="${MUTED}">${escape(body)}</text>
    <rect x="80" y="510" width="250" height="64" rx="32" fill="${EMBER}"/>
    <text x="205" y="550" font-size="24" font-weight="700" fill="#FFFFFF" text-anchor="middle">Open in Travyy</text>
  </g>
</svg>`;
}

fs.mkdirSync(OUT, { recursive: true });
for (const [name, card] of Object.entries(CARDS)) {
  const png = new Resvg(svg(card), {
    font: {
      fontFiles: [font('500Medium'), font('700Bold'), font('800ExtraBold')],
      loadSystemFonts: false,
      defaultFontFamily: 'Plus Jakarta Sans',
    },
  })
    .render()
    .asPng();
  fs.writeFileSync(path.join(OUT, `${name}.png`), png);
  console.log(`public/og/${name}.png (${Math.round(png.length / 1024)} KB)`);
}
