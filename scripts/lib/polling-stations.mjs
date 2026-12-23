/**
 * Where people of each assembly seat vote: polling stations with a position and a seat number, from six lists.
 *
 * All are in ramSeraph's indian_facilities (CC0 1.0, https://github.com/ramSeraph/indian_facilities/releases/tag/elections):
 * the Election Commission's lists of 2014 and 2017 for the whole country, and lists of Andhra Pradesh with Telangana (2014),
 * Punjab (2020), Bihar (2025) and Manipur. The seats have not changed since 2014, except in Jammu & Kashmir (2022) and
 * Assam (2023): do not use the lists there.
 *
 * Officials typed the positions, one seat or district at a time, so some are wrong, and often wrong together:
 *   - latitude and longitude swapped (all of Bihar in 2017);
 *   - minutes typed as decimals, 23°47' as 23.47 (most in Jharkhand, Madhya Pradesh and Uttarakhand). A
 *     station is read that way only if both numbers can be minutes, and either its whole seat was typed that way (see
 *     typedAsMinutes) or it lies outside its seat as typed, among stations of other seats, and inside it so.
 *   - latitudes filled in by a formula, a degree too far south (most of Haridwar district). Stations outside the state do
 *     not count when we ask whether enough of a seat's can be believed.
 *   - a seat's stations all in the wrong place (Gingee's, 50 km off). One is used only within 15 km of its seat.
 *   - single stations in the wrong place. One is used only if at least half of the 8 nearest vote in the same seat,
 *     in its own list and again among the stations of all lists.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { openMap } from './open-maps.mjs';

const CACHE = resolve(import.meta.dirname, '../../temp/geo/ps');

const STATE = { orissa: 'odisha', uttaranchal: 'uttarakhand', pondicherry: 'puducherry', 'nct-of-delhi': 'delhi', 'nct-delhi': 'delhi' };
const slugOf = s => { const x = s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]+/g, '-').replace(/^-|-$/g, ''); return STATE[x] ?? x; };
/** Until June 2014 Andhra Pradesh's seats were 1 to 294: 1 to 119 are Telangana's now, with the same numbers. */
const undivided = n => (n <= 119 ? ['telangana', n] : ['andhra-pradesh', n - 119]);

/** Each list: its file, sha256, columns, and what a row says: [state, seat number, district]. */
const LISTS = [
    ['ECI_PollingStations_2017', 'cdb688846a9362b59d484f9e33a360b0f14ad5a5f6e423fce089e7347c9774da', ['State', 'District', 'ACCode'], r => [slugOf(r.State), Number(r.ACCode), r.District]],
    ['ECI_PollingStations_2014', '8aefc087f47f641032f148ae6c59cea5af071d6c551764d94d34991f46584819', ['state', 'district_n', 'ac'],
        r => { const s = slugOf(r.state), n = Number(r.ac); return [...(s === 'andhra-pradesh' ? undivided(n) : [s, n]), r.district_n]; }],
    ['Bhuvan_AP_PollingStations_2014', '6afb1f0d4b7a159ef66c2dbb385b8c5ca24689131604dd215cde261197694121', ['dist_name_', 'AC_PARTS_SSR2014_AC_NO'], r => [...undivided(Number(r.AC_PARTS_SSR2014_AC_NO)), r.dist_name_]],
    ['Bhuvan_Punjab_PollingStations_2020', 'f5a26c1c359d783bb7e896ef6622dc0ee2317d227f257c01df8c692563d5bfc4', ['AC_No____N'], r => ['punjab', parseInt(r.AC_No____N, 10), '']],
    ['Bihar_PollingStations_2025', 'f8d2e5c1544b191d0912cf5de9f8cbaba8bc6fb6bdbc878a858d23b6ef156529', ['district', 'ac'], r => ['bihar', parseInt(r.ac, 10), r.district]],
    ['NESDR_Manipur_PollingStations', '6b53462f8b9e320e2ff342efe724cbdf77e875391c7105a2d1d32d101ca4c475', ['dist_name', 'ac_no'], r => ['manipur', Number(r.ac_no), r.dist_name]],
];

/** A state's stations as typed: { list: [[lng, lat, seat number, district]] }. Read from the lists once, then kept a file a state. */
async function stationsOf(state) {
    const dir = resolve(CACHE, createHash('sha256').update(JSON.stringify(LISTS.map(l => l[1]))).digest('hex').slice(0, 12));
    if (!existsSync(dir)) {
        const out = {};
        for (const [name, sha256, columns, says] of LISTS) {
            for (const r of await openMap(`indian_facilities/elections/${name}.parquet`, sha256, columns)) {
                const [a, b] = r.geometry?.coordinates ?? [];
                // India lies between 68 and 98 degrees east and 6 and 38 north, so the larger number is the longitude.
                const lng = Math.max(a, b), lat = Math.min(a, b), [of, acNo, district] = says(r);
                if (!(acNo > 0 && lng > 68 && lng < 98 && lat > 6 && lat < 38)) continue;
                ((out[of] ??= {})[name] ??= []).push([lng, lat, acNo, district ?? '']);
            }
        }
        mkdirSync(`${dir}.part`, { recursive: true });
        for (const [of, lists] of Object.entries(out)) writeFileSync(resolve(`${dir}.part`, `${of}.json`), JSON.stringify(lists));
        renameSync(`${dir}.part`, dir);
    }
    const file = resolve(dir, `${state}.json`);
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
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

const halfAgree = (p, near) => {
    const n = near(p.x, p.y, 8, p);
    return n.length >= 4 && n.filter(o => o.acNo === p.acNo).length * 2 >= n.length;
};

/** One entry a place, with the seat most of its stations are of. */
function placesOf(stations) {
    const at = new Map();
    for (const { x, y, acNo } of stations) {
        const k = `${x.toFixed(4)},${y.toFixed(4)}`;
        if (!at.has(k)) at.set(k, { x, y, seats: new Map() });
        const { seats } = at.get(k);
        seats.set(acNo, (seats.get(acNo) ?? 0) + 1);
    }
    return [...at.values()].map(({ x, y, seats }) => ({ x, y, acNo: [...seats].sort((a, b) => b[1] - a[1])[0][0] }));
}

/** The places of one list that can be believed, with positions typed as minutes read as minutes. */
function believable(stations, inSeat, kmFrom) {
    let misread = 0;
    const minutes = typedAsMinutes(stations, inSeat);
    // As typed, a station that stands among others of its seat and near the seat is right, and our map wrong (Bomdila).
    // Not in a district with a seat typed as minutes: there, stations typed so also stand among each other.
    const inMinutes = new Set(stations.filter(p => minutes.has(p[2])).map(p => p[3]));
    const near8 = nearestOf(placesOf(stations.map(([x, y, acNo]) => ({ x, y, acNo }))));
    const amongItsOwn = (x, y, acNo) => {
        const n = near8(x, y, 9);
        return n.filter(o => o.acNo === acNo).length > n.length / 2 && kmFrom(x, y, acNo) <= FAR_KM;
    };
    const places = placesOf(stations.map(([x, y, acNo, district]) => {
        if (canBeMinutes([x, y]) && (minutes.has(acNo) || !inSeat(x, y, acNo))) {
            const read = asMinutes.find(f => inSeat(f(x), f(y), acNo));
            if (minutes.has(acNo) || (read && (inMinutes.has(district) || !amongItsOwn(x, y, acNo)))) { const f = read ?? asMinutes[0]; x = f(x); y = f(y); misread++; }
        }
        return { x, y, acNo };
    }));
    const near = nearestOf(places);
    return { places, misread, believed: places.filter(p => (inSeat(p.x, p.y, p.acNo) || kmFrom(p.x, p.y, p.acNo) <= FAR_KM) && halfAgree(p, near)) };
}

/**
 * The places of a state where stations stand that can be believed.
 * @param {(x: number, y: number, acNo: number) => boolean} inSeat  whether our map puts a point in a seat, as far as it can tell
 * @param {(x: number, y: number, acNo: number) => number} kmFrom  how far a point is from a seat on our map
 * @param {{ skip?: string[], hide?: (p: { x: number, y: number }) => boolean, inState?: (x: number, y: number) => boolean }} [options]  inState: whether a
 *   point is in the state. To test the map: skip, lists to leave out; hide, places to return in `hidden` and not in `places`
 * @returns {Promise<{ places: { x: number, y: number, acNo: number }[], misread: number, dropped: number, thin: number[] } | undefined>}
 *   thin: seats with too few places we can believe to say where they are.
 */
export async function pollingPlaces(state, inSeat, kmFrom, seatNos, { skip = [], hide, inState = () => true } = {}) {
    const lists = Object.entries(await stationsOf(state)).filter(([name]) => !skip.includes(name)).map(([, stations]) => believable(stations.filter(s => s[2] <= seatNos.length), inSeat, kmFrom));
    if (!lists.length) return undefined;
    const pooled = placesOf(lists.flatMap(l => l.believed));
    const near = nearestOf(pooled);
    const believed = pooled.filter(p => halfAgree(p, near));
    const has = Map.groupBy(believed, p => p.acNo);
    const typed = lists.map(l => Map.groupBy(l.places.filter(p => inState(p.x, p.y)), p => p.acNo));
    const thin = seatNos.filter(n => (has.get(n)?.length ?? 0) < 10 || has.get(n).length < 0.3 * Math.max(...typed.map(t => t.get(n)?.length ?? 0)));
    const hidden = hide ? believed.filter(hide) : [];
    return { places: hide ? believed.filter(p => !hide(p)) : believed, hidden, misread: lists.reduce((t, l) => t + l.misread, 0), dropped: lists.reduce((t, l) => t + l.places.length - l.believed.length, 0) + pooled.length - believed.length, thin };
}
