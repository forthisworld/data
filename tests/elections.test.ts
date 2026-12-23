import test from 'node:test';
import assert from 'node:assert/strict';
import { readParties, readResults } from '../scripts/lib/election-results.mjs';
import { samePerson } from '../scripts/lib/same-person.mjs';
import { validateElections, validateParties } from '../src/lib/data/validate';
import { electionScope } from '../src/lib/elections';
import { getAtlasData, houseElections, LOK_SABHA } from '../src/services/country.service';
import { getRepresentative } from '../src/services/representative.service';
import type { ElectionHistoryRecord, Legislature, LegislatureSeat } from '../src/types';

const HEAD = ['STATE/UT NAME', 'AC NO.', 'AC NAME', 'CANDIDATE NAME', 'SEX', 'AGE', 'CATEGORY', 'PARTY', 'SYMBOL', 'GENERAL', 'POSTAL', 'TOTAL', '% VOTES POLLED', 'TOTAL ELECTORS'];
const row = (name: string, sex: string, age: number | null, party: string, votes: number) => ['Goa', 1, 'Mandrem', name, sex, age, 'GENERAL', party, 'Lion', votes, 0, votes, 0, 1000];

test('a general election: most votes first, NOTA counted but not a candidate, and the turnout', () => {
    const [seat] = readResults([['10 - Detailed Results'], [], HEAD, row('1 A ONE', 'MALE', 40, 'AAA', 200), row('2 B TWO S/O C TWO', 'FEMALE', 50, 'BBB', 390), row('3 NOTA', '', null, 'NOTA', 10), ['TURN OUT', '', '', '', '', '', '', '', '', 600, 0, 600]]);
    assert.deepEqual(seat.candidates.map((c: { name: string; votes: number }) => [c.name, c.votes]), [['B TWO', 390], ['A ONE', 200]]);
    assert.equal(seat.counted, 600);
    assert.equal(seat.turnout, 60);
});

test('a seat whose rows do not add up to its own total stops the script', () => {
    assert.throws(() => readResults([HEAD, row('1 A ONE', 'MALE', 40, 'AAA', 200), ['TURN OUT', '', '', '', '', '', '', '', '', 201, 0, 201]]), /add up/);
});

test('the list of parties turns the Commission\'s abbreviations into names', () => {
    const p = readParties([['PARTY TYPE', 'ABBREVIATION', 'PARTY'], ['NATIONAL PARTIES'], [1, 'AAAP', 'Aam Aadmi Party']]);
    assert.deepEqual([...p], [['AAAP', 'Aam Aadmi Party']]);
});

test('one person in two elections: sex, age and name must fit, and more so when the party differs', () => {
    const c = (name: string, age: number, sex = 'M') => ({ name, age, sex });
    const same = (a: string, ageA: number, b: string, ageB: number, party: boolean) => samePerson(c(a, ageA), c(b, ageB), 5, party);
    assert.ok(same('PATEL RUSHIKESH GANESHBHAI', 56, 'Rushikesh Ganeshbhai Patel', 61, false));
    assert.ok(same('K.J GEORGE', 68, 'Kelachandra Joseph George', 73, true));
    assert.ok(same('BHARAMAGOUDA ALAGOUDA KAGE', 59, 'Bharamgouda Alagouda Kage', 65, false));
    assert.ok(!same('PRADEEP KUMAR SAHOO', 49, 'Pradip Kumar Sahu', 55, false), 'a common name, spelled another way, in another party');
    assert.ok(!same('VIJAYAKUMAR K S', 45, 'S. Vijayakumar', 50, false), 'one name and one initial in another party');
    assert.ok(same('VAITHILINGAM, R.', 66, 'R. Vaithilingam', 71, false));
    assert.ok(!same('VINOTH.R', 25, 'R. Vinoth', 27, false), 'the same short name, but the age is off');
    assert.ok(!same('KARUNAKARAN H', 45, 'K V Vijay Damu', 50, true));
    assert.ok(!same('A KUMAR ROY', 40, 'A KUMAR ROY', 60, true), 'twenty years older after five');
    assert.ok(!samePerson(c('ANITA DEVI', 40, 'F'), c('ANITA DEVI', 45, 'M'), 5, true));
});

test('an election record that contradicts itself is refused', () => {
    const contest = { year: 2023, party: 'AAA', position: 1, votes: 100, voteShare: 50, margin: 10, marginPct: 5, sourceId: 's' };
    const record = (last: object, more: object = {}) => ({
        id: 'e', house: 'H', asOf: '2026-12-23', generalElections: [2023], byElectionsSince: '2022-01', note: '', unmatched: [],
        sources: [{ id: 's', title: 'T', publisher: 'P', type: 'statistics', url: 'https://example.org', retrievedAt: '2026-12-23' }],
        seats: [{ seat: 'x:1', member: 'N', listedAs: 'N', last: { ...contest, ...last }, ...more }],
    }) as unknown as ElectionHistoryRecord;
    assert.deepEqual(validateElections(record({})), []);
    for (const bad of [{ position: 2 }, { margin: 101 }, { voteShare: 101 }, { year: 2018 }, { sourceId: 'none' }, { unopposed: true }]) assert.ok(validateElections(record(bad)).length, JSON.stringify(bad));
    assert.ok(validateElections(record({}, { earlier: [{ ...contest, year: 2024, byElection: true }] })).length, 'an earlier contest that is later');
});

test('a party with two names, or two short names, is refused', () => {
    const house = (...members: [string, string][]) => [{ seats: members.map(([party, partyShort], i) => ({ id: `x:${i}`, member: { name: 'N', party, partyShort } })) }] as unknown as Legislature[];
    assert.deepEqual(validateParties(house(['Shiv Sena', 'SHS'], ['Shiv Sena', 'SHS'])), []);
    assert.ok(validateParties(house(['Shiv Sena', 'SHS'], ['Shiv Sena', 'SS'])).length);
    assert.ok(validateParties(house(['Shiv Sena', 'SHS'], ['Shivsena', 'SHS'])).length);
});

test('a new holder of a seat is not given the last one\'s result', () => {
    const e = { generalElections: [2023], seats: [{ seat: 'x:1', member: 'Old', listedAs: 'OLD', last: {} }, { seat: 'x:2', member: 'Same', listedAs: 'SAME', last: {} }], unmatched: [] } as unknown as ElectionHistoryRecord;
    const { bySeat, why } = houseElections(e, [{ id: 'x:1', member: { name: 'New' } }, { id: 'x:2', member: { name: 'Same' } }] as unknown as LegislatureSeat[]);
    assert.deepEqual(Object.keys(bySeat), ['x:2']);
    assert.match(why['x:1'], /Old/);
});

test('nearly every sitting member has a result, and the record says why where one has none', async () => {
    const data = await getAtlasData('in');
    let [without, all] = [0, 0];
    for (const [key, house] of [[LOK_SABHA, data.lokSabha!] as const, ...Object.entries(data.assemblies)]) {
        const e = data.elections[key];
        assert.ok(e, key);
        for (const s of house.seats) if (s.member) { all++; if (!e.bySeat[s.id]) without++; }
    }
    assert.ok(without < all / 50, `${without} of ${all} without a result`);
});

test('the scope leaves out an election held before a state\'s seats were redrawn', () => {
    const e = { generalElections: [2024, 2019], byElectionsSince: '2022-01', redrawn: [{ year: 2019, states: ['assam'] }] };
    assert.match(electionScope(e, 'assam'), /the general election of 2024, and by-elections since January 2022/);
    assert.match(electionScope(e, 'goa'), /the general elections of 2024 and 2019/);
});

test('a member without a result comes with the reason', async () => {
    const data = await getAtlasData('in');
    for (const [state, house] of Object.entries(data.assemblies)) for (const s of house.seats.filter(x => x.member && data.elections[state].why[x.id])) {
        const r = await getRepresentative('in', `/in/${state}/assembly/${s.number}`);
        assert.equal(r?.elections, undefined, s.id);
        assert.ok(r?.notOnRecord.some(x => x.includes(data.elections[state].why[s.id])), s.id);
    }
});
