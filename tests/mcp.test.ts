import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../src/lib/mcp/server';

async function call(name: string, args: Record<string, unknown>): Promise<string> {
    const client = new Client({ name: 'test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([createMcpServer('test').connect(a), client.connect(b)]);
    try {
        const r = await client.callTool({ name, arguments: args });
        assert.notEqual(r.isError, true, `${name}: ${JSON.stringify(r.content)}`);
        return (r.content as { text: string }[])[0].text;
    } finally {
        await client.close();
    }
}

test('from a name to a seat to a request: the tools fit together', async () => {
    const [hit] = JSON.parse(await call('search', { query: 'Bengaluru Central MP' }));
    assert.equal(hit.type, 'seat');
    const seat = JSON.parse(await call('get_representative', { path: hit.path }));
    assert.equal(seat.member.name, hit.name);
    const rti = JSON.parse(await call('draft_rti', { slug: hit.path, question: 'Which MPLADS works are pending, and why?' }));
    assert.ok(rti.body.includes(seat.seat));
});

test('every reading tool answers', async () => {
    assert.ok(JSON.parse(await call('list_representatives', { state: 'karnataka' })).count > 0);
    assert.ok(JSON.parse(await call('get_state_finances', { state: 'karnataka' })).figures.length);
    assert.equal(JSON.parse(await call('get_entity', { slug: 'bengaluru' })).slug, 'bengaluru');
    assert.ok(JSON.parse(await call('get_data_gaps', { slug: 'bengaluru' })).openQuestions.length);
    const [road] = JSON.parse(await call('list_toll_roads', {}));
    assert.ok(JSON.parse(await call('get_data_gaps', { slug: road.slug })).gaps);
});

test('what is not on record is said in words, never as an empty list', async () => {
    assert.match(await call('search', { query: 'zzzz' }), /Nothing on record/);
    assert.match(await call('get_representative', { path: '/in/nowhere' }), /No seat/);
    assert.match(await call('draft_rti', { slug: 'nowhere', question: 'What is on record here?' }), /Not found/);
});

test('a bad contribution comes back with its reasons', async () => {
    const r = JSON.parse(await call('submit_contribution', { entityType: 'toll_road', entitySlug: '../x', patch: {}, sources: [{ id: 'a', title: 'a', publisher: 'a', type: 'news', url: 'https://example.org', retrievedAt: '2026-12-01' }], submitter: 'me' }));
    assert.equal(r.status, 'rejected');
    assert.ok(r.errors.length);
});
