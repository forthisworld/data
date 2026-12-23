#!/usr/bin/env node
/**
 * How each sitting MP and MLA was elected, from the Election Commission's results:
 *
 *   npm run data:elections [-- <state>… | lok-sabha]
 *
 * Reads the Commission's spreadsheets (scripts/lib/elections.mjs says which) and, for each seat, takes the last
 * election on record: the general election, or a by-election held after it. The member is tied to its winner when the
 * seat is the same and the two names are alike. If they are not, the member is left out and listed with the reason:
 * nobody is matched on a guess.
 *
 * A member's earlier contests are looked for in the SAME seat only, in the older results listed there. A candidate is
 * taken to be the same person when the name is alike, the sex is the same and the age fits the years between, and only
 * one candidate fits. Contests in other seats, and in years not listed, are not on record.
 *
 * Sex, age, category and symbol are in the files. They are used for that match and not published.
 *
 * Writes data/in/elections/<house>.json. Files are kept in temp/eci/files (delete one to read it again).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { peopleAlike, placesAlike, words } from './lib/alike.mjs';
import { readIndexCard, readParties, readResults } from './lib/election-results.mjs';
import { BY_ELECTIONS, BY_ELECTIONS_SINCE, DECIDED_BY_COURT, GENERAL, SAME_PERSON } from './lib/elections.mjs';
import { partyShort } from './lib/party-names.mjs';
import { samePerson } from './lib/same-person.mjs';
import { readSheet } from './lib/sheets.mjs';
import { renamedSlug } from './lib/state-names.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const API = 'https://www.eci.gov.in/eci-backend/public/api';
const PAGES = 'https://www.eci.gov.in/statistical-report';
const CACHE = resolve(ROOT, 'temp/eci/files');
const HOUSES = resolve(ROOT, 'data/in/representatives');
const OUT = resolve(ROOT, 'data/in/elections');
const today = new Date().toISOString().slice(0, 10);
mkdirSync(CACHE, { recursive: true });
mkdirSync(OUT, { recursive: true });

const STATE = { 'nct of delhi': 'delhi', 'andaman & nicobar islands': 'andaman-and-nicobar', 'jammu & kashmir': 'jammu-and-kashmir', 'dadra & nagar haveli and daman & diu': 'dadra-and-nagar-haveli-and-daman-and-diu' };
const stateSlug = name => STATE[name.toLowerCase()] ?? renamedSlug(name) ?? name.toLowerCase().replace(/&/g, 'and').replace(/ +/g, '-');

// ---------- the Commission's files ----------
let lastRequest = 0;
async function get(url) {
    await new Promise(r => setTimeout(r, Math.max(0, lastRequest + 400 - Date.now())));
    lastRequest = Date.now();
    const res = await fetch(url, { headers: { 'user-agent': 'data-ftw-fetch' } });
    if (!res.ok) throw new Error(`${url.slice(0, 160)}: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
}
/** A page's files: [{ name, url }]. */
async function filesOf({ category, doc, folder }) {
    const j = JSON.parse(await get(category ? `${API}/election-result?category_id=${category}` : folder ? `${API}/old-assebly-by-election-innerpage-data?categories=${folder}` : `${API}/old-site-statistical-report-data?docid=${doc}`));
    const files = category ? (j.results ?? []).map(r => ({ name: `${r.title}.xls`, url: r.xlsx_url }))
        : (folder ? j.obsData.flatMap(d => d.attachments_details) : j.results.data.flatMap(d => d.document_attach)).map(a => ({ name: a.record_realname, url: a.record_location }));
    return files.filter(f => f.url && /\.xlsx?$/i.test(f.name));
}
/** The rows of a file, from the cache if it was read before, with what a citation needs. */
async function open(key, url) {
    const file = resolve(CACHE, `${key}.bin`);
    if (!existsSync(file)) {
        const buf = await get(await url());
        readSheet(buf); // an error page is not kept
        writeFileSync(file, buf);
    }
    const buf = readFileSync(file);
    return { rows: readSheet(buf), sha256: createHash('sha256').update(buf).digest('hex') };
}
const DISCLAIMER = 'The Commission compiles these reports from the index cards filled in for each seat, and says the returning officers\' statutory forms are final.';
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

async function general(house, e, houseName) {
    const year = e.counted.slice(0, 4);
    const kind = house === 'lok-sabha' ? 'ge' : 'ae';
    let files;
    const file = (what, re, not) => async () => {
        if (e.files) return `https://www.eci.gov.in/eci-backend/public/all_files/${e.files[what]}`;
        const f = (files ??= await filesOf(e)).find(x => re.test(x.name) && !not?.test(x.name));
        if (!f) throw new Error(`${house} ${year}: no ${what} among the files`);
        return f.url;
    };
    const { rows, sha256 } = await open(`${house}-${year}`, file('results', /detailed[ _-]*resul/i));
    const parties = readParties((await open(`${house}-${year}-parties`, file('parties', /list of.*parties/i, /wise/i))).rows);
    const source = {
        id: `eci-${house}-${year}`, title: `${houseName}, general election ${year}: detailed results`, publisher: 'Election Commission of India', type: 'statistics',
        url: e.page ?? `${PAGES}/${kind}/${year}/${e.category ?? (e.folder ? `cat/${e.folder}` : `doc/${e.doc}`)}`, retrievedAt: today, sha256,
    };
    const seats = readResults(rows).map(s => ({ ...s, state: s.state && house === 'lok-sabha' ? stateSlug(s.state) : house, when: e.counted, source, parties }));
    for (const [at, [name, party]] of Object.entries(e.unopposed ?? {})) {
        const [state, seat] = at.includes('|') ? at.split('|') : [house, undefined];
        seats.push({ state, number: seat ? undefined : Number(at), name: seat, candidates: [{ name, party, votes: 0 }], counted: 0, when: e.counted, source, parties });
    }
    return seats.filter(s => !e.redrawnSince?.includes(s.state));
}

async function byElections() {
    const out = [];
    for (const page of BY_ELECTIONS) {
        const index = resolve(CACHE, `by-${page.category ?? page.doc}.json`);
        if (!existsSync(index)) writeFileSync(index, JSON.stringify((await filesOf(page)).map(f => f.name)));
        const names = JSON.parse(readFileSync(index, 'utf8'));
        let fresh; // the older pages' links change each time, so they are asked for only when needed
        for (const [i, name] of names.entries()) {
            const { rows, sha256 } = await open(`by-${page.category ?? page.doc}-${i}`, async () => (fresh ??= await filesOf(page)).find(f => f.name === name).url);
            let card;
            try { card = readIndexCard(rows); } catch (e) { throw new Error(`by-election "${name}": ${e.message}`); }
            const state = stateSlug(card.state);
            const year = card.declared.slice(0, 4);
            const seat = title(card.name.replace(/\s+/g, ' '));
            out.push({
                ...card, state, when: card.declared, byElection: true,
                source: {
                    id: `eci-by-${card.house === 'lok_sabha' ? 'pc-' : ''}${state}-${card.number}-${card.declared.slice(0, 7)}`,
                    title: `${seat} (${card.house === 'lok_sabha' ? 'Lok Sabha' : 'assembly'}), by-election of ${MONTH[Number(card.polled.slice(5, 7)) - 1]} ${card.polled.slice(0, 4)}: index card`, publisher: 'Election Commission of India', type: 'statistics',
                    url: `${PAGES}/be/${year}/${page.category ?? `doc/${page.doc}`}`, retrievedAt: today, sha256,
                },
            });
        }
    }
    return out;
}

// ---------- people ----------
const near = (a, b) => peopleAlike(a, b); // one word against another, by sound
const fullWords = name => words(name.replace(/[()"']/g, ' ')).filter(w => w.length > 2);

/** The sitting member and the seat's last winner. A house writes names its own way, so the party helps when the spelling does not. */
function isWinner(seat, r) {
    const [winner] = r.candidates;
    if (SAME_PERSON[seat.id]) return title(winner.name) === SAME_PERSON[seat.id];
    if (peopleAlike(seat.member.name, winner.name) >= 0.72) return true;
    if (r.byElection && peopleAlike(seat.member.name, winner.name) < 0.6 || party(winner.party, r) !== seat.member.partyShort) return false;
    const [a, b] = [fullWords(seat.member.name), fullWords(winner.name)];
    const [x, y] = [a.join(''), b.join('')];
    return a.some(w => w.length > 3 && b.some(v => near(w, v) >= 0.8)) || Math.min(x.length, y.length) >= 6 && (x.includes(y) || y.includes(x) || x.slice(0, 8) === y.slice(0, 8));
}

// ---------- what is published ----------
const round = n => Math.round(n * 100) / 100;
const title = s => s.toLowerCase().replace(/(^|[\s.(@/-])(\p{L})/gu, (m, p, c) => p + c.toUpperCase()).trim();
const unknownParties = new Map();
/** Our short name for a party, or the name in full. The results have the Commission's abbreviation, by-election cards the name. */
function party(p, r) {
    const full = r.parties?.get(p) ?? p;
    const short = partyShort(full) ?? partyShort(p);
    if (!short) unknownParties.set(full, (unknownParties.get(full) ?? 0) + 1);
    return short ?? full;
}
function contest(r, c) {
    const position = r.candidates.indexOf(c) + 1;
    const [first, second] = r.candidates;
    const base = { year: Number(r.when.slice(0, 4)), ...(r.byElection ? { byElection: true, date: r.when } : {}), party: party(c.party, r), position, candidates: r.candidates.length, sourceId: r.source.id };
    if (!second && !c.votes) return { ...base, unopposed: true };
    return {
        ...base, votes: c.votes, voteShare: round(c.votes / r.counted * 100),
        ...(position === 1 && second ? { margin: first.votes - second.votes, marginPct: round((first.votes - second.votes) / r.counted * 100), runnerUp: { name: title(second.name), party: party(second.party, r) } } : {}),
        ...(r.turnout ? { turnout: r.turnout } : {}),
    };
}

const only = process.argv.slice(2);
const cards = await byElections();
console.log(`${cards.length} by-elections since ${BY_ELECTIONS_SINCE}`);
const doubtful = [];
for (const [house, elections] of Object.entries(GENERAL)) {
    if (only.length && !only.includes(house)) continue;
    const national = house === 'lok-sabha';
    const file = readdirSync(HOUSES).find(f => f.startsWith(national ? 'lok-sabha-' : `${house}-assembly-`));
    const record = JSON.parse(readFileSync(resolve(HOUSES, file), 'utf8'));
    const results = [];
    for (const e of elections) results.push(await general(house, e, record.house));
    const own = cards.filter(c => (national ? c.house === 'lok_sabha' : c.house === 'assembly' && c.state === house));

    /** The seat's row in a list of results. The Lok Sabha's lists have names, not numbers. */
    const find = (list, seat) => {
        if (!national) return list.filter(r => r.number === seat.number);
        const scored = list.filter(r => r.state === seat.state).map(r => ({ r, how: placesAlike(r.name.replace(/&/g, 'and'), seat.name) })).filter(x => x.how >= 0.8);
        const best = Math.max(...scored.map(x => x.how));
        return scored.filter(x => x.how === best).map(x => x.r);
    };
    const seats = [], unmatched = [];
    const used = new Map();
    let missing = 0;
    for (const s of record.seats) {
        const latest = find(results[0], s);
        if (latest.length !== 1) { missing++; console.warn(`   ${s.id} ${s.name}: ${latest.length} results in the last general election`); }
        const since = find(own, s).filter(r => r.when.slice(0, 7) > elections[0].counted);
        const all = [...since, ...latest].sort((a, b) => b.when.localeCompare(a.when));
        if (!s.member) continue;
        const court = DECIDED_BY_COURT[s.id];
        const why = court && peopleAlike(court.member, s.member.name) > 0.9 ? court.why
            : !all.length ? 'no result for this seat in the Election Commission\'s files'
            : s.member.since && !all[0].byElection ? 'came in at a by-election that is not in the Election Commission\'s files yet'
            : !isWinner(s, all[0]) ? `the last result on record (${all[0].byElection ? 'by-election, ' : ''}${all[0].when.slice(0, 4)}) was won by ${title(all[0].candidates[0].name)}` : null;
        if (why) { unmatched.push({ seat: s.id, name: s.member.name, why }); continue; }
        const [r] = all;
        const [winner] = r.candidates;
        const how = peopleAlike(s.member.name, winner.name);
        if (how < 0.9) doubtful.push(`${s.id} "${s.member.name}" (${s.member.partyShort}) = "${winner.name}" (${winner.party}) ${how.toFixed(2)}`);

        const before = [...find(own, s), ...results.slice(1).flatMap(list => find(list, s))].filter(x => x !== r && x.when < r.when && (elections.length > 1 || x.when.slice(0, 7) > elections[0].counted))
            .concat(r.byElection ? latest : []).sort((a, b) => b.when.localeCompare(a.when));
        const earlier = [];
        const known = [{ r, c: winner }, { r, c: { ...winner, name: s.member.name } }]; // as the results and as the house write them; a spelling or a party found once helps with the next election back
        for (const x of before) {
            const alike = k => x.candidates.filter(c => samePerson(c, k.c, Number(k.r.when.slice(0, 4)) - Number(x.when.slice(0, 4)), party(c.party, x) === party(k.c.party, k.r)));
            const fits = known.map(alike).find(f => f.length) ?? [];
            if (fits.length !== 1) continue;
            known.push({ r: x, c: fits[0] });
            earlier.push(contest(x, fits[0]));
            used.set(x.source.id, x.source);
            if (words(fits[0].name).join('') !== words(winner.name).join('')) doubtful.push(`   earlier ${s.id} ${x.when.slice(0, 4)} "${fits[0].name}" (${fits[0].party}, ${fits[0].age}) = ${r.when.slice(0, 4)} "${winner.name}" (${winner.party}, ${winner.age})`);
        }
        used.set(r.source.id, r.source);
        seats.push({ seat: s.id, member: s.member.name, listedAs: title(winner.name), last: contest(r, winner), ...(earlier.length ? { earlier } : {}), sourceId: r.source.id });
    }
    if (missing > record.seats.length / 20) throw new Error(`${house}: ${missing} seats without a result. Nothing written`);
    writeFileSync(resolve(OUT, file), JSON.stringify({
        id: `elections-${record.id}`, house: record.house, ...(national ? {} : { state: house }), asOf: today,
        generalElections: elections.map(e => Number(e.counted.slice(0, 4))), byElectionsSince: BY_ELECTIONS_SINCE,
        ...(elections.some(e => e.redrawnSince) ? { redrawn: elections.filter(e => e.redrawnSince).map(e => ({ year: Number(e.counted.slice(0, 4)), states: e.redrawnSince })) } : {}),
        note: DISCLAIMER,
        sources: [...used.values()].sort((a, b) => a.id.localeCompare(b.id)), seats, unmatched,
    }, null, 1) + '\n');
    const sitting = record.seats.filter(s => s.member).length;
    console.log(`${file}: ${seats.length} of ${sitting} sitting members tied to a result; ${seats.filter(s => s.last.byElection).length} by-elections; ${seats.filter(s => s.earlier).length} with earlier contests in the seat`);
    for (const u of unmatched) console.log(`   not matched: ${u.seat} ${u.name}: ${u.why}`);
}
writeFileSync(resolve(ROOT, 'temp/eci/doubtful.txt'), doubtful.join('\n') + '\n');
console.log(`${doubtful.length} loose matches to read in temp/eci/doubtful.txt; ${unknownParties.size} parties without a short name of ours (kept as the Commission writes them)`);
writeFileSync(resolve(ROOT, 'temp/eci/parties.txt'), [...unknownParties].sort((a, b) => b[1] - a[1]).map(x => x.join('\t')).join('\n'));
