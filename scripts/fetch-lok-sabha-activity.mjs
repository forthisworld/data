#!/usr/bin/env node
/**
 * Attendance and questions of each Lok Sabha member, from the Lok Sabha Secretariat:  node scripts/fetch-lok-sabha-activity.mjs
 *
 * Reads the JSON APIs behind https://sansad.in/ls/members/attendance and https://sansad.in/ls/questions/questions-and-answers
 * and writes data/in/activity/lok-sabha-18.json (and, with each session's figures,
 * public/data/activity/lok-sabha-18.json): one entry per seat of data/in/representatives/lok-sabha-18.json (run
 * npm run data:lok-sabha first) with the sitting member's days signed, days the register applied to them, and
 * questions listed in their name. Members the register marks "NR" (not required) on every day, and the Speaker, are
 * marked notApplicable with the reason. Only public-role facts are kept.
 *
 * Requests: a generic user agent, one request every 2.1 seconds. Every response is cached under
 * temp/ls-activity/raw/ (gitignored); delete that folder to fetch again.
 *
 * Joins: the member list (https://sansad.in/api_ls/member) gives each member's Secretariat id (mpsno), state and
 * constituency. The attendance and question APIs use the same id. The constituency is matched to the seat in the
 * representatives file and the member's name must equal the name stored there; any difference stops the run.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { renamedSlug } from './lib/state-names.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const TERM = 18;
const API = 'https://sansad.in/api_ls';
const CACHE = resolve(ROOT, 'temp/ls-activity/raw');
const OUT = resolve(ROOT, `data/in/activity/lok-sabha-${TERM}.json`);
const DETAIL = resolve(ROOT, `public/data/activity/lok-sabha-${TERM}.json`);
const REPS =resolve(ROOT, `data/in/representatives/lok-sabha-${TERM}.json`);
/** When the newest response used was fetched: a run from the cache keeps the date of the fetch. */
let readAt = 0;
const UA = 'data-ftw-fetch';
const WAIT_MS = 2100;
const PAGE = 1000;

const SIGNED = new Set(['S', 'S*', 'S#']);
const STATE = { 'NCT of Delhi': 'delhi', 'Andaman and Nicobar Islands': 'andaman-and-nicobar' };
const stateSlug = name => STATE[name] ?? renamedSlug(name) ?? name.toLowerCase().replace(/ /g, '-');
const norm = s => s.toLowerCase().replace(/[^a-z]/g, '');
const clean = s => (s ?? '').replace(/\s+/g, ' ').trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

mkdirSync(CACHE, { recursive: true });
let lastRequest = 0;

/** GET a URL; the response is cached as {status, body} under CACHE/name. Server errors are retried, never cached. */
async function get(url, name, { json = true } = {}) {
    const file = resolve(CACHE, name);
    let cached = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    for (let attempt = 1; !cached; attempt++) {
        const wait = lastRequest + WAIT_MS - Date.now();
        if (wait > 0) await sleep(wait);
        lastRequest = Date.now();
        const res = await fetch(url, { headers: { 'user-agent': UA, accept: json ? 'application/json' : 'text/html' } });
        const body = await res.text();
        if (res.status >= 500 && attempt < 3) continue;
        if (res.status >= 500) throw new Error(`${url}: ${res.status}`);
        cached = { status: res.status, body };
        writeFileSync(file, JSON.stringify(cached));
    }
    readAt = Math.max(readAt, statSync(file).mtimeMs);
    if (cached.status !== 200) throw new Error(`${url}: ${cached.status} ${cached.body.slice(0, 200)}`);
    return json ? JSON.parse(cached.body) : cached.body;
}

/** The page data a Next.js page of sansad.in carries in its HTML. */
const pageProps = html => JSON.parse(html.match(/__NEXT_DATA__[^>]*>([\s\S]*?)<\/script>/)[1]).props.pageProps;

// Sessions and the dates the Secretariat lists for them.
const lsList = await get(`${API}/business/AllLoksabhaAndSessionDates`, 'sessions.json');
const term = lsList.find(l => l.loksabha === TERM);
if (!term) throw new Error(`No Lok Sabha ${TERM} in the session list`);
const iso = d => d.split('/').reverse().join('-');

// Daily register for every listed date; a date with no rows had no register.
const days = []; // { session, date, rows: Map<mpsno, status> }
const noRegister = [];
/** Every calendar date inside a "dd/mm/yyyy to dd/mm/yyyy" period, as dd/mm/yyyy. */
function periodDates(period) {
    const [from, to] = period.split(/\s+to\s+/).map(p => new Date(`${iso(p.trim())}T00:00:00Z`));
    const out = [];
    for (let t = from; t <= to; t = new Date(t.getTime() + 86400000)) out.push(t.toISOString().slice(0, 10).split('-').reverse().join('/'));
    return out;
}
for (const s of term.sessions) {
    const dates = [...new Set([...s.dates, ...s.sessionPeriod.flatMap(periodDates)])].sort((x, y) => iso(x).localeCompare(iso(y)));
    for (const d of dates) {
        const a = await get(`${API}/member/getMemberAttendanceDateWise?loksabha=${TERM}&session=${s.sessionNo}&dateOfAttendance=${iso(d).replace(/-/g, '/')}&locale=en`, `att-${s.sessionNo}-${iso(d).replace(/-/g, '')}.json`);
        if (!Array.isArray(a)) throw new Error(`Unexpected attendance response for ${d}`);
        if (!a.length) { noRegister.push({ session: s.sessionNo, date: iso(d) }); continue; }
        days.push({ session: s.sessionNo, date: iso(d), rows: new Map(a.map(r => [r.mpsno, r.attendanceStatus])) });
    }
}
const STATUSES = new Set(['S', 'S*', 'S#', 'NS', 'NS@', 'NR']);
for (const day of days) for (const [id, st] of day.rows) if (!STATUSES.has(st)) throw new Error(`Unknown status ${st} (member ${id}, ${day.date})`);

// The register's own per-session totals, used as a check.
const published = new Map(); // session -> Map<mpsno, signedDaysCount>
for (const s of term.sessions) {
    const a = await get(`${API}/member/getMemberAttendanceMemberWise?loksabha=${TERM}&session=${s.sessionNo}&locale=en`, `attsum-${s.sessionNo}.json`);
    // A member can appear in more than one row; the counts of the rows are added.
    const totals = new Map();
    for (const r of a) totals.set(r.mpsno, (totals.get(r.mpsno) ?? 0) + r.signedDaysCount);
    published.set(s.sessionNo, totals);
}

// Members, ministers, Speaker and Deputy Speaker.
const memberList = (await get(`${API}/member?loksabha=${TERM}&locale=en&page=1&size=600`, 'members.json')).membersDtoList;
const council = await get(`${API}/member/getInCouncilOfMinisters`, 'council.json');
const ministerOf = new Map(council.map(m => [m.mpsno, m.position]));
const speakerPage = pageProps(await get('https://sansad.in/ls/about/speaker', 'about-speaker.html', { json: false }));
const deputyPage = pageProps(await get('https://sansad.in/ls/about/deputy-speaker', 'about-deputy-speaker.html', { json: false }));
const speakers = new Map(speakerPage.present.map(p => [p.mpsno, 'Speaker']));
const deputies = new Map(deputyPage.present.map(p => [p.mpsno, 'Deputy Speaker']));
const holders = new Map([...speakers, ...deputies]);

// Join each sitting member to a seat of the representatives file.
const reps = JSON.parse(readFileSync(REPS, 'utf8'));
const seatByKey = new Map(reps.seats.map(s => [`${s.state}|${norm(s.name)}`, s]));
const sitting = memberList.filter(m => m.status === 'Sitting');
const seatMember = new Map(); // seat id -> member
const unjoined = [];
for (const m of sitting) {
    const seat = seatByKey.get(`${stateSlug(clean(m.stateName))}|${norm(clean(m.constName))}`);
    if (!seat) { unjoined.push(`${m.mpsno} ${clean(m.mpFirstLastName)} (${clean(m.constName)}, ${clean(m.stateName)}): no seat`); continue; }
    if (seat.status !== 'sitting' || seat.member.name !== clean(m.mpFirstLastName)) {
        unjoined.push(`${m.mpsno} ${clean(m.mpFirstLastName)} (${clean(m.constName)}): seat file has ${seat.member?.name ?? 'a vacant seat'}`);
        continue;
    }
    if (seatMember.has(seat.id)) { unjoined.push(`${m.mpsno} ${clean(m.mpFirstLastName)}: seat ${seat.id} already taken by ${seatMember.get(seat.id).mpsno}`); continue; }
    seatMember.set(seat.id, m);
}
const memberIds = new Set(memberList.map(m => m.mpsno));
for (const day of days) for (const id of day.rows.keys()) if (!memberIds.has(id)) unjoined.push(`register id ${id} is not in the member list`);
if (unjoined.length) throw new Error(`Members that did not join:\n${unjoined.join('\n')}`);

// Questions listed in each member's name.
const questions = new Map(); // mpsno -> { total, starred, unstarred, other, bySession }
for (const m of sitting) {
    const list = [];
    let total = 0;
    for (let page = 1; ; page++) {
        const r = (await get(`${API}/question/qetFilteredQuestionsAns?loksabhaNo=${TERM}&pageNo=${page}&locale=en&pageSize=${PAGE}&memberCode=${m.mpsno}`, `q-${m.mpsno}-${page}.json`))[0];
        total = r.totalRecordSize;
        list.push(...r.listOfQuestions);
        if (!r.listOfQuestions.length || list.length >= total) break;
    }
    if (list.length !== total) throw new Error(`${m.mpFirstLastName}: ${list.length} questions listed, source says ${total}`);
    const bySession = {};
    let starred = 0, unstarred = 0, other = 0;
    for (const q of list) {
        if (String(q.lokNo) !== String(TERM)) throw new Error(`${m.mpFirstLastName}: question from Lok Sabha ${q.lokNo}`);
        const t = clean(q.type).toUpperCase();
        const k = String(Number(q.sessionNo));
        const b = bySession[k] ??= { starred: 0, unstarred: 0, other: 0 };
        if (t === 'STARRED') { starred++; b.starred++; } else if (t === 'UNSTARRED') { unstarred++; b.unstarred++; } else { other++; b.other++; }
    }
    questions.set(m.mpsno, { total, starred, unstarred, other, bySession });
}

// Attendance per member.
const sessionNos = term.sessions.map(s => s.sessionNo);
function attendanceOf(id) {
    const per = {};
    for (const s of sessionNos) per[s] = { signed: 0, forgotToSign: 0, notSigned: 0, notRequired: 0, registerDays: 0 };
    for (const day of days) {
        const st = day.rows.get(id);
        if (st === undefined) continue;
        const p = per[day.session];
        p.registerDays++;
        if (SIGNED.has(st)) p.signed++;
        else if (st === 'NS@') p.forgotToSign++;
        else if (st === 'NS') p.notSigned++;
        else p.notRequired++;
    }
    return per;
}
const sumOf = per => Object.values(per).reduce((a, p) => {
    for (const k of Object.keys(p)) a[k] = (a[k] ?? 0) + p[k];
    return a;
}, {});

const sittingInSession = Object.fromEntries(sessionNos.map(s => [s, days.filter(d => d.session === s).length]));
const seats = [];
const checks = { aboveDays: [], publishedMismatch: [], sumMismatch: [] };
for (const rep of reps.seats) {
    const m = seatMember.get(rep.id);
    if (!m) continue; // vacant seat
    const id = m.mpsno;
    const per = attendanceOf(id);
    const tot = sumOf(per);
    const role = ministerOf.get(id) ?? holders.get(id);
    const allNR = tot.registerDays > 0 && tot.notRequired === tot.registerDays;
    const q = questions.get(id);
    const flags = [];
    let notApplicable;
    if (ministerOf.has(id)) notApplicable = `${role}: the Secretariat lists this member in the Council of Ministers; the register marks "NR" (not required) on ${tot.notRequired} of ${tot.registerDays} sitting days.`;
    else if (holders.has(id)) notApplicable = `${role}: named on the Secretariat's ${role === 'Speaker' ? 'Speaker' : 'Deputy Speaker'} page; the register marks "NR" (not required) on ${tot.notRequired} of ${tot.registerDays} sitting days.`;
    else if (allNR) {
        notApplicable = `The register marks "NR" (not required) on all ${tot.registerDays} sitting days; the member is not in the Secretariat's Council of Ministers list or on its Speaker page.`;
        flags.push('not-in-council-list');
    }
    if (!notApplicable && tot.notRequired > 0) flags.push('register marks NR (not required) on some days; the source gives no reason');
    if (tot.registerDays === 0) flags.push('no register rows for this member in any sitting');
    else if (tot.registerDays < days.length) flags.push(`on the register for ${tot.registerDays} of ${days.length} sitting days (joined after the first sitting)`);

    for (const s of sessionNos) {
        const p = per[s];
        if (p.signed > sittingInSession[s]) checks.aboveDays.push(`${clean(m.mpFirstLastName)} session ${s}: ${p.signed} signed, ${sittingInSession[s]} sitting days`);
        const pub = published.get(s).get(id);
        if (pub !== undefined && pub !== p.signed) checks.publishedMismatch.push(`${clean(m.mpFirstLastName)} session ${s}: daily rows ${p.signed}, session total ${pub}`);
        if (pub === undefined && p.registerDays > 0) checks.publishedMismatch.push(`${clean(m.mpFirstLastName)} session ${s}: no session total`);
    }
    if (tot.signed > days.length) checks.aboveDays.push(`${clean(m.mpFirstLastName)} total: ${tot.signed} signed, ${days.length} sitting days`);
    const qs = Object.values(q.bySession).reduce((a, b) => a + b.starred + b.unstarred + b.other, 0);
    if (qs !== q.total || q.starred + q.unstarred + q.other !== q.total) checks.sumMismatch.push(clean(m.mpFirstLastName));

    const required = n => n.signed + n.forgotToSign + n.notSigned;
    seats.push({
        seat: rep.id,
        state: rep.state,
        constituency: rep.name,
        memberName: clean(m.mpFirstLastName),
        mpsno: id,
        ...(notApplicable ? { notApplicable: true, notApplicableReason: notApplicable } : {}),
        attendance: notApplicable || tot.registerDays === 0 ? null : {
            signedDays: tot.signed,
            sittingDays: required(tot),
            forgotToSignDays: tot.forgotToSign,
            notSignedDays: tot.notSigned,
            notRequiredDays: tot.notRequired,
            registerDays: tot.registerDays,
            bySession: sessionNos.filter(s => per[s].registerDays > 0).map(s => ({
                session: s, signedDays: per[s].signed, sittingDays: required(per[s]), forgotToSignDays: per[s].forgotToSign,
                notSignedDays: per[s].notSigned, notRequiredDays: per[s].notRequired, registerDays: per[s].registerDays,
            })),
        },
        questions: notApplicable ? null : {
            total: q.total,
            starred: q.starred,
            unstarred: q.unstarred,
            ...(q.other ? { other: q.other } : {}),
            bySession: sessionNos.filter(s => q.bySession[s]).map(s => ({ session: s, ...q.bySession[s] })),
        },
        ...(flags.length ? { flags } : {}),
        sourceId: 'sansad-ls18-attendance',
        questionsSourceId: 'sansad-ls18-questions',
    });
}

// Self-checks.
const sittingCount = sitting.length;
const problems = [];
if (seats.length !== sittingCount) problems.push(`${seats.length} seats written for ${sittingCount} sitting members`);
if (sittingCount !== 540) problems.push(`${sittingCount} sitting members in the member list, expected 540`);
if (checks.aboveDays.length) problems.push(`Days signed above sitting days: ${checks.aboveDays.join('; ')}`);
if (checks.publishedMismatch.length) problems.push(`Differences from the register's own session totals:\n${checks.publishedMismatch.join('\n')}`);
if (checks.sumMismatch.length) problems.push(`Question session counts do not add up: ${checks.sumMismatch.join('; ')}`);
if (problems.length) throw new Error(`Self-check failed:\n${problems.join('\n')}`);

const sessionOut = term.sessions.map(s => {
    const d = days.filter(x => x.session === s.sessionNo);
    return {
        number: s.sessionNo,
        period: s.sessionPeriod,
        datesListed: s.dates.map(iso),
        datesOnlyInPeriod: d.map(x => x.date).filter(x => !s.dates.map(iso).includes(x)),
        sittingDays: d.length,
        sittingDates: d.map(x => x.date),
        datesWithoutRegister: noRegister.filter(x => x.session === s.sessionNo && s.dates.map(iso).includes(x.date)).map(x => x.date),
    };
});

const na = seats.filter(s => s.notApplicable);
const today = new Date(readAt).toISOString().slice(0, 10);
const src = (id, title, url, note) => ({ id, title, publisher: 'Lok Sabha Secretariat (sansad.in)', type: 'government_portal', url, retrievedAt: today, note });
mkdirSync(resolve(OUT, '..'), { recursive: true });
const record = {
    id: `lok-sabha-${TERM}-activity`,
    house: 'Lok Sabha',
    term: TERM,
    asOf: today,
    sources: [
        src('sansad-ls18-attendance', `Members' attendance, ${TERM}th Lok Sabha`, 'https://sansad.in/ls/members/attendance',
            `Read from the daily register API (${API}/member/getMemberAttendanceDateWise?loksabha=${TERM}&session=<session>&dateOfAttendance=<yyyy/mm/dd>&locale=en), one call per date, and checked against the session totals of ${API}/member/getMemberAttendanceMemberWise. Every calendar date inside each listed session period was queried as well as the listed dates; a date counts as a sitting day when it has register rows. Days signed are the days marked S, S* or S#. sittingDays is the days marked S, S*, S#, NS or NS@; days marked NR (not required) are counted separately. A date with no register rows is not a sitting day here.`),
        src('sansad-ls18-questions', `Questions, ${TERM}th Lok Sabha`, 'https://sansad.in/ls/questions/questions-and-answers',
            `Read from ${API}/question/qetFilteredQuestionsAns?loksabhaNo=${TERM}&memberCode=<member id>, which lists every question in which the member is a named questioner, with its type (starred or unstarred) and session. A question with several named members is counted for each of them.`),
        src('sansad-ls18-sessions', `Sessions of the ${TERM}th Lok Sabha`, 'https://sansad.in/ls/members/attendance',
            `Read from ${API}/business/AllLoksabhaAndSessionDates.`),
        src('sansad-ls18-ministers', 'Council of Ministers', 'https://sansad.in/ls/members/in-council-of-ministers',
            `Read from ${API}/member/getInCouncilOfMinisters. Used only to mark which sitting members are ministers.`),
        src('sansad-ls-speaker', 'Hon\'ble Speaker and Deputy Speaker', 'https://sansad.in/ls/about/speaker',
            'Read from the data of https://sansad.in/ls/about/speaker and https://sansad.in/ls/about/deputy-speaker (present office holders).'),
        src('sansad-ls18-members', `Members of the ${TERM}th Lok Sabha`, 'https://sansad.in/ls/members',
            `Read from ${API}/member?loksabha=${TERM}&locale=en&page=1&size=600. Gives each member's Secretariat id (mpsno), used by the attendance and question APIs. Only the id, name, state and constituency are kept.`),
    ],
    sessions: sessionOut,
    seats,
    lastVerified: today,
};
// The published record keeps each member's totals. The session-by-session figures and the list of
// sitting dates go to a public file.
const brief = {
    ...record,
    sessions: sessionOut.map(({ number, period, sittingDays }) => ({ number, period, sittingDays })),
    seats: seats.map(s => ({
        ...s,
        attendance: s.attendance && (({ bySession, ...rest }) => rest)(s.attendance),
        questions: s.questions && (({ bySession, ...rest }) => rest)(s.questions),
    })),
};
writeFileSync(OUT, JSON.stringify(brief, null, 1) + '\n');
mkdirSync(resolve(DETAIL, '..'), { recursive: true });
writeFileSync(DETAIL, JSON.stringify(record) + '\n');

const count = f => seats.filter(f).length;
console.log(`lok-sabha-${TERM}.json activity: ${seats.length} seats (${sittingCount} sitting members), ${na.length} not applicable, ${count(s => !s.attendance)} without register rows`);
console.log(`${days.length} sitting days with a register in ${term.sessions.length} sessions; listed dates without a register: ${sessionOut.flatMap(x => x.datesWithoutRegister).join(', ') || 'none'}; dates found only in a session period: ${sessionOut.flatMap(x => x.datesOnlyInPeriod).join(', ') || 'none'}`);
console.log(`Not applicable: ${na.map(s => `${s.memberName} (${s.notApplicableReason.split(':')[0]})`).join('; ')}`);
