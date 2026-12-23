/** What changed between two versions of the record, in plain lines for the person who reviews a refresh. Pure, no I/O. */

// Names come from other people's servers and end up in a GitHub issue, so they may not carry formatting or line breaks.
const plain = s => String(s ?? '').replace(/[\r\n`]+/g, ' ').trim();
const holder = s => (s?.member ? `${plain(s.member.name)} (${plain(s.member.partyShort ?? s.member.party)})` : `vacant${s?.vacatedBy ? ` (${plain(s.vacatedBy.name)}: ${plain(s.vacatedBy.reason)})` : ''}`);

/** One line per seat whose holder, party or status differs. An empty list means nobody changed. */
export function memberChanges(before, after) {
    const old = new Map(before.seats.map(s => [s.id, s]));
    const now = new Set(after.seats.map(s => s.id));
    return [
        ...after.seats.flatMap(s => {
            const was = old.get(s.id);
            if (!was) return [`${plain(s.name)}, ${s.state}: new seat, ${holder(s)}`];
            return holder(was) === holder(s) ? [] : [`${plain(s.name)}, ${s.state}: ${holder(was)} -> ${holder(s)}`];
        }),
        ...before.seats.filter(s => !now.has(s.id)).map(s => `${plain(s.name)}, ${s.state}: seat no longer listed, was ${holder(s)}`),
    ];
}

const crore = n => `Rs ${Math.round(n / 1e7).toLocaleString('en-IN')} crore`;

/** The local fund's totals before and after, and any seat that disappeared. */
export function fundChanges(before, after) {
    const now = new Set(after.seats.map(s => s.seat));
    const lost = before.seats.filter(s => !now.has(s.seat)).map(s => s.seat);
    return [
        `allocated: ${crore(before.totals.allocated)} -> ${crore(after.totals.allocated)}`,
        `paid: ${crore(before.totals.paid)} -> ${crore(after.totals.paid)}`,
        `seats: ${before.seats.length} -> ${after.seats.length}${lost.length ? `; lost: ${lost.join(', ')}` : ''}`,
    ];
}

const day = d => d.trim().split('/').reverse().join('-');

/**
 * Whether attendance should be read again: Parliament has finished a sitting that our record was read too early to cover,
 * and no sitting is under way, whose figures would be half done.
 * @param sessions the Secretariat's session list, with periods as "dd/mm/yyyy to dd/mm/yyyy"
 * @param readOn when our record was read, and @param today, as yyyy-mm-dd
 */
export function attendanceDue(sessions, readOn, today) {
    const periods = sessions.flatMap(s => s.sessionPeriod).map(p => p.split(/\s+to\s+/).map(day));
    if (periods.some(([from, to]) => from <= today && today <= to)) return false;
    return periods.some(([, to]) => to < today && to >= readOn);
}

/** How much of the 18th Lok Sabha the attendance record covers, before and after. */
export function attendanceChanges(before, after) {
    const days = r => r.sessions.reduce((t, s) => t + s.sittingDays, 0);
    return [
        `sitting days: ${days(before)} -> ${days(after)}`,
        `sessions: ${before.sessions.length} -> ${after.sessions.length}`,
        `members: ${before.seats.length} -> ${after.seats.length}`,
    ];
}
