/**
 * Member lists on an assembly's own website, for assemblies whose NeVA list (lib/neva.mjs) is out of date. Each reader
 * gives the number of the assembly the page is for and one card a seat: { number or seat, name, party, vacant }.
 *
 * The pages also print home addresses, telephone numbers and e-mail addresses. Only the seat, name and party are read.
 */
import { textOf } from './html-tables.mjs';

const cellsOf = row => [...row.matchAll(/<td\b[^>]*>([\s\S]*?)(?=<td\b|<\/td>|$)/gi)].map(c => textOf(c[1]));
const rowsOf = html => [...html.matchAll(/<tr\b[\s\S]*?(?=<tr\b|<\/table>|$)/gi)].map(m => cellsOf(m[0]));

/** Kerala: "Shri K. V. Sumesh | Azhikode (10) | …". The page has no parties; scripts/elected/kerala.json does. */
export function readKerala(html) {
    const term = Number(/MEMBERS\s*-\s*(\d+)\s*(?:th)?\s+KERALAM? LEGISLATIVE/i.exec(textOf(html))?.[1]);
    const cards = rowsOf(html).flatMap(([name, seat]) => {
        const at = /\(\s*(\d+)\s*\)\s*$/.exec(seat ?? '');
        return at ? [{ number: Number(at[1]), seat, name, vacant: !name || /vacant/i.test(name) }] : [];
    });
    return { term, cards };
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];

/** Goa: a block a member, first those who sit, then under "Expired" those who died. It has no seat numbers. */
export function readGoa(html) {
    const term = ORDINALS.indexOf(/MEMBERs? OF\s+(\w+)\s+Legislative Assembly/i.exec(textOf(html))?.[1]?.toLowerCase()) + 1;
    const cards = [];
    for (const part of html.split(/<p class="mla-head"/).slice(1)) {
        const head = textOf(/>([^<]*)</.exec(part)?.[1] ?? '');
        if (!/^(MLA|Expired)/i.test(head)) throw new Error(`the page has a part we do not know: "${head}"`);
        for (const [, name, seat, party] of part.matchAll(/<h4>([^<]*)<\/h4>[\s\S]*?<p>([^<]*)<\/p>\s*<span>([^<]*)<\/span>/g)) {
            const card = { seat: textOf(seat), name: textOf(name), party: textOf(party), vacant: false };
            if (/^Expired/i.test(head)) cards.push({ ...card, vacant: true, left: { name: card.name, reason: 'died' } });
            else cards.push(card);
        }
    }
    // A seat won by someone else since is on the list twice: once with its member, once under "Expired".
    return { term, cards: cards.filter(c => !c.vacant || !cards.some(o => !o.vacant && o.seat === c.seat)) };
}

const PARTY_HI = { 'भारतीय जनता पार्टी': 'BJP', 'इंडियन नेशनल कांग्रेस': 'INC', 'गोंडवाना गणतंत्र पार्टी': 'GGP' };
const TERM_HI = { 'षष्ठम्': 6, 'सप्तम्': 7 };

/** Chhattisgarh, in Hindi: "01- भरतपुर-सोनहट (अ.ज.जा.) | श्रीमती रेणुका सिंह सरूता | भारतीय जनता पार्टी | …". A vacant seat says so ("रिक्त") where the name would be. */
export function readChhattisgarh(html) {
    const term = TERM_HI[/(\S+)\s+विधानसभा के माननीय सदस्य/.exec(textOf(html))?.[1]];
    const cards = rowsOf(html).flatMap(([, seat, name, party]) => {
        const number = Number(/^\s*(\d+)\s*-/.exec(seat ?? '')?.[1]);
        return number ? [{ number, seat, name, party: PARTY_HI[party] ?? party, vacant: /रिक्त/.test(name) }] : [];
    });
    return { term, cards };
}
