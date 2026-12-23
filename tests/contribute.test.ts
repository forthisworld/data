import test from 'node:test';
import assert from 'node:assert/strict';
import { ContributionSchema, applyContribution, bundledFile, submitContribution, type Contribution } from '../src/lib/contrib/contribute';
import { contributionLimited } from '../src/lib/contrib/limit';
import { getCountryData } from '../src/lib/data/store';

delete process.env.GITHUB_CONTRIB_TOKEN; // never reach GitHub from a test

const road = getCountryData('in')!.tollRoads[0];
const source = { id: 'test-new-source', title: 'A gazette notice', publisher: 'A department', type: 'gazette' as const, url: 'https://example.gov.in/notice.pdf', retrievedAt: '2026-12-01' };
const change = (over: Partial<Contribution> = {}): Contribution => ({
    country: 'in', entityType: 'toll_road', entitySlug: road.slug, submitter: 'tester', sources: [source],
    patch: { projectCost: { value: 1, currency: 'INR', sourceId: source.id, basis: 'official_record' } }, ...over,
});
const submit = (c: Contribution) => submitContribution(c, bundledFile(c.country, c.entityType, c.entitySlug));

test('a sourced change passes; without a token it says where to edit by hand', async () => {
    const r = await submit(change());
    assert.equal(r.status, 'validated_only');
    assert.match((r as { message: string }).message, new RegExp(`/edit/data/data/in/toll-roads/${road.slug}\\.json`));
});

test('a number without a source, or citing one that is not there, is rejected', async () => {
    for (const projectCost of [{ value: 5, currency: 'INR' }, { value: 5, currency: 'INR', sourceId: 'nowhere', basis: 'official_record' }]) {
        assert.equal((await submit(change({ patch: { projectCost } }))).status, 'rejected');
    }
});

test('a source link must be a web address', async () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'ftp://example.org/x']) {
        assert.equal(ContributionSchema.safeParse(change({ sources: [{ ...source, url }] })).success, false, url);
        assert.equal((await submit(change({ sources: [{ ...source, url }] }))).status, 'rejected', url);
    }
});

test('a slug or country can not be a path', () => {
    for (const entitySlug of ['../../.github/x', 'a/b', '', 'A b']) assert.equal(ContributionSchema.safeParse(change({ entitySlug })).success, false, entitySlug);
    for (const country of ['../in', 'in/..', '']) assert.equal(ContributionSchema.safeParse(change({ country })).success, false, country);
});

test('a record that is not published can not be changed, with or without a token', async () => {
    process.env.GITHUB_CONTRIB_TOKEN = 'unused';
    try {
        assert.equal((await submit(change({ entitySlug: 'no-such-road' }))).status, 'rejected');
    } finally {
        delete process.env.GITHUB_CONTRIB_TOKEN;
    }
});

test('a change of the wrong shape is an explained rejection, not a crash', async () => {
    for (const patch of [{ funding: 'x' }, { timeline: 5 }, { analysis: { summary: 'x' } }]) assert.equal((await submit(change({ patch }))).status, 'rejected');
});

test('identity fields, and the document behind an existing source id, can not be changed', () => {
    assert.ok(applyContribution(road, change({ patch: { slug: 'other' } })).errors.length);
    const old = road.sources.find(s => s.url)!;
    assert.match(applyContribution(road, change({ patch: {}, sources: [{ ...source, id: old.id }] })).errors.join(), /already names/);
    assert.deepEqual(applyContribution(road, change({ patch: {}, sources: [{ ...old, retrievedAt: '2026-12-01' }] })).errors, []);
});

test('ten contributions an hour per address', async () => {
    for (let i = 0; i < 10; i++) assert.equal(await contributionLimited('a', undefined, 1000 + i), false);
    assert.equal(await contributionLimited('a', undefined, 2000), true);
    assert.equal(await contributionLimited('b', undefined, 2000), false);
    assert.equal(await contributionLimited('a', undefined, 3600_000 + 5000), false);
});

test('Cloudflare\'s limiter is asked first, by address', async () => {
    const asked: string[] = [];
    const limiter = (success: boolean) => ({ limit: async ({ key }: { key: string }) => { asked.push(key); return { success }; } });
    assert.equal(await contributionLimited('c', limiter(false)), true);
    assert.equal(await contributionLimited('c', limiter(true)), false);
    assert.deepEqual(asked, ['c', 'c']);
});

/** Stands in for GitHub: the calls submitContribution makes, and what it sent. */
async function withGitHub<T>(openPulls: string[], run: (sent: { method: string; path: string; body: Record<string, string> }[]) => Promise<T>): Promise<T> {
    const real = globalThis.fetch;
    const sent: { method: string; path: string; body: Record<string, string> }[] = [];
    process.env.GITHUB_CONTRIB_TOKEN = 'test-token';
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        const path = url.replace('https://api.github.com/repos/forthisworld/data', '');
        const method = init.method!;
        if (method !== 'GET') sent.push({ method, path, body: JSON.parse(init.body as string) });
        const answer = method === 'POST' && path === '/pulls' ? { html_url: 'https://github.com/forthisworld/data/pull/99' }
            : method !== 'GET' ? {}
            : path === '/git/ref/heads/data' ? { object: { sha: 'base-sha' } }
            : path.startsWith('/pulls?') ? openPulls.map(ref => ({ head: { ref } }))
            : path === `/contents/data/in/toll-roads/${road.slug}.json?ref=data` ? { sha: 'file-sha', content: Buffer.from(JSON.stringify(road)).toString('base64') }
            : undefined;
        return answer ? Response.json(answer) : new Response('not found', { status: 404 });
    }) as typeof fetch;
    try {
        return await run(sent);
    } finally {
        globalThis.fetch = real;
        delete process.env.GITHUB_CONTRIB_TOKEN;
    }
}

test('with a token, a sourced change becomes a branch, a commit and a pull request against data', () => withGitHub(['contrib/other', 'someone/else'], async sent => {
    const r = await submit(change());
    assert.deepEqual({ ...r, branch: undefined }, { status: 'pr_opened', url: 'https://github.com/forthisworld/data/pull/99', base: 'data', branch: undefined });
    assert.deepEqual(sent.map(x => x.method), ['POST', 'PUT', 'POST']);
    const [ref, file, pull] = sent.map(x => x.body);
    assert.equal(ref.sha, 'base-sha');
    assert.equal(ref.ref, `refs/heads/${file.branch}`);
    assert.equal(file.sha, 'file-sha');
    const saved = JSON.parse(Buffer.from(file.content, 'base64').toString());
    assert.equal(saved.projectCost.sourceId, source.id);
    assert.equal(saved.name, road.name);
    assert.equal(pull.head, file.branch);
    assert.equal(pull.base, 'data');
}));

test('an unsourced change never reaches GitHub as a branch', () => withGitHub([], async sent => {
    assert.equal((await submit(change({ patch: { projectCost: { value: 5, currency: 'INR' } } }))).status, 'rejected');
    assert.equal(sent.length, 0);
}));

test('too many contributions waiting: new ones are turned away', () => withGitHub(Array.from({ length: 25 }, (_, i) => `contrib/x-${i}`), async sent => {
    assert.equal((await submit(change())).status, 'busy');
    assert.equal(sent.length, 0);
}));

test('what a contributor writes can not mention people, close issues or add commit trailers', () => withGitHub([], async sent => {
    await submit(change({ submitter: 'Eve @octocat\n\nCloses #1', note: '```\n@octocat fixes #2\n```', sources: [{ ...source, title: 'x](http://evil) @octocat' }] }));
    const message = sent[1].body.message.split('\n');
    assert.equal(message.length, 3);
    assert.doesNotMatch(message.join(), /[@#]/);
    // Outside the code blocks nothing of theirs is left but plain words.
    const outside = sent[2].body.body.replace(/^(`{3,})text\n[\s\S]*?\n\1$/gm, '');
    assert.doesNotMatch(outside, /[@#]|evil/);
    assert.equal((await submit(change({ patch: { 'x @octocat': 1 } }))).status, 'rejected');
}));
