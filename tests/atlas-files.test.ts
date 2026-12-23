import test from 'node:test';
import assert from 'node:assert/strict';
import { getAtlasData, LOK_SABHA } from '../src/services/country.service';
import { assemblyFile, assemblySearch, atlasCore, isAssemblySeat, stateOfSeat } from '../src/lib/atlas-files';

const data = await getAtlasData('in');
const states = Object.keys(data.assemblies);

test('assembly seats and Lok Sabha seats are told apart by their id', () => {
    for (const s of data.lokSabha!.seats) assert.ok(!isAssemblySeat(s.id), s.id);
    for (const st of states) for (const s of data.assemblies[st].seats) assert.ok(isAssemblySeat(s.id) && stateOfSeat(s.id) === st, s.id);
});

test('the file every page reads holds no assembly members, and the parts together lose nothing', () => {
    const core = atlasCore(data, { assembly: s => `/${s}.json`, search: '/search.json' });
    assert.deepEqual(Object.keys(core.assemblies), states);
    for (const ref of Object.values(core.assemblies)) assert.ok(!('seats' in ref));
    const parts = states.map(s => assemblyFile(data, s));
    assert.deepEqual(parts.map(p => p.seats), states.map(s => data.assemblies[s].seats));
    assert.ok(!('elections' in core)); // the Lok Sabha's are a file of their own
    assert.deepEqual(Object.fromEntries(parts.map((p, i) => [states[i], p.elections])), Object.fromEntries(Object.entries(data.elections).filter(([k]) => k !== LOK_SABHA)));
});

test('every assembly seat can be found from the search file', () => {
    const search = assemblySearch(data);
    for (const st of states) for (const [i, s] of data.assemblies[st].seats.entries()) {
        const [number, seat, member, party] = search.states[st][i];
        assert.equal(`${st}:${number}`, s.id);
        assert.equal(seat, s.name);
        assert.equal(member, s.member?.name ?? '');
        assert.equal(search.parties[party]?.[1], s.member?.party);
    }
});
