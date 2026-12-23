/**
 * Corrects assembly seat lines with polling stations (lib/polling-stations.mjs).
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
 * Tested by hiding a fifth of the stations and drawing from the rest (23 December 2026): the map as it was put 92.3%
 * of the hidden ones in their seat, the corrected map 98.3%, and every state did better.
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

/** Pieces of a seat smaller than this, with fewer than 2 of its stations, are drawing noise and go to a neighbour. */
const NOISE_KM2 = 8;

/** How far a station speaks for the land around it where the map has a seat without stations, in km. */
const REACH_KM = 3;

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
 * @param {{ seats: GeoJSON.FeatureCollection, own: GeoJSON.FeatureCollection, places: { x: number, y: number, acNo: number }[], thin: number[], propsOf: (acNo: number) => object }} input
 *   seats: covering the state, with key and acNo; own: the state; propsOf: a seat's properties, also if `seats` lacks it.
 * @returns the seats redrawn, with gaps where noise was taken out (lib/fill-gaps.mjs closes them).
 */
export async function redrawSeats({ seats, own, places, thin, propsOf }) {
    const at = featureAt(seats.features);
    const near = nearestOf(places);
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
        type: 'Feature', properties: { key: propsOf(p.acNo).key }, geometry: { type: 'Polygon', coordinates: [rings[i].map(([x, y]) => [x / kx + lng, y / ky + lat])] },
    }]));
    if (!cells.length) return { seats, changed: 0 };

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
        '-explode target=all',
        '-each target=all "km2 = this.area / 1e6"',
        '-o target=all pieces.json format=topojson no-quantization',
        '-o target=all flat.json format=geojson',
    ].join(' '), { 'seats.json': keyed(seats), 'spared.json': keyed({ features: spared }), 'close.json': JSON.stringify({ type: 'FeatureCollection', features: close }), 'cells.json': JSON.stringify({ type: 'FeatureCollection', features: cells }), 'own.json': keyed({ features: own.features.map(f => ({ ...f, properties: { key: f.properties.slug } })) }) });

    const pieces = JSON.parse(out['flat.json']).features;
    const topo = JSON.parse(out['pieces.json']);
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
    const joined = await mapshaper.applyCommands('-i kept.json -dissolve2 key -o out.json format=geojson', { 'kept.json': JSON.stringify({ type: 'FeatureCollection', features: kept }) });
    const features = JSON.parse(joined['out.json']).features.map(f => ({ ...f, properties: { ...props.get(f.properties.key) } }));
    return { seats: { type: 'FeatureCollection', features }, changed: cells.length, noise: pieces.length - kept.length };
}
