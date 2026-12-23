import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { featureAt } from '../scripts/lib/redraw-seats.mjs';

const GEO = resolve(import.meta.dirname, '../public/geo/in');
type Shapes = { features: { properties: Record<string, string>; geometry: { type: string; coordinates: number[][][][] } }[] };
const read = (f: string): Shapes => JSON.parse(readFileSync(resolve(GEO, `${f}.geojson`), 'utf8'));

/** Town centres that the maps we started from put in the wrong seat or district. Positions: OpenStreetMap and Wikidata. */
const SEATS: [string, string, number[], string][] = [
    ['Giridih', 'jharkhand', [86.3087, 24.1863], 'Giridih'], ['Bomdila', 'arunachal-pradesh', [92.4207, 27.2644], 'Bomdila'],
    ['Dewas', 'madhya-pradesh', [76.0549, 22.9636], 'Dewas'], ['Morena', 'madhya-pradesh', [77.9814, 26.491], 'Morena'],
    ['Kishanganj', 'bihar', [87.9508, 26.1014], 'Kishanganj'], ['Churachandpur', 'manipur', [93.6994, 24.3469], 'Churachandpur'],
    ['Thoubal', 'manipur', [93.9969, 24.6387], 'Thoubal'], ['Jaunpur', 'uttar-pradesh', [82.689, 25.7472], 'Jaunpur'],
    // Seats the source draws as one shape a city.
    ['Naroda', 'gujarat', [72.6508, 23.0733], 'Naroda'], ['Maninagar station', 'gujarat', [72.6005, 22.9967], 'Maninagar'],
    ['Varachha', 'gujarat', [72.862, 21.212], 'Varachha Road'],
];
const DISTRICTS: [string, number[], string][] = [
    ['Lamphelpat', [93.9136, 24.8354], 'Imphal West'], ['Porompat', [93.9596, 24.8125], 'Imphal East'], ['Srinagar', [74.8061, 34.0911], 'Srinagar'],
    ['Ganderbal', [74.7696, 34.2163], 'Ganderbal'], ['Bongaigaon', [90.558, 26.48], 'Bongaigaon'],
    ['Diu', [70.9854, 20.7138], 'Diu'],
    ['Kukunoor, in Andhra Pradesh since 2014', [81.19, 17.56], 'West Godavari'],
];

test('towns are in their own assembly seat', () => {
    for (const [town, state, [x, y], seat] of SEATS) assert.equal(featureAt(read(`ac/${state}`).features)(x, y)?.name, seat, town);
});

test('towns are in their own district, in their own state', () => {
    const [districts, states] = ['districts', 'states'].map(f => featureAt(read(f).features));
    for (const [town, [x, y], name] of DISTRICTS) {
        assert.equal(districts(x, y)?.name, name, town);
        assert.equal(states(x, y)?.slug, districts(x, y)?.stateSlug, town);
    }
});

test('an assembly seat lies in the Lok Sabha seat that the Lok Sabha map has there', () => {
    const pc = featureAt(read('pc').features);
    for (const file of readdirSync(resolve(GEO, 'ac')).filter(f => !f.includes('-lines'))) {
        const { features } = read(`ac/${file.replace('.geojson', '')}`);
        const at = featureAt(features);
        for (const f of features) {
            const g = f.geometry;
            const ring = (g.type === 'Polygon' ? [g.coordinates as unknown as number[][][]] : g.coordinates).map(p => p[0]).sort((a, b) => b.length - a.length)[0];
            // A point inside the seat: the middle of three corners of it, the first that lies in it and well off its edge.
            for (let i = 0; i + 2 < ring.length; i++) {
                const [a, b, c] = [ring[i], ring[(i + Math.floor(ring.length / 3)) % ring.length], ring[(i + Math.floor((2 * ring.length) / 3)) % ring.length]];
                const [x, y] = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3];
                if ([[0, 0], [0.002, 0], [-0.002, 0], [0, 0.002], [0, -0.002]].some(([dx, dy]) => at(x + dx, y + dy)?.key !== f.properties.key)) continue;
                assert.equal(pc(x, y)?.key, f.properties.pcKey, `${f.properties.key} ${f.properties.name}`);
                break;
            }
        }
    }
});
