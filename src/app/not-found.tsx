import Link from 'next/link';
import CompassMark from '@/components/CompassMark';

export const metadata = { title: 'Page not found' };

/** The header is hidden on addresses shaped like an atlas view, so this page carries its own way back. */
export default function NotFound() {
    return (
        <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-ftw-bg px-6 text-center text-ftw-text">
            <CompassMark className="h-12 w-12 text-ftw-text" />
            <h1 className="mt-5 text-2xl font-semibold tracking-tight">There is no page at this address</h1>
            <p className="mt-2 max-w-sm text-sm text-ftw-muted">The link may be old or mistyped. You can find any state, district, MP, MLA or road from the map.</p>
            <Link href="/in" className="mt-6 rounded-full bg-ftw-text px-5 py-2.5 text-sm font-semibold text-ftw-surface hover:opacity-90">Open the map</Link>
        </div>
    );
}
