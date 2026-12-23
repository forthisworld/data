/**
 * The sourcing rules in data/SOURCING.md, as code. Pure functions (no fs), so
 * the site, the contribution endpoint and scripts/validate-data.ts share them.
 */

import type { ActivityRecord, AnalysisPoint, ElectionHistoryRecord, FinanceRecord, Entity, Legislature, LocalBody, MoneyValue, MpladsRecord, Overview, SourceCitation, TollRoad } from '@/types';

const ESTABLISHED = new Set(['court_finding', 'audit_finding', 'official_record', 'company_filing']);
const BASES = new Set([...ESTABLISHED, 'reported', 'claim']);

function checkSources(sources: SourceCitation[] | undefined, where: string, errors: string[]): Set<string> {
    const ids = new Set<string>();
    for (const s of sources ?? []) {
        if (!s.id || !s.title || !s.publisher || !s.type) errors.push(`${where}: source ${s.id || '?'} needs id, title, publisher and type`);
        if (!s.url && !s.note) errors.push(`${where}: source ${s.id} has neither a url nor a note saying where to find it`);
        // These become links on the site, so nothing but a web address (never javascript: or data:).
        for (const link of [s.url, s.archiveUrl]) if (link && !/^https?:\/\/[^\s/]+/i.test(link)) errors.push(`${where}: source ${s.id} has a link that is not a web address (http or https)`);
        // A source counts only once someone has actually read it (rule 5).
        if (!s.retrievedAt || !/^\d{4}-\d{2}-\d{2}$/.test(s.retrievedAt)) errors.push(`${where}: source ${s.id} has no retrievedAt (YYYY-MM-DD): read it before citing it`);
        if (ids.has(s.id)) errors.push(`${where}: duplicate source id ${s.id}`);
        ids.add(s.id);
    }
    return ids;
}

function checkMoney(m: MoneyValue | undefined, label: string, ids: Set<string>, errors: string[]): void {
    if (!m || !m.value) return; // zero / absent values are not claims
    if (!m.sourceId) errors.push(`${label}: ${m.value} ${m.currency} has no sourceId`);
    else if (!ids.has(m.sourceId)) errors.push(`${label}: sourceId '${m.sourceId}' is not in sources`);
    if (!m.basis) errors.push(`${label}: no basis (court_finding, audit_finding, official_record, company_filing, reported, claim)`);
    else if (!BASES.has(m.basis)) errors.push(`${label}: unknown basis '${m.basis}'`);
    if (m.basis === 'claim' && !m.claimedBy) errors.push(`${label}: a claim needs claimedBy`);
}

function checkRef(id: string | undefined, label: string, ids: Set<string>, errors: string[], required = true): void {
    if (!id) {
        if (required) errors.push(`${label}: no sourceId`);
        return;
    }
    if (!ids.has(id)) errors.push(`${label}: sourceId '${id}' is not in sources`);
}

export function validateRoad(road: TollRoad): string[] {
    const errors: string[] = [];
    const w = road.slug ?? road.id ?? '?';
    if (!road.id || !road.slug || !road.name) errors.push('missing id/slug/name');
    if (!Array.isArray(road.regionIds) || road.regionIds.length === 0) errors.push('regionIds required');
    if (!Array.isArray(road.sources) || road.sources.length === 0) errors.push('at least one source citation required');
    const ids = checkSources(road.sources, w, errors);

    checkMoney(road.projectCost, 'projectCost', ids, errors);
    road.funding?.forEach((f, i) => checkMoney(f.amount, `funding[${i}] ${f.label}`, ids, errors));
    road.collections?.forEach((c, i) => checkMoney(c.amount, `collections[${i}] ${c.label}`, ids, errors));
    road.currentRates?.forEach((r, i) => checkMoney(r.amount, `currentRates[${i}] ${r.vehicleClass}`, ids, errors));
    road.annualRevenue?.forEach((y, i) => {
        checkMoney(y.revenue, `annualRevenue[${i}] ${y.year}`, ids, errors);
        if (y.trafficVehiclesPerDay) checkRef(y.trafficSourceId, `annualRevenue[${i}] traffic`, ids, errors);
    });
    if (road.tolling) checkRef(road.tolling.sourceId, 'tolling', ids, errors, road.tolling.status === 'toll_free');
    road.timeline?.forEach((t, i) => checkRef(t.sourceId, `timeline[${i}] ${t.title}`, ids, errors));
    road.concession?.extensions?.forEach((e, i) => checkRef(e.sourceId, `concession.extensions[${i}]`, ids, errors));
    road.claims?.forEach((c, i) => {
        checkRef(c.sourceId, `claims[${i}]`, ids, errors);
        if (!c.claimedBy) errors.push(`claims[${i}]: needs claimedBy`);
        checkMoney(c.amount, `claims[${i}].amount`, ids, errors);
    });
    if (road.analysis) {
        (road.analysis.summarySourceIds ?? []).forEach(id => checkRef(id, 'analysis.summary', ids, errors));
        if (!road.analysis.summarySourceIds?.length) errors.push('analysis.summary: no summarySourceIds');
        road.analysis.reasonsStillTolled.forEach((p: AnalysisPoint | string, i) => {
            if (typeof p === 'string') errors.push(`analysis.reasonsStillTolled[${i}]: must be {text, sourceIds}`);
            else if (!p.sourceIds?.length) errors.push(`analysis.reasonsStillTolled[${i}]: no sourceIds`);
            else p.sourceIds.forEach(id => checkRef(id, `analysis.reasonsStillTolled[${i}]`, ids, errors));
        });
    }
    return errors;
}

export function validateEntity(e: Entity & Record<string, unknown>): string[] {
    const errors: string[] = [];
    if (!e.id || !e.slug || !e.name || !e.type) errors.push('missing id/slug/name/type');
    const ids = checkSources(e.sources, e.id, errors);
    // Anything beyond identity (name, place in the hierarchy, map position) needs a source.
    const factual = ['population', 'area', 'description', 'party', 'constituency', 'tenure', 'cost', 'length', 'capacity', 'operator', 'metadata'];
    const present = factual.filter(k => e[k] !== undefined);
    if (present.length && ids.size === 0) errors.push(`has ${present.join(', ')} but no sources`);
    if (e.metadata && 'netWorth' in e.metadata) errors.push('metadata.netWorth is not allowed without a dated source');
    return errors;
}

export function validateOverview(o: Overview): string[] {
    return o.metrics.filter(m => !m.source).map(m => `metric ${m.key}: no source`);
}

/**
 * Who holds each seat. These are "current" facts, so the member list must have been read in the
 * last six months (rule 7), and every seat cites it.
 */
export function validateLegislature(l: Legislature, today = new Date()): string[] {
    const errors: string[] = [];
    const ids = checkSources(l.sources, l.id, errors);
    const read = l.sources.map(s => s.retrievedAt).filter(Boolean).sort().pop();
    if (read && (today.getTime() - new Date(read).getTime()) / 86_400_000 > 183) {
        errors.push(`${l.id}: member list last read ${read}; refresh it (npm run data:lok-sabha), current office-holders need a source from the last six months`);
    }
    const seen = new Set<string>();
    for (const seat of l.seats) {
        const where = `${l.id} / ${seat.name}`;
        if (seen.has(seat.id)) errors.push(`${where}: duplicate seat id ${seat.id}`);
        seen.add(seat.id);
        checkRef(seat.sourceId, where, ids, errors);
        if (seat.member?.sinceSourceId) checkRef(seat.member.sinceSourceId, where, ids, errors);
        if (seat.member?.noteSourceId) checkRef(seat.member.noteSourceId, where, ids, errors);
        if (seat.vacatedBy?.sourceId) checkRef(seat.vacatedBy.sourceId, where, ids, errors);
        if (seat.status === 'sitting' && (!seat.member?.name || !seat.member.party)) errors.push(`${where}: a sitting seat needs the member's name and party`);
        if (seat.status === 'vacant' && seat.member) errors.push(`${where}: a vacant seat has no member`);
    }
    return errors;
}

/**
 * A city's government: every sentence cites a source. It says who runs the city now, so its
 * newest source must have been read in the last six months (rule 8).
 */
export function validateLocalBody(b: LocalBody, today = new Date()): string[] {
    const errors: string[] = [];
    const ids = checkSources(b.sources, b.id, errors);
    const read = b.sources.map(s => s.retrievedAt).filter(Boolean).sort().pop();
    if (read && (today.getTime() - new Date(read).getTime()) / 86_400_000 > 183) errors.push(`${b.id}: last read ${read}; who runs a city is a current fact and needs a source from the last six months`);
    const cited = (t: { text: string; sourceIds: string[] }, where: string) => {
        if (!t.sourceIds?.length) errors.push(`${where}: no source`);
        for (const id of t.sourceIds ?? []) checkRef(id, where, ids, errors);
    };
    cited(b.does, `${b.id} / does`);
    b.facts.forEach(f => cited(f, `${b.id} / ${f.label}`));
    b.services.forEach(s => checkRef(s.sourceId, `${b.id} / ${s.service}`, ids, errors));
    checkRef(b.seats.sourceId, `${b.id} / seats`, ids, errors);
    if (!b.seats.ids.length) errors.push(`${b.id}: no seats, so it cannot be shown on the map`);
    return errors;
}

/** One party has one name and one short name in every house, or a reader takes it for two. */
export function validateParties(houses: Legislature[]): string[] {
    const errors: string[] = [];
    const seen = { short: new Map<string, string>(), full: new Map<string, string>() };
    for (const h of houses) for (const s of h.seats) {
        if (!s.member) continue;
        const { party, partyShort: short = '' } = s.member;
        if (seen.short.has(short) && seen.short.get(short) !== party) errors.push(`${s.id}: ${short} is "${party}" here and "${seen.short.get(short)}" elsewhere`);
        if (seen.full.has(party) && seen.full.get(party) !== short) errors.push(`${s.id}: "${party}" is ${short || 'without a short name'} here and ${seen.full.get(party) || 'without a short name'} elsewhere`);
        if (!seen.short.has(short)) seen.short.set(short, party);
        if (!seen.full.has(party)) seen.full.set(party, short);
    }
    return errors;
}

/** Election records: every contest cites its result, the last one is a win, and the figures fit each other. */
export function validateElections(e: ElectionHistoryRecord): string[] {
    const errors: string[] = [];
    const ids = checkSources(e.sources, e.id, errors);
    const seen = new Set<string>();
    for (const s of [...e.seats, ...e.unmatched]) {
        if (seen.has(s.seat)) errors.push(`${e.id} / ${s.seat}: listed twice`);
        seen.add(s.seat);
    }
    for (const u of e.unmatched) if (!u.why) errors.push(`${e.id} / ${u.seat}: no result and no reason`);
    for (const s of e.seats) {
        const where = `${e.id} / ${s.seat}`;
        if (!s.member || !s.listedAs) errors.push(`${where}: no member, or no name from the results`);
        if (s.last.position !== 1) errors.push(`${where}: the last win is not a win`);
        for (const c of [s.last, ...(s.earlier ?? [])]) {
            const at = `${where}, ${c.year}`;
            checkRef(c.sourceId, at, ids, errors);
            if (c.year > s.last.year) errors.push(`${at}: later than the win that made them the member`);
            if (!c.byElection && !e.generalElections.includes(c.year)) errors.push(`${at}: not one of the general elections listed`);
            if (c.unopposed) { if (c.votes || c.margin) errors.push(`${at}: elected unopposed, but with votes`); continue; }
            if (!Number.isInteger(c.votes) || c.votes! < 0) errors.push(`${at}: votes are not a whole number`);
            for (const [k, v] of [['voteShare', c.voteShare], ['marginPct', c.marginPct], ['turnout', c.turnout]] as const) {
                if (v != null && !(v >= 0 && v <= 100)) errors.push(`${at}: ${k} ${v} is not a percentage`);
            }
            if (c.position === 1 && (c.margin == null || c.margin > c.votes!)) errors.push(`${at}: a win without a margin, or with more than the votes`);
        }
    }
    return errors;
}

/** MPLADS figures: every seat cites the portal, amounts are whole rupees, and parts never exceed wholes. */
export function validateMplads(m: MpladsRecord): string[] {
    const errors: string[] = [];
    const ids = checkSources(m.sources, m.id, errors);
    const seen = new Set<string>();
    for (const s of m.seats) {
        const where = `${m.id} / ${s.seat}`;
        if (seen.has(s.seat)) errors.push(`${where}: duplicate seat`);
        seen.add(s.seat);
        checkRef(s.sourceId, where, ids, errors);
        for (const [k, v] of [['allocated', s.allocated], ['paid', s.paid], ['recommended', s.recommended.amount], ['sanctioned', s.sanctioned.amount], ['completed', s.completed.amount]] as const) {
            if (!Number.isFinite(v) || v < 0) errors.push(`${where}: ${k} is not a non-negative amount`);
        }
        if (s.sanctioned.count > s.recommended.count) errors.push(`${where}: more works sanctioned than recommended`);
        if (s.completed.count > s.recommended.count) errors.push(`${where}: more works completed than recommended`);
    }
    return errors;
}

/** Attendance and questions: every seat cites the source, and nobody without figures is shown as zero. */
export function validateActivity(a: ActivityRecord): string[] {
    const errors: string[] = [];
    const ids = checkSources(a.sources, a.id, errors);
    const seen = new Set<string>();
    for (const s of a.seats) {
        const where = `${a.id} / ${s.seat}`;
        if (seen.has(s.seat)) errors.push(`${where}: duplicate seat`);
        seen.add(s.seat);
        checkRef(s.sourceId, where, ids, errors);
        checkRef(s.questionsSourceId, where, ids, errors);
        if (s.notApplicable && (s.attendance || s.questions || !s.notApplicableReason)) errors.push(`${where}: a member the figures do not apply to has no figures, and a reason`);
        if (!s.notApplicable && !s.questions) errors.push(`${where}: no question count`);
        const at = s.attendance;
        if (at && (at.signedDays > at.sittingDays || at.signedDays + at.forgotToSignDays + at.notSignedDays !== at.sittingDays)) errors.push(`${where}: days signed, not signed and sitting days do not add up`);
        const q = s.questions;
        if (q && q.starred + q.unstarred + (q.other ?? 0) !== q.total) errors.push(`${where}: starred and unstarred questions do not add up to the total`);
    }
    return errors;
}

/** State finances: whole rupees, every figure cites a document we hold a hash of, and derived sums add up. */
export function validateFinances(f: FinanceRecord): string[] {
    const errors: string[] = [];
    const ids = checkSources(f.sources, f.id, errors);
    for (const s of f.sources) if (!s.sha256) errors.push(`${f.id}: source ${s.id} has no sha256 of the document read`);
    const seen = new Set<string>();
    const missing = new Set(f.missing.map(m => m.state));
    for (const st of f.states) {
        if (seen.has(st.state)) errors.push(`${f.id} / ${st.state}: duplicate state`);
        seen.add(st.state);
        if (missing.has(st.state)) errors.push(`${f.id} / ${st.state}: listed both with figures and as missing`);
        const at = (measure: string, year: string) => st.figures.find(x => x.measure === measure && x.year === year)?.value;
        const keys = new Set<string>();
        for (const x of st.figures) {
            const where = `${f.id} / ${st.state} / ${x.measure} ${x.year}`;
            if (keys.has(`${x.measure}|${x.year}`)) errors.push(`${where}: duplicate figure`);
            keys.add(`${x.measure}|${x.year}`);
            checkRef(x.sourceId, where, ids, errors);
            if (!(x.measure in f.measures)) errors.push(`${where}: unknown measure`);
            if (!Number.isInteger(x.value)) errors.push(`${where}: not whole rupees`);
            if (!/^\d{4}-\d{2}$/.test(x.year)) errors.push(`${where}: year is not like 2024-25`);
            if (!BASES.has(x.basis)) errors.push(`${where}: unknown basis '${x.basis}'`);
            if (!x.derived && !x.locator) errors.push(`${where}: no locator`);
            if (x.measure === 'totalExpenditure' && x.derived) {
                const parts = [at('revenueExpenditure', x.year), at('capitalOutlay', x.year), at('loansAndAdvances', x.year)];
                if (parts.some(v => v == null) || parts.reduce<number>((t, v) => t + (v ?? 0), 0) !== x.value) errors.push(`${where}: is not the sum of its parts`);
            }
        }
    }
    return errors;
}
