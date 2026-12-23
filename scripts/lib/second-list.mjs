/**
 * The second list each assembly is checked against: the member table of its Wikipedia article. It is never
 * published; it says which seats of the official list need a person to look (scripts/fetch-assemblies.mjs).
 * It also gives a seat its number, which many official lists leave out. Pure, no I/O.
 */
import { tablesOf } from './html-tables.mjs';
import { partyShort } from './party-names.mjs';

const VACANT = /^\s*(?:vacant|tbd|died|resigned)\b/i;

/**
 * @param {string} html the article @param {number} count the seats the assembly has
 * @returns {Map<number, { no: number, seat: string, holders: { name: string, party?: string, partyText: string, remark: string }[], vacant: boolean }>}
 *   each seat with everyone the table lists for it, in order; `vacant` when the last entry says so
 */
export function readSecondList(html, count) {
    const seats = new Map();
    for (const rows of tablesOf(html)) {
        // The heading can be two rows ("Constituency" over "No." and "Name"): each column's labels, bottom one last.
        const start = rows.findIndex(r => r.some(c => /^\d{1,3}$/.test(c)));
        const heads = start < 1 ? rows.slice(0, 1) : rows.slice(0, start);
        const labels = rows[0].map((_, i) => heads.map(h => (h[i] ?? '').toLowerCase().replace(/[\s.]+/g, ' ').trim()));
        const find = (...tests) => { for (const t of tests) { const i = labels.findIndex(t); if (i >= 0) return i; } return -1; };
        const last = l => l[l.length - 1];
        const no = find(l => /^(?:no|#|s ?no|ac no|constituency no)$/.test(last(l)));
        const seat = find(l => l[0].startsWith('constituency') && /^(?:constituency(?: name)?|name)$/.test(last(l)) && !/ no$/.test(last(l)), l => l[0].startsWith('constituency') && l.length === 1);
        const party = labels.findLastIndex(l => /party/.test(last(l)) && !/alliance|group/.test(last(l)));
        const name = labels.findIndex((l, i) => i !== seat && i !== party && (/^(?:name|member|mla|member of legislative assembly|elected member)$/.test(last(l)) || (/^member|^name/.test(l[0]) && last(l) === 'name')));
        const remark = find(l => /^remark/.test(last(l)));
        if (seat < 0 || party < 0 || name < 0 || rows.length <= count / 2) continue;
        let order = 0, before;
        for (const r of rows.slice(heads.length)) {
            if (r.length < 4 || r.every(c => c === r[0])) continue;
            // An article without numbers lists the seats in their official order.
            if (no < 0 && r[seat] !== before) order++;
            before = r[seat];
            const n = no < 0 ? order : Number(r[no]);
            if (!Number.isInteger(n) || n < 1) continue;
            if (!seats.has(n)) seats.set(n, { no: n, seat: r[seat], holders: [], vacant: false });
            const s = seats.get(n);
            const vacant = VACANT.test(r[name]) || VACANT.test(r[party]);
            s.vacant = vacant;
            if (!vacant) s.holders.push({ name: r[name], party: partyShort(r[party]), partyText: r[party], remark: remark < 0 ? '' : r[remark] ?? '' });
            else s.vacancy = remark < 0 ? '' : r[remark] ?? '';
        }
    }
    return seats;
}
