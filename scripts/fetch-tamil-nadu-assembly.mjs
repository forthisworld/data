#!/usr/bin/env node
/**
 * Who holds each Tamil Nadu assembly seat, from the Tamil Nadu Legislative Assembly:
 *   npm run data:tamil-nadu-assembly
 *
 * Three pages of assembly.tn.gov.in are read, because none has everything:
 *   - MEMBERS, the list kept up to date: each member by name, party and seat, with the vacant seats and, in its
 *     footnotes, who left them. It has no seat numbers.
 *   - ELECTED, the list by seat number, as elected in May 2026. It gives a seat its number, and the Speaker a party.
 *   - PARTIES, the party totals, with the date each member left. The totals are checked against our own count.
 * Seats are named as on our map, which follows ELECTED: MEMBERS spells a few differently.
 * A seat of MEMBERS is matched to ELECTED by its name (and the member's, where two seats share one). If any seat
 * finds no match, or two, nothing is written.
 *
 * MEMBERS also prints home addresses, telephone numbers and e-mail addresses. They are never kept: only the name,
 * party and seat cell is read. Writes data/in/representatives/tamil-nadu-assembly-17.json, joined to
 * public/geo/in/ac/tamil-nadu.geojson by seat number.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getText } from './lib/get-text.mjs';
import { readName, readMemberCell, rowsOf, seatKey, textOf } from './lib/tamil-nadu-members.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const SITE = 'https://assembly.tn.gov.in';
const MEMBERS = `${SITE}/17thassembly/members.php`;
const ELECTED = `${SITE}/17thassembly_members.php`;
const PARTIES = `${SITE}/17thassembly/partyposition.php`;
const STATE = 'tamil-nadu';
const SEATS = 234;
const OUT = resolve(ROOT, `data/in/representatives/${STATE}-assembly-17.json`);
const today = new Date().toISOString().slice(0, 10);

/** Short name on the list: the full name as the rest of the record has it, and as PARTIES spells it when that differs. */
const PARTY = {
    TVK: ['Tamilaga Vettri Kazhagam', 'Thamilaga Vettri Kazhagam'],
    DMK: ['Dravida Munnetra Kazhagam'],
    AIADMK: ['All India Anna Dravida Munnetra Kazhagam'],
    INC: ['Indian National Congress'],
    PMK: ['Pattali Makkal Katchi'],
    'CPI(M)': ['Communist Party of India (Marxist)'],
    VCK: ['Viduthalai Chiruthaigal Katchi'],
    CPI: ['Communist Party of India'],
    IUML: ['Indian Union Muslim League'],
    BJP: ['Bharatiya Janata Party'],
    DMDK: ['Desiya Murpokku Dravida Kazhagam'],
    AMMK: ['Amma Makkal Munnetra Kazhagam', 'Amma Makkal Munnettra Kazagam'],
};

/** By-election winners. The Assembly's lists do not mark them, so each is entered here with the source it was read in. */
const BYPOLL_OCT_2026 = {
    id: 'air-bypolls-2026-10', title: 'Tamil Nadu bypoll results: TVK wins Madurantakam, Dharapuram seats',
    publisher: 'Akashvani News (All India Radio)', type: 'news_article',
    url: 'https://newsonair.gov.in/tamil-nadu-bypoll-results-tvk-wins-madurantakam-dharapuram-seats/',
    publishedDate: '2026-10-09', retrievedAt: '2026-12-23',
    note: 'Both had been elected for AIADMK in May 2026, resigned, and won the seat again for TVK.',
};
const BY_ELECTIONS = {
    35: { name: 'Maragatham Kumaravel', since: '2026-10-09', source: BYPOLL_OCT_2026 },
    101: { name: 'Sathyabama', since: '2026-10-09', source: BYPOLL_OCT_2026 },
};

const [membersHtml, electedHtml, partiesHtml] = await Promise.all([MEMBERS, ELECTED, PARTIES].map(u => getText(u, 'data-ftw-fetch-assembly')));

// ---------- the seats, by number ----------
const elected = rowsOf(electedHtml).filter(c => /^\d+$/.test(c[0])).map(c => ({ no: Number(c[0]), key: seatKey(c[1]), member: c[2], party: c[3].replace(/\s/g, '') }));
if (elected.length !== SEATS || new Set(elected.map(e => e.no)).size !== SEATS) throw new Error(`Expected ${SEATS} numbered seats, found ${elected.length}`);

const letters = s => s.toLowerCase().replace(/[^a-z]/g, '');
function numberOf(seatName, member) {
    const found = elected.filter(e => e.key === seatKey(seatName));
    const one = found.length > 1 && member
        ? found.filter(e => member.split(/[\s.]+/).some(w => w.length > 3 && letters(e.member).includes(letters(w))))
        : found;
    if (one.length !== 1) throw new Error(`Seat "${seatName}" (${member ?? 'vacant'}) matches ${one.length} numbered seats`);
    return one[0];
}

// ---------- who left ----------
const membersText = textOf(membersHtml);
const partiesText = textOf(partiesHtml);
const left = new Map();
for (const m of membersText.matchAll(/consequent on the (resignation|demise) of the (.+?)\s*, a Member elected to the Tamil Nadu Legislative Assembly from (\d+)\./g)) {
    const seat = elected.find(e => e.no === Number(m[3]));
    // "elected from Karur Constituency has resigned as a Member on 29.06.2026"
    const dated = [...partiesText.matchAll(/elected from ([^,]+?),? Constituency (?:respectively )?ha[sd] (?:resigned|demised)(?: as (?:a )?Member)? on (\d{1,2})\.(\d{1,2})\.(\d{4})/g)].find(d => seatKey(d[1]) === seat?.key);
    left.set(Number(m[3]), {
        name: readName(m[2]),
        reason: m[1] === 'demise' ? 'died' : 'resigned',
        ...(dated ? { date: `${dated[4]}-${dated[3].padStart(2, '0')}-${dated[2].padStart(2, '0')}` } : {}),
    });
}

// ---------- who sits ----------
const geo = new Map(JSON.parse(readFileSync(resolve(ROOT, `public/geo/in/ac/${STATE}.geojson`), 'utf8')).features.map(f => [f.properties.acNo, f.properties]));
const seats = new Map();
const sources = new Map();
for (const cells of rowsOf(membersHtml).filter(c => c.length > 2)) {
    const row = readMemberCell(cells[1]);
    if (!row) continue; // the heading
    const at = numberOf(row.seat, row.name);
    if (seats.has(at.no)) throw new Error(`Seat ${at.no} (${row.seat}) is listed twice`);
    if (!geo.has(at.no)) throw new Error(`Seat ${at.no} (${row.seat}) has no boundary`);
    let member;
    if (!row.vacant) {
        const short = row.party ?? at.party; // the Speaker is listed without a party
        if (!PARTY[short]) throw new Error(`${row.seat}: unknown party "${short}"`);
        const by = BY_ELECTIONS[at.no];
        const won = by && row.name.includes(by.name) ? by : undefined;
        if (won) sources.set(won.source.id, won.source);
        else if (short !== at.party) console.warn(`${row.seat}: ${row.name} was elected for ${at.party} and is now listed for ${short}`);
        member = { name: row.name, party: PARTY[short][0], partyShort: short, ...(won ? { since: won.since, sinceSourceId: won.source.id } : {}), ...(row.office ? { note: row.office } : {}) };
    }
    seats.set(at.no, {
        id: `${STATE}:${at.no}`, state: STATE, name: geo.get(at.no).name, number: at.no, drawn: true,
        status: member ? 'sitting' : 'vacant',
        ...(member ? { member } : {}),
        ...(!member && left.has(at.no) ? { vacatedBy: left.get(at.no) } : {}),
        lokSabhaSeat: geo.get(at.no).pcKey,
        sourceId: 'tnla-members-17',
    });
}
if (seats.size !== SEATS) throw new Error(`Expected ${SEATS} seats, found ${seats.size}`);

// ---------- the Assembly's own totals ----------
const all = [...seats.values()].sort((a, b) => a.number - b.number);
const totals = new Map(rowsOf(partiesHtml).filter(c => c.length === 3).map(c => [letters(c[1]), parseInt(c[2], 10)]));
const speaker = all.find(s => s.member?.note === 'Speaker');
for (const [short, names] of Object.entries(PARTY)) {
    const ours = all.filter(s => s.member?.partyShort === short && s !== speaker).length; // the Speaker is counted apart
    const theirs = names.map(n => totals.get(letters(n))).find(n => n !== undefined) ?? 0;
    if (ours !== theirs) console.warn(`${short}: ${ours} members on the list, ${theirs} in the Assembly's party totals`);
}

writeFileSync(OUT, JSON.stringify({
    id: `${STATE}-assembly-17`,
    house: 'Tamil Nadu Legislative Assembly',
    state: STATE,
    term: 17,
    asOf: today,
    sources: [{
        id: 'tnla-members-17',
        title: 'Seventeenth Tamil Nadu Legislative Assembly: members',
        publisher: 'Tamil Nadu Legislative Assembly Secretariat (assembly.tn.gov.in)',
        type: 'government_portal',
        url: MEMBERS,
        retrievedAt: today,
        note: `Seat numbers are from the Assembly's list by constituency (${ELECTED}), and the dates members left from its party position (${PARTIES}).`,
    }, ...sources.values()],
    seats: all,
    lastVerified: today,
}, null, 1) + '\n');
const vacant = all.filter(s => s.status === 'vacant');
console.log(`${STATE}-assembly-17.json: ${all.length} seats, ${all.length - vacant.length} sitting; vacant: ${vacant.map(s => `${s.name} (${s.vacatedBy?.name} ${s.vacatedBy?.reason} ${s.vacatedBy?.date})`).join(', ') || 'none'}`);
