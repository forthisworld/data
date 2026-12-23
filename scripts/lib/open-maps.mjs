/**
 * Reads a map file of ramSeraph's collections of Indian government maps, each pinned by its sha256.
 *
 * https://github.com/ramSeraph/indian_admin_boundaries and https://github.com/ramSeraph/indian_facilities: CC0 1.0,
 * with the wish that DataMeet and the government source be named, which public/geo/in/ATTRIBUTION.md does.
 */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { asyncBufferFromFile, parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';

const CACHE = resolve(import.meta.dirname, '../../temp/geo/base');

/**
 * @param {string} path  <collection>/<release>/<file>.parquet
 * @param {string} sha256
 * @param {string[]} columns  the columns wanted, besides geometry
 * @returns {Promise<object[]>} one row a shape: the columns, and `geometry` as GeoJSON
 */
export async function openMap(path, sha256, columns) {
    const [collection, release, name] = path.split('/');
    const file = resolve(CACHE, name);
    mkdirSync(CACHE, { recursive: true });
    if (!existsSync(file)) {
        const url = `https://github.com/ramSeraph/${collection}/releases/download/${release}/${name}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${url}: ${res.status}`);
        await pipeline(Readable.fromWeb(res.body), createWriteStream(`${file}.part`));
        renameSync(`${file}.part`, file);
    }
    const sum = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (sum !== sha256) throw new Error(`${name} is not the file we checked (sha256 ${sum}). Look at what changed, then update its sha256.`);
    return parquetReadObjects({ file: await asyncBufferFromFile(file), compressors, columns: [...columns, 'geometry'] });
}
