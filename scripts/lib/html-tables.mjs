/** Reads HTML tables whose cells span rows and columns, so every row has all of its cells. Pure, no I/O. */

const NAMED = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘' };
export const decode = s => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : NAMED[e.toLowerCase()] ?? all);

/** The words of a piece of HTML. Footnote marks and hidden parts are left out. */
export const textOf = html => decode(html
    .replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|sup)\b[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, ' '))
    .replace(/[\s\u00a0\u200b]+/g, ' ').trim();

/** @returns {string[][][]} each table (not nested ones) as rows of cell texts, a spanning cell repeated where it reaches */
export function tablesOf(html) {
    return [...html.matchAll(/<table\b[\s\S]*?<\/table>/gi)].map(([table]) => {
        const rows = [];
        const hanging = []; // per column: a cell from above that still reaches down
        for (const [, body] of table.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<\/tr>|<tr\b|<\/table>)/gi)) {
            const row = [];
            const fromAbove = () => { while (hanging[row.length]?.left > 0) { const h = hanging[row.length]; h.left--; row.push(h.text); } };
            for (const [, attrs, inner] of body.matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)(?=<\/t[dh]>|<t[dh]\b|$)/gi)) {
                fromAbove();
                const span = name => Math.max(1, Number(new RegExp(`${name}\\s*=\\s*"?(\\d+)`, 'i').exec(attrs)?.[1] ?? 1));
                const text = textOf(inner);
                for (let i = span('colspan'), down = span('rowspan') - 1; i > 0; i--) { hanging[row.length] = { text, left: down }; row.push(text); }
            }
            fromAbove();
            if (row.length) rows.push(row);
        }
        return rows;
    });
}
