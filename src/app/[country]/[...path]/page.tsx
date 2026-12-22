import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getCountryConfig, getAtlasData } from '@/services/country.service';
import AtlasLoader from '@/components/atlas/AtlasLoader';
import { atlasPath, parseAtlasPath } from '@/lib/atlas-route';
import { describeRoute, pageMetadata } from '@/lib/atlas-about';

/**
 * Every record has its own URL, and every URL opens the atlas with that record in the panel.
 * The atlas draws on the client, so the server also renders the record's title and summary
 * (for search engines, link previews and readers without JavaScript).
 */

interface Props {
    params: Promise<{ country: string; path: string[] }>;
}

async function load(country: string, path: string[]) {
    const route = parseAtlasPath(path);
    if (!route) return null;
    let config;
    try {
        config = await getCountryConfig(country);
    } catch {
        return null;
    }
    const data = await getAtlasData(country);
    const about = describeRoute(country, route, data);
    return about ? { route, config, data, about } : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { country, path } = await params;
    const r = await load(country, path);
    if (!r) return {};
    return pageMetadata(r.about, atlasPath(country, r.route));
}

export default async function AtlasRoutePage({ params }: Props) {
    const { country, path } = await params;
    const r = await load(country, path);
    if (!r) notFound();
    return (
        <>
            <article className="sr-only">
                <h1>{r.about.title}</h1>
                {r.about.summary && <p>{r.about.summary}</p>}
            </article>
            <AtlasLoader countryCode={country} countryName={r.config.name} data={r.data} initial={r.route} />
        </>
    );
}
