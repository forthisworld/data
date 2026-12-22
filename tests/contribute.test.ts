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

test('ten contributions an hour per address', () => {
    for (let i = 0; i < 10; i++) assert.equal(contributionLimited('a', 1000 + i), false);
    assert.equal(contributionLimited('a', 2000), true);
    assert.equal(contributionLimited('b', 2000), false);
    assert.equal(contributionLimited('a', 3600_000 + 5000), false);
});
