/** Reads the Tamil Nadu Assembly's member list, which is typed by hand and not quite regular. Pure, no I/O. */

export const textOf = html => html
    .replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();

/** Every table row as a list of cell texts. */
export const rowsOf = html => [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map(m => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => textOf(c[1])));

// The two lists spell a few seats differently.
const SPELLINGS = { sangagiri: 'sankari', colachel: 'colachal', gandarvakotai: 'gandharvakotai' };
/** A seat's name without its reservation, case, punctuation and doubled letters: "Salem (West)" and "SALEM WEST" are one. */
export const seatKey = s => {
    const k = s.replace(/\(\s*S\.?\s*[CT]\.?\s*\)/gi, '').toLowerCase().replace(/[^a-z]/g, '').replace(/(.)\1+/g, '$1');
    return SPELLINGS[k] ?? k;
};

const HONORIFIC = /\(?\b(?:Hon|Thiru|Tmt|Selvi|Dr)\b\.?\)?\.?/gi;

/**
 * "Agri Krishnamurthy Thiru. S.S." -> "S.S. Agri Krishnamurthy": the list puts the initials after the title, the
 * Assembly's own pages put them first. "Dr." is kept, the other titles are not part of a name.
 */
export function readName(raw) {
    const s = raw.replace(/\(\s*(?:@|A)\s*\)/gi, 'alias').replace(/\s+/g, ' ').trim();
    const doctor = /\bDr\b/i.test(s.replace(/\bDr\.? ?Radhakrishnan Nagar/i, ''));
    const parts = s.split(HONORIFIC).map(p => p.replace(/^[\s.,]+|[\s,]+$/g, ''));
    const name = (parts.shift() ?? '').replace(/([a-z]{2})\.$/, '$1');
    const rest = parts.filter(Boolean).join(' ');
    // Initials: closed up, each with its full stop ("R. S" -> "R.S."). A longer part ("Govi.", "NSN.") stays as it is.
    const initials = /^(?:[A-Z]{1,3}\.?\s?|Ve\.)+$/.test(rest) ? rest.replace(/\s/g, '').replace(/\.?$/, '.') : rest;
    return [doctor ? 'Dr.' : '', initials, name].filter(Boolean).join(' ')
        .replace(/([A-Z])\.([A-Z][a-z]{2,})/g, '$1. $2').replace(/\s+/g, ' ');
}

const OFFICES = ['Chief Minister', 'Minister', 'Speaker', 'Deputy Speaker', 'Chief Government Whip'];

/**
 * One cell of the list: "Sivakumar Thiru. K. (TVK) (Salem (North))", or a vacant seat, "Ambasamudram & VACANT".
 * @returns {{ seat: string, vacant: true } | { seat: string, vacant: false, name: string, party?: string, office?: string } | null}
 */
export function readMemberCell(cell) {
    const clean = cell.replace(/\s+/g, ' ').trim();
    if (/vacant/i.test(clean)) {
        const seat = clean.replace(/\(?\bvacant\b\)?/i, '').replace(/[@$&^%#*]/g, '').trim();
        return { seat: seat.replace(/^\((.*)\)$/, '$1').trim(), vacant: true };
    }
    // The brackets at the end, outermost only: party, sometimes an office, then the seat.
    const groups = [];
    let depth = 0, start = 0;
    for (let i = 0; i < clean.length; i++) {
        if (clean[i] === '(' && depth++ === 0) start = i;
        else if (clean[i] === ')' && depth > 0 && --depth === 0) groups.push({ start, text: clean.slice(start + 1, i).trim() });
    }
    const last = groups.pop();
    if (!last) return null;
    const isOffice = t => OFFICES.find(o => o.toLowerCase() === t.toLowerCase());
    const isParty = t => /^[A-Z]{3,}(?: ?\(M\))?$/.test(t);
    const office = groups.map(g => isOffice(g.text)).find(Boolean);
    const party = groups.find(g => isParty(g.text));
    const first = groups.find(g => isParty(g.text) || isOffice(g.text));
    if (!first) return null;
    return {
        seat: last.text.replace(/\(\s*S\.?\s*[CT]\.?\s*\)/gi, '').trim(), vacant: false,
        name: readName(clean.slice(0, first.start)),
        ...(party ? { party: party.text.replace(/\s/g, '') } : {}),
        ...(office ? { office } : {}),
    };
}
