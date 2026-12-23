import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceDue, fundChanges, memberChanges } from '../scripts/lib/record-changes.mjs';

const seat = (id: string, name?: string, party = 'AB') => ({ id, name: `Seat ${id}`, state: 'x', ...(name ? { member: { name, party, partyShort: party } } : { vacatedBy: { name: 'Old', reason: 'resigned' } }) });

test('a refresh reports who left, who arrived and who changed party, and nothing else', () => {
    const before = { seats: [seat('1', 'Same'), seat('2', 'Leaves'), seat('3'), seat('4', 'Moves'), seat('5', 'Gone')] };
    const after = { seats: [seat('1', 'Same'), seat('2'), seat('3', 'Arrives'), seat('4', 'Moves', 'CD')] };
    assert.deepEqual(memberChanges(before, before), []);
    assert.deepEqual(memberChanges(before, after), [
        'Seat 2, x: Leaves (AB) -> vacant (Old: resigned)',
        'Seat 3, x: vacant (Old: resigned) -> Arrives (AB)',
        'Seat 4, x: Moves (AB) -> Moves (CD)',
        'Seat 5, x: seat no longer listed, was Gone (AB)',
    ]);
});

test('a name from a source cannot break out of the report', () => {
    const [line] = memberChanges({ seats: [seat('1', 'A')] }, { seats: [seat('1', 'B\n```\n@someone')] });
    assert.ok(!/[\n`]/.test(line));
});

test('fund totals are compared, and a lost seat is named', () => {
    const f = (n: number, seats: string[]) => ({ totals: { allocated: n * 1e7, paid: n * 1e7 }, seats: seats.map(s => ({ seat: s })) });
    assert.deepEqual(fundChanges(f(1, ['a', 'b']), f(2, ['a'])), ['allocated: Rs 1 crore -> Rs 2 crore', 'paid: Rs 1 crore -> Rs 2 crore', 'seats: 2 -> 1; lost: b']);
});

test('attendance is read again after a sitting ends, not during one and not twice', () => {
    const sessions = [{ sessionPeriod: ['20/07/2026 to 13/08/2026', '30/11/2026 to 03/12/2026'] }, { sessionPeriod: ['21/12/2026 to 30/12/2026'] }];
    assert.equal(attendanceDue(sessions, '2026-11-18', '2026-12-10'), true);
    assert.equal(attendanceDue(sessions, '2026-11-18', '2026-12-23'), false); // a sitting is under way
    assert.equal(attendanceDue(sessions, '2026-11-18', '2027-01-02'), true);
    assert.equal(attendanceDue(sessions, '2027-01-02', '2027-02-02'), false); // already covered
});
