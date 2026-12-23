/**
 * What the server says about each view of the atlas: a title and a short summary. The map draws
 * in the browser, so this is all that search engines, link previews and readers without
 * JavaScript get. Every figure comes from the record, through the same functions as the panel.
 */

import type { Metadata } from 'next';
import type { AtlasData, HouseData } from '@/services/country.service';
import type { AtlasRoute } from '@/lib/atlas-route';
import { places } from '@/lib/data/places.generated';
import { activityStanding, financeStanding, fundStanding, pct } from '@/lib/standing';

export interface About { title: string; summary: string }

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const sitting = (house: HouseData, seat: string, member?: { name: string; party: string }) =>
    member ? `${seat} is represented in the ${house.house} by ${member.name} (${member.party}).` : `${seat} has no sitting member in the ${house.house}.`;

/** The title and summary of a route; null when there is no such record. */
export function describeRoute(country: string, route: AtlasRoute, data: AtlasData): About | null {
    const known = places[country];
    const stateName = (slug: string) => known?.states[slug] ?? slug;
    switch (route.kind) {
        case 'home':
        case 'spot': // only ever in the URL fragment, which the server does not see
            return { title: 'Atlas', summary: '' };
        case 'roads':
            return { title: 'Toll roads', summary: data.roads.map(r => r.name).join('; ') };
        case 'road': {
            const r = data.roads.find(x => x.slug === route.slug);
            return r ? { title: r.name, summary: r.analysis?.summary ?? r.officialName ?? '' } : null;
        }
        case 'person': {
            const p = data.people.find(x => x.slug === route.slug);
            return p ? { title: p.name, summary: p.description ?? '' } : null;
        }
        case 'state': {
            const name = known?.states[route.slug];
            if (!name) return null;
            const mps = data.lokSabha?.seats.filter(s => s.state === route.slug).length ?? 0;
            const mlas = data.assemblies[route.slug]?.seats.length ?? 0;
            const money = financeStanding(data.finances, route.slug);
            const built = money && 'capitalShare' in money ? money.capitalShare : undefined;
            const has = [mps && count(mps, 'Lok Sabha seat'), mlas && count(mlas, 'assembly seat')].filter(Boolean).join(' and ');
            return {
                title: name,
                summary: [
                    has ? `Who represents ${name}: ${has}.` : `What is on record for ${name}, and what is still unknown.`,
                    built && `In ${money!.year}, ${built.pct}% of what the state spent went into building assets (middle state: ${built.median}%), from its audited accounts.`,
                ].filter(Boolean).join(' '),
            };
        }
        case 'seat': {
            const seat = data.lokSabha?.seats.find(x => x.id === `${route.state}:${route.seat}`);
            if (!data.lokSabha || !seat) return null;
            const fund = fundStanding(data.mplads, seat);
            const act = activityStanding(data.activity, seat);
            const m = act?.member;
            return {
                title: `${seat.name} (Lok Sabha), ${stateName(seat.state)}`,
                summary: [
                    sitting(data.lokSabha, seat.name, seat.member),
                    fund && `${pct(fund.seat.recommended.amount, fund.seat.allocated)}% of the seat's local fund (MPLADS) has been proposed as works; all seats together: ${fund.nationalProposedShare}%.`,
                    seat.member && m?.sitting && `Signed in on ${m.signed} of ${m.sitting} sitting days${m.notRequired ? ' on which the register applied to this member' : ''}.`,
                ].filter(Boolean).join(' '),
            };
        }
        case 'assembly': {
            const house = data.assemblies[route.state];
            const seat = house?.seats.find(x => x.id === `${route.state}:${route.number}`);
            if (!house || !seat) return null;
            const won = seat.member && data.elections[route.state]?.bySeat[seat.id]?.last;
            return {
                title: `${seat.name} (assembly), ${stateName(route.state)}`,
                summary: [
                    sitting(house, seat.name, seat.member),
                    won && won.marginPct != null && `Won in ${won.year} by ${won.marginPct}% of the votes counted.`,
                ].filter(Boolean).join(' '),
            };
        }
        case 'district': {
            const d = known?.districts[route.code];
            if (!d || d[1] !== route.state) return null;
            return { title: `${d[0]}, ${stateName(d[1])}`, summary: `Who represents ${d[0]} district (${stateName(d[1])}), what is on record there, and what is still unknown.` };
        }
    }
}

/** The page's head: title, description, its one address, and the card shown when the link is shared. */
export function pageMetadata(about: About, path: string): Metadata {
    const description = about.summary.length > 300 ? `${about.summary.slice(0, 300).replace(/\s+\S*$/, '')}…` : about.summary || undefined;
    return {
        title: about.title,
        description,
        alternates: { canonical: path },
        openGraph: {
            type: 'website', siteName: 'data.ftw', title: about.title, description, url: path,
            images: [{ url: '/icons/icon-512.png', width: 512, height: 512, alt: 'data.ftw' }],
        },
        twitter: { card: 'summary' },
    };
}
