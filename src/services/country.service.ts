/**
 * Country Service
 *
 * Country configs and overviews, read from the published record
 * (src/lib/data/store.ts).
 */

import { getCountryData, findEntity } from '@/lib/data/store';
import { CountryConfig, ElectionHistoryRecord, ElectionSummary, FinanceMeasure, LegislatureSeat, LocalBody, MpladsRecord, MpladsSeat, Overview, Person, SourceCitation, TollRoad } from '@/types';

export async function getCountryConfig(countryCode: string): Promise<CountryConfig> {
    const d = getCountryData(countryCode);
    if (!d) throw new Error(`Country configuration not found for: ${countryCode}`);
    return d.config;
}

/**
 * Overview for a country, or for a region when regionPath is given.
 * A region without an overview file gets an empty overview (no metrics).
 */
export async function getOverview(countryCode: string, regionPath?: string[]): Promise<Overview> {
    const d = getCountryData(countryCode);
    if (!d) throw new Error(`Country not found: ${countryCode}`);

    if (regionPath && regionPath.length > 0) {
        const slug = regionPath[regionPath.length - 1];
        const overview = d.regionOverviews[slug];
        if (overview) return overview;
        const region = findEntity(d.regions, slug);
        if (!region) throw new Error(`Region not found: ${regionPath.join('/')}`);
        // No overview file: show the region's own sourced facts.
        const src = region.sources?.[0];
        const metrics: Overview['metrics'] =
            region.population && src
                ? [{
                      key: 'population',
                      label: 'Population',
                      value: region.population,
                      year: region.populationAsOf?.match(/\d{4}/)?.[0],
                      source: src.title.startsWith('Census') ? 'Census of India 2011, Primary Census Abstract' : src.title,
                      sourceUrl: src.url,
                  }]
                : [];
        return { entityId: region.id, entityType: 'region', name: region.name, metrics, highlights: [], quickLinks: [] };
    }

    if (!d.overview) throw new Error(`Country overview not found for: ${countryCode}`);
    return d.overview;
}

export interface AtlasRegion {
    slug: string;
    name: string;
    formerNames?: string[];
    level: string;
    capital?: string;
    population?: number;
    populationAsOf?: string;
    populationSource?: { title: string; url?: string };
    tollRoads: { slug: string; name: string; tolling?: 'tolled' | 'toll_free' }[];
    people: { slug: string; name: string; role: string }[];
}

/**
 * What the atlas shows for each region that has a page, keyed by slug (which
 * matches the map's boundary files). Only published, sourced facts.
 */
export async function getAtlasRegions(countryCode: string): Promise<Record<string, AtlasRegion>> {
    const d = getCountryData(countryCode);
    if (!d) return {};
    const linked = (e: { regionId?: string; regionIds?: string[] }, id: string) => e.regionId === id || (e.regionIds ?? []).includes(id);
    return Object.fromEntries(
        d.regions.map(r => {
            const src = r.sources?.[0];
            return [
                r.slug,
                {
                    slug: r.slug,
                    name: r.name,
                    formerNames: r.formerNames,
                    level: r.level,
                    capital: r.capital,
                    population: src ? r.population : undefined,
                    populationAsOf: src ? r.populationAsOf : undefined,
                    populationSource: src ? { title: src.title, url: src.url } : undefined,
                    tollRoads: d.tollRoads.filter(t => linked(t, r.id)).map(t => ({ slug: t.slug, name: t.name, tolling: t.tolling?.status })),
                    people: d.persons.filter(p => linked(p, r.id)).map(p => ({ slug: p.slug, name: p.name, role: p.role })),
                } satisfies AtlasRegion,
            ];
        })
    );
}

/**
 * Everything on record that the atlas shows. The server uses it whole (page titles, the AI tools);
 * the browser gets it in parts, so pages stay small as states are added (src/lib/atlas-files.ts).
 */
export interface AtlasData {
    regions: Record<string, AtlasRegion>;
    roads: TollRoad[];
    people: Person[];
    /** Who holds each Lok Sabha seat (data/in/representatives). */
    lokSabha: HouseData | null;
    /** State assemblies we have, by state slug. */
    assemblies: Record<string, HouseData>;
    /** Cities and other local bodies on record (data/in/local-bodies). */
    localBodies: LocalBody[];
    /** How the sitting members were elected: one state's assembly under its slug, the Lok Sabha under LOK_SABHA. */
    elections: Record<string, HouseElections>;
    /** MPLADS for the current Lok Sabha, by seat id. */
    mplads: { term: number; asOf: string; source: SourceCitation; totals: MpladsRecord['totals']; bySeat: Record<string, Omit<MpladsSeat, 'seat' | 'sourceId'>>; worksStates: string[] } | null;
    /** Attendance and questions of the current Lok Sabha's members, by seat id. */
    activity: {
        term: number; asOf: string; sessions: number; sittingDays: number;
        source: SourceCitation; questionsSource: SourceCitation;
        /** The middle member, among those with figures: share of days signed (%) and questions. */
        median: { signedShare: number; questions: number };
        bySeat: Record<string, MemberActivityBrief>;
    } | null;
    /** State finances from audited accounts, by state slug: each year's figures in rupees. */
    finances: {
        year: string; asOf: string;
        byState: Record<string, { source: SourceCitation; years: Record<string, Partial<Record<FinanceMeasure, number>>> }>;
        /** States without figures, and why. */
        missing: Record<string, string>;
    } | null;
}

/** A member's attendance and questions; `na` (the reason) is set where the figures do not apply to them. */
export interface MemberActivityBrief {
    na?: string;
    signed?: number;
    /** Sitting days the register applied to this member. */
    sitting?: number;
    /** Sitting days the register marks "not required" for this member. */
    notRequired?: number;
    questions?: number;
    starred?: number;
}

const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.floor((a.length - 1) / 2)] : 0; };

/** A house's seats for the atlas; every seat cites the same list, so the source is sent once, with any others apart. */
export interface HouseData { house: string; term: number; asOf: string; fromElection?: boolean; source: SourceCitation; otherSources: SourceCitation[]; seats: Omit<LegislatureSeat, 'sourceId'>[] }

function houseData(l: { house: string; term: number; asOf: string; fromElection?: boolean; sources: SourceCitation[]; seats: LegislatureSeat[] }): HouseData {
    return { house: l.house, term: l.term, asOf: l.asOf, fromElection: l.fromElection, source: l.sources[0], otherSources: l.sources.slice(1), seats: l.seats.map(seat => { const { sourceId, ...rest } = seat; void sourceId; return rest; }) };
}

export const LOK_SABHA = 'lok-sabha';

/** One house's election records, by seat id, and the reason where a member has none. */
export interface HouseElections extends Pick<ElectionHistoryRecord, 'asOf' | 'generalElections' | 'byElectionsSince' | 'redrawn' | 'note' | 'sources'> {
    bySeat: Record<string, Omit<ElectionSummary, 'seat' | 'member'>>;
    why: Record<string, string>;
}

/** A result belongs to a person: if the house's list has somebody else in the seat by now, it is not shown as theirs. */
export function houseElections(e: ElectionHistoryRecord, seats: LegislatureSeat[]): HouseElections {
    const holder = new Map(seats.map(s => [s.id, s.member?.name]));
    const [current, past] = [true, false].map(want => e.seats.filter(s => (holder.get(s.seat) === s.member) === want));
    return {
        asOf: e.asOf, generalElections: e.generalElections, byElectionsSince: e.byElectionsSince, redrawn: e.redrawn, note: e.note, sources: e.sources,
        bySeat: Object.fromEntries(current.map(({ seat, member, ...rest }) => { void member; return [seat, rest]; })),
        why: Object.fromEntries([
            ...past.map(s => [s.seat, `the results were last matched with ${s.member}, who is no longer listed in this seat`]),
            ...e.unmatched.map(u => [u.seat, holder.get(u.seat) === u.name ? u.why : 'the member has changed since the results were matched']),
        ]),
    };
}

export async function getAtlasData(countryCode: string): Promise<AtlasData> {
    const d = getCountryData(countryCode);
    const ls = d?.legislatures.find(l => l.house === 'Lok Sabha');
    const mp = d?.mplads.find(m => m.house === 'Lok Sabha' && m.term === ls?.term);
    const act = d?.activity.find(a => a.house === 'Lok Sabha' && a.term === ls?.term);
    const fin = d?.finances[0];
    // Attendance belongs to the person, not the seat: once they leave, a vacant seat or a by-election winner must not show it.
    const holder = new Map(ls?.seats.map(s => [s.id, s.member?.name]));
    return {
        regions: await getAtlasRegions(countryCode),
        roads: d?.tollRoads ?? [],
        people: d?.persons ?? [],
        localBodies: d?.localBodies ?? [],
        elections: Object.fromEntries((d?.elections ?? []).map(e => [e.state ?? LOK_SABHA, houseElections(e, d!.legislatures.find(l => l.state === e.state)?.seats ?? [])])),
        // Every seat cites the same member list, so it is sent once.
        lokSabha: ls ? houseData(ls) : null,
        mplads: mp ? {
            term: mp.term, asOf: mp.asOf, source: mp.sources[0], totals: mp.totals,
            bySeat: Object.fromEntries(mp.seats.map(({ seat, sourceId, ...rest }) => { void sourceId; return [seat, rest]; })),
            // States with a per-work list in public/data/mplads (scripts/fetch-mplads.mjs WORK_STATES).
            worksStates: ['karnataka'],
        } : null,
        activity: act ? {
            term: act.term, asOf: act.asOf, sessions: act.sessions.length, sittingDays: act.sessions.reduce((t, x) => t + x.sittingDays, 0),
            source: act.sources.find(x => x.id === act.seats[0]?.sourceId) ?? act.sources[0],
            questionsSource: act.sources.find(x => x.id === act.seats[0]?.questionsSourceId) ?? act.sources[0],
            median: {
                signedShare: Math.round(median(act.seats.flatMap(x => (x.attendance?.sittingDays ? [(x.attendance.signedDays / x.attendance.sittingDays) * 100] : [])))),
                questions: median(act.seats.flatMap(x => (x.questions ? [x.questions.total] : []))),
            },
            bySeat: Object.fromEntries(act.seats.filter(x => holder.get(x.seat) === x.memberName).map(x => [x.seat, x.notApplicable ? { na: x.notApplicableReason } : {
                signed: x.attendance?.signedDays, sitting: x.attendance?.sittingDays, notRequired: x.attendance?.notRequiredDays || undefined,
                questions: x.questions?.total, starred: x.questions?.starred,
            }])),
        } : null,
        finances: fin ? {
            year: fin.edition, asOf: fin.asOf,
            byState: Object.fromEntries(fin.states.map(st => {
                const years: Record<string, Partial<Record<FinanceMeasure, number>>> = {};
                for (const x of st.figures) (years[x.year] ??= {})[x.measure] = x.value;
                return [st.state, { source: fin.sources.find(x => x.id === st.sourceId) ?? fin.sources[0], years }];
            })),
            missing: Object.fromEntries(fin.missing.map(m => [m.state, m.reason])),
        } : null,
        assemblies: Object.fromEntries((d?.legislatures ?? []).filter(l => l.state).map(l => [l.state!, houseData(l)])),
    };
}

export async function isCountrySupported(countryCode: string): Promise<boolean> {
    return getCountryData(countryCode) !== null;
}
