#!/usr/bin/env node
/**
 * How good the assembly seat lines are:  node scripts/test-seats.mjs [<state> ...]
 *
 * Leaves out a fifth of the polling stations, draws the seats from the rest, and counts how many of those left out fall in
 * their own seat. They are left out by squares of about 500 m, so a station is never judged by its neighbour in the same school or village.
 * Compares with the seats as published in public/geo/in/ac (which were drawn from all stations, so should do better).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assemblySeats, ASSEMBLY_STATES } from './lib/assembly-seats.mjs';
import { featureAt, kmFromSeat } from './lib/redraw-seats.mjs';

const SQUARE = 0.005;
const leftOut = ({ x, y }) => { // mulberry32 of the square
    let t = (Math.floor(x / SQUARE) * 73856093) ^ (Math.floor(y / SQUARE) * 19349663);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 < 0.2;
};

const total = { n: 0, drawn: 0, published: 0, far: 0 };
for (const state of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(ASSEMBLY_STATES)) {
    const { seats, hidden } = await assemblySeats(state, { quiet: true, test: { hide: leftOut } });
    if (!hidden?.length) continue;
    const published = JSON.parse(readFileSync(resolve(import.meta.dirname, `../public/geo/in/ac/${state}.geojson`), 'utf8')).features;
    const [a, b] = [featureAt(seats.features), featureAt(published)], km = kmFromSeat(seats.features);
    const missed = hidden.filter(p => a(p.x, p.y)?.acNo !== p.acNo);
    const r = { n: hidden.length, drawn: hidden.length - missed.length, published: hidden.filter(p => b(p.x, p.y)?.acNo === p.acNo).length, far: missed.filter(p => km(p.x, p.y, p.acNo) > 0.5).length };
    for (const k in total) total[k] += r[k];
    console.log(state.padEnd(20), String(r.n).padStart(6), `drawn without them ${(100 * r.drawn / r.n).toFixed(1)}%, more than 500 m off ${(100 * r.far / r.n).toFixed(1)}%, published ${(100 * r.published / r.n).toFixed(1)}%`);
}
console.log('all'.padEnd(20), String(total.n).padStart(6), `drawn without them ${(100 * total.drawn / total.n).toFixed(2)}%, more than 500 m off ${(100 * total.far / total.n).toFixed(2)}%, published ${(100 * total.published / total.n).toFixed(2)}%`);
