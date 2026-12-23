import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readMemberCell as readCell, readName, rowsOf, seatKey } from '../scripts/lib/tamil-nadu-members.mjs';

// Every field the reader can give, so a test may ask for any of them.
const readMemberCell = (cell: string) => readCell(cell) as { seat: string; vacant: boolean; name?: string; party?: string; office?: string } | null;

test('a member cell gives the name with its initials first, the party, the office and the seat', () => {
    assert.deepEqual(readMemberCell('Sivakumar Thiru. K. (TVK) (Salem (North))'), { seat: 'Salem (North)', vacant: false, name: 'K. Sivakumar', party: 'TVK' });
    assert.deepEqual(readMemberCell('Arunraj Hon. Dr. K.G. (TVK) (Minister) (Tiruchengodu)'), { seat: 'Tiruchengodu', vacant: false, name: 'Dr. K.G. Arunraj', party: 'TVK', office: 'Minister' });
    assert.deepEqual(readMemberCell('Prabhakar Hon. Thiru. J.C.D (Speaker) (Thousand Lights)'), { seat: 'Thousand Lights', vacant: false, name: 'J.C.D. Prabhakar', office: 'Speaker' });
});

test('the irregular cells of the list are read too', () => {
    assert.equal(readMemberCell('Latha Tmt. T. (CPI(M)) (Kilvelur (SC))')?.party, 'CPI(M)');
    assert.equal(readMemberCell('Chellaswamy Thiru. R. (CPI (M)) (Padmanabhapuram)')?.party, 'CPI(M)');
    assert.deepEqual(readMemberCell('Mohan Thiru. K. (AIADMK)) (Panruti)'), { seat: 'Panruti', vacant: false, name: 'K. Mohan', party: 'AIADMK' });
    assert.equal(readMemberCell('Sowmiya Anbumani (Tmt.) DR. (PMK) (Dharmapuri)')?.name, 'Dr. Sowmiya Anbumani');
    assert.equal(readMemberCell('Kutty (@) Sudhakar Thiru. A. (DMK) (Valparai (SC))')?.name, 'A. Kutty alias Sudhakar');
    assert.equal(readMemberCell('Joseph Vijay Hon. Thiru. C. (TVK)(Chief Minister) (Perambur)')?.office, 'Chief Minister');
    assert.equal(readName('Dr. C.Vijayabaskar'), 'Dr. C. Vijayabaskar');
});

test('a vacant seat is read however it is typed', () => {
    for (const [cell, seat] of [['(Kolathur) (VACANT) #', 'Kolathur'], ['Ambasamudram & VACANT', 'Ambasamudram'], ['Tiruchirappalli (East) @ VACANT', 'Tiruchirappalli (East)'], ['(Viralimalai)^Vacant', 'Viralimalai'], ['%Vacant (Karur)', 'Karur']]) {
        assert.deepEqual(readMemberCell(cell), { seat, vacant: true });
    }
});

test('a heading is not a member, and commented-out rows are not read', () => {
    assert.equal(readMemberCell('Name of the Member'), null);
    assert.deepEqual(rowsOf('<!-- <tr><td>old</td></tr> --><tr><td>1</td><td>A&nbsp;B</td></tr>'), [['1', 'A B']]);
});

test('one seat spelled two ways has one key', () => {
    assert.equal(seatKey('Perambalur (S.C)'), seatKey('PERAMBALUR'));
    assert.equal(seatKey('Madurai (West)'), seatKey('MADURAI WEST'));
    assert.equal(seatKey('Sangagiri'), seatKey('SANKARI'));
    assert.notEqual(seatKey('Salem (West)'), seatKey('Salem (North)'));
});
