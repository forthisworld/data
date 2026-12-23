#!/usr/bin/env node
/**
 * Read the official lists again and say what changed:  node scripts/refresh.mjs [--monthly] [--report <file>]
 *
 * Reads the member lists of the Lok Sabha and the state assemblies on record. With --monthly it also reads the local-fund (MPLADS)
 * figures, about 300 MB, and MPs' attendance and questions when a sitting of Parliament has ended since they were last
 * read, about 1,300 slow requests. A source that fails keeps its published files, and the report says so.
 *
 * The report is Markdown for the reviewer. Used by .github/workflows/refresh.yml, which sets GITHUB_OUTPUT:
 * `review` is true when there is something to publish, `failed` is true when a source could not be read.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ASSEMBLIES } from './lib/assemblies.mjs';
import { attendanceChanges, attendanceDue, fundChanges, memberChanges } from './lib/record-changes.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const TERM = 18;
const args = process.argv.slice(2);
const monthly = args.includes('--monthly');
const report = args.includes('--report') ? args[args.indexOf('--report') + 1] : undefined;

const read = f => JSON.parse(readFileSync(resolve(ROOT, f), 'utf8'));
const recordOf = state => `data/in/representatives/${readdirSync(resolve(ROOT, 'data/in/representatives')).find(f => f.startsWith(`${state}-assembly-`))}`;
const run = (cmd, a) => execFileSync(cmd, a, { cwd: ROOT, stdio: 'inherit' });

async function sittingEnded(record) {
    const res = await fetch('https://sansad.in/api_ls/business/AllLoksabhaAndSessionDates', { headers: { 'user-agent': 'data-ftw-fetch' } });
    if (!res.ok) throw new Error(`session list: ${res.status}`);
    const term = (await res.json()).find(l => l.loksabha === TERM);
    if (!term) throw new Error(`no Lok Sabha ${TERM} in the session list`);
    return attendanceDue(term.sessions, record.asOf, new Date().toISOString().slice(0, 10));
}

// The first path is the record that is compared. Attendance joins on the member list, so it comes after it.
const SOURCES = [
    { title: 'Lok Sabha members', script: 'data:lok-sabha', paths: [`data/in/representatives/lok-sabha-${TERM}.json`], compare: memberChanges, people: true },
    { title: 'Karnataka MLAs', script: 'data:karnataka-assembly', paths: ['data/in/representatives/karnataka-assembly-16.json'], compare: memberChanges, people: true },
    { title: 'Tamil Nadu MLAs', script: 'data:tamil-nadu-assembly', paths: ['data/in/representatives/tamil-nadu-assembly-17.json'], compare: memberChanges, people: true },
    ...Object.entries(ASSEMBLIES).map(([state, a]) => ({
        title: a.name, script: 'data:assemblies', args: [state], paths: [recordOf(state)], compare: memberChanges, people: true,
    })),
    { title: 'Local fund (MPLADS)', script: 'data:mplads', paths: [`data/in/mplads/lok-sabha-${TERM}.json`, 'public/data/mplads'], compare: fundChanges, monthly: true },
    { title: 'Attendance and questions', script: 'data:activity', paths: [`data/in/activity/lok-sabha-${TERM}.json`, 'public/data/activity'], compare: attendanceChanges, monthly: true, due: sittingEnded },
];

const lines = [];
let peopleChanged = false;
let failed = false;

for (const s of SOURCES.filter(x => monthly || !x.monthly)) {
    const before = read(s.paths[0]);
    lines.push(`## ${s.title}`, '');
    try {
        if (s.due && !(await s.due(before))) {
            lines.push('Not read: no sitting of Parliament has ended since the last time, or one is under way.', '');
            continue;
        }
        run('npm', ['run', '-s', s.script, ...(s.args ? ['--', ...s.args] : [])]);
        const changes = s.compare(before, read(s.paths[0]));
        if (s.people && changes.length) peopleChanged = true;
        lines.push(...(changes.length ? ['```', ...changes, '```'] : ['No changes.']), '');
    } catch (e) {
        failed = true;
        run('git', ['checkout', '--', ...s.paths]);
        lines.push('**Could not be read.** The published files are kept. The workflow run shows the error.', '');
        console.error(`${s.title}: ${e.message}`);
    }
}
if (peopleChanged) lines.push('**Before you publish:** confirm each change about a person in a second, independent source (`CLAUDE.md`).', '');

// Every read changes the "read on" dates. On their own, those are worth a review once a month, not every week.
const dirty = execFileSync('git', ['status', '--porcelain', '--', 'data', 'public/data'], { cwd: ROOT, encoding: 'utf8' }).trim() !== '';
const review = dirty && (peopleChanged || monthly);
const text = lines.join('\n');
if (report) writeFileSync(report, text);
console.log(`\n${text}\nSomething to review: ${review}; a source failed: ${failed}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `review=${review}\nfailed=${failed}\n`);
