/**
 * Builds Travyy's night map from OpenFreeMap's dark style. Run: node scripts/make-dark-map.js
 *
 * Their dark style is near-black everywhere: land, water and roads are all within a few shades of
 * each other, so a city is hard to read and the coast disappears. This keeps their layers, tiles,
 * fonts and icons, and recolours them to the app's warm charcoal: land matches the app's dark
 * surfaces, water is a cool slate you can tell apart, parks lean green, roads and labels are lighter.
 *
 * Writes src/shared/map/darkMapStyle.json, which ships inside the app. Re-run it to pick up changes
 * to OpenFreeMap's style.
 */
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = 'https://tiles.openfreemap.org/styles/dark';
const OUT = path.join(__dirname, '..', 'src', 'shared', 'map', 'darkMapStyle.json');

// Mirrors src/shared/theme/tokens.ts (ink950 is the app's dark background, ink900 its surfaces).
const LAND = '#1A1917';
const DEEP = '#0F0E0D';
const WATER = '#172630';
const GREEN = '#1C231E';
const BUILDING = '#24221F';
const ROAD_MINOR = '#2B2926';
const ROAD_MAJOR = '#3A3632';
const ROAD_CASING = 'rgba(92,87,81,0.7)';
const LABEL = '#A8A29A';
const LABEL_STRONG = '#CFC9C0';
const LABEL_HALO = 'rgba(15,14,13,0.9)';

/** Paint to set, by layer id. Anything not listed keeps OpenFreeMap's value. */
const PAINT = {
  background: { 'background-color': LAND },
  water: { 'fill-color': WATER },
  waterway: { 'line-color': WATER },
  landcover_ice_shelf: { 'fill-color': LAND },
  landcover_glacier: { 'fill-color': '#22211F' },
  landuse_residential: { 'fill-color': '#201E1C', 'fill-opacity': 0.7 },
  landcover_wood: { 'fill-color': GREEN },
  landuse_park: { 'fill-color': GREEN },
  water_name: { 'text-color': '#6F8A99', 'text-halo-color': DEEP },
  building: { 'fill-color': BUILDING, 'fill-outline-color': '#2E2B28' },
  'aeroway-taxiway': { 'line-color': ROAD_MINOR },
  'aeroway-runway-casing': { 'line-color': ROAD_CASING },
  'aeroway-area': { 'fill-color': BUILDING },
  'aeroway-runway': { 'line-color': ROAD_MINOR },
  road_area_pier: { 'fill-color': LAND },
  road_pier: { 'line-color': LAND },
  highway_path: { 'line-color': ROAD_MINOR },
  highway_minor: { 'line-color': ROAD_MINOR },
  highway_major_casing: { 'line-color': ROAD_CASING },
  highway_major_inner: { 'line-color': ROAD_MAJOR },
  highway_major_subtle: { 'line-color': ROAD_MINOR },
  highway_motorway_casing: { 'line-color': ROAD_CASING },
  highway_motorway_inner: {
    'line-color': ['interpolate', ['linear'], ['zoom'], 5.8, 'hsla(30,8%,60%,0.45)', 6, '#45403B'],
  },
  highway_motorway_subtle: { 'line-color': ROAD_MINOR },
  railway_transit: { 'line-color': ROAD_MINOR },
  railway_transit_dashline: { 'line-color': LAND },
  railway_minor: { 'line-color': ROAD_MINOR },
  railway_minor_dashline: { 'line-color': LAND },
  railway: { 'line-color': ROAD_MINOR },
  railway_dashline: { 'line-color': LAND },
  highway_name_other: { 'text-color': '#7D776F', 'text-halo-color': LABEL_HALO },
  highway_name_motorway: { 'text-color': '#8A847B' },
  boundary_state: { 'line-color': '#3A3632' },
  'boundary_country_z0-4': { 'line-color': '#55504A' },
  'boundary_country_z5-': { 'line-color': '#55504A' },
};

const LABELS = /^place_/;

async function main() {
  const res = await fetch(SOURCE);
  if (!res.ok) throw new Error(`${SOURCE}: ${res.status}`);
  const style = await res.json();
  const unknown = new Set(Object.keys(PAINT));
  for (const layer of style.layers) {
    unknown.delete(layer.id);
    const paint = { ...layer.paint, ...PAINT[layer.id] };
    if (LABELS.test(layer.id)) {
      const strong = layer.id.startsWith('place_country') || layer.id.startsWith('place_city');
      paint['text-color'] = strong ? LABEL_STRONG : LABEL;
      paint['text-halo-color'] = LABEL_HALO;
    }
    layer.paint = paint;
  }
  // A layer renamed upstream would quietly lose its colour: say so.
  if (unknown.size) console.warn('Not in OpenFreeMap dark any more:', [...unknown].join(', '));
  style.name = 'Travyy night';
  fs.writeFileSync(OUT, `${JSON.stringify(style)}\n`);
  console.log(`Wrote ${path.relative(process.cwd(), OUT)} (${style.layers.length} layers)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
