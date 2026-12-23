/**
 * The outlines of a state's villages and towns (about 640,000 in all).
 *
 * Sources, both in ramSeraph's collection (lib/open-maps.mjs): the Survey of India's village map, and for the states it
 * mostly lacks, the government's Local Government Directory. Neither has villages of Arunachal Pradesh, Manipur,
 * Meghalaya, Mizoram, Nagaland or Jammu & Kashmir. The directory's file gives each village an assembly seat number too.
 * Do not use it: it was read off the seat map we correct, and is as wrong (Haryana: right for 92% of villages, ours for 99%).
 */
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { openMapRows } from './open-maps.mjs';
import { featureAt } from './redraw-seats.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const SURVEY = ['indian_admin_boundaries/villages/SOI_villages.parquet', '581900545a64f744d6208120e162992a7427071bd54e2b18d7d31c084e095de3'];
const DIRECTORY = ['indian_admin_boundaries/villages/LGD_Villages.parquet', 'a63d22fb5de46e9e08b60fa4270072352550b9ca1fe2a63a283ef0f362edcaa4'];
const FROM_DIRECTORY = ['rajasthan', 'tripura'];

/** Well-known binary to polygons, to 4 decimals (11 m), which is as fine as we publish. */
function polygonsOf(bytes) {
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let o = 0;
    const read = () => {
        const le = d.getUint8(o) === 1, type = d.getUint32(o + 1, le), kind = type % 1000, size = 8 * (2 + [0, 1, 1, 2][Math.floor(type / 1000)]);
        const count = d.getUint32(o + 5, le);
        o += 9;
        if (kind === 6 || kind === 7) return Array.from({ length: count }, read).flat();
        if (kind !== 3) throw new Error(`geometry type ${type} is not a polygon`);
        const rings = Array.from({ length: count }, () => {
            const ring = [], n = d.getUint32(o, le);
            o += 4;
            for (let i = 0; i < n; i++, o += size) {
                const x = Math.round(d.getFloat64(o, le) * 1e4) / 1e4, y = Math.round(d.getFloat64(o + 8, le) * 1e4) / 1e4, last = ring.at(-1);
                if (!last || last[0] !== x || last[1] !== y) ring.push([x, y]);
            }
            return ring;
        });
        return rings[0]?.length > 3 ? [rings.filter(r => r.length > 3)] : [];
    };
    return read();
}

/** Reads one file once, and keeps a file of polygons for each state. */
async function split([path, sha256]) {
    const dir = resolve(ROOT, 'temp/geo/villages', sha256.slice(0, 12));
    if (existsSync(dir)) return dir;
    const stateAt = featureAt(JSON.parse(readFileSync(resolve(ROOT, 'public/geo/in/states.geojson'), 'utf8')).features);
    mkdirSync(`${dir}.part`, { recursive: true });
    const files = new Map();
    for await (const { geometry } of openMapRows(path, sha256)) {
        const polygons = geometry ? polygonsOf(geometry) : [];
        if (!polygons.length) continue;
        const ring = polygons.reduce((a, b) => (b[0].length > a[0].length ? b : a))[0];
        const slug = [0, 1 / 3, 2 / 3].map(q => stateAt(...ring[Math.floor(q * ring.length)])?.slug).find(Boolean);
        if (!slug) continue;
        if (!files.has(slug)) files.set(slug, createWriteStream(resolve(`${dir}.part`, `${slug}.ndjson`)));
        if (!files.get(slug).write(JSON.stringify(polygons) + '\n')) await once(files.get(slug), 'drain');
    }
    for (const f of files.values()) { f.end(); await once(f, 'close'); }
    renameSync(`${dir}.part`, dir);
    return dir;
}

/** Each village or town of a state: its polygons. Yields nothing for a state no source has. */
export async function* villagesOf(state) {
    const file = resolve(await split(FROM_DIRECTORY.includes(state) ? DIRECTORY : SURVEY), `${state}.ndjson`);
    if (!existsSync(file)) return;
    for await (const line of createInterface({ input: createReadStream(file) })) yield JSON.parse(line);
}
