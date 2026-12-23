/**
 * Member lists on NeVA (National e-Vidhan Application, neva.gov.in), the Union government's platform on which most
 * state assemblies keep their members, papers and proceedings. Every house has its own address there and the
 * same pages, so one reader does for all of them.
 *
 * A member's card also carries their home address, telephone numbers, e-mail and date of birth. Only the
 * name, party and seat are read; nothing else leaves readCards.
 */
import { placesAlike } from './alike.mjs';
import { textOf } from './html-tables.mjs';

const TIMEOUT = 90_000;

/** The list as the site sends it, and the number of the assembly it is for. */
export async function fetchMembers(house, userAgent) {
    const site = `https://${house}.neva.gov.in`;
    const jar = new Map(); // without its session cookies the site answers with the national home page
    const get = async (path, headers = {}) => {
        let url = site + path;
        for (let hop = 0; hop < 6; hop++) {
            const res = await fetch(url, {
                redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT),
                headers: { 'user-agent': userAgent, referer: `${site}/`, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
            });
            for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'); jar.set(pair.slice(0, pair.indexOf('=')).trim(), pair.slice(pair.indexOf('=') + 1)); }
            const to = res.headers.get('location');
            if (res.status < 300 || res.status >= 400 || !to) {
                if (!res.ok) throw new Error(`${url}: ${res.status}`);
                return res.text();
            }
            const next = new URL(to, url);
            if (next.hostname !== new URL(site).hostname) throw new Error(`${url}: sent on to ${next.hostname}`);
            url = next.href;
        }
        throw new Error(`${site}${path}: too many redirects`);
    };
    await get('/');
    await get('/Home/ChangeInEngCulture?langCulCode=en-IN').catch(() => {}); // English, where the house offers it
    const menu = await get('/ContactDirectory/MenuContactDirec');
    const term = Number([...menu.matchAll(/AssembyId = '(\d+)'/g)].map(m => m[1]).find(n => n !== '0'));
    if (!term) throw new Error(`${site}: no current assembly on the member page`);
    return { term, url: `${site}/ContactDirectory/MenuContactDirec`, html: await get(`/ContactDirectory/FetchMembersList?MLT=0&MSLT=0&Assemblyid=${term}`, { 'x-requested-with': 'XMLHttpRequest' }) };
}

/** @returns {{ seat: string, name: string, party: string, vacant: boolean }[]} `seat` as the card has it: "76 - Daltonganj -Palamu (Jharkhand)" */
export function readCards(html) {
    return html.split(/<a class="card"/).slice(1).map(card => {
        const one = re => textOf(re.exec(card)?.[1] ?? '');
        const name = one(/<h3>([\s\S]*?)<\/h3>/);
        return {
            seat: one(/Constituency Name\s*:?\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/), name,
            party: one(/<h6>([\s\S]*?)<\/h6>/), vacant: /^\W*vacant\W*$/i.test(name),
        };
    });
}

/** The card's seat, for comparing with the spelling we have on file: case, spaces and dashes do not matter. */
export const listedKey = s => s.toLowerCase().replace(/[^a-z0-9()]+/g, ' ').trim();

const TITLE = /^(?:(?:hon'?ble|shri|shrimati|sh|smt|sri|mr|mrs|ms|miss|kumari|kum|km|ku|mtr|adv|er|thiru|tmt|selvi|pu|pi|sardar|sushri|dr)\b\.?\s*)+/i;

/**
 * "SHRI ADITYA GOLAY" → "Aditya Golay", "Shri. ABHISHEK RANJAN (07)" → "Abhishek Ranjan". Titles are not part of a
 * name, except "Dr.". Initials go first ("Jogeswara Rao. V" → "V. Jogeswara Rao"); "Md." stays, and so does a second
 * name, in brackets.
 */
export function memberName(raw, seat = '') {
    let s = raw.replace(/\s*@\s*/g, ' alias ').replace(/\[([^\]]*)\]/g, '($1)').replace(/\s+(['"]+)([^'"]+)\1/g, ' ($2)').replace(/\s+/g, ' ').trim();
    const lead = TITLE.exec(s)?.[0] ?? '';
    s = s.slice(lead.length).replace(/\s*\(\s*\d+\s*\)\s*$/, '');
    // A house that has two members of one name adds the seat: "Manoj Kumar (Sujangarh)".
    s = s.replace(/\s*\(([^()]+)\)\s*$/, (all, inner) => (seat && placesAlike(inner, seat) > 0.8 ? '' : ` (${inner.trim()})`));
    s = s.replace(/\p{L}[\p{L}'’]*/gu, (w, at) => {
        const dotted = s[at + w.length] === '.';
        if (w.length === 1) return w.toUpperCase();
        if (w === w.toUpperCase()) return /^[AEIOU]?[^AEIOU]{2,3}$/.test(w) && w.length === 3 ? w : w.length > 2 || /^(?:MD|SK|CH)$/.test(w) || (!dotted && /[AEIOU]/.test(w)) ? w[0] + w.slice(1).toLowerCase() : w;
        return (w === w.toLowerCase() && !/^(?:alias|urf|of|and|bin|ul)$/.test(w) ? w[0].toUpperCase() + w.slice(1) : w).replace(/([a-z])([A-Z][a-z]{2,})/g, '$1 $2');
    });
    s = s.replace(/\.(?=\p{L}{2,})/gu, '. ').replace(/\b(?:urf|alias)\b/gi, 'alias').replace(/\s+([.,])/g, '$1').replace(/\s+/g, ' ').replace(/[\s,]+$/, '').trim();
    s = s.replace(/^(.*?\p{L}{3,})\.?\s+((?:\p{Lu}\.?\s?){1,3})$/u, (all, name, initials) => (/\balias$/.test(name) ? all : `${[...initials.matchAll(/\p{Lu}/gu)].join('.')}. ${name}`));
    return /\bdr\b/i.test(lead) ? `Dr. ${s}` : s;
}
