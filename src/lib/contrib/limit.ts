/**
 * Light abuse protection for contributions: at most 10 per address per hour, counted together
 * for the REST and MCP endpoints. The count lives in one Worker instance's memory, so it slows a
 * flood down but does not stop one. Put Turnstile or a Cloudflare rate-limiting rule in front of
 * both paths before setting GITHUB_CONTRIB_TOKEN.
 */
const HOUR = 3600_000;
const MAX_PER_HOUR = 10;
const recent = new Map<string, number[]>();

export function contributionLimited(address: string, now = Date.now()): boolean {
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
