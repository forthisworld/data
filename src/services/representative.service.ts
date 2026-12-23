/**
 * Seats, their members and state accounts, put together for readers outside the atlas (the AI
 * tools). Same figures and comparisons as the panel (src/lib/standing.ts), and the same caveats
 * in words: an assistant repeats what it is given, so a figure never leaves here without them.
 */

import { getCountryData } from '@/lib/data/store';
import { getAtlasData, LOK_SABHA, type HouseElections } from '@/services/country.service';
import { electionScope } from '@/lib/elections';
import { activityStanding, financeStanding, fundStanding, pct } from '@/lib/standing';
import { atlasPath, parseAtlasPath } from '@/lib/atlas-route';
import { places } from '@/lib/data/places.generated';
import { hasNoAssembly } from '@/lib/no-assembly';
import { SITE_URL } from '@/lib/site';
import type { Legislature, LegislatureSeat } from '@/types';

const FUND_CAVEATS = [
    'The MP proposes works. Sanction and payment are recorded by the portal for each work and are not the MP\'s own steps.',
    '"Paid" is payments released to vendors for completed and ongoing works. Whether a work exists on the ground is not checked.',
];
const ACTIVITY_CAVEATS = [
    'A signed day is a day the member signed the register; it does not say how long they stayed or what they did.',
    'Days the register marks "not required" for a member are left out of their sitting days, so two members can be measured over different numbers of days.',
    'A question asked with other members counts for each of them.',
    'Ministers and the Speaker do not sign the register or ask questions. They have no figures, which is not the same as zero.',
];
/** What the election record covers for one state, and what its publisher says about it. */
const electionCaveats = (e: HouseElections, state: string) => [electionScope(e, state), 'A result is tied to a member by seat and name.', e.note];

const stateName = (country: string, slug: string) => places[country]?.states[slug] ?? slug;

/** The cities whose government is on record: "Ahmedabad, Bengaluru and Chennai". */
export function citiesOnRecord(country: string): string {
    const names = (getCountryData(country)?.localBodies ?? []).map(b => b.name).sort();
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join('');
}

/** Which assemblies are on record, in words: "25 of the 31 state assemblies (not yet: Goa and Kerala)". */
export function assembliesOnRecord(country: string): string {
    const have = new Set((getCountryData(country)?.legislatures ?? []).flatMap(l => (l.state ? [l.state] : [])));
    const all = Object.keys(places[country]?.states ?? {}).filter(s => !hasNoAssembly(s));
    const missing = all.filter(s => !have.has(s)).map(s => stateName(country, s)).sort();
    if (!missing.length) return `all ${all.length} state assemblies`;
    const names = missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}` : missing[0];
    return `${all.length - missing.length} of the ${all.length} state assemblies (not yet: ${names})`;
}

function seatPath(country: string, house: Legislature, seat: LegislatureSeat): string {
    const key = seat.id.slice(seat.id.indexOf(':') + 1);
    return atlasPath(country, house.state ? { kind: 'assembly', state: seat.state, number: key } : { kind: 'seat', state: seat.state, seat: key });
}

/** The seat a path like /in/karnataka/lok-sabha/29-25 (or its full URL) names. */
function findSeat(country: string, path: string): { house: Legislature; seat: LegislatureSeat } | undefined {
    const segments = path.replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '').split('/').filter(Boolean);
    const route = parseAtlasPath(segments[0] === country ? segments.slice(1) : segments);
    if (route?.kind !== 'seat' && route?.kind !== 'assembly') return undefined;
    const id = `${route.state}:${route.kind === 'seat' ? route.seat : route.number}`;
    const house = getCountryData(country)?.legislatures.find(l => (route.kind === 'seat' ? !l.state : l.state === route.state));
    const seat = house?.seats.find(s => s.id === id);
    return house && seat ? { house, seat } : undefined;
}

/** Everything on record about one seat and whoever holds it, or null if there is no such seat. */
export async function getRepresentative(country: string, path: string) {
    const at = findSeat(country, path);
    const d = getCountryData(country);
    if (!at || !d) return null;
    const { house, seat } = at;
    const data = await getAtlasData(country);
    const assembly = !!house.state;
    const notOnRecord: string[] = [];

    const fund = assembly ? undefined : fundStanding(data.mplads, seat);
    if (!assembly && !fund) notOnRecord.push('MPLADS local fund: the portal has no figures for this seat.');
    const act = assembly ? undefined : activityStanding(data.activity, seat);
    if (assembly) notOnRecord.push('Attendance and questions in the assembly, and the MLA\'s local fund.');
    else if (!act) notOnRecord.push('Attendance and questions in the Lok Sabha.');
    const results = data.elections[house.state ?? LOK_SABHA];
    const won = results?.bySeat[seat.id];
    const cited = new Set(won ? [won.last, ...(won.earlier ?? [])].map(c => c.sourceId) : []);
    if (!won && seat.member) notOnRecord.push(`How this member was elected${results?.why[seat.id] ? `: ${results.why[seat.id]}` : ''}.`);
    notOnRecord.push('Declared assets, liabilities and criminal cases (from the candidate\'s election affidavit).');

    const link = (h: Legislature | undefined, s: LegislatureSeat) => h && { seat: s.name, member: s.member?.name ?? null, party: s.member?.party, path: seatPath(country, h, s) };
    const lokSabha = d.legislatures.find(l => !l.state);
    const parent = seat.lokSabhaSeat ? lokSabha?.seats.find(s => s.id === seat.lokSabhaSeat) : undefined;
    const stateHouse = assembly ? undefined : d.legislatures.find(l => l.state === seat.state);
    const inside = stateHouse?.seats.filter(s => s.lokSabhaSeat === seat.id) ?? [];
    const seatIds = assembly ? [seat.id] : inside.map(s => s.id);

    return {
        page: SITE_URL + seatPath(country, house, seat),
        role: assembly ? 'MLA' : 'MP',
        house: house.house, term: house.term,
        seat: seat.name, state: stateName(country, seat.state),
        status: seat.status, member: seat.member ?? null, vacatedBy: seat.vacatedBy,
        memberList: { readOn: house.asOf, source: house.sources.find(s => s.id === seat.sourceId) },
        vacancySource: house.sources.find(s => s.id === seat.vacatedBy?.sourceId),
        ...(house.fromElection ? { memberListCaveat: `This house has no current list we can read. Members are as elected, with the changes since then that were found by ${house.asOf}.` } : {}),
        noteSource: house.sources.find(s => s.id === seat.member?.noteSourceId),
        byElectionSource: house.sources.find(s => s.id === seat.member?.sinceSourceId),
        localFund: fund && {
            scheme: 'MPLADS', currency: 'INR', asOf: fund.asOf,
            allocated: fund.seat.allocated, proposed: fund.seat.recommended, sanctioned: fund.seat.sanctioned, completed: fund.seat.completed, paid: fund.seat.paid,
            proposedPercentOfFund: pct(fund.seat.recommended.amount, fund.seat.allocated), paidPercentOfFund: pct(fund.seat.paid, fund.seat.allocated),
            allSeatsTogether: { proposedPercentOfFund: fund.nationalProposedShare, paidPercentOfFund: fund.nationalPaidShare },
            rankInStateByShareProposed: fund.rank,
            everyWork: fund.worksUrl && SITE_URL + fund.worksUrl,
            caveats: [...(fund.seat.mps.length > 1 ? [`This seat has had more than one MP this term (${fund.seat.mps.join(', ')}). The figures cover all of them.`] : []), ...FUND_CAVEATS],
            source: fund.source,
        },
        inTheHouse: act && (act.member.na ? { notApplicable: act.member.na, source: act.source } : {
            asOf: act.asOf, sessions: act.sessions,
            daysSigned: act.member.signed, sittingDays: act.member.sitting, percentSigned: act.member.sitting ? pct(act.member.signed ?? 0, act.member.sitting) : null,
            daysMarkedNotRequired: act.member.notRequired,
            questions: act.member.questions, starredQuestions: act.member.starred,
            middleMember: { percentSigned: act.median.signedShare, questions: act.median.questions },
            rankInStateByShareSigned: act.rank,
            caveats: ACTIVITY_CAVEATS, sources: [act.source, act.questionsSource],
        }),
        elections: won && {
            nameInTheResults: won.listedAs, winThatMadeThemTheMember: won.last, earlierContestsInThisSeat: won.earlier ?? [],
            caveats: electionCaveats(results, seat.state), sources: results.sources.filter(s => cited.has(s.id)),
        },
        lokSabhaSeat: parent && link(lokSabha, parent),
        assemblySeatsInside: inside.length ? inside.map(s => link(stateHouse, s)) : undefined,
        cities: d.localBodies.filter(b => seatIds.some(id => b.seats.ids.includes(id))).map(b => ({ name: b.name, slug: b.slug, council: b.council.label })),
        notOnRecord,
    };
}

/** A state's seats in one house, one short row each, to compare members. */
export async function listRepresentatives(country: string, state: string, house: 'lok_sabha' | 'assembly', party?: string) {
    const d = getCountryData(country);
    if (!d || !places[country]?.states[state]) return { error: `Unknown state '${state}'. Use the slug from search, e.g. "karnataka".` };
    const h = d.legislatures.find(l => (house === 'assembly' ? l.state === state : !l.state));
    if (!h && hasNoAssembly(state)) return { error: `${stateName(country, state)} is a union territory without a legislative assembly. Its Lok Sabha seat is on record (house: lok-sabha).` };
    if (!h) return { error: `The ${stateName(country, state)} assembly is not on record yet. On record: ${assembliesOnRecord(country)}.` };
    const data = await getAtlasData(country);
    const results = data.elections[h.state ?? LOK_SABHA];
    const p = party?.trim().toLowerCase();
    const seats = h.seats.filter(s => s.state === state && (!p || s.member?.party.toLowerCase() === p || s.member?.partyShort?.toLowerCase() === p));
    const rows = seats.map(s => {
        const fund = house === 'lok_sabha' ? data.mplads?.bySeat[s.id] : undefined;
        const act = house === 'lok_sabha' ? data.activity?.bySeat[s.id] : undefined;
        const win = results?.bySeat[s.id]?.last;
        return {
            seat: s.name, member: s.member?.name ?? null, party: s.member ? s.member.partyShort ?? s.member.party : undefined, path: seatPath(country, h, s),
            ...(fund && { fundAllocated: fund.allocated, percentOfFundProposed: pct(fund.recommended.amount, fund.allocated), percentOfFundPaid: pct(fund.paid, fund.allocated) }),
            ...(act && (act.na ? { attendanceNotApplicable: act.na } : { percentOfDaysSigned: act.sitting ? pct(act.signed ?? 0, act.sitting) : null, sittingDays: act.sitting, daysMarkedNotRequired: act.notRequired, questions: act.questions })),
            ...(win && { won: { year: win.year, byElection: win.byElection, unopposed: win.unopposed, marginPercent: win.marginPct } }),
        };
    });
    return {
        house: h.house, term: h.term, state: stateName(country, state), count: rows.length, memberListReadOn: h.asOf, currency: 'INR', seats: rows,
        caveats: [...(house === 'lok_sabha' ? [...FUND_CAVEATS, ...ACTIVITY_CAVEATS] : []), ...(results ? ['"won" is the election that made them the member. Its margin is in per cent of the votes counted.', results.note] : [])],
        sources: [...new Map([
            h.sources[0],
            ...(house === 'lok_sabha' ? [data.mplads?.source, data.activity?.source, data.activity?.questionsSource] : []),
            ...(results?.sources.filter(s => seats.some(x => results.bySeat[x.id]?.last.sourceId === s.id)) ?? []),
        ].flatMap(s => (s ? [[s.id, s] as const] : []))).values()],
    };
}

/** A state's audited accounts: every figure with its place in the document, and what is missing. */
export async function getStateFinances(country: string, state: string) {
    const f = getCountryData(country)?.finances[0];
    const name = places[country]?.states[state];
    if (!f || !name) return { error: `Unknown state '${state}'. Use the slug from search, e.g. "karnataka".` };
    const st = f.states.find(s => s.state === state);
    const page = SITE_URL + atlasPath(country, { kind: 'state', slug: state });
    if (!st) return { state: name, page, notOnRecord: f.missing.find(m => m.state === state)?.reason ?? 'No accounts on record.' };
    const standing = financeStanding((await getAtlasData(country)).finances, state);
    return {
        state: name, page, latestYear: f.edition, readOn: f.asOf, currency: f.currency,
        definitions: Object.fromEntries(Object.entries(f.measures).map(([k, m]) => [k, `${m.label}. ${m.definition}`])),
        figures: st.figures.map(x => ({ measure: x.measure, year: x.year, value: x.value, stage: x.stage, basis: x.basis, derived: x.derived, locator: x.locator, asAt: x.asAt, note: x.note, sourceId: x.sourceId })),
        capitalOutlayPercentOfSpending: standing && 'capitalShare' in standing && standing.capitalShare
            ? { percent: standing.capitalShare.pct, rank: standing.capitalShare.n, ofStates: standing.capitalShare.of, middleState: standing.capitalShare.median } : undefined,
        couldNotBeRead: st.gaps?.length ? st.gaps : undefined,
        caveats: ['Values are whole rupees. A negative deficit is a surplus.', 'Borrowing outside the budget is not in outstanding liabilities.', 'Not adjusted for population, prices or the size of the state\'s economy.'],
        sources: f.sources.filter(s => s.id === st.sourceId || st.figures.some(x => x.sourceId === s.id)),
    };
}
