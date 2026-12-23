import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tablesOf } from '../scripts/lib/html-tables.mjs';
import { listedKey, memberName, readCards } from '../scripts/lib/neva.mjs';
import { partyName, partyShort } from '../scripts/lib/party-names.mjs';
import { peopleAlike, placesAlike } from '../scripts/lib/alike.mjs';
import { readSecondList } from '../scripts/lib/second-list.mjs';
import { readChhattisgarh, readGoa, readKerala } from '../scripts/lib/house-lists.mjs';
import { ASSEMBLIES } from '../scripts/lib/assemblies.mjs';

// Shapes of the lists as the sites send them; the people here are made up.

test('a member card gives the name, party and seat, and nothing private', () => {
    const html = `<a class="card" href="/Member/Details/7?AssemblyID=6"><img alt="x"><h3><span>Shri ASHA  KUMAR</span></h3><h6>Janata Dal (United)</h6>
        <table><tr><td>Constituency Name :</td><td>76 - Daltonganj -Palamu (Jharkhand)</td></tr><tr><td>Mobile :</td><td>9999999999</td></tr></table></a>
        <a class="card" href="#"><h3><span>vacant</span></h3><h6>.</h6><table><tr><td>Constituency Name :</td><td>Patti -Tarn Taran (Punjab)</td></tr></table></a>`;
    const cards = readCards(html);
    assert.deepEqual(cards[0], { seat: '76 - Daltonganj -Palamu (Jharkhand)', name: 'Shri ASHA KUMAR', party: 'Janata Dal (United)', vacant: false });
    assert.equal(cards[1].vacant, true);
    assert.equal(listedKey('PRATHIPADU -36 -KAKINADA (Andhra Pradesh)'), listedKey('Prathipadu - 36 - Kakinada (Andhra Pradesh)'));
});

test('member names: titles go, initials come first, capitals are eased', () => {
    assert.equal(memberName('SHRI ASHA GOLAY'), 'Asha Golay');
    assert.equal(memberName('Shri. ASHA RANJAN (07)'), 'Asha Ranjan');
    assert.equal(memberName('Sri Asha Rao. V'), 'V. Asha Rao');
    assert.equal(memberName('Adv. Mrs Asha Sapre'), 'Asha Sapre');
    assert.equal(memberName('Dr. ASHA PATEL'), 'Dr. Asha Patel');
    assert.equal(memberName('Shri Asha Kumar (Sujangarh)', 'Sujangarh'), 'Asha Kumar');
    assert.equal(memberName('Shri Asha Singh Urf Babbu'), 'Asha Singh alias Babbu');
    assert.equal(memberName('Shri AshaSingh'), 'Asha Singh');
});

test('party names: one party however it is spelt, and never a guess', () => {
    for (const s of ['BHARATIYA JANATA PARTY (BJP)', 'Bhartiya Janta Party', 'BJP']) assert.equal(partyShort(s), 'BJP');
    assert.equal(partyShort('Kerala Congress (M)'), 'KEC(M)');
    assert.equal(partyShort('Kerala Congress'), 'KEC');
    assert.equal(partyShort('Communist Party of India(Marxist)'), 'CPI(M)');
    assert.equal(partyShort('Communist Party of India'), 'CPI');
    assert.equal(partyShort('Party Nobody Knows'), undefined);
    assert.equal(partyName('BJP'), 'Bharatiya Janata Party');
});

test('names in two spellings are alike, and different names are not', () => {
    assert.ok(peopleAlike('Smt. Asima Chaudhary', 'Ashima Choudhury') > 0.8);
    assert.ok(peopleAlike('R. K. Verma', 'Rakesh Kumar Verma') > 0.8);
    assert.ok(peopleAlike('Abhishek Anand', 'Sushil Kumar') < 0.5);
    assert.ok(placesAlike('Tiruppattur', 'Tirupathur (SC)') > 0.85);
    assert.ok(placesAlike('Salem (West)', 'Salem (North)') < 0.8);
});

test('tables: a cell that spans rows is in each of them', () => {
    assert.deepEqual(tablesOf('<table><tr><td rowspan="2">A</td><td>1</td></tr><tr><td>2<sup>[1]</sup></td></tr></table>'), [[['A', '1'], ['A', '2']]]);
    const row = (n: number, name: string, party: string) => `<tr><td>${n}</td><td>Seat ${n}</td><td>${name}</td><td></td><td>${party}</td><td></td></tr>`;
    const second = readSecondList(`<table><tr><th>No.</th><th>Constituency</th><th>Name</th><th colspan="2">Party</th><th>Remarks</th></tr>${row(1, 'A', 'BJP')}${row(1, 'B', 'INC')}${row(2, 'C', 'INC')}${row(2, 'Vacant', 'Vacant')}</table>`, 2);
    assert.deepEqual(second.get(1)!.holders.map((h: { name: string; party?: string }) => `${h.name} ${h.party}`), ['A BJP', 'B INC']);
    assert.equal(second.get(2)!.vacant, true);
});

test('lists on the assemblies\' own sites: seat, name and party, and which seats are vacant', () => {
    const kerala = readKerala(`<h1>MEMBERS- 16<sup>th</sup> KERALAM LEGISLATIVE ASSEMBLY</h1><table><tr><td>Name</td><td>Constituency (Constituency No.)</td></tr>
        <tr><td><b>Shri&nbsp;Asha Kumar</b></td><td>Kasaragod\n (02)</td><td>9999999999</td></tr></table>`);
    assert.equal(kerala.term, 16);
    assert.deepEqual(kerala.cards, [{ number: 2, seat: 'Kasaragod (02)', name: 'Shri Asha Kumar', vacant: false }]);

    const block = (name: string, seat: string) => `<h4>${name}</h4></a><div><p>${seat}</p><span>Aam Aadmi Party</span></div>`;
    const goa = readGoa(`<h2>MEMBERs OF Eighth Legislative Assembly 2022</h2><p class="mla-head" id="A">MLA's</p>${block('Smt. Asha Naik', 'Velim')}${block('Shri. New Member', 'Ponda')}
        <p class="mla-head" id="E">Expired</p>${block('Shri. Old Member', 'Ponda')}${block('Shri. Ravi Kumar', 'Taleigao')}`);
    assert.equal(goa.term, 8);
    assert.deepEqual(goa.cards.map((c: { seat: string; vacant: boolean }) => [c.seat, c.vacant]), [['Velim', false], ['Ponda', false], ['Taleigao', true]]);

    const cg = readChhattisgarh('<p>षष्ठम् विधानसभा के माननीय सदस्य</p><table><tr><td>01</td><td>01- भरतपुर ( अ.ज.जा.)</td><td>श्रीमती आशा</td><td>भारतीय जनता पार्टी</td><td>मोबाइल</td></tr><tr><td>02</td><td>02- पाटन</td><td>निधन के फलस्वरूप रिक्त</td></tr></table>');
    assert.equal(cg.term, 6);
    assert.deepEqual(cg.cards.map((c: { number: number; party?: string; vacant: boolean }) => [c.number, c.party, c.vacant]), [[1, 'BJP', false], [2, undefined, true]]);
});

test('members entered from an election: every seat once, a known party, and a source for each change', () => {
    for (const [state, cfg] of Object.entries(ASSEMBLIES) as [string, { elected?: boolean; changes?: Record<string, { source?: { url: string }; party?: string }> }][]) {
        for (const [no, c] of Object.entries(cfg.changes ?? {})) {
            assert.match(c.source?.url ?? '', /^https:/, `${state} ${no}`);
            if (c.party) assert.equal(partyShort(c.party), c.party, `${state} ${no}`);
        }
        if (!cfg.elected) continue;
        const { seats } = JSON.parse(readFileSync(`scripts/elected/${state}.json`, 'utf8')) as { seats: [number, string, string, string][] };
        assert.deepEqual(seats.map(([no]) => no), seats.map((_, i) => i + 1), state);
        for (const [no, , name, party] of seats) assert.ok(name && partyShort(party) === party, `${state} ${no}`);
    }
});

test('every assembly read this way has its seats on file, numbered from 1', () => {
    const seats = JSON.parse(readFileSync('scripts/assembly-seats.json', 'utf8')) as Record<string, [number, string, string | null][]>;
    assert.deepEqual(Object.keys(seats).sort(), Object.keys(ASSEMBLIES).sort());
    for (const [state, list] of Object.entries(seats)) {
        assert.deepEqual(list.map(([no]) => no), list.map((_, i) => i + 1), state);
        const keys = list.flatMap(([, , listed]) => (listed ? [listedKey(listed)] : []));
        assert.equal(new Set(keys).size, keys.length, state);
    }
});
