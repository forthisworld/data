import { env } from 'cloudflare:workers';
import { NextRequest, NextResponse } from 'next/server';
import { submitContribution, ContributionSchema, bundledFile } from '@/lib/contrib/contribute';
import { addressOf, contributionLimited } from '@/lib/contrib/limit';

/**
 * POST a contribution; if it passes the sourcing checks it becomes a pull
 * request against the `data` branch (see src/lib/contrib/contribute.ts).
 * Used by the hosted MCP endpoint and the local MCP server.
 */

/** Far more than any one sourced change needs. */
const MAX_BODY = 64 * 1024;

/** The body as text, or null once it passes the limit: the rest is not read into memory. */
async function readBody(req: Request): Promise<string | null> {
    if (!req.body) return '';
    const parts: Uint8Array[] = [];
    let size = 0;
    const reader = req.body.getReader();
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return Buffer.concat(parts).toString('utf-8');
        size += value.byteLength;
        if (size > MAX_BODY) {
            await reader.cancel();
            return null;
        }
        parts.push(value);
    }
}

function parse(body: string): unknown {
    try {
        return JSON.parse(body);
    } catch {
        return null;
    }
}

export async function POST(req: NextRequest) {
    if (await contributionLimited(addressOf(req), env.CONTRIB_LIMITER)) return NextResponse.json({ error: 'Too many submissions; try again later' }, { status: 429 });

    const body = await readBody(req);
    if (body === null) return NextResponse.json({ status: 'rejected', errors: [`A contribution can be at most ${MAX_BODY / 1024} KB. Send a large one as several, or open a pull request`] }, { status: 413 });
    const parsed = ContributionSchema.safeParse(parse(body));
    if (!parsed.success) {
        return NextResponse.json({ status: 'rejected', errors: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
    }
    const c = parsed.data;
    try {
        const result = await submitContribution(c, bundledFile(c.country, c.entityType, c.entitySlug));
        return NextResponse.json(result, { status: { rejected: 422, busy: 503, pr_opened: 200, validated_only: 200 }[result.status] });
    } catch (e) {
        console.error('Contribution failed:', e);
        return NextResponse.json({ status: 'error', error: 'Could not open the pull request; try again later' }, { status: 502 });
    }
}
