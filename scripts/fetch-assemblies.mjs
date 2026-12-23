#!/usr/bin/env node
/**
 * Who holds each assembly seat, for every state in lib/assemblies.mjs:
 *   npm run data:assemblies                    all of them
 *   npm run data:assemblies -- bihar odisha    these
 *   npm run data:assemblies -- --check bihar   also compare each with a second list, and print where they differ
 *
 * Source: each assembly's member list, on NeVA (lib/neva.mjs) or its own site (lib/house-lists.mjs). For the few with no
 * list a script can read, the Election Commission's notification of the winners and the changes since that are entered
 * in lib/assemblies.mjs, which says how the three differ. A seat is found by the spelling the list used when
 * assembly-seats.json was made, or by its number, never by a guess. A seat the list leaves out, or marks vacant, is
 * vacant. Nothing is written for a state if a seat on its list is unknown or listed twice, if a party is not in
 * lib/party-names.mjs, or if the assembly's number has changed: a new assembly has new members and has to be looked at.
 *
 * When this was first run (23 December 2026), every difference between these lists and Wikipedia's was looked into. The
 * official list was right in all but one (Anantnag, a recent death), including seats it left out that Wikipedia still had
 * members for. A seat missing from the list can therefore be read as vacant.
 *
 * Some lists are in Hindi or give no party. For those, scripts/elected/<state>.json has each member's name in Latin
 * letters and party, beside the name as the list had it when a person matched the two. When the list has another name for
 * a seat, nothing is written: someone new holds it, and has to be looked up.
 *
 * Writes data/in/representatives/<state>-assembly-<number>.json, joined to public/geo/in/ac/<state>.geojson where
 * that state's seats are drawn.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ASSEMBLIES } from './lib/assemblies.mjs';
import { undrawnSeats } from './lib/assembly-seats.mjs';
import { getText } from './lib/get-text.mjs';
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
const elected = state => resolve(import.meta.dirname, `elected/${state}.json`);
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

const PLATFORM = 'on the National e-Vidhan Application (neva.gov.in)';
const squash = s => s.replace(/\s+/g, ' ').trim();

/** What this state's source says: { term, asOf, source, cards }, a card for each seat it lists. */
async function readSource(state, cfg) {
    const known = existsSync(elected(state)) ? JSON.parse(readFileSync(elected(state), 'utf8')) : undefined;
    if (cfg.elected) {
        return {
            term: cfg.term, asOf: cfg.checked,
            source: { ...known.source, retrievedAt: cfg.checked, note: `The members as elected. Changes since then were looked for, and compared with a second list, on ${cfg.checked}; each has its own source.` },
            cards: known.seats.map(([number, seat, name, party]) => ({ number, seat, name, party, vacant: false })),
        };
    }
    const { term, url, cards } = cfg.list
        ? { url: cfg.list.url, ...cfg.list.read(await getText(cfg.list.url, AGENT)) }
        : await fetchMembers(cfg.house, AGENT).then(({ html, ...x }) => ({ ...x, cards: readCards(html) }));
    if (!term) throw new Error('the page does not say which assembly it is for');
    const source = {
        id: cfg.list ? `${state}-members-${term}` : `neva-${cfg.house}-${term}`, title: `${cfg.name}: members`,
        publisher: cfg.list ? cfg.name : `${cfg.name}, ${PLATFORM}`, type: 'government_portal', url, retrievedAt: today,
        note: 'A seat that the list leaves out, or marks vacant, is shown as vacant.',
    };
    if (!known) return { term, asOf: today, source, cards };
    const byNumber = new Map(known.seats.map(r => [r[0], r]));
    return {
        term, asOf: today, source, more: [known.source],
        cards: cards.map(card => {
            if (card.vacant) return card;
            const [, seat, name, party, listed] = byNumber.get(card.number) ?? [];
            const change = cfg.changes?.[card.number];
            if (!listed || squash(listed) !== squash(card.name)) throw new Error(`seat ${card.number} (${seat}): the list now has "${card.name}", where it had "${listed ?? 'no one'}". Look them up, then correct scripts/elected/${state}.json`);
            const now = change?.party ?? party;
            if (card.party && partyShort(card.party) !== now) throw new Error(`seat ${card.number} (${seat}): the list now gives the party "${card.party}", where we have ${now}. Look it up, then correct scripts/elected/${state}.json`);
            return { ...card, name, party: now };
        }),
    };
}

async function read(state) {
    const cfg = ASSEMBLIES[state];
    const seatList = SEATS[state].map(([number, name, listed]) => ({ number, name, listed }));
    const { term, asOf, source, more = [], cards: listedCards } = await readSource(state, cfg);
    const before = readdirSync(OUT).find(f => f.startsWith(`${state}-assembly-`));
    if (before && before !== `${state}-assembly-${term}.json` && !newTerm) throw new Error(`the list is now for assembly ${term} (we have ${before}). Check it, then run again with --new-assembly and delete the old file`);

    const cards = new Map();
    for (const card of listedCards) {
        const found = card.number ? seatList.filter(s => s.number === card.number) : seatList.filter(s => s.listed && listedKey(s.listed) === listedKey(card.seat));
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
    const undrawn = new Map(undrawnSeats(state).map(s => [s.acNo, s]));
    const sources = [source, ...more];
    const cite = s => { if (!sources.some(x => x.id === s.id)) sources.push(s); return s.id; };
    const seats = seatList.map(({ number, name }) => {
        const card = cards.get(number);
        // What happened since the list was made, or what it does not say.
        const listed = card && !card.vacant ? cfg.changes?.[number] : undefined;
        // One about a person (`for`) goes when the list has somebody else.
        const change = listed?.for && peopleAlike(memberName(card.name, name), listed.for) < 0.8 ? undefined : listed;
        if (listed && !change) console.warn(`  ${state} ${number} ${name}: the list no longer has ${listed.for}, so the change in lib/assemblies.mjs can go`);
        const holder = card && !card.vacant ? {
            name: change?.name ?? memberName(card.name, name), ...partyOf(change?.party ?? card.party),
            ...(change?.since ? { since: change.since, sinceSourceId: cite(change.source) } : {}),
            ...(change?.note ? { note: change.note, noteSourceId: cite(change.source) } : {}),
        } : undefined;
        const left = change?.vacant ? { name: holder.name, ...change.vacant, sourceId: cite(change.source) }
            : card?.vacant ? cfg.left?.[number] ?? (card.left && { ...card.left, name: memberName(card.left.name, name) }) : undefined;
        const fix = cfg.corrections?.[number];
        const applies = fix && holder && peopleAlike(holder.name, fix.listed) > 0.9;
        if (applies) sources.push(fix.source);
        else if (fix) console.warn(`  ${state} ${number} ${name}: the list no longer has ${fix.listed}, so the correction in lib/assemblies.mjs can go`);
        const member = applies || left ? undefined : holder;
        return {
            id: `${state}:${number}`, state, name, number, drawn: geo.has(number), status: member ? 'sitting' : 'vacant',
            ...(member ? { member } : {}),
            ...(left ? { vacatedBy: left } : {}),
            ...(applies ? { vacatedBy: { name: holder.name, reason: fix.reason, date: fix.date, sourceId: fix.source.id } } : {}),
            ...(geo.has(number) || undrawn.has(number) ? { lokSabhaSeat: (geo.get(number) ?? undrawn.get(number)).pcKey } : {}),
            ...(undrawn.has(number) && !geo.has(number) ? { undrawnIn: { area: undrawn.get(number).area, district: undrawn.get(number).district } } : {}),
            ...(cfg.noArea?.[number] ? { noArea: { text: cfg.noArea[number].text, sourceId: cite(cfg.noArea[number].source) } } : {}),
            sourceId: sources[0].id,
        };
    });
    const vacant = seats.filter(s => s.status === 'vacant');
    if (vacant.length > Math.max(3, seats.length * MOST_VACANT)) throw new Error(`${vacant.length} of ${seats.length} seats have no member: the list is not complete`);
    writeFileSync(resolve(OUT, `${state}-assembly-${term}.json`), JSON.stringify({
        id: `${state}-assembly-${term}`, house: cfg.name, state, term, asOf, ...(cfg.elected ? { fromElection: true } : {}), sources, seats, lastVerified: asOf,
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
