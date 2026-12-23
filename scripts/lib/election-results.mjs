/**
 * Reads the Election Commission's result spreadsheets, given as rows of cells (lib/sheets.mjs). Pure, no I/O.
 *
 *   readResults(rows)    a general election: every candidate in every seat, one row each
 *   readParties(rows)    the parties in it: abbreviation → name
 *   readIndexCard(rows)  one seat's by-election: its "index card"
 *
 * The layouts changed over the years, so columns are found by their headings. A seat comes out as
 *   { number?, state?, name, candidates: [{ name, party, votes, sex, age }] most votes first, counted, electors?, turnout? }
 * where `counted` is all votes counted for candidates and for NOTA ("none of the above"), which is what the
 * percentages here are of. Sex and age only help to tell people apart; they are not published. Nothing is filled in: a seat whose rows do not add up to its own total stops the script.
 */

const text = v => String(v ?? '').replace(/\s+/g, ' ').trim();
/** A name without the marks some files leave in it, and without "S/o …" (son of …) after it. */
const nameOf = v => {
    let s = text(v);
    for (let last; last !== s;) { last = s; s = s.replace(/&(?:amp|quot|#0*39|apos|#\d+);/gi, m => ({ '&amp;': '&', '&quot;': '"', '&apos;': "'", '&#39;': "'" })[m.toLowerCase()] ?? ''); }
    return s.replace(/[\s,]*(?:\b[sdw]\/o\b|\bfather\b).*$/i, '').trim() || s;
};
const isNota = name => /^(\d+\s+)?(nota|none of the above)$/i.test(text(name));
const round = n => Math.round(n * 100) / 100;

const HEADINGS = {
    state: /^state( name|\/ut name)$/i,
    number: /^(ac no\.|constituency no\.)$/i,
    seat: /^(ac name|constituency name|pc name)$/i,
    name: /^candidates? name$/i,
    party: /^party( name)?$/i,
    votes: /^(total|total valid votes)$/i,
    electors: /^total electors$/i,
    polled: /^total votes polled in the constituency$/i,
    sex: /^(candidate )?(sex|gender)$/i,
    age: /^(candidate )?age$/i,
};

const sexOf = v => /^[mf]/i.exec(text(v))?.[0].toUpperCase();

function finish(seat) {
    const all = seat.candidates;
    const counted = all.reduce((n, c) => n + c.votes, 0);
    if (seat.total !== undefined && seat.total !== counted) throw new Error(`${seat.number ?? ''} ${seat.name}: the candidates' votes add up to ${counted}, the total row says ${seat.total}`);
    const polled = seat.polled ?? counted;
    return {
        ...(seat.state ? { state: seat.state } : {}), ...(seat.number ? { number: seat.number } : {}), name: seat.name,
        candidates: all.filter(c => !isNota(c.name)).map(c => ({ ...c, name: nameOf(c.name) })).sort((a, b) => b.votes - a.votes),
        counted, ...(seat.electors ? { electors: seat.electors, turnout: round(polled / seat.electors * 100) } : {}),
    };
}

export function readResults(rows) {
    const head = rows.findIndex(r => r.some(c => HEADINGS.name.test(text(c))));
    if (head < 0) return readBlocks(rows);
    // The heading "Total" can sit in the row above its column's neighbours, or below them: one row holds them all here.
    const at = Object.fromEntries(Object.entries(HEADINGS).map(([k, re]) => [k, rows[head].findIndex(c => re.test(text(c)))]));
    for (const k of ['seat', 'name', 'party', 'votes', 'electors']) if (at[k] < 0) throw new Error(`no column for ${k} in: ${rows[head].map(text).join(' | ')}`);
    const seats = new Map();
    let last;
    for (const r of rows.slice(head + 1)) {
        if (/^turn ?out$/i.test(text(r[0]))) { // the seat's total; the votes are under the same heading as the candidates'
            if (last && Number.isFinite(r[at.votes])) last.total = r[at.votes];
            continue;
        }
        if (!text(r[at.name]) || !Number.isFinite(r[at.electors])) continue; // blank rows and the notes at the end
        const id = at.number >= 0 ? r[at.number] : `${text(r[at.state])}|${text(r[at.seat])}`;
        last = seats.get(id) ?? {
            state: at.state >= 0 ? text(r[at.state]) : undefined, number: at.number >= 0 ? Number(r[at.number]) : undefined, name: text(r[at.seat]),
            electors: r[at.electors], polled: at.polled >= 0 ? r[at.polled] : undefined, candidates: [],
        };
        seats.set(id, last);
        // A number before the name is the candidate's place on the list, in the files that have a symbol column.
        const name = at.number >= 0 && at.state >= 0 ? text(r[at.name]).replace(/^\d+ /, '') : text(r[at.name]);
        last.candidates.push({ name, party: text(r[at.party]), votes: Number(r[at.votes] ?? 0), sex: sexOf(r[at.sex]), age: Number(r[at.age]) || undefined });
    }
    return [...seats.values()].map(finish);
}

/** The older layout: a "Constituency 1 . Nippani" row, then the seat's candidates, then its turnout. */
function readBlocks(rows) {
    const seats = [];
    for (const r of rows) {
        if (text(r[0]) === 'Constituency') seats.push({ number: Number(r[1]), name: text(r[3]), electors: r[r.findIndex(c => /^TOTAL ELECTORS/.test(text(c))) + 1], candidates: [] });
        else if (/^turn ?out$/i.test(text(r[0])) && seats.length) { const n = r.filter(Number.isFinite); seats.at(-1).total = n.at(-2); }
        else if (Number.isInteger(r[0]) && seats.length && r[1]) seats.at(-1).candidates.push({ name: text(r[1]), party: text(r[5]), votes: Number(r[9] ?? 0), sex: sexOf(r[2]), age: Number(r[3]) || undefined });
    }
    if (!seats.length) throw new Error('no results found in this file');
    return seats.map(finish);
}

/** A report's list of parties: the Commission's abbreviation → the party's name. */
export function readParties(rows) {
    const head = rows.findIndex(r => r.some(c => /abbreviation/i.test(text(c))));
    if (head < 0) throw new Error('no abbreviations in the list of parties');
    const [short, full] = [/abbreviation/i, /^party( name)?$/i].map(re => rows[head].findIndex(c => re.test(text(c))));
    return new Map(rows.slice(head + 1).filter(r => text(r[short]) && text(r[full])).map(r => [text(r[short]), text(r[full])]));
}

const isoDay = d => { const m = /^(\d\d)-(\d\d)-(\d{4})$/.exec(text(d)); return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined; };

export function readIndexCard(rows) {
    const cells = rows.map(r => r.map(text));
    const line = re => cells.find(r => r.some(c => re.test(c)));
    const lastNumber = re => rows[cells.findIndex(r => r.some(c => re.test(c)))]?.filter(Number.isFinite).at(-1);
    const [, kind, state] = /^(Assembly|Parliamentary) Constituency of (.+?), District/i.exec(line(/^(Assembly|Parliamentary) Constituency of/i)?.find(Boolean) ?? '') ?? [];
    const [, number, name] = /Constitu[ae]ncy\s+(\d+)\s*(?:\([^)]*\))?\s*(.+)$/i.exec(line(/^No\. and Name of/i)?.find(Boolean) ?? '') ?? [];
    if (!kind || !number) throw new Error('not an index card: no seat');
    const dayOf = re => line(re)?.map(isoDay).find(Boolean);
    const head = cells.findIndex(r => r.some(c => /^Name of (the )?Contesting/i.test(c)));
    const [nameAt, partyAt, sexAt, ageAt] = [/^Name of (the )?Contesting/i, /^Full name of the Party/i, /^Sex/i, /^Age/i].map(re => cells[head].findIndex(c => re.test(c)));
    const candidates = [];
    let total;
    for (const r of rows.slice(head + 2)) {
        const n = r.filter(Number.isFinite);
        if (r.some(c => /^total$/i.test(text(c)))) { total = n.at(-1); break; }
        if (text(r[nameAt])) candidates.push({ name: text(r[nameAt]), party: text(r[partyAt]), votes: n.at(-1), sex: sexOf(r[sexAt]), age: Number(r[ageAt]) || undefined });
    }
    if (!candidates.length || total !== candidates.reduce((s, c) => s + c.votes, 0)) throw new Error(`${state} ${number}: the card's votes do not add up to its total`);
    const electors = cells.findIndex(r => r.some(c => /^ELECTORS$/i.test(c)));
    return {
        house: /^P/i.test(kind) ? 'lok_sabha' : 'assembly', polled: dayOf(/^Date\(s\) Of Poll/i), declared: dayOf(/^Date Of Declaration/i),
        ...finish({
            state, number: Number(number), name, candidates: [...candidates, { name: 'NOTA', party: '', votes: lastNumber(/^Total votes polled for 'NOTA'/i) ?? 0 }],
            electors: rows.slice(electors).find(r => r.some(c => /^Total$/i.test(text(c))) && r.some(Number.isFinite))?.filter(Number.isFinite).at(-1),
            polled: lastNumber(/^Total votes polled \[/i),
        }),
    };
}
