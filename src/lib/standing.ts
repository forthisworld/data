/**
 * How one seat or state compares with the others: shares, ranks and middle values.
 * The atlas panel, the page summaries and the AI tools all use these functions, so the same
 * question always gets the same number. Pure functions, no I/O.
 */

import type { AtlasData } from '@/services/country.service';

type SeatRef = { id: string; state: string };
type Mplads = NonNullable<AtlasData['mplads']>;
type Activity = NonNullable<AtlasData['activity']>;
type Finances = NonNullable<AtlasData['finances']>;

const inState = (state: string) => ([id]: [string, unknown]) => id.startsWith(`${state}:`);
const highestFirst = (a: number, b: number) => b - a;
/** A share as a whole percentage; 0 when there is nothing to divide by. */
export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** A seat's MPLADS figures, with how it stands among the seats of its state on the share proposed. */
export function fundStanding(mplads: Mplads | null, seat: SeatRef) {
    const m = mplads?.bySeat[seat.id];
    if (!mplads || !m) return undefined;
    const share = (x: { allocated: number; recommended: { amount: number } }) => (x.allocated > 0 ? x.recommended.amount / x.allocated : 0);
    const peers = Object.entries(mplads.bySeat).filter(inState(seat.state)).map(([, x]) => share(x)).sort(highestFirst);
    return {
        term: mplads.term, asOf: mplads.asOf, source: mplads.source, seat: m,
        nationalPaidShare: pct(mplads.totals.paid, mplads.totals.allocated),
        nationalProposedShare: pct(mplads.totals.recommended.amount, mplads.totals.allocated),
        rank: { n: peers.indexOf(share(m)) + 1, of: peers.length },
        worksUrl: mplads.worksStates.includes(seat.state) ? `/data/mplads/lok-sabha-${mplads.term}/${seat.state}/${seat.id.slice(seat.id.indexOf(':') + 1)}.json` : undefined,
    };
}

/** An MP's attendance and questions, with where they stand among the members of their state. */
export function activityStanding(activity: Activity | null, seat: SeatRef) {
    const m = activity?.bySeat[seat.id];
    if (!activity || !m) return undefined;
    const share = (x: { signed?: number; sitting?: number }) => (x.sitting ? (x.signed ?? 0) / x.sitting : -1);
    const peers = Object.entries(activity.bySeat).filter(inState(seat.state)).filter(([, x]) => x.sitting).map(([, x]) => share(x)).sort(highestFirst);
    return {
        term: activity.term, asOf: activity.asOf, sessions: activity.sessions, source: activity.source, questionsSource: activity.questionsSource,
        median: activity.median, member: m,
        rank: m.sitting && peers.length > 1 ? { n: peers.indexOf(share(m)) + 1, of: peers.length } : undefined,
    };
}

/** A state's accounts, with where it stands among the states on the share of spending that built assets. */
export function financeStanding(finances: Finances | null, stateSlug: string) {
    if (!finances) return undefined;
    const st = finances.byState[stateSlug];
    if (!st) return finances.missing[stateSlug] ? { year: finances.year, asOf: finances.asOf, missing: finances.missing[stateSlug] } : undefined;
    const share = (y?: { capitalOutlay?: number; totalExpenditure?: number }) => (y?.capitalOutlay != null && y.totalExpenditure ? y.capitalOutlay / y.totalExpenditure : null);
    const all = Object.values(finances.byState).map(x => share(x.years[finances.year])).filter((x): x is number => x != null).sort(highestFirst);
    const mine = share(st.years[finances.year]);
    const prior = Object.keys(st.years).filter(y => y < finances.year).sort().pop();
    return {
        year: finances.year, asOf: finances.asOf, source: st.source, now: st.years[finances.year] ?? {}, prior: prior ? { year: prior, figures: st.years[prior] } : undefined,
        capitalShare: mine == null ? undefined : { pct: Math.round(mine * 1000) / 10, n: all.indexOf(mine) + 1, of: all.length, median: Math.round(all[Math.floor((all.length - 1) / 2)] * 1000) / 10 },
    };
}
