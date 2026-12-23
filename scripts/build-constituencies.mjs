#!/usr/bin/env node
/**
 * Lok Sabha constituency boundaries for the atlas:  npm run geo:pc
 *
 * Source: DataMeet's india_pc_2019_simplified.geojson (CC0, by Arun Ganesh), pinned below.
 * Each seat is clipped to the state it falls in on OUR state boundaries (public/geo/in/states.geojson),
 * so a constituency's edge on a state border is exactly the state line already drawn, and the
 * lines drawn between constituencies are only those inside a state. Nothing here can draw a border
 * that disagrees with the official outline. Parts of a state that no seat covers (the two files'
 * line-work differs, and the source leaves out some water and marsh) go to the neighbouring seat of
 * the same state, and islands and exclaves that touch no seat to the nearest one (scripts/lib/fill-gaps.mjs).
 *
 * Where we have checked a state's assembly seats (scripts/lib/assembly-seats.mjs), its Lok Sabha seats
 * are drawn from them instead: a Lok Sabha seat is by law a set of whole assembly seats, so the two
 * layers then agree at every point. When a state is added there, run geo:ac for it and geo:pc again.
 *
 * Assam and Jammu & Kashmir (except Ladakh) were redrawn by the 2023 and 2022 delimitations, after this file was made.
 * Jammu & Kashmir's seats are drawn from its assembly seats; Assam's come from 2024_maps_supplement (public domain, by
 * Shijith Kunhitty), traced from the Election Commission's map. Its lines are approximate.
 *
 * Writes public/geo/in/pc.geojson (one polygon per seat: key "<stateSlug>:<pcNo>", name, stateSlug)
 * and public/geo/in/pc-lines.geojson (lines between seats in the same state).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import mapshaper from 'mapshaper';
import { fillGaps } from './lib/fill-gaps.mjs';
import { assemblySeats, ASSEMBLY_STATES, UNNAMED } from './lib/assembly-seats.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const COMMIT = 'b3fbbde595310b397a55d718e0958ce249a4fa1f';
const URL = `https://raw.githubusercontent.com/datameet/maps/${COMMIT}/parliamentary-constituencies/india_pc_2019_simplified.geojson`;
const CACHE = resolve(ROOT, 'temp/geo/india_pc_2019_simplified.geojson');
const OUT = resolve(ROOT, 'public/geo/in');

/** Redrawn after 2019; drawn from other maps. */
const REDRAWN = (p) => p.st_name === 'Assam' || (p.st_name === 'Jammu & Kashmir' && p.pc_name !== 'Ladakh');

const ASSAM = 'https://raw.githubusercontent.com/shijithpk/2024_maps_supplement/ea7b72fc761815bfd2392b19793d5af2deb52455/assam_ls_new_borders.geojson';
const ASSAM_CACHE = resolve(ROOT, 'temp/geo/assam_ls_new_borders.geojson');
/** The file's names, as the Lok Sabha's member list has them; the old name is in brackets there. */
const assamName = p => (p.ls_seat_name === 'Gauhati' ? 'Guwahati' : p.ls_seat_name.replace(/ \(ex .*\)$/, ''));

if (!existsSync(ASSAM_CACHE)) {
    mkdirSync(resolve(ASSAM_CACHE, '..'), { recursive: true });
    const res = await fetch(ASSAM);
    if (!res.ok) throw new Error(`${ASSAM}: ${res.status}`);
    writeFileSync(ASSAM_CACHE, await res.text());
}
const assam = await mapshaper.applyCommands('-i assam.json -simplify interval=40 keep-shapes -o out.json format=geojson', { 'assam.json': readFileSync(ASSAM_CACHE) });
if (!existsSync(CACHE)) {
    mkdirSync(resolve(CACHE, '..'), { recursive: true });
    const res = await fetch(URL);
    if (!res.ok) throw new Error(`${URL}: ${res.status}`);
    writeFileSync(CACHE, await res.text());
}
const pc = JSON.parse(readFileSync(CACHE, 'utf8'));
const states = readFileSync(resolve(OUT, 'states.geojson'), 'utf8');
const ourStates = new Set(JSON.parse(states).features.map(f => f.properties.slug));

// Each seat's state, from the file's own state name, as our slug (today's states and UTs).
const STATE = {
    'Orissa': 'odisha', 'Daman & Diu': 'dadra-and-nagar-haveli-and-daman-and-diu',
    'Dadra & Nagar Haveli': 'dadra-and-nagar-haveli-and-daman-and-diu', 'Andaman & Nicobar': 'andaman-and-nicobar',
    'Jammu & Kashmir': 'jammu-and-kashmir',
};
const slugOf = p => (p.pc_name === 'Ladakh' ? 'ladakh' : STATE[p.st_name] ?? p.st_name.toLowerCase().replace(/ /g, '-'));
const kept = { ...pc, features: pc.features.filter(f => !REDRAWN(f.properties)) };
for (const f of kept.features) {
    const p = f.properties;
    // Errata in the source file: Maharashtra seat 30 is Mumbai South Central (31 is Mumbai South).
    if (p.st_name === 'Maharashtra' && p.pc_no === 30) p.pc_name = 'Mumbai South Central';
    p.slug = slugOf(p);
    if (!ourStates.has(p.slug)) throw new Error(`No state "${p.slug}" for ${p.pc_name} (${p.st_name})`);
    // Unique even where two old territories merged (Daman & Diu and Dadra & Nagar Haveli are both seat 1).
    p.key = `${p.slug}:${p.st_code}-${p.pc_no}`;
}

// A redrawn seat has no census number: its key is its name, as in the member list.
const nameKey = name => name.toLowerCase().replace(/[^a-z]/g, '');
/** Seats drawn only from their assembly seats, in the order of the delimitation. */
const REDRAWN_NAMES = { 'jammu-and-kashmir': ['Baramulla', 'Srinagar', 'Anantnag-Rajouri', 'Udhampur', 'Jammu'] };
for (const f of JSON.parse(assam['out.json']).features) {
    const name = assamName(f.properties);
    kept.features.push({ ...f, properties: { slug: 'assam', key: `assam:${nameKey(name)}`, pc_no: Number(f.properties.ls_seat_code), pc_name: name } });
}

const clipped = await mapshaper.applyCommands(
    [
        '-i pc.json name=pc -i states.json name=states',
        // The source has a few self-intersecting rings; without this, -union drops those seats.
        '-clean target=pc',
        // Cut every seat by every state, keep only the piece inside its own state, then re-merge.
        '-union target=pc,states fields=slug,key,pc_no,pc_name name=pieces',
        '-filter target=pieces "slug_1 == slug_2"',
        '-each target=pieces "stateSlug = slug_1, name = pc_name"',
        '-dissolve2 target=pieces key copy-fields=name,stateSlug,pc_no',
        '-rename-layers seats target=pieces',
        '-filter target=seats "key != null"',
        '-filter-slivers target=seats min-area=0.2km2',
        '-each target=seats "pcNo = pc_no, delete pc_no"',
        '-o target=seats clipped.json',
    ].join(' '),
    { 'pc.json': JSON.stringify(kept), 'states.json': states },
);
/**
 * Uncovered pieces that the nearest-seat rules give to the wrong seat. Found by checking every filled
 * piece over 5 km2: is the district it lies in one of the receiving seat's districts? For those that are
 * not, the seat comes from DataMeet's assembly-seat file (India_AC.shp, pinned in lib/assembly-seats.mjs),
 * which records each assembly seat's Lok Sabha seat.
 */
const GAP_SEATS = [
    // Coast north of Surat (553 km2, Surat district). The assembly seat on this coast is Olpad (155), in Surat.
    { at: [72.723, 21.546], key: 'gujarat:24-24' },
    // Island at the mouth of the Tapi (16 km2, Surat district). The nearest assembly seat is Choryasi (168), in Navsari.
    { at: [72.685, 21.131], key: 'gujarat:24-25' },
    // Coast near Tuni (49 km2, East Godavari district). The assembly seat here is Tuni (154), in Kakinada.
    { at: [82.435, 17.159], key: 'andhra-pradesh:37-6' },
    // South Garo Hills district (5 km2), all of which is in Tura; the nearest Tura assembly seat is Rongara-Siju (58).
    { at: [90.872, 25.160], key: 'meghalaya:17-2' },
];
const filled = await fillGaps({ seats: JSON.parse(clipped['clipped.json']), states: JSON.parse(states), assign: GAP_SEATS });
// What is left should be only the states whose seats are not drawn at all.
const drawn = new Set(filled.seats.features.map(f => f.properties.stateSlug));
const leftKm2 = filled.left.filter(x => drawn.has(x.slug)).reduce((s, x) => s + x.km2, 0);
for (const a of filled.apart.filter(x => x.km2 > 1)) console.log(`apart from every seat: ${a.km2.toFixed(1)} km2 at ${a.at.map(v => v.toFixed(3))} -> ${a.key} (${a.km.toFixed(1)} km away)`);
if (leftKm2 > 1) throw new Error(`${leftKm2.toFixed(0)} km2 inside states with seats is still in no seat`);

// States whose assembly seats we have: each Lok Sabha seat becomes the union of its assembly seats.
// `measured` is what district overlap is measured on: the source shape, or the assembly-built shape.
const measured = JSON.parse(clipped['clipped.json']);
for (const slug of Object.keys(ASSEMBLY_STATES)) {
    // Unrounded shapes: they end exactly on the state line, as the Lok Sabha seats of the next state do.
    const { seats: acSeats } = await assemblySeats(slug, { quiet: true });
    const ours = filled.seats.features.filter(f => f.properties.stateSlug === slug);
    // Land in no assembly seat of ours (a city drawn as one, a salt marsh) stays in the Lok Sabha seat it was in.
    const noSeat = acSeats.features.filter(f => f.properties.key.startsWith(UNNAMED));
    const rest = ours.length && noSeat.length ? '-i rest.json name=rest -i old.json name=old -union target=rest,old fields=key name=rest2 -each target=rest2 "pcKey = key_2 || null" -filter target=rest2 "key_1 != null && pcKey != null" -filter-fields target=rest2 pcKey -merge-layers target=ac,rest2 force name=ac' : '';
    const joined = await mapshaper.applyCommands(`-i ac.json name=ac -filter "key.charAt(0) != '${UNNAMED}'" -filter-fields pcKey ${rest} ${rest ? '-dissolve2' : '-dissolve'} target=ac pcKey -o target=ac pc.json`, {
        'ac.json': JSON.stringify(acSeats), 'rest.json': JSON.stringify({ type: 'FeatureCollection', features: noSeat }), 'old.json': JSON.stringify({ type: 'FeatureCollection', features: ours }),
    });
    const built = new Map(JSON.parse(joined['pc.json']).features.map(f => [f.properties.pcKey, f.geometry]));
    if (!ours.length) for (const [i, name] of REDRAWN_NAMES[slug].entries()) {
        const key = `${slug}:${nameKey(name)}`;
        const f = { type: 'Feature', properties: { key, name, stateSlug: slug, pcNo: i + 1 }, geometry: built.get(key) };
        ours.push(f);
        filled.seats.features.push(f);
        measured.features.push(structuredClone(f));
    }
    const unmatched = [...ours.filter(f => !built.has(f.properties.key)).map(f => f.properties.key), ...[...built.keys()].filter(k => !ours.some(f => f.properties.key === k))];
    if (unmatched.length) throw new Error(`${slug}: assembly seats and Lok Sabha seats do not pair up: ${unmatched.join(', ')}`);
    for (const f of ours) f.geometry = built.get(f.properties.key);
    for (const f of measured.features) if (built.has(f.properties.key)) f.geometry = built.get(f.properties.key);
    console.log(`${slug}: ${ours.length} Lok Sabha seats drawn from its assembly seats`);
}

const out = await mapshaper.applyCommands(
    [
        '-i filled.json name=seats',
        // Seats built from assembly seats meet the next state's seats within a hair; close what is left.
        '-clean target=seats',
        '-innerlines target=seats where="A.stateSlug == B.stateSlug" + name=lines',
        '-each target=lines "kind = \'pc\'"',
        '-o target=seats seats.json precision=0.0001',
        '-o target=lines lines.json precision=0.0001',
        // Which 2011 districts each seat overlaps, and by how much (for "who represents this district").
        // Measured on the seat as the source draws it (or as built from assembly seats), so a filled gap
        // never adds a district to a seat.
        '-i source.json name=src',
        '-i districts.json name=districts',
        '-each target=src "seatKm2 = this.area / 1e6"',
        '-each target=districts "districtKm2 = this.area / 1e6"',
        '-union target=src,districts fields=key,seatKm2,census2011Code,districtKm2 name=overlap',
        '-each target=overlap "km2 = this.area / 1e6"',
        '-filter target=overlap "key != null && census2011Code != null && census2011Code != \'0\'"',
        '-o target=overlap overlap.json format=json',
    ].join(' '),
    { 'filled.json': JSON.stringify(filled.seats), 'source.json': JSON.stringify(measured), 'districts.json': readFileSync(resolve(OUT, 'districts.geojson'), 'utf8') },
);

const seats = JSON.parse(out['seats.json']);
const empty = seats.features.filter(f => !f.geometry).map(f => f.properties.name);
if (empty.length) throw new Error(`Seats with no shape after clipping: ${empty.join(', ')}`);
// A seat "covers" a district when the overlap is at least 5% of either: enough to matter to people
// on both sides, ignoring slivers from the two files' different line-work.
const covers = new Map();
for (const o of JSON.parse(out['overlap.json'])) {
    if (o.km2 < 0.05 * Math.min(o.seatKm2, o.districtKm2)) continue;
    if (!covers.has(o.key)) covers.set(o.key, []);
    covers.get(o.key).push(o.census2011Code);
}
for (const f of seats.features) {
    f.properties.districts = [...new Set(covers.get(f.properties.key) ?? [])];
    delete f.properties.seatKm2;
}
const lines = JSON.parse(out['lines.json']);
const missing = kept.features.filter(f => !seats.features.some(s => s.properties.name === f.properties.pc_name));
if (missing.length > 3) throw new Error(`Seats lost in clipping: ${missing.map(f => f.properties.pc_name).join(', ')}`);
writeFileSync(resolve(OUT, 'pc.geojson'), JSON.stringify(seats));
writeFileSync(resolve(OUT, 'pc-lines.geojson'), JSON.stringify(lines));
console.log(`gaps: ${filled.filledKm2.toFixed(0)} km2 given to the neighbouring seat, ${leftKm2.toFixed(1)} km2 left empty in states with seats`);
console.log(`pc.geojson: ${seats.features.length} seats; pc-lines.geojson: ${lines.features.length} lines`);
if (missing.length) console.log('not placed:', missing.map(f => f.properties.pc_name).join(', '));
