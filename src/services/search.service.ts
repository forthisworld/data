/**
 * Search Service
 *
 * Searches the published record: states, districts, cities, Lok Sabha and assembly seats with
 * their members, people, infrastructure and toll roads. The record is bundled with the site, so
 * this is an in-memory scan; swap in an index (Pagefind, Postgres FTS) when it grows.
 */

import { getCountryData, findEntity } from '@/lib/data/store';
import { places } from '@/lib/data/places.generated';
import { PLACE_ALIASES, seatSpellings } from '@/lib/place-aliases';
import { atlasPath } from '@/lib/atlas-route';
import { SearchResult } from '@/types';

/**
 * Text as words to compare: lower case, no accents or punctuation, and initials joined, so
 * "P. C. Mohan", "P C Mohan" and "PC Mohan" are the same.
 */
export function searchWords(text: string): string[] {
    return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
        .replace(/\b(?:\p{L} )+\p{L}\b/gu, m => m.replace(/ /g, ''))
        .split(' ').filter(Boolean);
}

/** A word of the query is found at the start of a word, or anywhere in one if it is long enough to mean something. */
const found = (word: string, words: string[]) => words.some(w => w.startsWith(word) || (word.length >= 4 && w.includes(word)));

interface Entry {
    result: Omit<SearchResult, 'score'>;
    /** Slugs of the regions it belongs to. */
    regions: string[];
    /** What the record is called, each name as words. */
    names: string[][];
    /**
     * The names and the context (role, state, party) together. Context can narrow a search but
     * never matches alone, so "Karnataka" finds the state and not all of its 252 seats.
     */
    all: string[];
}

const indexes = new Map<string, Entry[]>();

/** Every record as words, built once per country: the record does not change while the site runs. */
function indexOf(countryCode: string): Entry[] {
    const ready = indexes.get(countryCode);
    if (ready) return ready;
    const d = getCountryData(countryCode);
    if (!d) return [];

    const entries: Entry[] = [];
    const add = (result: Entry['result'], regions: string[], names: (string | undefined)[], context: (string | undefined)[] = []) => {
        const own = names.filter((n): n is string => !!n).map(searchWords);
        entries.push({ result, regions, names: own, all: [...own.flat(), ...context.flatMap(c => searchWords(c ?? ''))] });
    };
    const known = places[countryCode];
    const stateName = (slug: string) => known?.states[slug] ?? findEntity(d.regions, slug)?.name ?? slug;
    const regionsOf = (e: { regionId?: string; regionIds?: string[] }) =>
        [...(e.regionId ? [e.regionId] : []), ...(e.regionIds ?? [])].map(id => findEntity(d.regions, id)?.slug ?? id);

    for (const r of d.regions) {
        add({
            id: r.id, type: 'region', name: r.name, slug: r.slug,
            description: r.level === 'union_territory' ? 'Union territory' : r.level === 'state' ? 'State' : r.level,
            path: `/${countryCode}/${r.slug}`,
        }, [], [r.name, ...(r.formerNames ?? []), r.capital, r.code]);
    }

    for (const [code, [name, state]] of Object.entries(known?.districts ?? {})) {
        const aka = PLACE_ALIASES[`${state}/${name}`] ?? [];
        add({
            id: code, type: 'district', name, slug: code,
            description: `District (2011 name), ${stateName(state)}${aka.length ? `; also ${aka.join(', ')}` : ''}`,
            path: atlasPath(countryCode, { kind: 'district', state, code }),
        }, [state], [name, ...aka], ['district', stateName(state)]);
    }

    for (const c of d.localBodies) {
        // A city has no page of its own: its government is shown on its assembly seats and district.
        const [state, number] = (c.seats.ids[0] ?? '').split(':');
        add({
            id: c.id, type: 'city', name: c.name, slug: c.slug, description: `City government: ${c.body}`,
            path: number ? atlasPath(countryCode, { kind: 'assembly', state, number }) : `/${countryCode}/${c.state}`,
        }, [c.state], [c.name, c.body, ...seatSpellings(c.state, c.name)], ['city', 'corporation', stateName(c.state)]);
    }

    for (const house of d.legislatures) {
        const role = house.state ? 'MLA' : 'MP';
        for (const x of house.seats) {
            const key = x.id.slice(x.id.indexOf(':') + 1);
            const place = `${x.name}, ${stateName(x.state)}`;
            add({
                id: x.id, type: 'seat', name: x.member?.name ?? `${x.name} (vacant)`, slug: key,
                description: x.member ? `${role} for ${place} · ${x.member.partyShort ?? x.member.party}` : `${house.house} seat, vacant: ${place}`,
                path: atlasPath(countryCode, house.state ? { kind: 'assembly', state: x.state, number: key } : { kind: 'seat', state: x.state, seat: key }),
            }, [x.state], [x.member?.name, x.name, ...seatSpellings(x.state, x.name)],
            [role, house.state ? 'assembly' : 'lok sabha', 'seat', 'constituency', stateName(x.state), x.member?.party, x.member?.partyShort]);
        }
    }

    for (const p of d.persons) {
        add({
            id: p.id, type: 'person', name: p.name, slug: p.slug,
            description: [p.role.toUpperCase(), p.party, p.constituency].filter(Boolean).join(' · '),
            path: `/${countryCode}/person/${p.slug}`,
        }, regionsOf(p), [p.name, p.description, p.party, p.constituency], [p.role]);
    }

    for (const i of d.infrastructure) {
        add({
            id: i.id, type: 'infrastructure', name: i.name, slug: i.slug, description: i.category,
            path: `/${countryCode}/infrastructure/${i.slug}`,
        }, regionsOf(i), [i.name, i.description, i.operator]);
    }

    for (const t of d.tollRoads) {
        add({
            id: t.id, type: 'toll_road', name: t.name, slug: t.slug,
            description: t.tolling?.status === 'toll_free' ? 'Toll road (now toll-free)' : 'Toll road',
            path: `/${countryCode}/infrastructure/toll-roads/${t.slug}`,
        }, regionsOf(t), [t.name, t.officialName, t.operatorCompany, t.concession?.operator], ['toll road']);
    }

    indexes.set(countryCode, entries);
    return entries;
}

/**
 * Search across all record types. Every word of the query must match, in any order.
 * @param regionSlug - optional: only results linked to this region
 */
export async function searchAll(countryCode: string, query: string, regionSlug?: string): Promise<SearchResult[]> {
    const q = searchWords(query ?? '');
    if (q.join('').length < 2) return [];
    return indexOf(countryCode)
        .filter(e => !regionSlug || e.regions.includes(regionSlug))
        .filter(e => q.every(w => found(w, e.all)) && q.some(w => e.names.some(n => found(w, n))))
        .map(e => ({ ...e.result, score: Math.max(...e.names.map(n => score(n, q))) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 20);
}

/** Higher is better: the same words > starts with them > has them all > has some of them. */
function score(name: string[], q: string[]): number {
    const n = name.join(' '), s = q.join(' ');
    if (n === s) return 1.0;
    if (n.startsWith(s)) return 0.9;
    if (` ${n}`.includes(` ${s}`)) return 0.7;
    if (q.every(w => found(w, name))) return 0.6;
    return 0.3;
}

export async function getSearchSuggestions(countryCode: string, query: string, limit = 5): Promise<string[]> {
    return (await searchAll(countryCode, query)).slice(0, limit).map(r => r.name);
}
