/** What an election record covers, in words. The panel and the AI tools both say it, so nobody takes the list for a whole career. */
import type { ElectionHistoryRecord } from '@/types';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Only contests in this seat are listed: the general elections of 2023 and 2018, and by-elections since January 2022." */
export function electionScope(e: Pick<ElectionHistoryRecord, 'generalElections' | 'byElectionsSince' | 'redrawn'>, state: string): string {
    const years = e.generalElections.filter(y => !e.redrawn?.some(r => r.year === y && r.states.includes(state)));
    const list = years.length > 1 ? `${years.slice(0, -1).join(', ')} and ${years[years.length - 1]}` : String(years[0]);
    const [year, month] = e.byElectionsSince.split('-');
    return `Only contests in this seat are listed: the general election${years.length > 1 ? 's' : ''} of ${list}, and by-elections since ${MONTHS[Number(month) - 1]} ${year}. Contests in other seats and other years are not here, and an earlier one is left out when the names do not clearly match.`;
}
