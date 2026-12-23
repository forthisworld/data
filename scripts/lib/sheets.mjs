/**
 * The first sheet of an Excel file as rows of cells:  readSheet(buffer) → [[text | number | undefined, …], …]
 *
 * Reads the two formats the Election Commission publishes, .xlsx (zipped XML) and .xls (BIFF8 in an OLE file), and
 * only what a table needs: text and numbers by position. A formula gives its stored result; dates and
 * styles are ignored. Pure, no I/O.
 */
import { inflateRawSync } from 'node:zlib';

export function readSheet(buf) {
    if (buf.readUInt32LE(0) === 0x04034b50) return readXlsx(buf);
    if (buf.readUInt32BE(0) === 0xd0cf11e0) return readXls(buf);
    throw new Error(`not an Excel file (starts with "${buf.toString('latin1', 0, 20)}")`);
}

// ---------- .xlsx ----------
function unzip(buf) {
    let end = buf.length - 22;
    while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < 0) throw new Error('zip: no directory');
    const files = new Map();
    let at = buf.readUInt32LE(end + 16);
    for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
        const [method, size, nameLen, extra, comment, local] = [buf.readUInt16LE(at + 10), buf.readUInt32LE(at + 20), buf.readUInt16LE(at + 28), buf.readUInt16LE(at + 30), buf.readUInt16LE(at + 32), buf.readUInt32LE(at + 42)];
        const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
        files.set(name, () => {
            const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
            const data = buf.subarray(from, from + size);
            // Some writers put every tag in a namespace: <x:row> is <row>.
            return (method === 0 ? data : inflateRawSync(data)).toString('utf8').replace(/<(\/?)x:/g, '<$1');
        });
        at += 46 + nameLen + extra + comment;
    }
    return files;
}
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(Number(e[1] === 'x' ? `0${e.slice(1)}` : e.slice(1))) : ENTITY[e] ?? m));
const texts = xml => decode([...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(''));
const column = ref => [...ref.replace(/\d/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

function readXlsx(buf) {
    const files = unzip(buf);
    const shared = [...(files.get('xl/sharedStrings.xml')?.() ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]));
    const first = [...files.keys()].filter(f => /^xl\/worksheets\/[^/]+\.xml$/.test(f)).sort((a, b) => Number(/\d+/.exec(a.slice(14))?.[0] ?? 0) - Number(/\d+/.exec(b.slice(14))?.[0] ?? 0))[0];
    const sheet = files.get(first)?.();
    if (!sheet) throw new Error('xlsx: no first sheet');
    const rows = [];
    for (const [, attrs, body] of sheet.matchAll(/<row\s([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
        const row = [];
        for (const [, a, inner = ''] of (body ?? '').matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const type = /\bt="(\w+)"/.exec(a)?.[1];
            const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
            const value = type === 's' ? shared[Number(v)] : type === 'inlineStr' ? texts(inner) : type === 'str' ? decode(v ?? '') : v === undefined ? undefined : Number(v);
            if (value !== undefined && value !== '') row[column(/\br="([A-Z]+\d+)"/.exec(a)[1])] = value;
        }
        rows[Number(/\br="(\d+)"/.exec(attrs)[1]) - 1] = row;
    }
    return Array.from(rows, r => r ?? []);
}

// ---------- .xls ----------
/** The "Workbook" stream of an OLE file. */
function workbook(buf) {
    const size = 1 << buf.readUInt16LE(30);
    const sector = n => buf.subarray(512 + n * size, 512 + (n + 1) * size);
    const FREE = 0xfffffffa; // this and above are marks, not sectors
    const fatSectors = [];
    for (let i = 0; i < 109; i++) fatSectors.push(buf.readUInt32LE(76 + i * 4));
    for (let next = buf.readUInt32LE(68); next < FREE;) {
        const s = sector(next);
        for (let i = 0; i < size / 4 - 1; i++) fatSectors.push(s.readUInt32LE(i * 4));
        next = s.readUInt32LE(size - 4);
    }
    const fat = fatSectors.filter(n => n < FREE).flatMap(n => { const s = sector(n); return Array.from({ length: size / 4 }, (_, i) => s.readUInt32LE(i * 4)); });
    const chain = first => { const out = []; for (let n = first; n < FREE && out.length <= fat.length; n = fat[n]) out.push(sector(n)); return Buffer.concat(out); };
    const directory = chain(buf.readUInt32LE(48));
    for (let at = 0; at + 128 <= directory.length; at += 128) {
        const name = directory.toString('utf16le', at, at + Math.max(0, directory.readUInt16LE(at + 64) - 2));
        const length = directory.readUInt32LE(at + 120);
        if (name !== 'Workbook') continue;
        const first = directory.readUInt32LE(at + 116);
        if (length >= 4096) return chain(first).subarray(0, length);
        // Anything under 4 KB is in 64-byte pieces inside the root entry's own stream, with a table of its own.
        const [small, next] = [chain(directory.readUInt32LE(116)), chain(buf.readUInt32LE(60))];
        const out = [];
        for (let n = first; n < FREE && out.length * 64 < length; n = next.readUInt32LE(n * 4)) out.push(small.subarray(n * 64, n * 64 + 64));
        return Buffer.concat(out).subarray(0, length);
    }
    throw new Error('xls: no workbook stream');
}

/** The table of strings. A string may run on into the next record, where a new byte says how its letters are stored. */
function strings(parts) {
    let part = 0, at = 8;
    const buf = () => parts[part];
    const step = () => { while (at >= buf().length && part < parts.length - 1) { at -= buf().length; part++; } };
    const take = n => { step(); const v = n === 1 ? buf().readUInt8(at) : n === 2 ? buf().readUInt16LE(at) : buf().readUInt32LE(at); at += n; return v; };
    const out = [];
    for (let n = parts[0].readUInt32LE(4); n > 0; n--) {
        let left = take(2);
        const flags = take(1);
        let wide = flags & 1;
        const runs = flags & 8 ? take(2) : 0;
        const phonetic = flags & 4 ? take(4) : 0;
        let s = '';
        while (left > 0) {
            if (at >= buf().length) { part++; at = 0; wide = buf().readUInt8(at++) & 1; }
            const chars = Math.min(left, Math.floor((buf().length - at) / (wide ? 2 : 1)));
            s += buf().toString(wide ? 'utf16le' : 'latin1', at, at + chars * (wide ? 2 : 1));
            at += chars * (wide ? 2 : 1);
            left -= chars;
        }
        at += runs * 4 + phonetic;
        step();
        out.push(s);
    }
    return out;
}

const packed = v => {
    let n;
    if (v & 2) n = v >> 2;
    else { const b = Buffer.alloc(8); b.writeInt32LE(v & ~3, 4); n = b.readDoubleLE(0); }
    return v & 1 ? n / 100 : n;
};

function readXls(buf) {
    const book = workbook(buf);
    const rows = [];
    const put = (r, c, v) => { if (v !== '') (rows[r] ??= [])[c] = v; };
    let shared = [], sheets = 0, depth = 0;
    for (let at = 0; at + 4 <= book.length;) {
        const type = book.readUInt16LE(at), length = book.readUInt16LE(at + 2);
        const d = book.subarray(at + 4, at + 4 + length);
        at += 4 + length;
        if (type === 0x0809) { if (depth++ === 0) sheets++; if (sheets > 2) break; } // 1 is the workbook itself, 2 its first sheet
        else if (type === 0x000a) { if (--depth === 0 && sheets === 2) break; }
        else if (type === 0x00fc) {
            const parts = [d];
            while (book.readUInt16LE(at) === 0x003c) { const n = book.readUInt16LE(at + 2); parts.push(book.subarray(at + 4, at + 4 + n)); at += 4 + n; }
            shared = strings(parts);
        } else if (sheets === 2 && type === 0x00fd) put(d.readUInt16LE(0), d.readUInt16LE(2), shared[d.readUInt32LE(6)]);
        else if (sheets === 2 && type === 0x0203) put(d.readUInt16LE(0), d.readUInt16LE(2), d.readDoubleLE(6));
        // A formula, with the number it came to. One that came to anything else (marked ffff) is left out.
        else if (sheets === 2 && type === 0x0006 && d.readUInt16LE(12) !== 0xffff) put(d.readUInt16LE(0), d.readUInt16LE(2), d.readDoubleLE(6));
        else if (sheets === 2 && type === 0x027e) put(d.readUInt16LE(0), d.readUInt16LE(2), packed(d.readInt32LE(6)));
        else if (sheets === 2 && type === 0x00bd) for (let i = 0; i < (length - 6) / 6; i++) put(d.readUInt16LE(0), d.readUInt16LE(2) + i, packed(d.readInt32LE(6 + i * 6)));
    }
    return Array.from(rows, r => r ?? []);
}
