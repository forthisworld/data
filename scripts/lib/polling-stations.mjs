/**
 * Where people of each assembly seat vote: 905,000 polling stations with a position and a seat number.
 *
 * Source: the Election Commission's list of polling stations of 2017, read from psleci.nic.in by Aaron Rudkin and
 * published by ramSeraph's indian_facilities (CC0 1.0, https://github.com/ramSeraph/indian_facilities/releases/tag/elections).
 * The seats have not changed since, except in Jammu & Kashmir (2022) and Assam (2023): do not use it there.
 *
 * Officials typed the positions, one seat or district at a time, so some are wrong, and often wrong together:
 *   - latitude and longitude swapped (all of Bihar);
 *   - minutes typed as decimals, 23°47' as 23.47 (about 24,000 stations, most in Jharkhand and Madhya Pradesh). A
 *     station is read that way only if both numbers can be minutes, and either its whole seat was typed that way (see
 *     typedAsMinutes) or it lies outside its seat as typed, among stations of other seats, and inside it so.
 *   - a seat's stations all in the wrong place (Gingee's, 50 km off). One is used only within 15 km of its seat.
 *   - single stations in the wrong place. One is used only if at least half of the 8 nearest vote in the same seat.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openMap } from './open-maps.mjs';

const SHA256 = 'cdb688846a9362b59d484f9e33a360b0f14ad5a5f6e423fce089e7347c9774da';
const CACHE = resolve(import.meta.dirname, '../../temp/geo/ps');

const STATE = { orissa: 'odisha', uttaranchal: 'uttarakhand', pondicherry: 'puducherry', 'nct-of-delhi': 'delhi', 'nct-delhi': 'delhi' };
const slugOf = s => { const x = s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]+/g, '-').replace(/^-|-$/g, ''); return STATE[x] ?? x; };

/** Every station of every state, as typed: { state: [[lng, lat, seat number, district]] }. */
let all;
async function readAll() {
    const small = resolve(CACHE, `${SHA256.slice(0, 12)}-districts.json`);
    if (existsSync(small)) return JSON.parse(readFileSync(small, 'utf8'));
    const rows = await openMap('indian_facilities/elections/ECI_PollingStations_2017.parquet', SHA256, ['State', 'District', 'ACCode']);
    const out = {};
    for (const r of rows) {
        const [a, b] = r.geometry.coordinates;
        // India lies between 68 and 98 degrees east and 6 and 38 north, so the larger number is the longitude.
        (out[slugOf(r.State)] ??= []).push([Math.max(a, b), Math.min(a, b), Number(r.ACCode), r.District]);
    }
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(small, JSON.stringify(out));
    return out;
}

const asMinutes = [
    v => { const d = Math.floor(v), m = (v - d) * 100, mm = Math.floor(m + 1e-6), s = (m - mm) * 100; return d + mm / 60 + Math.min(s, 59) / 3600; },
    v => { const d = Math.floor(v); return d + ((v - d) * 100) / 60; },
];

const canBeMinutes = ([x, y]) => x % 1 < 0.6 && y % 1 < 0.6;
/**
 * The seats whose officials typed minutes as decimals: of the stations that can be read so, more lie in the seat read
 * as minutes than as typed. Where the map itself is wrong that says little, so a seat of which fewer than 6 in 10 fit as
 * typed also counts if it is true of most seats of its district: officials of a district typed alike (Giridih, whose
 * own town was 5 km outside it on the map).
 */
function typedAsMinutes(stations, inSeat) {
    const seats = [...Map.groupBy(stations, p => p[2])].map(([acNo, list]) => {
        const able = list.filter(canBeMinutes);
        const typed = able.filter(([x, y]) => inSeat(x, y, acNo)).length;
        const minutes = able.filter(([x, y]) => asMinutes.some(f => inSeat(f(x), f(y), acNo))).length;
        return { acNo, district: list[0][3], able: able.length >= 0.8 * list.length, minutes: minutes > typed, fits: typed >= 0.6 * able.length };
    });
    const districts = Map.groupBy(seats, s => s.district);
    return new Set(seats.filter(s => s.able && (s.minutes || (!s.fits && districts.get(s.district).filter(o => o.minutes).length * 2 > districts.get(s.district).length))).map(s => s.acNo));
}

const FAR_KM = 15;
const CELL = 0.02;
/** The k places nearest to a point, nearest first. Places further than about 15 km are not looked for. */
export function nearestOf(places) {
    const grid = new Map();
    for (const p of places) {
        const k = `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(p);
    }
    return (x, y, k, except) => {
        const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), cos = Math.cos((y * Math.PI) / 180);
        let near = [];
        for (let r = 1; r <= 8; r++) {
            near = [];
            for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (const p of grid.get(`${cx + i},${cy + j}`) ?? []) {
                if (p === except) continue;
                const d = Math.hypot((p.x - x) * cos, p.y - y);
                if (d <= r * CELL * 0.9) near.push([d, p]);
            }
            if (near.length >= k) break;
        }
        return near.sort((a, b) => a[0] - b[0]).slice(0, k).map(n => n[1]);
    };
}

/**
 * The places of a state where stations stand that can be believed.
 * @param {(x: number, y: number, acNo: number) => boolean} inSeat  whether our map puts a point in a seat, as far as it can tell
 * @param {(x: number, y: number, acNo: number) => number} kmFrom  how far a point is from a seat on our map
 * @returns {Promise<{ places: { x: number, y: number, acNo: number }[], misread: number, dropped: number, thin: number[] } | undefined>}
 *   thin: seats with too few places we can believe to say where they are.
 */
export async function pollingPlaces(state, inSeat, kmFrom, seatNos) {
    all ??= await readAll();
    if (!all[state]) return undefined;
    let misread = 0;
    const minutes = typedAsMinutes(all[state], inSeat);
    // As typed, a station that stands among others of its seat and near the seat is right, and our map wrong (Bomdila).
    // Not in a district with a seat typed as minutes: there, stations typed so also stand among each other.
    const inMinutes = new Set(all[state].filter(p => minutes.has(p[2])).map(p => p[3]));
    const near8 = nearestOf([...new Map(all[state].map(([x, y, acNo]) => [`${x.toFixed(4)},${y.toFixed(4)},${acNo}`, { x, y, acNo }])).values()]);
    const amongItsOwn = (x, y, acNo) => {
        const n = near8(x, y, 9);
        return n.filter(o => o.acNo === acNo).length > n.length / 2 && kmFrom(x, y, acNo) <= FAR_KM;
    };
    const at = new Map();
    for (let [x, y, acNo, district] of all[state]) {
        if (canBeMinutes([x, y]) && (minutes.has(acNo) || !inSeat(x, y, acNo))) {
            const read = asMinutes.find(f => inSeat(f(x), f(y), acNo));
            if (minutes.has(acNo) || (read && (inMinutes.has(district) || !amongItsOwn(x, y, acNo)))) { const f = read ?? asMinutes[0]; x = f(x); y = f(y); misread++; }
        }
        const k = `${x.toFixed(4)},${y.toFixed(4)}`;
        if (!at.has(k)) at.set(k, { x, y, seats: new Map() });
        const { seats } = at.get(k);
        seats.set(acNo, (seats.get(acNo) ?? 0) + 1);
    }
    // One entry a place: the seat most of its stations are of.
    const places = [...at.values()].map(({ x, y, seats }) => ({ x, y, acNo: [...seats].sort((a, b) => b[1] - a[1])[0][0] }));
    const near = nearestOf(places);
    const believed = places.filter(p => {
        if (!inSeat(p.x, p.y, p.acNo) && kmFrom(p.x, p.y, p.acNo) > FAR_KM) return false;
        const n = near(p.x, p.y, 8, p);
        return n.length >= 4 && n.filter(o => o.acNo === p.acNo).length * 2 >= n.length;
    });
    const count = list => { const m = new Map(); for (const p of list) m.set(p.acNo, (m.get(p.acNo) ?? 0) + 1); return m; };
    const had = count(places), has = count(believed);
    const thin = seatNos.filter(n => (has.get(n) ?? 0) < 10 || has.get(n) < 0.3 * had.get(n));
    return { places: believed, misread, dropped: places.length - believed.length, thin };
}
