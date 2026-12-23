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

test('every seat is on the map, or the record can say why not', () => {
    const seats = [...data.lokSabha!.seats, ...states.flatMap(s => data.assemblies[s].seats)];
    const without = seats.filter(s => !s.drawn && !s.undrawnIn && !s.noArea);
    assert.deepEqual([...new Set(without.map(s => s.state))], ['assam']); // its assembly was redrawn in 2023
    assert.ok(without.every(s => isAssemblySeat(s.id)));
    // A city drawn whole that votes in several Lok Sabha seats: each of them says so, so that no spot there is given one MP.
    const shared = data.lokSabha!.seats.filter(s => s.sharedCity);
    assert.deepEqual(shared.map(s => s.name).sort(), ['Ahmedabad East', 'Ahmedabad West', 'Gandhinagar', 'Navsari', 'Surat']);
    for (const s of states.flatMap(st => data.assemblies[st].seats).filter(x => x.undrawnIn)) {
        const others = states.flatMap(st => data.assemblies[st].seats).filter(x => x.undrawnIn?.area === s.undrawnIn!.area).map(x => x.lokSabhaSeat);
        const parent = data.lokSabha!.seats.find(x => x.id === s.lokSabhaSeat)!;
        assert.equal(new Set(others).size > 1, !!parent.sharedCity?.seats.includes(parent.id), s.id);
    }
    // Lists of a Lok Sabha seat's MLAs are complete, also where a city's seats are not drawn.
    for (const [seat, n] of [['gujarat:24-7', 7], ['gujarat:24-24', 7], ['madhya-pradesh:23-26', 8], ['jammu-and-kashmir:baramulla', 18]] as const) {
        assert.equal(data.assemblies[stateOfSeat(seat)].seats.filter(s => s.lokSabhaSeat === seat).length, n, seat);
    }
});
