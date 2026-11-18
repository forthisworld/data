#!/usr/bin/env node
/**
 * Declared assets, liabilities and criminal cases of sitting members, from their nomination affidavits
 * (Form 26) on the Election Commission of India's affidavit portal (https://affidavit.eci.gov.in/).
 *
 *   node scripts/fetch-affidavits.mjs --fetch [--house karnataka-assembly-16|lok-sabha-18] [--seats 150-177]
 *       Lists the candidates of each seat on the portal, picks the member's affidavit, downloads the PDF into
 *       temp/affidavits/<house>/ (cached; never re-downloaded), and writes each affidavit's URL, portal ids,
 *       upload time, page count and sha256 to temp/affidavits/index.json, with one summary line per affidavit.
 *
 *   --list-only: the same, without downloading any PDF that is not cached yet.
 *   --latest: download only the most recently uploaded affidavit of each seat; list the others.
 *
 *   node scripts/fetch-affidavits.mjs
 *       Builds data/in/affidavits/_pilot/<house>.json (a folder starting with "_" is not yet part of the
 *       published record) from scripts/affidavits-read.json (the figures, read by hand
 *       from the page images, with page locators) and the member files. No network. If a cached PDF is
 *       present, its sha256 must match the pinned one.
 *
 * How the portal is walked: GET / (session cookie and form token); POST /CandidateCustomFilter with the
 * election, state, phase and constituency number; GET the further pages (?page=N); GET the candidate's
 * profile (/show-profile/...), which holds one hidden token per affidavit; GET /affidavit-pdf-download/<token>.
 * The tokens are re-encrypted on every page load, so the URL is pinned in the read file together with the
 * portal's affidavit and nomination ids and the file's sha256.
 *
 * A member is tied to an affidavit by election + seat number + winner of that election:
 *   - assembly: the member file (Assembly Secretariat list) shows the member in seat N and not as a
 *     by-election entrant; the 2023 winner of seat N in the Lok Dhaba archive (temp/tcpd, npm run
 *     data:elections) gives the winner's party and name; exactly one candidate of seat N in the portal's
 *     2023 general election must have that party and a resembling name.
 *   - Lok Sabha: the member file (Lok Sabha Secretariat list) gives the member and party of seat N in the
 *     18th Lok Sabha; exactly one candidate of seat N in the portal's 2024 general election must match.
 * The run stops on any seat where that is not exactly one candidate.
 *
 * Kept: totals per holder (self, spouse, HUF, dependants by position), the number of pending cases and of
 * convictions, and for each pending case its sections, court, case number and whether charges were framed.
 * Not kept: PAN, addresses, phone numbers, email, bank accounts, vehicle numbers, the names of the spouse
 * or dependants, and income-tax return figures.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const ROOT = resolve(import.meta.dirname, '..');
const PORTAL = 'https://affidavit.eci.gov.in';
const UA = 'data-ftw-fetch';
const WAIT_MS = 2500;
const CACHE = resolve(ROOT, 'temp/affidavits');
const READ = resolve(ROOT, 'scripts/affidavits-read.json');

const PARTY = { BJP: 'Bharatiya Janata Party', INC: 'Indian National Congress', 'JD(S)': 'Janata Dal (Secular)' };

/** One entry per house: the election on the portal, the member file, and which seats the pilot covers. */
const HOUSES = {
    'karnataka-assembly-16': {
        house: 'assembly', state: 'karnataka', kind: 'AC',
        election: 'Karnataka Legislative Assembly general election, 2023',
        portal: { electionType: '20-AC-GENERAL-3-37', election: '20-AC-GENERAL-3-37', states: 'S10' },
        portalLabel: 'Election-Apr-May-2023 >> AC - GENERAL >> Karnataka (filter value 20-AC-GENERAL-3-37)',
        members: 'data/in/representatives/karnataka-assembly-16.json',
        seatNumber: s => s.number,
        pilot: range(150, 177),
    },
    'lok-sabha-18': {
        house: 'lok_sabha', state: 'karnataka', kind: 'PC',
        election: 'Lok Sabha general election, 2024 (Karnataka)',
        portal: { electionType: '24-PC-GENERAL-1-46', election: '24-PC-GENERAL-1-46', states: 'S10' },
        portalLabel: 'General Election 2024, state Karnataka (filter value 24-PC-GENERAL-1-46)',
        members: 'data/in/representatives/lok-sabha-18.json',
        seatNumber: s => (s.id.startsWith('karnataka:29-') ? Number(s.id.split('-')[1]) : NaN),
        pilot: [23, 24, 25, 26],
    },
};

function range(a, b) { return Array.from({ length: b - a + 1 }, (_, i) => a + i); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clean = s => (s ?? '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const normParty = s => clean(s).toLowerCase().replace(/\s+/g, ' ').replace(/\s*\(\s*/g, ' (').replace(/\s*\)/g, ')');
const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const readJson = p => JSON.parse(readFileSync(resolve(ROOT, p), 'utf8'));

// ---------- names ----------
const NOISE = new Set(['DR', 'SRI', 'SHRI', 'SMT', 'KUM', 'ADV', 'PROF', 'CAPTAIN']);
const tokens = name => name.toUpperCase().replace(/\(.*?\)/g, ' ').replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(t => t && !NOISE.has(t));
/** 0..1: the share of the shorter name's parts found in the longer one (initials and joined parts count). */
function resemblance(x, y) {
    const [a, b] = [tokens(x), tokens(y)].sort((p, q) => p.length - q.length);
    if (!a.length) return 0;
    const joined = b.join('');
    const left = [...b];
    let hit = 0;
    for (const t of a) {
        const i = left.findIndex(u => u === t || (t.length === 1 && u[0] === t) || (u.length === 1 && t[0] === u)
            || (Math.min(t.length, u.length) >= 5 && (t.startsWith(u) || u.startsWith(t))));
        if (i >= 0) { left.splice(i, 1); hit++; } else if (t.length >= 5 && joined.includes(t)) hit++;
    }
    return hit / a.length;
}

// ---------- the portal ----------
class Portal {
    constructor() { this.cookies = new Map(); this.token = null; this.requests = 0; }
    async request(path, { method = 'GET', form, ajax = false, binary = false } = {}) {
        if (this.requests++) await sleep(WAIT_MS);
        const url = path.startsWith('http') ? path : PORTAL + path;
        const headers = { 'user-agent': UA, referer: PORTAL + '/' };
        if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
        if (ajax) { headers['x-requested-with'] = 'XMLHttpRequest'; headers['x-csrf-token'] = this.token; }
        let body;
        if (form) { body = new URLSearchParams({ _token: this.token, ...form }).toString(); headers['content-type'] = 'application/x-www-form-urlencoded'; }
        const res = await fetch(url, { method, headers, body, redirect: 'follow' });
        for (const c of res.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); this.cookies.set(kv.slice(0, i), kv.slice(i + 1)); }
        if (!res.ok) throw new Error(`${method} ${url}: HTTP ${res.status}`);
        const type = res.headers.get('content-type') ?? '';
        if (binary) return { type, buf: Buffer.from(await res.arrayBuffer()) };
        const text = await res.text();
        if (/captcha/i.test(text) && !/refresh_captcha/.test(text)) throw new Error(`${url}: the page asks for a captcha; stopping`);
        if (/name="password"/i.test(text)) throw new Error(`${url}: the page asks for a login; stopping`);
        return text;
    }
    async open() {
        const home = await this.request('/');
        this.token = home.match(/name="csrf-token" content="([^"]+)"/)?.[1];
        if (!this.token) throw new Error('No form token on the portal home page');
    }
    async phaseOf(cfg, seatNo) {
        const [id, type, kind, , db] = cfg.portal.election.split('-');
        const base = { electionId: id, constType: type, dbId: db, ElectType: kind, st_code: cfg.portal.states };
        const phases = [...(await this.request('/getElectionPhase', { method: 'POST', form: base, ajax: true }))
            .matchAll(/<option value="(\d+)">/g)].map(m => m[1]);
        for (const phaseid of phases) {
            const html = await this.request('/allConstListPhs', { method: 'POST', form: { ...base, phaseid }, ajax: true });
            if (new RegExp(`<option value="${seatNo}">`).test(html)) return phaseid;
        }
        throw new Error(`Seat ${seatNo} is in no phase of ${cfg.portal.election}`);
    }
    async candidates(cfg, phase, seatNo) {
        const q = { ...cfg.portal, phase, constId: String(seatNo) };
        let html = await this.request('/CandidateCustomFilter', { method: 'POST', form: { ...q, submitName: '' } });
        const total = Number(clean(html).match(/Showing \d+ to \d+ of (\d+) results/)?.[1] ?? NaN);
        const rows = parseRows(html);
        for (let page = 2; rows.length < total; page++) {
            html = await this.request(`/CandidateCustomFilter?${new URLSearchParams({ ...q, page })}`);
            const more = parseRows(html);
            if (!more.length) break;
            rows.push(...more);
        }
        if (Number.isFinite(total) && rows.length !== total) throw new Error(`Seat ${seatNo}: parsed ${rows.length} rows, the portal says ${total}`);
        return rows;
    }
}

function parseRows(html) {
    const body = html.slice(html.indexOf('List of Candidates'));
    return body.split(/<tr>/).slice(1).map(tr => ({
        name: clean(tr.match(/<h4 class="bg-[a-z]+">([\s\S]*?)<\/h4>/)?.[1]),
        party: clean(tr.match(/Party :<\/strong>([\s\S]*?)<\/p>/)?.[1]),
        status: clean(tr.match(/Status :<\/strong>[\s\S]*?<font[^>]*>([\s\S]*?)<\/font>/)?.[1]),
        constituency: clean(tr.match(/Constituency :<\/strong>([\s\S]*?)<\/p>/)?.[1]),
        profile: tr.match(/href="(https:\/\/affidavit\.eci\.gov\.in\/show-profile\/[^"]+)"/)?.[1],
    })).filter(r => r.name && r.profile);
}

function parseProfile(html) {
    const text = clean(html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' '));
    const after = (label, until) => text.match(new RegExp(`${label}\\s*(.*?)\\s*${until}`))?.[1];
    const affidavits = [...html.matchAll(/<input type="hidden" value="([^"]+)" id="pdfUrl(\d+)" name="pdfUrl">/g)].map(m => {
        const rest = html.slice(m.index);
        return { affidavitId: Number(m[2]), token: m[1], uploadedOn: clean(rest.match(/Affidavit Uploaded On: <\/strong><\/span>\s*<span>([^<]*)<\/span>/)?.[1]) };
    });
    return {
        name: after('Candidate Details Party Name: .*? Name:', '(?:Assembly|Parliamentary) constituency:'),
        constituency: after('(?:Assembly|Parliamentary) constituency:', 'State:'),
        status: after('Current status:', 'Affidavit'),
        nominationId: Number(html.match(/id="nomidHidden" type="hidden" value="(\d+)"/)?.[1]),
        affidavits,
        counterAffidavits: (html.match(/download-counter-btn/g) ?? []).length - 1,
    };
}

/** "19th April, 2023 15:59:41" -> a Date. */
function uploaded(s) {
    const m = s.match(/(\d+)\w*\s+(\w+),\s*(\d{4})\s+([\d:]+)/);
    return m ? new Date(`${m[2]} ${m[1]}, ${m[3]} ${m[4]} GMT+0530`) : new Date(0);
}

function winnerAc2023(seatNo) {
    const file = resolve(ROOT, 'temp/tcpd/ld/downloads/Karnataka/Karnataka_AE.csv.gz');
    if (!existsSync(file)) throw new Error('Run npm run data:elections first (needs the Lok Dhaba archive in temp/tcpd)');
    const lines = gunzipSync(readFileSync(file)).toString().split('\n');
    const head = lines[0].split(',');
    const col = k => head.indexOf(k);
    for (const l of lines) {
        const r = l.split(',');
        if (r[col('Year')] === '2023' && r[col('Poll_No')] === '0' && r[col('Position')] === '1' && Number(r[col('Constituency_No')]) === seatNo)
            return { name: r[col('Candidate')], party: PARTY[r[col('Party')]] ?? r[col('Party')] };
    }
    throw new Error(`No 2023 winner of seat ${seatNo} in the Lok Dhaba archive`);
}

async function fetchHouse(key, seatsWanted, listOnly) {
    const cfg = HOUSES[key];
    const members = readJson(cfg.members).seats;
    const portal = new Portal();
    await portal.open();
    const indexFile = resolve(CACHE, 'index.json');
    const index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : {};
    index[key] ??= {};
    const stubs = [];
    let phase = null;
    for (const seatNo of seatsWanted) {
        const seat = members.find(s => cfg.seatNumber(s) === seatNo);
        if (!seat) throw new Error(`${key}: no seat ${seatNo}`);
        if (seat.status !== 'sitting') { console.log(`${seat.id}: ${seat.status}, skipped`); continue; }
        if (seat.member.since) { console.log(`${seat.id}: ${seat.member.name} came in at a by-election (${seat.member.since}), skipped`); continue; }
        const winner = cfg.kind === 'AC' ? winnerAc2023(seatNo) : { name: seat.member.name, party: seat.member.party };
        phase ??= await portal.phaseOf(cfg, seatNo);
        let rows = await portal.candidates(cfg, phase, seatNo);
        if (!rows.length) { phase = await portal.phaseOf(cfg, seatNo); rows = await portal.candidates(cfg, phase, seatNo); }
        const hits = rows.filter(r => normParty(r.party) === normParty(winner.party) && r.status !== 'Withdrawn' && r.status !== 'Rejected'
            && resemblance(r.name, winner.name) >= 0.5 && resemblance(r.name, seat.member.name) >= 0.5);
        const names = new Set(hits.map(h => h.name));
        if (names.size !== 1) console.error(rows.map(r => `  ${r.name} | ${r.party} | ${r.status}`).join('\n'));
        if (names.size !== 1) throw new Error(`${seat.id}: ${names.size} candidates match ${winner.name} (${winner.party}): ${[...names].join(', ') || 'none'}`);
        const found = [];
        const profiles = [];
        for (const hit of hits) profiles.push(parseProfile(await portal.request(hit.profile)));
        const newest = profiles.flatMap(p => p.affidavits).sort((x, y) => uploaded(y.uploadedOn) - uploaded(x.uploadedOn))[0];
        const latestOf = () => newest;
        for (const [n, hit] of hits.entries()) {
            const profile = profiles[n];
            if (!profile.affidavits.length) throw new Error(`${seat.id}: no affidavit on the profile of ${hit.name}`);
            for (const a of profile.affidavits) {
                const pdf = resolve(CACHE, key, `${seatNo}-${a.affidavitId}.pdf`);
                const url = `${PORTAL}/affidavit-pdf-download/${a.token}`;
                if ((listOnly === true || (listOnly === 'latest' && a !== latestOf(hits, a))) && !existsSync(pdf)) {
                    found.push({ seat: seat.id, candidate: profile.name ?? hit.name, party: hit.party, status: profile.status, portalAffidavitId: a.affidavitId, portalNominationId: profile.nominationId, uploadedOn: a.uploadedOn, counterAffidavits: profile.counterAffidavits, url });
                    continue;
                }
                if (!existsSync(pdf)) {
                    const { type, buf } = await portal.request(url, { binary: true });
                    if (!type.includes('pdf') || buf.subarray(0, 5).toString() !== '%PDF-') throw new Error(`${seat.id}: the download is not a PDF (${type})`);
                    mkdirSync(dirname(pdf), { recursive: true });
                    writeFileSync(pdf, buf);
                }
                const buf = readFileSync(pdf);
                found.push({
                    seat: seat.id, candidate: profile.name ?? hit.name, party: hit.party, status: profile.status,
                    portalAffidavitId: a.affidavitId, portalNominationId: profile.nominationId, uploadedOn: a.uploadedOn,
                    counterAffidavits: profile.counterAffidavits, url, sha256: sha256(buf),
                    pages: (buf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) ?? []).length,
                    file: pdf.slice(ROOT.length + 1).replace(/\\/g, '/'),
                });
            }
        }
        for (const f of found) {
            const same = found.find(g => g !== f && g.sha256 && g.sha256 === f.sha256 && !g.sameFileAs);
            if (same && found.indexOf(same) < found.indexOf(f)) f.sameFileAs = same.portalAffidavitId;
        }
        const got = found.filter(f => f.sha256);
        if (found.length > 1) console.log(`${seat.id}: ${found.length} affidavits for ${[...names][0]} (${got.length} downloaded, ${got.filter(f => !f.sameFileAs).length} distinct files among them)`);
        index[key][seat.id] = { phase, candidates: rows.length, affidavits: found, retrievedAt: new Date().toISOString().slice(0, 10) };
        mkdirSync(CACHE, { recursive: true });
        writeFileSync(indexFile, JSON.stringify(index, null, 2) + '\n');
        stubs.push(...found);
        for (const f of found) console.log(`${f.seat}  ${f.candidate} (${f.party})  affidavit ${f.portalAffidavitId}  uploaded ${f.uploadedOn}  ${f.pages ?? '?'} pp.  ${f.sha256?.slice(0, 12) ?? 'not downloaded'}${f.sameFileAs ? '  same file as ' + f.sameFileAs : ''}`);
    }
    console.log(`${portal.requests} requests`);
    return stubs;
}

// ---------- build ----------
/** "38174806.41" -> 38174806 (paise dropped); "nil ..." -> 0; "blank ..." / null -> null. */
function figure(v, locator, sourceId) {
    const o = typeof v === 'object' && v !== null ? v : { v };
    const raw = o.v;
    let rupees = null;
    if (Number.isInteger(o.rupees)) {
        if (!o.note) throw new Error(`Figure ${JSON.stringify(raw)}: an explicit amount needs a note saying how it was read`);
        rupees = o.rupees;
    } else if (typeof raw === 'string' && /^[0-9,]+(\.[0-9]+)?$/.test(raw)) rupees = Number(raw.replace(/,/g, '').split('.')[0]);
    else if (typeof raw === 'string' && /^nil\b/i.test(raw)) rupees = 0;
    else if (raw !== null && !(typeof raw === 'string' && /^blank\b/i.test(raw))) throw new Error(`Unreadable figure ${JSON.stringify(raw)}`);
    return { rupees, asWritten: raw, sourceId, locator: o.locator ?? locator, ...(o.note ? { note: o.note } : raw === null ? { note: 'not legible' } : {}) };
}
function holders(h, locator, sourceId) {
    if (!h) return undefined;
    const out = {};
    for (const k of ['self', 'spouse', 'huf']) if (k in h) out[k] = figure(h[k], locator, sourceId);
    if (h.dependants) out.dependants = h.dependants.map(d => figure(d, locator, sourceId));
    const all = [out.self, out.spouse, out.huf, ...(out.dependants ?? [])].filter(Boolean);
    out.sumOfHolders = { rupees: all.every(f => f.rupees !== null || /^blank/i.test(f.asWritten ?? '')) ? all.reduce((s, f) => s + (f.rupees ?? 0), 0) : null, computed: true };
    return out;
}
function sumOf(...groups) {
    const parts = groups.filter(Boolean).map(g => g.sumOfHolders.rupees);
    return { rupees: parts.length && parts.every(p => p !== null) ? parts.reduce((a, b) => a + b, 0) : null, computed: true };
}

function build() {
    const read = JSON.parse(readFileSync(READ, 'utf8'));
    for (const [key, entry] of Object.entries(read)) {
        const cfg = HOUSES[key];
        const membersFile = readJson(cfg.members);
        const members = new Map(membersFile.seats.map(s => [s.id, s]));
        const sources = [{ id: 'eci-affidavit-portal', title: 'Candidate Affidavit Management: candidate affidavits (Form 26)', publisher: 'Election Commission of India (affidavit.eci.gov.in)', type: 'government_portal', url: `${PORTAL}/`, retrievedAt: entry.retrievedAt, note: `Election "${cfg.portalLabel}". Each candidate's profile links the affidavit PDF; the PDFs are scans.` }];
        sources.push(...membersFile.sources);
        if (cfg.kind === 'AC') sources.push(...readJson('data/in/elections/karnataka-assembly-16.json').sources);
        const seats = [];
        for (const s of entry.seats) {
            const m = members.get(s.seat);
            if (!m || m.status !== 'sitting' || m.member.since) throw new Error(`${s.seat}: not a member elected at the general election`);
            const a = s.affidavit;
            const addSource = d => {
                if (d.file && existsSync(resolve(ROOT, d.file)) && sha256(readFileSync(resolve(ROOT, d.file))) !== d.sha256) throw new Error(`${s.seat}: ${d.file} does not match the pinned sha256`);
                const ids = [d.portalAffidavitId, ...(d.sameFileAs ?? []).map(x => x.portalAffidavitId)];
                const id = `eci-affidavit-${key}-${cfg.seatNumber(m)}-${d.portalAffidavitId}`;
                sources.push({
                    id, title: `Form 26 affidavit of ${a.candidate}, ${cfg.seatNumber(m)}-${m.name}, ${cfg.election}${d.sworn ? ', sworn ' + d.sworn.date : ''}`,
                    publisher: 'Election Commission of India (affidavit.eci.gov.in)', type: 'government_portal', url: d.url, retrievedAt: d.retrievedAt, ...(d.sha256 ? { sha256: d.sha256 } : {}),
                    note: `Portal affidavit id ${d.portalAffidavitId} (nomination ${d.portalNominationId}), uploaded ${d.uploadedOn}.`
                        + (d.sameFileAs?.length ? ` The same file was also uploaded as affidavit ${d.sameFileAs.map(x => `${x.portalAffidavitId} (nomination ${x.portalNominationId}, ${x.uploadedOn})`).join(', ')}.` : '')
                        + (d.sha256 ? ` ${d.pages} pages, scanned, in ${d.language}, no text layer. Page locators are PDF page numbers.` : ' Listed on the portal; not downloaded or read.')
                        + (d.note ? ' ' + d.note : ''),
                });
                return { id, ids };
            };
            const { id: sourceId } = addSource({ ...a, sworn: s.sworn });
            const others = (s.otherAffidavits ?? []).map(o => {
                if (!o.sha256) return { portalAffidavitId: o.portalAffidavitId, portalNominationId: o.portalNominationId, uploadedOn: o.uploadedOn, read: false, sourceId: 'eci-affidavit-portal', relation: o.relation };
                const { id } = addSource(o);
                return { sourceId: id, read: true, ...(o.sworn ? { sworn: { ...o.sworn, sourceId: id } } : {}), relation: o.relation };
            });
            const mv = holders(s.movable?.holders, s.movable?.locator, sourceId);
            const im = s.immovable && Object.fromEntries(Object.entries(s.immovable).filter(([k]) => k !== 'locator').map(([k, h]) => [k, holders(h, s.immovable.locator, sourceId)]));
            const li = s.liabilities && Object.fromEntries(Object.entries(s.liabilities).filter(([k]) => k !== 'locator').map(([k, h]) => [k, holders(h, s.liabilities.locator, sourceId)]));
            const c = s.criminal;
            seats.push({
                seat: s.seat,
                member: m.member.name,
                matchedBy: cfg.kind === 'AC'
                    ? { rule: `Winner of seat ${cfg.seatNumber(m)} at the 2023 general election: the member is listed in this seat and not as a by-election entrant, the archive names ${s.winnerInArchive} as the winner, and this is the only candidate of seat ${cfg.seatNumber(m)} on the portal with that party and name.`, sourceIds: [membersFile.sources[0].id, 'tcpd-lok-dhaba-2023-06', 'eci-affidavit-portal'] }
                    : { rule: `Member for seat ${cfg.seatNumber(m)} in the 18th Lok Sabha, and the only candidate of that seat in the portal's 2024 general election with the member's party and name.`, sourceIds: [membersFile.sources[0].id, 'eci-affidavit-portal'] },
                affidavit: { sourceId, candidateOnPortal: a.candidate, party: a.party, asWritten: { ...s.asWritten, sourceId }, sworn: { date: s.sworn.date, sourceId, locator: s.sworn.locator, ...(s.sworn.note ? { note: s.sworn.note } : {}) } },
                ...(others.length ? { otherAffidavits: others } : {}),
                declared: {
                    movable: mv,
                    immovable: im && { ...im, currentValueTotal: sumOf(im.currentValueSelfAcquired, im.currentValueInherited) },
                    liabilities: li && { ...li, total: sumOf(li.governmentDues, li.loans) },
                    criminal: c && {
                        pending: { count: c.pending.count, asWritten: c.pending.asWritten, sourceId, locator: c.pending.locator },
                        convictions: { count: c.convictions.count, asWritten: c.convictions.asWritten, sourceId, locator: c.convictions.locator },
                        pendingCases: c.cases ? c.cases.map(k => ({ ...k, sourceId })) : null,
                        ...(c.note ? { note: c.note } : {}),
                    },
                },
                ...(s.notes?.length ? { notes: s.notes } : {}),
            });
        }
        const out = {
            id: `${key}-affidavits`, house: cfg.house, state: cfg.state, election: cfg.election, asOf: entry.asOf,
            note: 'Figures are as declared by each candidate on oath in the nomination affidavit (Form 26), before the election. They are the candidate\'s own statement and have not been checked against any other record. Amounts are in whole rupees with paise dropped; asWritten keeps the figure as printed. Sums marked computed are added up here and do not appear on the affidavit.',
            sources, seats,
        };
        const file = resolve(ROOT, `data/in/affidavits/_pilot/${key}.json`);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
        console.log(`${seats.length} seats -> ${file.slice(ROOT.length + 1)}`);
    }
}

// ---------- main ----------
const args = process.argv.slice(2);
if (args.includes('--fetch')) {
    const arg = k => args[args.indexOf(k) + 1];
    const keys = args.includes('--house') ? [arg('--house')] : Object.keys(HOUSES);
    for (const key of keys) {
        if (!HOUSES[key]) throw new Error(`Unknown house ${key}`);
        let seats = HOUSES[key].pilot;
        if (args.includes('--seats')) seats = arg('--seats').split(',').flatMap(p => p.includes('-') ? range(...p.split('-').map(Number)) : [Number(p)]);
        await fetchHouse(key, seats, args.includes('--list-only') ? true : args.includes('--latest') ? 'latest' : false);
    }
} else {
    build();
}
