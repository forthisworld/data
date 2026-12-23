/**
 * Corrects assembly seat lines with polling stations (lib/polling-stations.mjs), then with villages (lib/villages.mjs).
 *
 * The seat maps that may be used freely all go back to one drawing, which is wrong by kilometres in places. A station
 * is where a seat's people vote, so its place is in the seat. Where the stations agree with the map, the map's line is
 * kept: it is finer than anything points can give. A station is "at odds" if the map puts it in another seat, or if
 * more than one in seven of the 8 around it are. It then takes the land nearer to it than to any other station (its
 * Voronoi cell) for its own seat. Where the map has a seat we have (almost) no stations of, none could speak for it, so
 * a station takes only the land close around it, as far as the third nearest place of its own seat, 3 km at most, and
 * only if a tenth of its seat's stations stand in that other seat: a few are strays.
 * A part of another seat that touches such a seat and has none of its own stations goes to it. (Central Visakhapatnam
 * and Nellore, which the map has in the seats around them, whose stations are missing from the list.)
 *
 * Then a line that cuts a village is moved to the village's edge (wholeVillages), and the lines are thinned (DETAIL_M).
 *
 * Tested with scripts/test-seats.mjs (23 December 2026): of the stations hidden from it, the corrected map puts 97.8% in their
 * own seat, and 0.6% more than 500 m outside it. With no village step the first was 0.2 points lower. The map as it was has
 * 92.7% of all stations in their own seat.
 */
import mapshaper from 'mapshaper';
import { Delaunay } from 'd3-delaunay';
import { nearestOf } from './polling-stations.mjs';

const ringHas = (x, y, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
};
const polygons = g => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);

/** (x, y) => the properties of the feature there. */
export function featureAt(features) {
    const parts = features.flatMap(f => polygons(f.geometry).map(rings => {
        let [w, s, e, n] = [180, 90, -180, -90];
        for (const [x, y] of rings[0]) { w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y); }
        return { w, s, e, n, rings, p: f.properties };
    }));
    return (x, y) => parts.find(a => x >= a.w && x <= a.e && y >= a.s && y <= a.n && ringHas(x, y, a.rings[0]) && !a.rings.slice(1).some(h => ringHas(x, y, h)))?.p;
}

/** (x, y, acNo) => km from a point to the edge of a seat; 0 if we do not have the seat. */
export function kmFromSeat(features) {
    const rings = new Map(features.map(f => [f.properties.acNo, polygons(f.geometry).flat()]));
    return (x, y, acNo) => {
        const k = Math.cos((y * Math.PI) / 180);
        let m = Infinity;
        for (const r of rings.get(acNo) ?? []) for (let i = 1; i < r.length; i++) {
            const ax = (r[i - 1][0] - x) * k, ay = r[i - 1][1] - y, dx = (r[i][0] - x) * k - ax, dy = r[i][1] - y - ay;
            const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
            m = Math.min(m, Math.hypot(ax + t * dx, ay + t * dy));
        }
        return m === Infinity ? 0 : m * 111.2;
    };
}

/** Tells which seat a point is in, fast: only near a line does it look at the shapes. */
function quickly(features) {
    const D = 0.005, at = featureAt(features), lined = new Set(), inner = new Map();
    for (const f of features) for (const ring of polygons(f.geometry).flat()) for (let i = 1; i < ring.length; i++) {
        const [a, b] = [ring[i - 1], ring[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (D / 2)) || 1;
        for (let j = 0; j <= n; j++) {
            const X = Math.floor((a[0] + ((b[0] - a[0]) * j) / n) / D), Y = Math.floor((a[1] + ((b[1] - a[1]) * j) / n) / D);
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) lined.add((X + dx) * 1e5 + Y + dy);
        }
    }
    return (x, y) => {
        const k = Math.floor(x / D) * 1e5 + Math.floor(y / D);
        if (lined.has(k)) return at(x, y)?.key;
        if (!inner.has(k)) inner.set(k, at(x, y)?.key);
        return inner.get(k);
    };
}

/**
 * A village larger than this, in km2, may be forest or hills in two seats (the Rajaji hills behind Haridwar are one). With no
 * station in it, it stays as it is; with one, it goes whole only to a seat that has most of it already.
 */
const LARGE_KM2 = 40;

/** A village with no station goes whole to a seat only if at least this share of its land is in it. */
const CLEAR = 2 / 3;

/**
 * The villages that a line of the seats cuts, each to go whole to one seat: outside towns, seats were made of whole villages
 * (of 45,000 villages with two or more places where stations stand, 98 to 99% have them all of one seat, and the rest are
 * mostly towns). It is the seat of the stations in it, or, if it has none, the seat most of its land is in. One with stations of
 * several seats stays as it is, even if nearly all are of one: hidden stations showed that such a town is truly split.
 */
async function wholeVillages(features, villages, places, propsOf, seatKeys) {
    const D = 0.02, grid = new Map(), keyAt = quickly(features), whole = [];
    for (const p of places) {
        const k = `${Math.floor(p.x / D)},${Math.floor(p.y / D)}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(p);
    }
    for await (const village of villages) {
        const votes = new Map(), land = new Map();
        const add = (m, k, n) => m.set(k, (m.get(k) ?? 0) + n);
        let km2 = 0;
        const edge = new Set();
        for (const [ring, ...holes] of village) {
            let [w, s, e, n] = [180, 90, -180, -90];
            for (const [x, y] of ring) { w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y); edge.add(keyAt(x, y)); }
            const has = (x, y) => ringHas(x, y, ring) && !holes.some(h => ringHas(x, y, h));
            for (let i = Math.floor(w / D); i <= Math.floor(e / D); i++) for (let j = Math.floor(s / D); j <= Math.floor(n / D); j++) {
                for (const p of grid.get(`${i},${j}`) ?? []) if (has(p.x, p.y)) add(votes, propsOf(p.acNo).key, 1);
            }
            const [dx, dy] = [(e - w) / 12, (n - s) / 12], cell = dx * dy * 111.32 * 110.8 * Math.cos((s * Math.PI) / 180);
            for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) {
                const x = w + (i + 0.5) * dx, y = s + (j + 0.5) * dy;
                if (has(x, y)) { add(land, keyAt(x, y), cell); km2 += cell; }
            }
        }
        const [most, share] = [...land].sort((a, b) => b[1] - a[1])[0] ?? [];
        const clear = share >= CLEAR * km2 ? most : undefined, large = km2 >= LARGE_KM2;
        const [voted, ...others] = votes.keys();
        const key = !voted ? (large ? undefined : clear) : others.length || (large && voted !== clear && seatKeys.has(most)) ? undefined : voted;
        if (!key || !seatKeys.has(key) || (edge.size === 1 && land.size <= 1 && edge.has(key))) continue;
        whole.push({ type: 'Feature', properties: { key }, geometry: { type: 'MultiPolygon', coordinates: village } });
    }
    return whole;
}

/** Pieces of a seat smaller than this, with fewer than 2 of its stations, are drawing noise and go to a neighbour. */
const NOISE_KM2 = 8;

/**
 * How far a line may move when it is thinned, in metres. Village outlines are so fine that the maps would be nine times as large
 * to download. The edge of the state is thinned too, but then cut to the state again, and what is missing there filled in by
 * lib/fill-gaps.mjs, so it stays exact.
 */
const DETAIL_M = 80;

/**
 * The most a station at odds with the map can claim, in km, or one at the edge of a town could take all the forest behind it.
 * Beyond it the map's line is the better guess: hidden stations in nine states of hills and desert fell in their own seat as often
 * with 5 km as with no limit, or more often, and less often with 2. There is no limit where the map has the land in no seat (the
 * Rann of Kutch).
 */
const CLAIM_KM = 5;

/** How far a station speaks for the land around it where the map has a seat without stations, in km. */
const REACH_KM = 3;

/** The part of a cell (a closed convex ring, in km) at most `km` from its station, by cutting it along 24 sides around the station. */
function within(ring, { x: cx, y: cy }, km) {
    if (ring.every(([x, y]) => Math.hypot(x - cx, y - cy) <= km)) return ring;
    let left = ring.slice(1);
    for (let side = 0; side < 24; side++) {
        const [ux, uy] = [Math.cos((side * Math.PI) / 12), Math.sin((side * Math.PI) / 12)], over = ([x, y]) => (x - cx) * ux + (y - cy) * uy - km;
        left = left.flatMap((a, i) => {
            const b = left[(i + 1) % left.length], [p, q] = [over(a), over(b)], keep = p <= 0 ? [a] : [];
            return p <= 0 === q <= 0 ? keep : [...keep, [a[0] + ((b[0] - a[0]) * p) / (p - q), a[1] + ((b[1] - a[1]) * p) / (p - q)]];
        });
    }
    return [...left, left[0]];
}

/** The sites, leaving out each that is within 50 m of one already taken: cells of points that close cannot be worked out. */
function apart(sites) {
    const D = 0.05, taken = new Map();
    return sites.filter(q => {
        const X = Math.floor(q.x / D), Y = Math.floor(q.y / D);
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
            const o = taken.get(`${X + i},${Y + j}`);
            if (o && Math.hypot(o.x - q.x, o.y - q.y) < D) return false;
        }
        taken.set(`${X},${Y}`, q);
        return true;
    });
}

/**
 * @param {{ seats: GeoJSON.FeatureCollection, own: GeoJSON.FeatureCollection, places: { x: number, y: number, acNo: number }[], thin: number[], propsOf: (acNo: number) => object, villages: AsyncIterable<number[][][][]> }} input
 *   seats: covering the state, with key and acNo; own: the state; propsOf: a seat's properties, also if `seats` lacks it;
 *   villages: the polygons of each village and town.
 * @returns the seats redrawn, with gaps where noise was taken out (lib/fill-gaps.mjs closes them).
 */
export async function redrawSeats({ seats, own, places, thin, propsOf, villages }) {
    const at = featureAt(seats.features);
    const near = nearestOf(places);
    const seatKeys = new Set(places.map(p => propsOf(p.acNo).key)); // not the shapes the map has in no seat
    for (const p of places) p.agrees = at(p.x, p.y)?.acNo === p.acNo;
    const inState = featureAt(own.features);
    const odd = p => {
        if (!p.agrees) return true;
        const around = near(p.x, p.y, 9);
        return around.filter(o => o.agrees).length < 0.85 * around.length;
    };

    const reach = p => { const o = near(p.x, p.y, 12, p).filter(q => q.acNo === p.acNo)[2]; return o ? Math.hypot((o.x - p.x) * Math.cos((p.y * Math.PI) / 180), o.y - p.y) * 111.2 : 0.5; };

    // Cells are worked out in km on a plane around the state's middle.
    const lat = places.reduce((t, p) => t + p.y, 0) / places.length, lng = places.reduce((t, p) => t + p.x, 0) / places.length;
    const kx = 111.32 * Math.cos((lat * Math.PI) / 180), ky = 110.8;
    const sites = apart(places.map(p => ({ p, x: (p.x - lng) * kx, y: (p.y - lat) * ky })));
    const w = Math.max(...sites.map(q => Math.abs(q.x))) + 100, h = Math.max(...sites.map(q => Math.abs(q.y))) + 100;
    const voronoi = Delaunay.from(sites, q => q.x, q => q.y).voronoi([-w, -h, w, h]);
    const rings = sites.map((_, i) => voronoi.cellPolygon(i));
    const area = rings.reduce((t, r) => t + Math.abs((r ?? []).reduce((u, [x, y], i) => u + (i ? r[i - 1][0] * y - x * r[i - 1][1] : 0), 0) / 2), 0);
    if (Math.abs(area / (4 * w * h) - 1) > 1e-6) throw new Error(`The cells of the polling stations overlap or leave gaps (${area} of ${4 * w * h} km2)`);
    const cells = sites.flatMap(({ p }, i) => (!rings[i] || !odd(p) || (!p.agrees && !inState(p.x, p.y)) ? [] : [{
        type: 'Feature', properties: { key: propsOf(p.acNo).key }, geometry: { type: 'Polygon', coordinates: [within(rings[i], sites[i], seatKeys.has(at(p.x, p.y)?.key) ? CLAIM_KM : Infinity).map(([x, y]) => [x / kx + lng, y / ky + lat])] },
    }]));

    const inThin = p => { const n = at(p.x, p.y)?.acNo; return thin.includes(n) ? n : undefined; };
    const [total, over] = [new Map(), new Map()];
    for (const p of places) {
        total.set(p.acNo, (total.get(p.acNo) ?? 0) + 1);
        const k = `${p.acNo}>${inThin(p)}`;
        over.set(k, (over.get(k) ?? 0) + 1);
    }
    // The land close around each such station, for where the map has a seat without stations.
    const close = sites.flatMap(({ p }) => (p.agrees || !inThin(p) || over.get(`${p.acNo}>${inThin(p)}`) < 0.1 * total.get(p.acNo) ? [] : [{
        type: 'Feature', properties: { key: propsOf(p.acNo).key }, geometry: { type: 'Polygon', coordinates: [Array.from({ length: 25 }, (_, i) => {
            const a = ((i % 24) * Math.PI) / 12, km = Math.max(0.2, Math.min(REACH_KM, reach(p)));
            return [p.x + (km * Math.sin(a)) / kx, p.y + (km * Math.cos(a)) / ky];
        })] },
    }]));
    const spared = seats.features.filter(f => thin.includes(f.properties.acNo));
    const keyed = fc => JSON.stringify({ type: 'FeatureCollection', features: fc.features.map(f => ({ type: 'Feature', properties: { key: f.properties.key }, geometry: f.geometry })) });
    const ownKeyed = keyed({ features: own.features.map(f => ({ ...f, properties: { key: f.properties.slug } })) });
    const out = await mapshaper.applyCommands([
        '-i seats.json name=seats -i cells.json name=cells -i own.json name=own',
        '-dissolve2 target=cells key',
        '-clip target=cells own',
        ...(spared.length && close.length ? [
            '-i spared.json name=spared -i close.json name=close -dissolve2 target=close',
            '-clip target=cells close + name=inreach', '-erase target=cells source=spared',
            '-merge-layers target=cells,inreach force name=cells', '-dissolve2 target=cells key',
        ] : spared.length ? ['-i spared.json name=spared', '-erase target=cells source=spared'] : []),
        '-filter target=cells "this.area > 0"',
        '-erase target=seats cells',
        '-merge-layers target=seats,cells force name=all',
        '-filter target=all "this.area > 0"',
        '-dissolve2 target=all key',
        '-o target=all all.json format=geojson',
    ].join(' '), { 'seats.json': keyed(seats), 'spared.json': keyed({ features: spared }), 'close.json': JSON.stringify({ type: 'FeatureCollection', features: close }), 'cells.json': JSON.stringify({ type: 'FeatureCollection', features: cells }), 'own.json': ownKeyed });

    const whole = await wholeVillages(JSON.parse(out['all.json']).features, villages, places, propsOf, seatKeys);
    const cut = await mapshaper.applyCommands([
        '-i all.json name=all',
        ...(whole.length ? [
            '-i villages.json name=villages -dissolve2 target=villages key', '-i own.json name=own', '-clip target=villages own', '-erase target=all source=villages',
            '-merge-layers target=all,villages force name=all', '-filter target=all "this.area > 0"', '-dissolve2 target=all key',
        ] : []),
        '-explode target=all',
        '-each target=all "km2 = this.area / 1e6"',
        '-o target=all pieces.json format=topojson no-quantization',
        '-o target=all flat.json format=geojson',
    ].join(' '), {
        'all.json': out['all.json'], 'villages.json': JSON.stringify({ type: 'FeatureCollection', features: whole }),
        'own.json': ownKeyed,
    });
    const pieces = JSON.parse(cut['flat.json']).features;
    const topo = JSON.parse(cut['pieces.json']);
    const arcs = Object.values(topo.objects)[0].geometries.map(g => (g.arcs ?? []).flat(g.type === 'MultiPolygon' ? 2 : 1).map(a => (a < 0 ? ~a : a)));
    const users = topo.arcs.map(() => 0);
    for (const list of arcs) for (const a of list) users[a]++;

    const pieceAt = featureAt(pieces.map((f, i) => ({ geometry: f.geometry, properties: { i, key: f.properties.key } })));
    const held = pieces.map(() => 0);
    for (const p of places) { const q = pieceAt(p.x, p.y); if (q && q.key === propsOf(p.acNo).key) held[q.i]++; }
    const main = new Map();
    pieces.forEach((f, i) => { const b = main.get(f.properties.key); if (b === undefined || held[b] < held[i] || (held[b] === held[i] && pieces[b].properties.km2 < f.properties.km2)) main.set(f.properties.key, i); });
    const thinKeys = new Set(thin.map(n => propsOf(n)?.key));
    const share = topo.arcs.map(a => a.reduce((t, [x, y], i) => t + (i ? Math.hypot(x - a[i - 1][0], y - a[i - 1][1]) : 0), 0));
    const kept = pieces.flatMap((f, i) => {
        const { key, km2 } = f.properties;
        if (main.get(key) === i || thinKeys.has(key) || held[i] >= 2) return [f];
        const beside = new Map();
        if (!held[i] && held[main.get(key)] >= 10) for (const [j, list] of arcs.entries()) {
            if (j === i || !thinKeys.has(pieces[j].properties.key)) continue;
            const edge = list.filter(a => arcs[i].includes(a)).reduce((t, a) => t + share[a], 0);
            if (edge) beside.set(pieces[j].properties.key, (beside.get(pieces[j].properties.key) ?? 0) + edge);
        }
        if (beside.size) return [{ ...f, properties: { ...f.properties, key: [...beside].sort((a, b) => b[1] - a[1])[0][0] } }];
        // An island shares no edge with another piece: it is where the map has it, not noise.
        return km2 >= NOISE_KM2 || !arcs[i].some(a => users[a] > 1) ? [f] : [];
    });
    const props = new Map(seats.features.map(f => [f.properties.key, f.properties]));
    for (const p of places) { const q = propsOf(p.acNo); if (!props.has(q.key)) props.set(q.key, q); }
    const joined = await mapshaper.applyCommands(`-i kept.json name=kept -dissolve2 key -simplify dp interval=${DETAIL_M} keep-shapes -clean -i own.json name=own -clip target=kept own -o target=kept out.json format=geojson`, {
        'kept.json': JSON.stringify({ type: 'FeatureCollection', features: kept }), 'own.json': ownKeyed,
    });
    const features = JSON.parse(joined['out.json']).features.map(f => ({ ...f, properties: { ...props.get(f.properties.key) } }));
    return { seats: { type: 'FeatureCollection', features }, changed: cells.length, noise: pieces.length - kept.length };
}
