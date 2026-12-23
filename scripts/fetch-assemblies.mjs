#!/usr/bin/env node
/**
 * Who holds each assembly seat, for every state in lib/assemblies.mjs:
 *   npm run data:assemblies                    all of them
 *   npm run data:assemblies -- bihar odisha    these
 *   npm run data:assemblies -- --check bihar   also compare each with a second list, and print where they differ
 *
 * Source: each assembly's member list on NeVA (lib/neva.mjs). A seat is found by the spelling the list used when
 * assembly-seats.json was made, or by its number, never by a guess. A seat the list leaves out, or marks vacant, is
 * vacant. Nothing is written for a state if a seat on its list is unknown or listed twice, if a party is not in
 * lib/party-names.mjs, or if the assembly's number has changed: a new assembly has new members and has to be looked at.
 *
 * When this was first run (23 December 2026), every difference between these lists and Wikipedia's was looked into. The
 * official list was right in all but one (Anantnag, a recent death), including seats it left out that Wikipedia still had
 * members for. A seat missing from the list can therefore be read as vacant.
 *
 * Writes data/in/representatives/<state>-assembly-<number>.json, joined to public/geo/in/ac/<state>.geojson where
 * that state's seats are drawn.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ASSEMBLIES } from './lib/assemblies.mjs';
import { peopleAlike, placesAlike } from './lib/alike.mjs';
import { fetchMembers, listedKey, memberName, readCards } from './lib/neva.mjs';
import { partyName, partyShort } from './lib/party-names.mjs';
import { readSecondList } from './lib/second-list.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = resolve(ROOT, 'data/in/representatives');
const AGENT = 'Mozilla/5.0 (compatible; data-ftw-fetch)';
const SEATS = JSON.parse(readFileSync(resolve(import.meta.dirname, 'assembly-seats.json'), 'utf8'));
/** More empty seats than this is a broken list, not a run of by-elections. */
const MOST_VACANT = 0.15;
const today = new Date().toISOString().slice(0, 10);

const args = process.argv.slice(2);
const check = args.includes('--check');
const newTerm = args.includes('--new-assembly');
const asked = args.filter(a => !a.startsWith('--'));
const unknown = asked.filter(s => !ASSEMBLIES[s]);
if (unknown.length) throw new Error(`Not in scripts/lib/assemblies.mjs: ${unknown.join(', ')}`);

/** What the list says of a member's party. Members without one are kept, and said to be without one. */
function partyOf(text) {
    if (/^un-?attached/i.test(text)) return { party: 'Unattached', partyShort: 'Unattached', note: 'Listed by the house as unattached to any party' };
    if (!/[a-z]/i.test(text)) return { party: 'Party not given', partyShort: '?', note: 'The house\'s list gives no party' };
    const short = partyShort(text);
    if (!short) throw new Error(`unknown party "${text}"`);
    return { party: partyName(short), partyShort: short };
}

async function read(state) {
    const cfg = ASSEMBLIES[state];
    const seatList = SEATS[state].map(([number, name, listed]) => ({ number, name, listed }));
    const { term, url, html } = await fetchMembers(cfg.house, AGENT);
    const before = readdirSync(OUT).find(f => f.startsWith(`${state}-assembly-`));
    if (before && before !== `${state}-assembly-${term}.json` && !newTerm) throw new Error(`the list is now for assembly ${term} (we have ${before}). Check it, then run again with --new-assembly and delete the old file`);

    const cards = new Map();
    for (const card of readCards(html)) {
        const found = seatList.filter(s => s.listed && listedKey(s.listed) === listedKey(card.seat));
        // A seat not seen before (it was vacant): by its number if the list gives one, otherwise by its exact name.
        const number = Number(/^\s*(\d+)\s*-/.exec(card.seat)?.[1] ?? /-\s*(\d+)\s*-/.exec(card.seat)?.[1]);
        const seat = found.length === 1 ? found[0]
            : seatList.filter(s => !s.listed).find(s => s.number === number || listedKey(card.seat).startsWith(listedKey(s.name)));
        if (!seat) throw new Error(`the list has a seat we do not know: "${card.seat}" (${card.name})`);
        if (cards.has(seat.number)) throw new Error(`seat ${seat.number} (${card.seat}) is listed twice: ${cards.get(seat.number).name}, ${card.name}`);
        cards.set(seat.number, card);
    }

    const geoFile = resolve(ROOT, `public/geo/in/ac/${state}.geojson`);
    const geo = new Map(existsSync(geoFile) ? JSON.parse(readFileSync(geoFile, 'utf8')).features.map(f => [f.properties.acNo, f.properties]) : []);
    const sources = [{
        id: `neva-${cfg.house}-${term}`, title: `${cfg.name}: members`,
        publisher: `${cfg.name}, on the National e-Vidhan Application (neva.gov.in)`, type: 'government_portal', url, retrievedAt: today,
        note: 'A seat that the list leaves out, or marks vacant, is shown as vacant.',
    }];
    const seats = seatList.map(({ number, name }) => {
        const card = cards.get(number);
        const holder = card && !card.vacant ? { name: memberName(card.name, name), ...partyOf(card.party) } : undefined;
        const fix = cfg.corrections?.[number];
        const applies = fix && holder && peopleAlike(holder.name, fix.listed) > 0.9;
        if (applies) sources.push(fix.source);
        else if (fix) console.warn(`  ${state} ${number} ${name}: the list no longer has ${fix.listed}, so the correction in lib/assemblies.mjs can go`);
        const member = applies ? undefined : holder;
        return {
            id: `${state}:${number}`, state, name, number, drawn: geo.has(number), status: member ? 'sitting' : 'vacant',
            ...(member ? { member } : {}),
            ...(applies ? { vacatedBy: { name: holder.name, reason: fix.reason, date: fix.date, sourceId: fix.source.id } } : {}),
            ...(geo.has(number) ? { lokSabhaSeat: geo.get(number).pcKey } : {}),
            sourceId: sources[0].id,
        };
    });
    const vacant = seats.filter(s => s.status === 'vacant');
    if (vacant.length > Math.max(3, seats.length * MOST_VACANT)) throw new Error(`${vacant.length} of ${seats.length} seats have no member: the list is not complete`);
    writeFileSync(resolve(OUT, `${state}-assembly-${term}.json`), JSON.stringify({
        id: `${state}-assembly-${term}`, house: cfg.name, state, term, asOf: today, sources, seats, lastVerified: today,
    }, null, 1) + '\n');
    console.log(`${state}: ${seats.length} seats, assembly ${term}; vacant: ${vacant.map(s => s.name).join(', ') || 'none'}`);
    if (check) await compare(cfg, seats);
}

/** Prints each seat where the second list has another member, another party or a vacancy. */
async function compare(cfg, seats) {
    const res = await fetch(`https://en.wikipedia.org/w/api.php?${new URLSearchParams({ action: 'parse', page: cfg.article, prop: 'text', redirects: '1', format: 'json', formatversion: '2' })}`, { headers: { 'user-agent': 'data-ftw-check/1.0' } });
    if (!res.ok) throw new Error(`Wikipedia: ${res.status}`);
    const second = [...readSecondList((await res.json()).parse.text, seats.length).values()];
    // By name, not number: some articles number their rows wrongly.
    const likeness = (s, x) => 2 * placesAlike(s.name, x.seat) + (x.number === s.number || x.no === s.number ? 0.5 : 0) + Math.max(0, ...x.holders.map(h => (s.member ? peopleAlike(s.member.name, h.name) : 0)));
    let same = 0;
    for (const s of seats) {
        const x = second.reduce((a, b) => (!a || likeness(s, b) > likeness(s, a) ? b : a), undefined);
        const now = x.vacant ? undefined : x.holders.at(-1);
        const ok = s.member ? now && peopleAlike(s.member.name, now.name) >= 0.72 && now.party === s.member.partyShort : !now;
        if (ok) { same++; continue; }
        console.log(`  ${s.number} ${s.name}: ${s.member ? `${s.member.name} (${s.member.partyShort})` : 'vacant'} | second list, ${x.seat}: ${now ? `${now.name} (${now.party ?? now.partyText})` : 'vacant'} ${now?.remark || x.vacancy || ''}`);
    }
    console.log(`  second list agrees on ${same} of ${seats.length}`);
}

let failed = 0;
for (const state of asked.length ? asked : Object.keys(ASSEMBLIES)) {
    try { await read(state); } catch (e) { failed++; console.error(`${state}: ${e.message}. Its published file is unchanged.`); }
}
if (failed) process.exitCode = 1;
