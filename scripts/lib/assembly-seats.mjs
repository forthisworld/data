/**
 * The assembly seats of one state, at full precision, before anything is written.
 *
 * Used by build-assembly.mjs (which writes the assembly files) and by build-constituencies.mjs (which
 * draws a state's Lok Sabha seats as the union of its assembly seats). Both must work from the same
 * unrounded shapes: the published files are rounded, and rounded shapes overlap the next state's seats.
 *
 * Source: DataMeet's assembly-constituencies/India_AC.shp (CC BY 2.5 India), pinned below. For Jammu & Kashmir, redrawn
 * in 2022, and Sikkim, whose forests that file leaves without a seat number, the maps of 2024_maps_supplement
 * (public domain, by Shijith Kunhitty), made from the Chief Electoral Officer's and the Election Commission's maps.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import mapshaper from 'mapshaper';
import { fillGaps } from './fill-gaps.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const COMMIT = 'b3fbbde595310b397a55d718e0958ce249a4fa1f';
const BASE = `https://raw.githubusercontent.com/datameet/maps/${COMMIT}/assembly-constituencies/India_AC`;
const CACHE = resolve(ROOT, 'temp/geo/ac/India_AC');
const SUPPLEMENT = 'https://raw.githubusercontent.com/shijithpk/2024_maps_supplement/ea7b72fc761815bfd2392b19793d5af2deb52455';
const GEO = resolve(ROOT, 'public/geo/in');

/**
 * States we have checked: the file's state name, seat count, Census 2011 state code (for Lok Sabha keys), and how many
 * assembly seats make up each Lok Sabha seat. The delimitation made that number the same across most states; where it
 * could not, it is { how many assembly seats: how many Lok Sabha seats have that many }.
 *
 * Every seat's Lok Sabha seat was compared with Wikipedia's list of the state's constituencies (23 December 2026).
 * `lokSabha` corrects the file where that list differs and the corrected numbers per Lok Sabha seat come out as the
 * delimitation made them; where only the list was uneven, the file was kept. `firstSeat` and `firstLokSabha` are
 * what the file's numbers start after, and `lastSeat` where they end: it has Andhra Pradesh as it was before Telangana.
 *
 * `seats` is how many the map has. `undrawn` lists groups of city seats that the file draws as one shape under the number
 * of one of them: the shape is kept apart, as no one's, and none of the group is drawn. The group's 2011 district and
 * Lok Sabha seats are given here, so that lists of a district's or a Lok Sabha seat's MLAs are still complete.
 * `supplement` is the file of 2024_maps_supplement to use instead, and `lokSabhaSeats` the assembly seats of each
 * Lok Sabha seat, where the file does not say.
 */
export const ASSEMBLY_STATES = {
    karnataka: {
        file: 'KARNATAKA', seats: 224, stCode: 29, perLokSabhaSeat: 8,
        // Areas the file draws with no seat number: a point inside each, and the seat it belongs to.
        unnamed: [
            // Almost all of this shape is BBMP ward 114, Agaram (8.7 of its 9.7 km2; the rest is slivers
            // along its edge). Agaram is one of the wards of Shanti Nagar, seat 163: the BBMP 198-ward
            // list of 2009 records each ward's assembly constituency (DataMeet, Municipal_Spatial_Data,
            // Bangalore/BBMP_oldWards.geojson).
            { at: [77.641, 12.941], acNo: 163 },
        ],
    },
    'tamil-nadu': {
        file: 'TAMIL NADU', seats: 234, stCode: 33, perLokSabhaSeat: 6,
        // The file puts Alangulam in Tenkasi (37). It is in Tirunelveli (38): Chief Electoral Officer, Tamil Nadu,
        // https://www.elections.tn.gov.in/PS26032019/dt29/English/AC223.pdf
        lokSabha: { 223: 38 },
        // Names the file cuts off at 20 letters or gets wrong, as the Assembly's member list has them.
        names: {
            11: 'Dr. Radhakrishnan Nagar', 19: 'Chepauk-Thiruvallikeni', 45: 'Kilvaithinankuppam',
            70: 'Gingee', // the file calls seats 69 and 70 both Vandavasi; this one is drawn on Gingee
            118: 'Coimbatore (North)', 120: 'Coimbatore (South)', 140: 'Tiruchirappalli (West)', 141: 'Tiruchirappalli (East)',
        },
    },
    'andhra-pradesh': { file: 'ANDHRA PRADESH', seats: 175, stCode: 37, perLokSabhaSeat: 7, firstSeat: 119, firstLokSabha: 17 },
    'arunachal-pradesh': { file: 'ARUNACHAL PRADESH', seats: 60, stCode: 12, perLokSabhaSeat: { 27: 1, 33: 1 } },
    bihar: { file: 'BIHAR', seats: 243, stCode: 10, perLokSabhaSeat: { 6: 37, 7: 3 } },
    chhattisgarh: { file: 'CHHATTISGARH', seats: 90, stCode: 22, perLokSabhaSeat: { 8: 9, 9: 2 } },
    delhi: { file: 'DELHI', seats: 70, stCode: 7, perLokSabhaSeat: 10, lokSabha: { 36: 7, 37: 7 } }, // Bijwasan and Palam: South Delhi
    goa: { file: 'GOA', seats: 40, stCode: 30, perLokSabhaSeat: 20 },
    gujarat: {
        file: 'GUJARAT', seats: 160, stCode: 24, perLokSabhaSeat: 7,
        undrawn: [
            { seats: [44, 56], area: 'Ahmedabad city', district: '474', lokSabha: { 6: [45, 55], 7: [[46, 49]], 8: [44, [50, 54], 56] } }, // drawn as "Ellisbridge"
            { seats: [159, 167], area: 'Surat city', district: '492', lokSabha: { 24: [[159, 162], 166, 167], 25: [[163, 165]] } }, // drawn as "Surat East"
        ],
    },
    haryana: { file: 'HARYANA', seats: 90, stCode: 6, perLokSabhaSeat: 9 },
    'himachal-pradesh': { file: 'HIMACHAL PRADESH', seats: 68, stCode: 2, perLokSabhaSeat: 17 },
    'jammu-and-kashmir': {
        supplement: { file: 'j_and_k_assembly_new_borders.geojson', number: 'seat_id', name: 'seat_name_en' }, seats: 90, perLokSabhaSeat: 18,
        // Delimitation Commission, order of 5 May 2022, table B: https://www.eci.gov.in/Documents/Delimitation/DelimitedLandscapeOfUnionTerritoryOfJammuKashmir.pdf
        lokSabhaSeats: {
            baramulla: [[1, 16], 27, 28], srinagar: [[17, 26], [29, 35], 37], anantnagrajouri: [36, [38, 47], [84, 90]],
            udhampur: [[48, 55], [59, 68]], jammu: [[56, 58], [69, 83]],
        },
    },
    jharkhand: { file: 'JHARKHAND', seats: 81, stCode: 20, perLokSabhaSeat: { 5: 3, 6: 11 } },
    kerala: { file: 'KERALA', seats: 140, stCode: 32, perLokSabhaSeat: 7 },
    'madhya-pradesh': {
        file: 'MADHYA PRADESH', seats: 225, stCode: 23, perLokSabhaSeat: { 8: 27, 7: 2 },
        undrawn: [{ seats: [204, 208], area: 'Indore city', district: '439', lokSabha: { 26: [[204, 208]] } }], // drawn as "Indore-1"
    },
    maharashtra: { file: 'MAHARASHTRA', seats: 288, stCode: 27, perLokSabhaSeat: 6 },
    manipur: { file: 'MANIPUR', seats: 60, stCode: 14, perLokSabhaSeat: { 28: 1, 32: 1 } },
    meghalaya: { file: 'MEGHALAYA', seats: 60, stCode: 17, perLokSabhaSeat: { 24: 1, 36: 1 } },
    mizoram: { file: 'MIZORAM', seats: 40, stCode: 15, perLokSabhaSeat: 40 },
    nagaland: { file: 'NAGALAND', seats: 60, stCode: 13, perLokSabhaSeat: 60 },
    odisha: { file: 'ORISSA', seats: 147, stCode: 21, perLokSabhaSeat: 7, lokSabha: { 111: 18 } }, // Jayadev: Bhubaneswar
    puducherry: { file: 'PUDUCHERRY', seats: 30, stCode: 34, perLokSabhaSeat: 30 },
    punjab: { file: 'PUNJAB', seats: 117, stCode: 3, perLokSabhaSeat: 9, lokSabha: { 107: 12, 108: 12 } }, // Dhuri and Sangrur: Sangrur
    rajasthan: { file: 'RAJASTHAN', seats: 200, stCode: 8, perLokSabhaSeat: 8, lokSabha: { 65: 8, 66: 8, 67: 8, 68: 8 } }, // around Alwar: Alwar
    sikkim: {
        // The 32nd seat, Sangha, is elected by the monks and nuns of the monasteries and has no territory.
        supplement: { file: 'sikkim_assembly_updated.geojson', number: 'ac_num', name: 'ac_name' }, seats: 31, perLokSabhaSeat: 31,
        lokSabhaSeats: { '11-1': [[1, 31]] },
    },
    telangana: { file: 'ANDHRA PRADESH', seats: 119, stCode: 36, perLokSabhaSeat: 7, lastSeat: 119 },
    tripura: { file: 'TRIPURA', seats: 60, stCode: 16, perLokSabhaSeat: 30, lokSabha: { 29: 2 } }, // Krishnapur: Tripura East
    'uttar-pradesh': { file: 'UTTAR PRADESH', seats: 403, stCode: 9, perLokSabhaSeat: { 5: 77, 6: 3 }, lokSabha: { 24: 5 } }, // Noorpur: Nagina
    uttarakhand: { file: 'UTTARKHAND', seats: 70, stCode: 5, perLokSabhaSeat: 14 },
    'west-bengal': { file: 'WEST BENGAL', seats: 294, stCode: 19, perLokSabhaSeat: 7, lokSabha: { 84: 13, 85: 12 } }, // Nabadwip: Ranaghat; Krishnanagar Dakshin: Krishnanagar
};

const listNames = JSON.parse(readFileSync(resolve(import.meta.dirname, '../assembly-seats.json'), 'utf8'));
for (const [state, cfg] of Object.entries(ASSEMBLY_STATES)) {
    if (listNames[state]) cfg.names = Object.fromEntries(listNames[state].map(([number, name]) => [number, name]));
}

/** Shapes the file draws with no seat number and we have no seat for: kept while lines are drawn, never shown as a seat. */
export const UNNAMED = '?';

/** The key whose list of numbers and [from, to] ranges has this number. */
const listedUnder = (lists, n) => Object.entries(lists ?? {}).find(([, list]) => list.some(x => (Array.isArray(x) ? x[0] <= n && n <= x[1] : x === n)))?.[0];

/** The seats that exist but are not on the map, with what is known of where they are: { acNo, area, district, pcKey }. */
export function undrawnSeats(state) {
    const cfg = ASSEMBLY_STATES[state];
    return (cfg?.undrawn ?? []).flatMap(({ seats: [from, to], area, district, lokSabha }) => Array.from({ length: to - from + 1 }, (_, i) => {
        const pc = listedUnder(lokSabha, from + i);
        if (!pc) throw new Error(`${state} ${from + i}: no Lok Sabha seat given`);
        return { acNo: from + i, area, district, pcKey: `${state}:${cfg.stCode}-${pc}` };
    }));
}

/**
 * Cities the map draws whole although their parts vote in more than one Lok Sabha seat. The map has to put such a city
 * in one of them, so a spot in it says nothing of its MP: { area, seats: [Lok Sabha keys] }.
 */
export function sharedCities() {
    return Object.keys(ASSEMBLY_STATES).flatMap(state => {
        const areas = Map.groupBy(undrawnSeats(state), s => s.area);
        return [...areas].map(([area, list]) => ({ area, seats: [...new Set(list.map(s => s.pcKey))].sort() }));
    }).filter(c => c.seats.length > 1);
}

const inRing = ([px, py], ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
};
const contains = (g, pt) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some(poly => inRing(pt, poly[0]) && !poly.slice(1).some(hole => inRing(pt, hole)));

/**
 * @param {string} state  our state slug; must be in ASSEMBLY_STATES
 * @param {{ quiet?: boolean }} [options]
 * @returns {Promise<{ source: GeoJSON.FeatureCollection, seats: GeoJSON.FeatureCollection }>}
 *   source: each seat as the file draws it, clipped to the state (district overlap is measured on this).
 *   seats: the same seats with every gap closed, so together they cover the state exactly. May include
 *   UNNAMED shapes. Properties: key, acNo, name, pcKey, stateSlug.
 */
export async function assemblySeats(state, { quiet = false } = {}) {
    const cfg = ASSEMBLY_STATES[state];
    if (!cfg) throw new Error(`No checked assembly seats for ${state}. Checked states: ${Object.keys(ASSEMBLY_STATES).join(', ')}`);
    const { firstSeat = 0, firstLokSabha = 0, lastSeat = Infinity } = cfg;
    const say = quiet ? () => {} : console.log;

    mkdirSync(resolve(CACHE, '..'), { recursive: true });
    const supplement = cfg.supplement && resolve(CACHE, '..', cfg.supplement.file);
    if (supplement && !existsSync(supplement)) {
        const res = await fetch(`${SUPPLEMENT}/${cfg.supplement.file}`);
        if (!res.ok) throw new Error(`${cfg.supplement.file}: ${res.status}`);
        writeFileSync(supplement, Buffer.from(await res.arrayBuffer()));
    }
    if (!supplement) for (const ext of ['shp', 'dbf', 'shx', 'prj']) {
        if (existsSync(`${CACHE}.${ext}`)) continue;
        const res = await fetch(`${BASE}.${ext}`);
        if (!res.ok) throw new Error(`${BASE}.${ext}: ${res.status}`);
        writeFileSync(`${CACHE}.${ext}`, Buffer.from(await res.arrayBuffer()));
    }

    const states = JSON.parse(readFileSync(resolve(GEO, 'states.geojson'), 'utf8'));
    const own = { ...states, features: states.features.filter(f => f.properties.slug === state) };
    if (!own.features.length) throw new Error(`No state ${state} in states.geojson`);

    const clipped = await mapshaper.applyCommands(
        [
            ...(supplement ? [
                `-i ${supplement} name=ac`,
                // A shape with a number that is no seat: the part of the state that votes in none.
                `-each target=ac "AC_NO = Number(${cfg.supplement.number}), AC_NO = AC_NO <= ${cfg.seats} ? AC_NO : 0, AC_NAME = ${cfg.supplement.name}, PC_NO = 0"`,
                '-simplify target=ac interval=40 keep-shapes', // these files are drawn far finer than the others
            ] : [`-i ${CACHE}.shp name=ac`,
            `-filter target=ac "ST_NAME == '${cfg.file}' && !(AC_NO > 0 && AC_NO <= ${firstSeat})${lastSeat < Infinity ? ` && AC_NO <= ${lastSeat}` : ''}"`]),
            '-clean target=ac',
            '-i state.json name=state',
            '-clip target=ac state',
            `-each target=ac "acNo = AC_NO > 0 && !(${(cfg.undrawn ?? []).map(({ seats: [from, to] }) => `AC_NO >= ${from} && AC_NO <= ${to}`).join(' || ') || 'false'}) ? AC_NO - ${firstSeat} : 0, key = acNo > 0 ? '${state}:' + acNo : '${UNNAMED}' + this.id, name = AC_NAME, pcKey = '${state}:${cfg.stCode}-' + (PC_NO - ${firstLokSabha}), stateSlug = '${state}'"`,
            // Some seats come in several parts, each a shape of its own.
            '-dissolve2 target=ac key copy-fields=acNo,name,pcKey,stateSlug',
            '-filter-fields target=ac key,acNo,name,pcKey,stateSlug',
            '-filter target=ac "this.area > 0"',
            '-o target=ac ac.json',
        ].join(' '),
        { 'state.json': JSON.stringify(own) },
    );
    const source = JSON.parse(clipped['ac.json']);
    for (const { properties: p } of source.features) {
        p.name = cfg.names?.[p.acNo] ?? p.name;
        const lokSabha = listedUnder(cfg.lokSabhaSeats, p.acNo);
        if (cfg.lokSabhaSeats) p.pcKey = lokSabha && `${state}:${lokSabha}`;
        if (cfg.lokSabha?.[p.acNo]) p.pcKey = `${state}:${cfg.stCode}-${cfg.lokSabha[p.acNo]}`;
    }
    for (const fix of cfg.unnamed ?? []) {
        const shape = source.features.find(f => f.properties.key.startsWith(UNNAMED) && contains(f.geometry, fix.at));
        const seat = source.features.find(f => f.properties.acNo === fix.acNo);
        if (!shape || !seat) throw new Error(`${state}: no unnamed area at ${fix.at}, or no seat ${fix.acNo}`);
        shape.properties = { ...seat.properties };
        say(`unnamed area at ${fix.at}: joined to ${seat.properties.name}`);
    }

    const filled = await fillGaps({ seats: source, states: own, hold: key => key.startsWith(UNNAMED) });
    for (const a of filled.apart) say(`apart from every seat: ${a.km2.toFixed(1)} km2 at ${a.at.map(v => v.toFixed(3))} -> ${a.key} (${a.km.toFixed(1)} km away)`);
    const leftKm2 = filled.left.reduce((s, x) => s + x.km2, 0);
    if (leftKm2 > 1) throw new Error(`${state}: ${leftKm2.toFixed(1)} km2 of the state is still in no seat`);
    const named = filled.seats.features.filter(f => !f.properties.key.startsWith(UNNAMED));
    if (named.length !== cfg.seats || new Set(named.map(f => f.properties.acNo)).size !== cfg.seats) {
        throw new Error(`${state}: expected ${cfg.seats} seats, got ${named.length}`);
    }
    const inside = Map.groupBy([...named.map(f => f.properties), ...undrawnSeats(state)], x => x.pcKey);
    const sizes = Map.groupBy([...inside.values()], x => x.length);
    const should = typeof cfg.perLokSabhaSeat === 'number' ? { [cfg.perLokSabhaSeat]: inside.size } : cfg.perLokSabhaSeat;
    if (sizes.size !== Object.keys(should).length || [...sizes].some(([size, x]) => should[size] !== x.length)) {
        throw new Error(`${state}: assembly seats in each Lok Sabha seat should be ${JSON.stringify(should)}, but ${[...inside].map(([key, x]) => `${key} has ${x.length}`).join(', ')}`);
    }
    say(`${state}: ${filled.filledKm2.toFixed(1)} km2 of gaps given to the neighbouring seat, ${leftKm2.toFixed(2)} km2 left empty`);
    return { source, seats: filled.seats };
}
