/**
 * Abuse protection for contributions, counted together for the REST and MCP endpoints:
 *
 *  1. Per address, by Cloudflare's rate limiter (CONTRIB_LIMITER in cloudflare.config.ts). Its count is
 *     shared by the Worker's instances in one Cloudflare location, but its longest window is a minute.
 *  2. Per address, at most 10 an hour. This count lives in one instance's memory, so it only slows a
 *     patient sender down.
 *  3. For everyone together, a cap on open contribution pull requests (submitContribution in
 *     contribute.ts). GitHub holds that count, so it holds whatever the first two let through.
 */
export interface Limiter { limit(options: { key: string }): Promise<{ success: boolean }> }

const HOUR = 3600_000;
const MAX_PER_HOUR = 10;
const recent = new Map<string, number[]>();

/** Counts one contribution from this address, and says whether it is one too many. */
export async function contributionLimited(address: string, limiter?: Limiter, now = Date.now()): Promise<boolean> {
    if (limiter && !(await limiter.limit({ key: address })).success) return true;
    // Forget addresses with nothing in the last hour, so the map does not grow for ever.
    for (const [k, times] of recent) if (now - times[times.length - 1] >= HOUR) recent.delete(k);
    const hits = (recent.get(address) ?? []).filter(t => now - t < HOUR);
    if (hits.length >= MAX_PER_HOUR) return true;
    recent.set(address, [...hits, now]);
    return false;
}

export function addressOf(req: Request): string {
    return req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local';
}
