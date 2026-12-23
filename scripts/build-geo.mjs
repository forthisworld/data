/**
 * Builds the map boundaries in public/geo/in/ from the government's own maps, pinned so the output is reproducible.
 *
 *   npm run geo:build        then geo:ac for every state, geo:pc, and geo:ac again for Jammu & Kashmir
 *
 *   states.geojson     36 current states and UTs         { name, slug }
 *   india.geojson      national outline                  { name: 'India' }: the states and disputed areas, merged
 *   districts.geojson  640 Census 2011 districts         { name, state, stateSlug, census2011Code }
 *   labels.geojson     one interior point per state and per district
 *                      { name, kind: 'state' | 'district', stateSlug, areaKm2, census2011Code (districts) }
 *
 * States: the Survey of India's map, which India's geospatial guidelines (2021) make the standard for political maps.
 * It marks four small areas as disputed between two or three states (4 to 15 km2 each). They are part of the national
 * outline and of no state.
 *
 * Districts: the 2011 census districts of the government's Local Government Directory (LGD), fitted into those states.
 * Each district is placed in the state most of it lies in today (Hyderabad in Telangana, Leh in Ladakh). Where the two
 * maps' lines differ, the state's line counts, and a strip in no district goes to the neighbouring district of the same
 * state. Districts created since 2011 are not shown. One change since then is: the part of Khammam that moved from
 * Telangana to Andhra Pradesh in 2014 is in East and West Godavari, as the Survey of India has it.
 *
 * The census was not taken in part of the former state of Jammu & Kashmir, mostly the area under Pakistani
 * administration. That part is in the states and the national outline but in no district. Its edge comes from DataMeet's
 * map of the 2011 districts, which draws it as a shape of its own ("Data Not Available", census code 0).
 *
 * All layers are cut from ONE topology, simplified once, so a border two layers share is the same line in both.
 *
 * Tested with 480,000 places where polling stations stand (23 December 2026, lib/polling-stations.mjs): of those that these
 * state lines and our earlier ones (the 2011 districts of DataMeet, merged) put in different states, these had 1,621
 * right and the earlier ones 289.
 *
 * Licences and caveats: see public/geo/in/ATTRIBUTION.md.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import mapshaper from 'mapshaper';
import { fillGaps } from './lib/fill-gaps.mjs';
import { openMap } from './lib/open-maps.mjs';
import { RENAMED } from './lib/state-names.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = resolve(ROOT, 'public/geo/in');
const DATAMEET = 'https://raw.githubusercontent.com/datameet/maps/b3fbbde595310b397a55d718e0958ce249a4fa1f/Districts/Census_2011/2011_Dist';
const CACHE = resolve(ROOT, 'temp/geo/dist');

/** Detail kept: bends smaller than this many metres are straightened. With 600, the home page loads about 0.2 MB more (compressed) than with 900, and 270 more
 * places with a polling station near a state line are in the right state. */
const DETAIL_M = 600;

/** The government's code for each state (LGD), and our name for it. */
const STATES = {
    1: 'Jammu & Kashmir', 2: 'Himachal Pradesh', 3: 'Punjab', 4: 'Chandigarh', 5: 'Uttarakhand', 6: 'Haryana', 7: 'Delhi',
    8: 'Rajasthan', 9: 'Uttar Pradesh', 10: 'Bihar', 11: 'Sikkim', 12: 'Arunachal Pradesh', 13: 'Nagaland', 14: 'Manipur',
    15: 'Mizoram', 16: 'Tripura', 17: 'Meghalaya', 18: 'Assam', 19: 'West Bengal', 20: 'Jharkhand', 21: 'Odisha',
    22: 'Chhattisgarh', 23: 'Madhya Pradesh', 24: 'Gujarat', 27: 'Maharashtra', 28: 'Andhra Pradesh', 29: 'Karnataka',
    30: 'Goa', 31: 'Lakshadweep', 32: 'Kerala', 33: 'Tamil Nadu', 34: 'Puducherry', 35: 'Andaman & Nicobar',
    36: 'Telangana', 37: 'Ladakh', 38: 'Dadra and Nagar Haveli and Daman and Diu',
};
/** District names by census code: the census's, with some capitals put right. */
const NAMES = JSON.parse(readFileSync(resolve(ROOT, 'scripts/district-names.json'), 'utf8'));
/** Land that has moved to another state since 2011: from a census district, to one, by the Survey of India's district name. */
const MOVED = [{ from: '541', to: '545', name: 'EAST GODAVARI' }, { from: '541', to: '546', name: 'WEST GODAVARI' }];
/** Shapes that are in a state but are no district. */
const NO_CENSUS = '?';

const slugify = s => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const collection = features => JSON.stringify({ type: 'FeatureCollection', features });
const feature = (geometry, properties) => ({ type: 'Feature', properties, geometry });
const fail = msg => { throw new Error(`[geo] ${msg}`); };

// 1. The sources, read one at a time: together, drawn to the metre as they are, they need several GB. 50 m is enough to work with.
const BOUNDARIES = 'indian_admin_boundaries';
async function source(path, sha256, columns, propertiesOf, more = '') {
    const input = collection((await openMap(`${BOUNDARIES}/${path}`, sha256, columns)).flatMap(r => {
        const p = propertiesOf(r);
        return p ? [feature(r.geometry, p)] : [];
    }));
    const out = await mapshaper.applyCommands(`-i in.json -simplify interval=50 keep-shapes ${more} -o out.json format=geojson`, { 'in.json': input });
    return String(out['out.json']);
}
const statesJson = await source('states/SOI_States.parquet', '3183172eef05fea7e2d6a4b92c1030c3de1bf274b3010bf66d3f066e56720df5', ['STATE_C', 'State_LGD'],
    r => ({ slug: Number(r.State_LGD) ? slugify(STATES[Number(r.State_LGD)]) : `${NO_CENSUS}${r.STATE_C}` }), '-clean');
// Two shapes of the census map have no code: they lie where no census was taken.
const districtsJson = await source('census-2011/Districts_2011.parquet', 'b86355695b7178b9d630da340aa59fbedbe0ed19ab2987cfc25b0f87a50a32c8', ['dtcode11'],
    r => Number(r.dtcode11) && { code: String(Number(r.dtcode11)) }, '-clean -dissolve2 code');
const todayJson = await source('districts/SOI_Districts.parquet', 'ea9d4ada7e0cd57e041e5bc6af15ed2f440c4af74f1d01375f1acfbaffe7c959', ['District_C', 'State_LGD'],
    r => Number(r.State_LGD) === 28 && MOVED.some(m => m.name === r.District_C) && { name: r.District_C });
mkdirSync(CACHE, { recursive: true });
for (const ext of ['shp', 'dbf', 'shx', 'prj']) {
    if (existsSync(resolve(CACHE, `2011_Dist.${ext}`))) continue;
    const res = await fetch(`${DATAMEET}.${ext}`);
    if (!res.ok) fail(`${res.status} fetching 2011_Dist.${ext}`);
    writeFileSync(resolve(CACHE, `2011_Dist.${ext}`), Buffer.from(await res.arrayBuffer()));
}
const noCensusJson = (await mapshaper.applyCommands(`-i "${resolve(CACHE, '2011_Dist.shp')}" name=old -filter "String(censuscode) == '0'" -o out.json format=geojson`))['out.json'];

// 2. States and disputed areas.
const stateMap = JSON.parse(statesJson);
const own = { ...stateMap, features: stateMap.features.filter(f => !f.properties.slug.startsWith(NO_CENSUS)) };

// 3. Each district in its state: the state most of it lies in. Land where no census was taken is kept apart.
const cut = await mapshaper.applyCommands([
    '-i states.json name=states -i districts.json name=districts -i nocensus.json name=nocensus',
    '-erase target=districts source=nocensus',
    '-union target=districts,states fields=code,slug name=pieces -each target=pieces "km2 = this.area / 1e6"',
    '-o target=pieces pieces.json format=geojson',
].join(' '), { 'states.json': collection(own.features), 'districts.json': districtsJson, 'nocensus.json': noCensusJson });
const pieces = JSON.parse(cut['pieces.json']).features.filter(f => f.properties.code && f.properties.slug);
const stateOf = {};
for (const [code, list] of Map.groupBy(pieces, f => f.properties.code)) {
    const km2 = {};
    for (const { properties: p } of list) km2[p.slug] = (km2[p.slug] ?? 0) + p.km2;
    stateOf[code] = Object.entries(km2).sort((a, b) => b[1] - a[1])[0][0];
}
const noCensus = await mapshaper.applyCommands('-i nocensus.json name=n -i states.json name=s -clip target=s n -filter target=s "slug == \'jammu-and-kashmir\' || slug == \'ladakh\'" -o target=s out.json format=geojson', { 'nocensus.json': noCensusJson, 'states.json': collection(own.features) });
const inPlace = pieces.filter(f => stateOf[f.properties.code] === f.properties.slug);
const moved = await mapshaper.applyCommands('-i pieces.json name=p -i today.json name=t -union target=p,t fields=code,name name=m -o target=m out.json format=geojson', {
    'pieces.json': collection(pieces.filter(f => stateOf[f.properties.code] !== f.properties.slug && f.properties.slug === 'andhra-pradesh')), 'today.json': todayJson,
});
for (const f of JSON.parse(moved['out.json']).features) {
    const to = MOVED.find(m => m.from === f.properties.code && m.name === f.properties.name);
    if (to) inPlace.push(feature(f.geometry, { code: to.to, slug: 'andhra-pradesh' }));
}
const shapes = await mapshaper.applyCommands('-i p.json -dissolve2 key copy-fields=stateSlug -o out.json format=geojson', { 'p.json': collection([
    ...inPlace.map(f => feature(f.geometry, { key: f.properties.code, stateSlug: f.properties.slug })),
    ...JSON.parse(noCensus['out.json']).features.map(f => feature(f.geometry, { key: NO_CENSUS + f.properties.slug, stateSlug: f.properties.slug })),
]) });
const filled = await fillGaps({ seats: JSON.parse(shapes['out.json']), states: own, hold: key => key.startsWith(NO_CENSUS) });
console.log(`[geo] ${filled.filledKm2.toFixed(0)} km2 in no district given to the neighbouring one`);
for (const a of filled.apart.filter(x => x.km2 > 5)) console.log(`[geo] apart from every district: ${a.km2.toFixed(1)} km2 at ${a.at.map(v => v.toFixed(3))} -> ${NAMES[a.key]} (${a.km.toFixed(1)} km away)`);
if (filled.left.length) fail(`${filled.left.length} pieces of states are in no district`);

// 4. One topology, simplified once; every layer is derived from it.
const nameOf = slug => RENAMED[slug] ?? Object.values(STATES).find(n => slugify(n) === slug);
const all = [
    ...filled.seats.features.map(({ geometry, properties: { key, stateSlug } }) => feature(geometry, {
        kind: key.startsWith(NO_CENSUS) ? 'empty' : 'district', name: NAMES[key] ?? null, state: nameOf(stateSlug), stateSlug, census2011Code: key.startsWith(NO_CENSUS) ? null : key,
    })),
    ...stateMap.features.filter(f => f.properties.slug.startsWith(NO_CENSUS)).map(f => feature(f.geometry, { kind: 'disputed', name: null, state: null, stateSlug: null, census2011Code: null })),
];
const built = await mapshaper.applyCommands([
    '-i all.json name=all -clean',
    `-simplify interval=${DETAIL_M} keep-shapes`,
    '-dissolve target=all + name=india -each target=india "name = \'India\'"',
    '-filter target=all "kind != \'disputed\'" + name=land',
    '-dissolve target=land stateSlug copy-fields=state + name=states -each target=states "name = state, slug = stateSlug, areaKm2 = Math.round(this.area / 1e6)"',
    '-filter target=all "kind == \'district\'" + name=districts -each target=districts "areaKm2 = Math.round(this.area / 1e6)"',
    '-points target=states inner + name=state_labels -each target=state_labels "kind = \'state\'" -filter-fields target=state_labels name,kind,stateSlug,areaKm2',
    '-points target=districts inner + name=district_labels -filter-fields target=district_labels name,kind,stateSlug,census2011Code,areaKm2',
    '-merge-layers target=state_labels,district_labels force name=labels',
    '-filter-fields target=districts name,state,stateSlug,census2011Code',
    '-filter-fields target=states name,slug',
    ...['india', 'states', 'districts', 'labels'].map(l => `-o target=${l} ${l}.geojson format=geojson precision=0.001`),
].join(' '), { 'all.json': collection(all) });

// 5. Check the result before anyone relies on it.
const read = l => JSON.parse(built[`${l}.geojson`]).features;
const count = (l, n) => { if (read(l).length !== n || read(l).some(f => !f.geometry)) fail(`${l}: ${read(l).length} shapes, expected ${n}, all with an area`); };
count('india', 1); count('states', 36); count('districts', 640); count('labels', 676);
if (new Set(read('districts').map(d => d.properties.census2011Code)).size !== 640) fail('census2011Code is not unique');
if (read('districts').some(d => !d.properties.name)) fail('a district has no name');

// Labels of states have no district code; the merge leaves it as null.
const labels = read('labels');
for (const l of labels) if (l.properties.census2011Code == null) delete l.properties.census2011Code;
built['labels.geojson'] = `{"type":"FeatureCollection","features":[\n${labels.map(l => JSON.stringify(l)).join(',\n')}\n]}\n`;
for (const l of ['india', 'states', 'districts', 'labels']) {
    writeFileSync(resolve(OUT, `${l}.geojson`), built[`${l}.geojson`]);
    console.log(`[geo] ${l}.geojson: ${read(l).length} shapes, ${(readFileSync(resolve(OUT, `${l}.geojson`)).length / 1024).toFixed(0)} KB`);
}
