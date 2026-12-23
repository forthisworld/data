/**
 * Which assembly seats each city on record has land in, from the city's boundary: seats.ids in data/in/local-bodies/.
 *
 * Boundaries: the Swachh Bharat Mission's map of urban local bodies; for Kolkata, which that map lacks, a map of town
 * wards. Both are from ramSeraph's collection (lib/open-maps.mjs). A seat counts if a twentieth of its land, and 5 km2,
 * is in the city, or half of its land: less than that is two maps' lines not meeting. For Bengaluru this gives exactly
 * the 27 seats of the corporation's own ward list. Run it after `geo:ac` redraws a state with a city on record.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import mapshaper from 'mapshaper';
import { openMap } from './lib/open-maps.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const DIR = resolve(ROOT, 'data/in/local-bodies');

/** Path, sha256, and the column with the town's 2011 census code. */
const TOWNS = ['indian_admin_boundaries/urban/SBM_ULBs.parquet', '731ce321654f893d6478a358e5e8e86a526148d1225497ad6e10bf76f6985e8d', 'ulbcode'];
const WARDS = ['indian_admin_boundaries/urban/LivingAtlas_Wards.parquet', 'b0f48700ebb0365085f0f1987c223a7df5e510ae33adc32ea047f38f48f1e4ca', 'towncensuscode2011_1'];

/** City slug: the map, and the towns in it that make up the city. */
const CITIES = {
    ahmedabad: [TOWNS, ['802484']],
    bengaluru: [TOWNS, ['803162']],
    chennai: [TOWNS, ['803339']],
    'delhi-corporation': [TOWNS, ['800441']],
    // Greater Hyderabad, and the towns Telangana Ordinance 11 of 2025 added to it. The map lacks four of those 27 (Manikonda,
    // Dammaiguda, Tellapur, Ameenpur); they are in seats the others reach.
    hyderabad: [TOWNS, ['802918', '900557', '900567', '900521', '900070', '900477', '900573', '900576', '900514', '900072', '900479', '900475', '900476',
        '900564', '900536', '900553', '900539', '900574', '900537', '900542', '900525', '900560', '900535', '900012']],
    kolkata: [WARDS, ['801742']],
    mumbai: [TOWNS, ['802794']],
    pune: [TOWNS, ['802814']],
    surat: [TOWNS, ['802629']],
};

/** Seats wholly in the city come first: a search for the city opens the first one. */
const wholly = s => Number(s.inside > 0.99 * s.whole);

const collection = features => JSON.stringify({ type: 'FeatureCollection', features });
const rows = new Map();
for (const file of readdirSync(DIR).filter(f => f.endsWith('.json'))) {
    const path = resolve(DIR, file);
    const city = JSON.parse(readFileSync(path, 'utf8'));
    if (!CITIES[city.slug]) throw new Error(`${file}: say in CITIES which towns of the map are ${city.name}`);
    const [map, codes] = CITIES[city.slug];
    if (!rows.has(map)) rows.set(map, await openMap(...map.slice(0, 2), [map[2]]));
    const towns = rows.get(map).filter(r => codes.includes(String(r[map[2]])));
    const missing = codes.filter(c => !towns.some(t => String(t[map[2]]) === c));
    if (missing.length) throw new Error(`${city.name}: not in the map: ${missing.join(', ')}`);

    const out = await mapshaper.applyCommands([
        '-i city.json name=city -clean -dissolve2',
        '-i seats.json name=seats -each target=seats "whole = this.area / 1e6"',
        '-clip target=seats city -each target=seats "inside = this.area / 1e6"',
        '-o target=seats out.json format=json',
    ].join(' '), {
        'city.json': collection(towns.map(t => ({ type: 'Feature', properties: {}, geometry: t.geometry }))),
        'seats.json': readFileSync(resolve(ROOT, `public/geo/in/ac/${city.state}.geojson`)),
    });
    const all = JSON.parse(out['out.json']);
    const seats = all.filter(s => s.inside >= s.whole / 2 || (s.inside >= s.whole / 20 && s.inside >= 5)).sort((a, b) => wholly(b) - wholly(a) || a.acNo - b.acNo);
    if (!seats.length) throw new Error(`${city.name}: no assembly seat has land in it`);
    const left = all.filter(s => !seats.includes(s) && s.inside >= 1).map(s => `${s.name} ${s.inside.toFixed(1)} km2`);
    console.log(`${city.name}: ${Math.round(all.reduce((t, s) => t + s.inside, 0))} km2, ${seats.length} assembly seats${left.length ? `; hardly in it, so left out: ${left.join(', ')}` : ''}`);
    city.seats.ids = seats.map(s => `${city.state}:${s.acNo}`);
    writeFileSync(path, JSON.stringify(city, null, 1) + '\n');
}
