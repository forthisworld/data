import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getCountryConfig } from '@/services/country.service';
import AtlasLoader from '@/components/atlas/AtlasLoader';
import { recordUrls } from '@/lib/data/record.generated';

interface CountryPageProps {
    params: Promise<{ country: string }>;
}

export async function generateMetadata({ params }: CountryPageProps): Promise<Metadata> {
    // The title and description come from the root layout; only the address is this page's own.
    return { alternates: { canonical: `/${(await params).country}` } };
}

/** The country's home, and the app: the atlas. */
export default async function CountryPage({ params }: CountryPageProps) {
    const { country } = await params;
    let config;
    try {
        config = await getCountryConfig(country);
    } catch {
        notFound();
    }
    const dataUrl = recordUrls[country].atlas;
    return (
        <>
            <link rel="preload" as="fetch" crossOrigin="anonymous" href={dataUrl} />
            <AtlasLoader countryCode={country} countryName={config.name} dataUrl={dataUrl} />
        </>
    );
}

export async function generateStaticParams() {
    return [{ country: 'in' }];
}
