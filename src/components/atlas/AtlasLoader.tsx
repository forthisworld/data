'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import type { AtlasCore } from '@/lib/atlas-files';
import type { AtlasRoute } from '@/lib/atlas-route';

const Splash = ({ children }: { children: React.ReactNode }) => (
    <div className="flex h-[100dvh] flex-col items-center justify-center gap-3 bg-ftw-bg text-sm text-ftw-muted">{children}</div>
);

// MapLibre needs the browser (WebGL), so the atlas renders on the client only.
const Atlas = dynamic(() => import('./Atlas'), { ssr: false, loading: () => <Splash>Loading the map…</Splash> });

/** Reads the atlas's data file (src/lib/atlas-files.ts) and shows the atlas. The page itself carries only the file's address. */
export default function AtlasLoader({ dataUrl, ...props }: { countryCode: string; countryName: string; dataUrl: string; initial?: AtlasRoute }) {
    const [data, setData] = useState<AtlasCore | null>(null);
    const [failed, setFailed] = useState(false);
    const load = useCallback(() => {
        setFailed(false);
        fetch(dataUrl).then(r => { if (!r.ok) throw new Error(`${dataUrl}: ${r.status}`); return r.json(); }).then(setData)
            .catch(e => { console.error(e); setFailed(true); });
    }, [dataUrl]);
    useEffect(load, [load]);
    if (failed) return <Splash>The atlas could not be loaded.<button onClick={load} className="rounded-full border border-ftw-line px-4 py-1.5 font-medium text-ftw-text hover:bg-ftw-raised">Try again</button></Splash>;
    return data ? <Atlas {...props} data={data} /> : <Splash>Loading the map…</Splash>;
}
