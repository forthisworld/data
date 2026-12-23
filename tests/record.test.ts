import test from 'node:test';
import assert from 'node:assert/strict';
import { searchAll, searchWords } from '../src/services/search.service';
import { getRepresentative, getStateFinances, listRepresentatives } from '../src/services/representative.service';
import { getAtlasData } from '../src/services/country.service';
import { getCountryData } from '../src/lib/data/store';
import { describeRoute, pageMetadata } from '../src/lib/atlas-about';
import { atlasPath, parseAtlasPath } from '../src/lib/atlas-route';
import { fundStanding } from '../src/lib/standing';
import { seatSpellings } from '../src/lib/place-aliases';
import { places } from '../src/lib/data/places.generated';
import { SITE_URL } from '../src/lib/site';
import sitemap from '../src/app/sitemap';

// These read the published record, so they compare parts of it with each other and never with a
// member's name or a figure typed in here: refreshing the data must not break them.

const india = getCountryData('in')!;
const lokSabha = india.legislatures.find(l => !l.state)!;
const paths = async (q: string) => (await searchAll('in', q)).map(r => r.path);
const pathOf = (id: string, house: 'lok-sabha' | 'assembly') => `/in/${id.replace(':', `/${house}/`)}`;

test('search words: accents, punctuation and initials do not matter', () => {
    assert.deepEqual(searchWords('P. C. Mohan'), ['pc', 'mohan']);
    assert.deepEqual(searchWords('P C Mohan'), searchWords('PC Mohan'));
    assert.deepEqual(searchWords('  Pāṭīl, B.R. '), ['patil', 'br']);
});

test('search finds every sitting member by name', async () => {
    for (const house of india.legislatures) {
        for (const s of house.seats.filter(x => x.member)) {
            const path = pathOf(s.id, house.state ? 'assembly' : 'lok-sabha');
            assert.ok((await paths(s.member!.name)).includes(path), `${s.member!.name} (${path})`);
        }
    }
});

test('search finds a seat by its old and new name, and by role', async () => {
    const seat = lokSabha.seats.find(s => s.state === 'karnataka' && s.name === 'Bangalore South')!;
    const path = pathOf(seat.id, 'lok-sabha');
    for (const q of ['Bangalore South', 'Bengaluru South', 'bengaluru south mp', 'MP Bangalore South Karnataka']) assert.ok((await paths(q)).includes(path), q);
    assert.equal((await paths('Karnataka'))[0], '/in/karnataka');
    assert.deepEqual(await paths('zzzz'), []);
    assert.deepEqual(await searchAll('xx', 'karnataka'), []);
});

test('seat spellings replace one name, and never borrow another seat\'s', () => {
    assert.ok(seatSpellings('karnataka', 'Bangalore South').includes('Bengaluru South'));
    assert.deepEqual(seatSpellings('karnataka', 'Ramanagara'), []);
    assert.deepEqual(seatSpellings('kerala', 'Bangalore South'), []);
});

test('every seat has a full answer, and its figures are the record\'s', async () => {
    const data = await getAtlasData('in');
    for (const s of lokSabha.seats) {
        const r = await getRepresentative('in', pathOf(s.id, 'lok-sabha'));
        assert.ok(r, s.id);
        assert.equal(r.member?.name, s.member?.name);
        assert.ok(r.memberList.source?.url, `${s.id}: member list source`);
        const raw = india.mplads[0].seats.find(x => x.seat === s.id);
        assert.equal(r.localFund?.allocated, raw?.allocated);
        assert.equal(r.localFund?.proposedPercentOfFund === undefined, raw === undefined);
        if (r.localFund) {
            assert.ok(r.localFund.caveats.length && r.localFund.source.url);
            const { n, of } = r.localFund.rankInStateByShareProposed;
            assert.ok(n >= 1 && n <= of, `${s.id}: rank ${n} of ${of}`);
            assert.deepEqual(r.localFund.rankInStateByShareProposed, fundStanding(data.mplads, s)!.rank);
        }
    }
    for (const s of india.legislatures.filter(l => l.state).flatMap(l => l.seats)) {
        const r = await getRepresentative('in', pathOf(s.id, 'assembly'));
        assert.equal(r?.role, 'MLA');
        assert.equal(r?.localFund, undefined);
    }
});

test('a member the figures do not apply to is never shown as zero', async () => {
    const minister = india.activity[0].seats.find(s => s.notApplicable)!;
    const r = await getRepresentative('in', pathOf(minister.seat, 'lok-sabha'));
    assert.deepEqual(Object.keys(r!.inTheHouse!), ['notApplicable', 'source']);
    const row = (await listRepresentatives('in', minister.seat.split(':')[0], 'lok_sabha')).seats!.find(x => x.path === pathOf(minister.seat, 'lok-sabha')) as Record<string, unknown>;
    assert.ok(row.attendanceNotApplicable);
    assert.equal(row.questions, undefined);
});

test('a seat can be named by its full URL; anything else is no seat', async () => {
    const path = pathOf(lokSabha.seats[0].id, 'lok-sabha');
    assert.ok(await getRepresentative('in', `${SITE_URL}${path}?x=1#y`));
    for (const bad of ['', '/in', '/in/karnataka', '/in/karnataka/assembly/9999', '/in/ladakh/assembly/1', 'nice-bmic', '/in/%E0%A4%A']) assert.equal(await getRepresentative('in', bad), null, bad);
});

test('list_representatives: whole state, one party, and a plain answer when there is none', async () => {
    const all = await listRepresentatives('in', 'karnataka', 'lok_sabha');
    assert.equal(all.count, lokSabha.seats.filter(s => s.state === 'karnataka').length);
    const party = lokSabha.seats.find(s => s.state === 'karnataka' && s.member?.partyShort)!.member!;
    const [short, full] = [await listRepresentatives('in', 'karnataka', 'lok_sabha', party.partyShort!.toLowerCase()), await listRepresentatives('in', 'karnataka', 'lok_sabha', party.party)];
    assert.ok(short.count! > 0 && short.count! < all.count!);
    assert.equal(short.count, full.count);
    assert.match((await listRepresentatives('in', 'atlantis', 'lok_sabha')).error!, /Unknown state/);
    assert.match((await listRepresentatives('in', 'ladakh', 'assembly')).error!, /without a legislative assembly/);
});

test('state finances: every state has figures with sources, or a reason why not', async () => {
    for (const slug of Object.keys(places.in.states)) {
        const f = await getStateFinances('in', slug);
        assert.equal(f.error, undefined);
        if (f.figures) {
            const ids = new Set(f.sources.map(s => s.id));
            assert.ok(f.figures.length && f.figures.every(x => ids.has(x.sourceId)), slug);
        } else assert.ok(f.notOnRecord, slug);
    }
});

test('every address in the sitemap is unique and opens a page with its own title', async () => {
    const urls = sitemap().map(p => p.url);
    assert.equal(new Set(urls).size, urls.length);
    const data = await getAtlasData('in');
    let checked = 0;
    for (const url of urls) {
        const path = url.slice(SITE_URL.length);
        if (!path.startsWith('/in') || path === '/in/info-requests') continue;
        const route = parseAtlasPath(path.split('/').filter(Boolean).slice(1));
        assert.ok(route, path);
        assert.equal(atlasPath('in', route), path);
        const about = describeRoute('in', route, data);
        assert.ok(about?.title, path);
        assert.doesNotMatch(about.summary, /undefined|NaN|null/, path);
        const { description } = pageMetadata(about, path);
        assert.ok(!description || description.length <= 301, path);
        checked++;
    }
    assert.ok(checked > 1000);
});

test('a renamed state is found by its old name, and the map shows the record\'s name', async () => {
    for (const r of india.regions.filter(x => x.formerNames?.length)) {
        for (const old of r.formerNames!) assert.ok((await paths(old)).includes(`/in/${r.slug}`), old);
        assert.equal(places.in.states[r.slug], r.name);
    }
});

test('attendance is shown only for the member who holds the seat now', async () => {
    const shown = (await getAtlasData('in')).activity!.bySeat;
    for (const x of india.activity[0].seats) {
        const member = lokSabha.seats.find(s => s.id === x.seat)?.member?.name;
        assert.equal(x.seat in shown, member === x.memberName, x.seat);
    }
    for (const s of lokSabha.seats.filter(v => v.status === 'vacant')) assert.equal((await getRepresentative('in', pathOf(s.id, 'lok-sabha')))!.inTheHouse, undefined, s.id);
});

test('a by-election the house\'s own list does not mark comes with the source it was read in', async () => {
    const seats = india.legislatures.flatMap(l => l.seats.filter(s => s.member?.sinceSourceId));
    assert.ok(seats.length);
    for (const s of seats) assert.ok((await getRepresentative('in', pathOf(s.id, 'assembly')))?.byElectionSource?.url, s.id);
});

test('every assembly seat whose place is known lies in a Lok Sabha seat of its own state', () => {
    const known = new Set(lokSabha.seats.map(s => s.id));
    for (const s of india.legislatures.filter(l => l.state).flatMap(l => l.seats)) {
        if (!s.drawn) { assert.equal(s.lokSabhaSeat, undefined, s.id); continue; }
        assert.ok(known.has(s.lokSabhaSeat!) && s.lokSabhaSeat!.startsWith(`${s.state}:`), s.id);
    }
    assert.equal(india.legislatures.find(l => l.state === 'tamil-nadu')!.seats.find(s => s.name === 'Alangulam')!.lokSabhaSeat, 'tamil-nadu:33-38');
});

test('every city: its seats exist, and a search for it opens one of them', async () => {
    const seats = new Set(india.legislatures.filter(l => l.state).flatMap(l => l.seats.map(s => s.id)));
    for (const city of india.localBodies) {
        assert.ok(city.seats.ids.length, city.name);
        for (const id of city.seats.ids) assert.ok(seats.has(id) && id.startsWith(`${city.state}:`), `${city.name}: ${id}`);
        assert.ok((await paths(city.name)).includes(pathOf(city.seats.ids[0], 'assembly')), `search for ${city.name}`);
        assert.ok(!india.regions.some(r => r.slug === city.slug), `${city.slug} is also a state's slug`);
    }
});

test('a city with an elected council names its mayor, and one without says who runs it', () => {
    for (const { name, council } of india.localBodies) assert.match(council.runBy ?? '', council.status === 'elected' ? /^Mayor: / : /^Run by /, name);
});
