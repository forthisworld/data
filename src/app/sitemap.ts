import type { MetadataRoute } from 'next';
import { atlasPath, type AtlasRoute } from '@/lib/atlas-route';
import { getCountryData, listCountries } from '@/lib/data/store';
import { places } from '@/lib/data/places.generated';
import { SITE_URL } from '@/lib/site';

/** Every page with something on it: each state, district, seat, person and road has its own. */
export default function sitemap(): MetadataRoute.Sitemap {
    const pages: MetadataRoute.Sitemap = ['/connect', '/contribute', '/contact', '/licences', '/privacy'].map(p => ({ url: SITE_URL + p }));
    for (const country of listCountries()) {
        const d = getCountryData(country);
        if (!d) continue;
        const add = (route: AtlasRoute, lastModified?: string) => pages.push({ url: SITE_URL + atlasPath(country, route), lastModified });
        add({ kind: 'home' });
        if (d.infoRequests?.config.enabled) pages.push({ url: `${SITE_URL}/${country}/info-requests` });
        add({ kind: 'roads' });
        d.tollRoads.forEach(r => add({ kind: 'road', slug: r.slug }, r.lastVerified));
        d.persons.forEach(p => add({ kind: 'person', slug: p.slug }, p.lastVerified));
        Object.keys(places[country]?.states ?? {}).forEach(slug => add({ kind: 'state', slug }));
        Object.entries(places[country]?.districts ?? {}).forEach(([code, [, state]]) => add({ kind: 'district', state, code }));
        for (const house of d.legislatures) {
            for (const s of house.seats) {
                const key = s.id.slice(s.id.indexOf(':') + 1);
                add(house.state ? { kind: 'assembly', state: s.state, number: key } : { kind: 'seat', state: s.state, seat: key }, house.asOf);
            }
        }
    }
    return pages;
}
