#!/usr/bin/env node
/**
 * State government finances from each state's audited Finance Accounts:  node scripts/fetch-state-finances.mjs
 *
 * Source: the Comptroller and Auditor General of India's State Accounts pages
 * (https://cag.gov.in/en/state-accounts-report and its union territory list). For every state and union
 * territory listed there, the script opens its page, takes the 2024-25 "Finance Accounts Volume I" PDF, and reads:
 *  - Statement No. 2 (Statement of Receipts and Disbursements), for 2024-25 and 2023-24: revenue receipts,
 *    own tax revenue, revenue expenditure, capital expenditure, loans and advances disbursed, and the revenue
 *    and fiscal deficit (or surplus); also capital receipts, recoveries of loans, inter-state settlement and
 *    appropriation to the contingency fund, which are used only in the checks;
 *  - Statement No. 6 (Statement of Borrowings and Other Liabilities): total public debt and other
 *    liabilities at 31 March 2025.
 * Figures are printed in crore with two decimals; each is stored as integer rupees (1 crore = 1,00,00,000).
 *
 * PDF text is read with xpdf's pdftotext 4.x in -table mode (set PDFTOTEXT to its path if it is not on PATH).
 * Requests are made one at a time, at least 2.5 seconds apart, with a generic User-Agent.
 *
 * Checks (the script stops if any fails):
 *  - every state on the CAG pages maps to a slug in public/geo/in/states.geojson, and every slug there is
 *    either covered or listed in `missing` with the reason;
 *  - revenue expenditure - revenue receipts = revenue deficit - revenue surplus;
 *  - revenue deficit - revenue surplus + capital expenditure - capital receipts + loans disbursed - recoveries
 *    + inter-state settlement (paid - received) + appropriation to the contingency fund
 *    = fiscal deficit - fiscal surplus;
 *  - liabilities: opening balance (+ any allocation column) + receipts - repayments = closing balance;
 *  - every figure that cannot be read is in KNOWN_GAPS with the reason, and every entry there is still a gap.
 * Differences within TOLERANCE (printed rounding) are recorded in each state's `checks`.
 *
 * Raw downloads go to temp/finances/cag and are not committed. Writes data/in/finances/states.json.
 * --cached re-runs on the last download instead of fetching again; --download-only stops after downloading.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(import.meta.dirname, '..');
const CACHE = resolve(ROOT, 'temp/finances/cag');
const OUT = resolve(ROOT, 'data/in/finances/states.json');
const SITE = 'https://cag.gov.in';
const LIST_PAGES = [`${SITE}/en/state-accounts-report`, `${SITE}/en/state-accounts-report?show_ut_only=1`];
const EDITION = '2024-25';
const PREVIOUS = '2023-24';
const CLOSE_DATE = '2025-03-31';
const UA = 'data-ftw-fetch';
const WAIT_MS = 2500;
const PDFTOTEXT = process.env.PDFTOTEXT || 'pdftotext';
const CRORE = 10_000_000;
/** Largest difference accepted in an identity check, in rupees (0.10 crore). */
const TOLERANCE = CRORE / 10;
const reuse = process.argv.includes('--cached');

/**
 * Figures that cannot be read from a state's PDF, with the reason. Key: `${state}:${measure}:${year}`.
 * The run fails on any gap not listed here, and on any entry here that is no longer a gap.
 */
const FISCAL = ['capitalOutlay', 'loansAndAdvances', 'totalExpenditure', 'fiscalDeficit'];
const fiscalGap = (state, year, why) => Object.fromEntries(FISCAL.map(m => [`${state}:${m}:${year}`, `${why}; without it the fiscal check cannot run, so the capital-side figures for ${year} are left out`]));
const KNOWN_GAPS = {
    ...fiscalGap('gujarat', '2023-24', 'Statement No. 2 prints no fiscal deficit or surplus figure in the 2023-24 column'),
    ...fiscalGap('jammu-and-kashmir', '2023-24', 'Statement No. 2 prints "-" for both the fiscal deficit and the fiscal surplus in the 2023-24 column'),
    'jammu-and-kashmir:ownTaxRevenue:2024-25': 'the values of the "Tax Revenue (raised by the Union Territory)" line are not on the label\'s lines in the PDF text',
    'jammu-and-kashmir:ownTaxRevenue:2023-24': 'the values of the "Tax Revenue (raised by the Union Territory)" line are not on the label\'s lines in the PDF text',
    ...fiscalGap('madhya-pradesh', '2024-25', 'the Capital Expenditure line is garbled in the PDF text (see UNRELIABLE)'),
    ...fiscalGap('madhya-pradesh', '2023-24', 'the Capital Expenditure line is garbled in the PDF text (see UNRELIABLE)'),
    ...fiscalGap('odisha', '2024-25', 'Statement No. 2 gives the fiscal deficit only inside a footnote formula, not as a line of the statement'),
    ...fiscalGap('odisha', '2023-24', 'Statement No. 2 gives the fiscal deficit only inside a footnote formula, not as a line of the statement'),
    ...fiscalGap('tamil-nadu', '2024-25', 'the 2024-25 fiscal deficit is printed with one decimal ("1,01,344.0")'),
    'chhattisgarh:ownTaxRevenue:2024-25': 'the "Share of Union Taxes/Duties" and "Grants-in-Aid from the Central Government" lines are not read cleanly, so the receipts check cannot run',
    'chhattisgarh:ownTaxRevenue:2023-24': 'the "Grants-in-Aid from the Central Government" line is not read cleanly, so the receipts check cannot run',
    'meghalaya:outstandingLiabilities:2024-25': 'Statement No. 6 as read has a "Total Public Debt" line but no combined total with other liabilities',
    'rajasthan:outstandingLiabilities:2024-25': 'no "Total Public Debt and Other Liabilities" line found in the text of Statement No. 6',
    'tamil-nadu:outstandingLiabilities:2024-25': 'the values read from the total line do not satisfy opening + receipts - repayments = closing',
    'telangana:outstandingLiabilities:2024-25': 'no "31 March 2025" column heading found above the total line in the text of Statement No. 6',
    'uttar-pradesh:outstandingLiabilities:2024-25': 'the values of the total line are split over several lines in the PDF text',
};

/** Notes attached to a state's figure for a measure, quoting what the statement prints beside it. Key: `${state}:${measure}`. */
const NOTES = {
    'andhra-pradesh:outstandingLiabilities': 'Statement No. 6 also prints, in bold, 4,422.59 crore (opening and closing) on the total line, described as "balances yet to be apportioned and retained in Andhra Pradesh"; they are not included in this figure.',
    'karnataka:outstandingLiabilities': 'Statement No. 6, footnote (1): "Figures of \'Borrowings and Other Liabilities\' excluding balance of Off-budget borrowings (14,154.91 crore) reported by the Government."',
    'jammu-and-kashmir:outstandingLiabilities': 'Statement No. 6 also prints, in bold, balances of 82,050.51 crore (opening and closing) that it describes as "balances to the end of 30 October 2019 yet to be apportioned and retained in UT of Jammu and Kashmir"; they are not included in this figure.',
};

/** Statement 2 lines whose printed text is garbled in the PDF; they are not used. Key: `${state}:${line}`. */
const UNRELIABLE = {
    'madhya-pradesh:capitalExpenditure': 'the line reads "Capital Expenditure2025 67,440.89 202546,538.59" in the PDF text',
};

mkdirSync(CACHE, { recursive: true });
const listCache = resolve(CACHE, 'list-0.html');
const today = (reuse && existsSync(listCache) ? statSync(listCache).mtime : new Date()).toISOString().slice(0, 10);

// ---- tools
const pdftotextVersion = (() => {
    let out;
    try {
        out = execFileSync(PDFTOTEXT, ['-v'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
        out = `${e.stdout ?? ''}${e.stderr ?? ''}`;
        if (!/pdftotext version/i.test(out)) throw new Error(`pdftotext not found or not runnable (${PDFTOTEXT}). Install xpdf's pdftotext 4.x or set PDFTOTEXT.`);
    }
    return out.match(/pdftotext version ([\d.]+)/i)?.[1];
})();
if (!pdftotextVersion) throw new Error('Could not read the pdftotext version');
if (!/^4\./.test(pdftotextVersion)) throw new Error(`Expected xpdf pdftotext 4.x (it has -table mode); found ${pdftotextVersion}`);

const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let lastRequest = 0;
async function download(url, file) {
    if (reuse && existsSync(file)) return;
    const wait = lastRequest + WAIT_MS - Date.now();
    if (wait > 0) await sleep(wait);
    const res = await fetch(encodeURI(decodeURI(url)), { headers: { 'user-agent': UA } });
    lastRequest = Date.now();
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (file.endsWith('.pdf') && buf.subarray(0, 5).toString() !== '%PDF-') throw new Error(`${url}: not a PDF (${res.headers.get('content-type')})`);
    writeFileSync(file, buf);
}

// ---- state names on the CAG pages -> our slugs
const geoSlugs = new Set(JSON.parse(readFileSync(resolve(ROOT, 'public/geo/in/states.geojson'), 'utf8')).features.map(f => f.properties.slug));
const regionSlugs = JSON.parse(readFileSync(resolve(ROOT, 'data/in/regions/states.json'), 'utf8')).map(r => r.slug);
for (const s of regionSlugs) if (!geoSlugs.has(s)) throw new Error(`data/in/regions/states.json slug ${s} is not in public/geo/in/states.geojson`);
const NAME = {
    'Pondicherry': 'puducherry',
    'Jammu and Kashmir UT (31-Oct-2019 Onwards)': 'jammu-and-kashmir',
    'Chandigarh (UT)': 'chandigarh',
    'Ladakh (UT)': 'ladakh',
};
/** Listed on the CAG pages but not a current state or union territory. */
const HISTORIC = new Set(['Jammu and Kashmir State (Upto 30-Oct-2019)']);
const slugOf = name => NAME[name] ?? name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
const decode = s => s.replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

const listed = new Map();
for (const [i, url] of LIST_PAGES.entries()) {
    const file = resolve(CACHE, `list-${i}.html`);
    await download(url, file);
    for (const m of readFileSync(file, 'utf8').matchAll(/href="([^"]*defuat_state_id=(\d+)[^"]*)"[^>]*>([^<]+)</g)) {
        const name = decode(m[3]);
        if (!listed.has(name)) listed.set(name, { name, url: SITE + decode(m[1]) });
    }
}
if (listed.size < 30) throw new Error(`Only ${listed.size} states and UTs found on the CAG list pages`);

const entries = [];
for (const e of listed.values()) {
    if (HISTORIC.has(e.name)) continue;
    const slug = slugOf(e.name);
    if (!geoSlugs.has(slug)) throw new Error(`CAG name "${e.name}" maps to "${slug}", which is not a slug in public/geo/in/states.geojson`);
    entries.push({ ...e, slug });
}
const dupe = entries.map(e => e.slug).find((s, i, a) => a.indexOf(s) !== i);
if (dupe) throw new Error(`Two CAG entries map to ${dupe}`);
for (const h of HISTORIC) if (!listed.has(h)) throw new Error(`Expected "${h}" on the CAG list; the list has changed`);

/** The Finance Accounts Volume I for the edition on a state's page. */
function financeAccounts(html) {
    const start = html.indexOf('id="tab-359"');
    if (start < 0) return { error: 'the page has no Finance Accounts tab' };
    const end = html.indexOf('id="tab-', start + 10);
    const tab = html.slice(start, end < 0 ? undefined : end);
    const links = g => [...g.matchAll(/<a href="([^"]+)"[^>]*><h5>([\s\S]*?)<\/h5><\/a>/g)].map(m => ({ url: decode(m[1]), title: decode(m[2].replace(/<[^>]+>/g, '')) }));
    const yearOf = s => decode(s).replace(/\s*-\s*/, '-');
    let groups = tab.split('class="accTrigger"').slice(1).map(g => ({ year: yearOf(g.slice(g.indexOf('>') + 1, g.indexOf('<'))), docs: links(g) }));
    if (!groups.length) {
        // Some pages list one link per year, with the year as the link text.
        groups = links(tab).filter(d => /^\d{4}\s*-\s*\d{2}$/.test(d.title)).map(d => ({ year: yearOf(d.title), docs: [{ url: d.url, title: d.url.split('/').pop() }] }));
    }
    if (!groups.length) return { error: 'the Finance Accounts tab lists no documents' };
    const group = groups.find(g => g.year === EDITION);
    if (!group) return { error: `no ${EDITION} Finance Accounts are listed (latest listed: ${groups[0].year})` };
    const one = s => /(vol(ume)?\.?|accounts?)[\s._\-()]*(I|1)(?![IVXivx0-9])/i.test(s) && !/part/i.test(s);
    let vol1 = group.docs.filter(d => one(d.title));
    if (vol1.length !== 1) vol1 = group.docs.filter(d => one(decodeURI(d.url.split('/').pop())));
    if (vol1.length !== 1) return { error: `${vol1.length} documents look like Volume I among: ${group.docs.map(d => `${d.title} (${d.url.split('/').pop()})`).join(' | ')}` };
    return { doc: vol1[0] };
}

const found = [];
const missing = [];
for (const e of entries) {
    const file = resolve(CACHE, `page-${e.slug}.html`);
    await download(e.url, file);
    const html = readFileSync(file, 'utf8');
    if (!html.includes('uploads/state_accounts_report/')) { missing.push({ state: e.slug, reason: `CAG lists ${e.name}, but its page lists no documents under any tab (${e.url})` }); continue; }
    const fa = financeAccounts(html);
    if (fa.error) { missing.push({ state: e.slug, reason: `CAG lists ${e.name}, but ${fa.error} (${e.url})` }); continue; }
    const pdf = resolve(CACHE, `${e.slug}-finance-accounts-vol-1-${EDITION}.pdf`);
    await download(fa.doc.url, pdf);
    found.push({ ...e, doc: fa.doc, pdf });
}
for (const s of geoSlugs) if (!entries.some(e => e.slug === s)) missing.push({ state: s, reason: 'not listed on the CAG State Accounts pages' });
console.log(`${found.length} Finance Accounts downloaded; missing: ${missing.map(m => m.state).join(', ')}`);
if (process.argv.includes('--download-only')) process.exit(0);

// ---- reading the PDFs
/** The text of each page, read one page at a time: a page's own text can hold a form-feed character, so the whole
 *  document cannot be split on form feeds. A page past the end prints nothing. */
function pagesOf(pdf) {
    const pages = [];
    for (let p = 1; ; p++) {
        const text = execFileSync(PDFTOTEXT, ['-table', '-enc', 'UTF-8', '-f', String(p), '-l', String(p), pdf, '-'], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
        if (!text.length) return pages;
        pages.push(text.replace(//g, ' '));
    }
}
const YEAR = /(\d{4})\s*-\s*(\d{4}|\d{2})(?!\d)/g;
/** A printed figure, or a placeholder for nil ("...", "…", "..", "---", "Nil"). */
const VALUE = /(\(\s*[-+]\s*\)\s*)?(?<![\d,])(\d{1,3}(,\d{2})*,\d{3}|\d+)\.\d{2}|\.(\s?\.){1,}|…|-{2,}|(?<=\s)-(?=\s|$)|\bNil\b/g;
const NIL = /^(\.(\s?\.)+|…|-+|Nil)$/;

/** A figure as printed in crore ("2,58,152.52", "(-) 0.06") -> integer rupees; a nil placeholder -> null. */
function croreToRupees(text) {
    if (text == null || NIL.test(text)) return null;
    const neg = /^\(\s*-\s*\)/.test(text);
    const num = text.replace(/^\(\s*[-+]\s*\)\s*/, '');
    if (!/^\d{1,3}(,\d{2})*(,\d{3})?\.\d{2}$|^\d+\.\d{2}$/.test(num)) throw new Error(`Unexpected number format: "${text}"`);
    const [whole, frac] = num.replace(/,/g, '').split('.');
    return (neg ? -1 : 1) * (Number(whole) * 100 + Number(frac)) * (CRORE / 100);
}

/** The four year columns of a Statement 2 header line (receipts 2024-25, 2023-24; disbursements 2024-25, 2023-24). */
function yearColumns(line) {
    const ys = [...line.matchAll(YEAR)].map(m => ({ year: `${m[1]}-${m[2].slice(-2)}`, start: m.index, end: m.index + m[0].length }));
    if (ys.length !== 4) return null;
    if (ys[0].year !== EDITION || ys[1].year !== PREVIOUS || ys[2].year !== EDITION || ys[3].year !== PREVIOUS) return null;
    return ys;
}

const linesOf = pages => pages.flatMap((page, p) => page.split(/\r?\n/).map(text => ({ text, page: p + 1 })));
/** The lines from a statement's heading to the next statement's heading. */
function region(lines, start, stop) {
    const i = lines.findIndex(l => start.test(l.text));
    if (i < 0) return null;
    const j = lines.findIndex((l, k) => k > i && stop.test(l.text));
    return lines.slice(i, j < 0 ? undefined : j);
}
const heading = (n, what) => new RegExp(String.raw`^\s*(STATEMENT\s+(No\.?\s*)?)?${n}\s*[.:\-]?\s*STATEMENT\s+OF\s+${what}`);

const LEFT = {
    revenueReceipts: /^Revenue\s*Receipts\b/i,
    ownTaxRevenue: /^Tax\s*Revenue/i,
    nonTaxRevenue: /^Non[\s-]*Tax\s*Revenue/i,
    unionTaxShare: /^(States?'?\s+)?Share\s+of\s+(net\s+proceeds\s+of\s+)?Union/i,
    centralGrants: /^Grants?[\s-]*(in[\s-]*aid\s*)?(and\s+contributions?\s+)?from\s+(the\s+)?Cent/i,
    revenueDeficit: /^Revenue\s*Deficit/i,
    capitalReceipts: /^(Miscellaneous\s+)?Capital\s+Rec(ei|ie)pts/i,
    recoveries: /^Recover(y|ies)\s+of\s+Loans/i,
    fiscalDeficit: /^Fiscal\s+Deficit/i,
    interStateReceipts: /^(Net\s+of\s+)?Inter[\s-]*State/i,
    contingencyReceipts: /^Appropriation\s+to\s+Contingency/i,
};
const RIGHT = {
    revenueExpenditure: /^Revenue\s*Expenditure/i,
    revenueSurplus: /^Revenue\s*Surplus/i,
    capitalExpenditure: /^Capital\s*Expenditure/i,
    loansDisbursed: /^Loans\s+(and|&)\s+Advances(?!\s+(from|to)\b)/i,
    fiscalSurplus: /^Fiscal\s+Surplus/i,
    interStateDisbursed: /^(Net\s+of\s+)?Inter[\s-]*State/i,
    contingencyDisbursed: /^Appropriation\s+to\s+Contingency/i,
};
const S2_START = heading(2, String.raw`RECEIPTS\s+AND\s+DISBURSEMENTS`);
const S2_STOP = heading(3, String.raw`RECEIPTS`);
const clean = s => s.replace(/\(\s*Ref[^)]*\)?|\([^)]*\)|\[[^\]]*\]/gi, ' ').replace(/\b(Ref\.?|Statement\s*(No\.?)?\s*\d[\dA-Z,&\s\-]*|Appendix\s*-?\s*[IVX]+)\)?/g, ' ').replace(/[#@$*&^%~!,]+/g, ' ').replace(/\s+/g, ' ').trim();
const isLabel = s => /[A-Za-z]{2,}/.test(clean(s));

/** Splits one line of Statement 2 into the receipts side and the disbursements side. */
function sides(line, cols) {
    const toks = [...line.matchAll(VALUE)].map(m => ({ text: m[0].replace(/\s+/g, ' '), start: m.index, end: m.index + m[0].length }));
    const cut = cols[1].end;
    if (!toks.length) return { toks, left: clean(line.slice(0, cut)), right: clean(line.slice(cut)), leftToks: [], rightToks: [] };
    const segs = toks.map((t, i) => line.slice(i ? toks[i - 1].end : 0, t.start)).concat(line.slice(toks.at(-1).end));
    const k = segs.findIndex((s, i) => i > 0 && isLabel(s));
    if (k > 0) return { toks, left: clean(segs[0]), right: clean(segs[k]), leftToks: toks.slice(0, k), rightToks: toks.slice(k) };
    const divider = (cols[1].end + cols[2].start) / 2;
    const lead = segs[0];
    return {
        toks,
        left: clean(lead.slice(0, Math.min(cut, lead.length))),
        right: clean(lead.slice(Math.min(cut, lead.length))),
        leftToks: toks.filter(t => t.start < divider),
        rightToks: toks.filter(t => t.start >= divider),
    };
}

/** A row's values on one side -> [edition year, previous year]: two on a line go in order; one goes to the nearer column. */
function rowValues(row, a, b) {
    const out = [null, null];
    for (const ts of row.toks) {
        if (ts.length > 2) throw new Error(`Statement 2, PDF page ${row.page}, "${row.label}": ${ts.length} values on one side of a line`);
        if (ts.length === 2) { out[0] ??= ts[0].text; out[1] ??= ts[1].text; continue; }
        if (ts.length === 1) {
            const t = ts[0], d = c => Math.min(Math.abs(t.start - c.start), Math.abs(t.end - c.end));
            out[d(a) <= d(b) ? 0 : 1] ??= t.text;
        }
    }
    return out;
}

/**
 * Statement No. 2: for each measure, the first row whose label matches, with its 2024-25 and 2023-24 values as
 * printed and its PDF page. Lines are grouped into rows on each side: a row starts at text beginning with a
 * capital letter; lines with no text, lower-case text or only "(Ref ...)" continue it, as does any line while
 * the row has no values yet. Formula footnotes (text with "=") end the open rows.
 */
function statement2(pages) {
    const all = region(linesOf(pages), S2_START, S2_STOP);
    if (!all) throw new Error('Statement No. 2 heading not found');
    const lines = all.filter(l => l.page < all[0].page + 12);
    const unitPages = new Set(lines.filter(l => /in\s+crore/i.test(l.text)).map(l => l.page));
    let cols = null;
    const rows = { left: [], right: [] };
    const open = { left: null, right: null };
    for (const { text, page } of lines) {
        const yc = yearColumns(text);
        if (yc) {
            if (!unitPages.has(page)) throw new Error(`Statement 2, PDF page ${page}: no "in crore" unit`);
            cols = yc;
            open.left = open.right = null;
            continue;
        }
        if (!cols) continue;
        if (/=/.test(text) && /deficit|surplus|revenue|receipt/i.test(text)) { open.left = open.right = null; continue; }
        const s = sides(text, cols);
        for (const side of ['left', 'right']) {
            const label = s[side], toks = side === 'left' ? s.leftToks : s.rightToks;
            if (open[side] && open[side].page !== page) open[side] = null;
            const o = open[side];
            const res = Object.values(side === 'left' ? LEFT : RIGHT);
            const joins = o && label && !res.some(re => re.test(label)) && !res.some(re => re.test(o.parts.join(' '))) && res.some(re => re.test(`${o.parts.join(' ')} ${label}`));
            if (/=/.test(label)) {
                open[side] = null;
            } else if (o && !res.some(re => re.test(label)) && (joins || !/^[A-Z]/.test(label) || (!o.toks.some(t => t.length) && o.toks.length < 3 && label.split(' ').length <= 2))) {
                if (label) o.parts.push(label);
                o.toks.push(toks);
            } else if (/^[A-Z]/.test(label)) {
                open[side] = { parts: [label], page, toks: [toks], cols };
                rows[side].push(open[side]);
            }
        }
    }
    const hits = {};
    for (const [side, measures, a, b] of [['left', LEFT, 0, 1], ['right', RIGHT, 2, 3]]) {
        for (const row of rows[side]) {
            for (const [key, re] of Object.entries(measures)) {
                if (hits[key]) continue;
                const at = row.parts.findIndex((_, i) => re.test(row.parts.slice(i).join(' ')));
                if (at < 0) continue;
                const label = row.parts.slice(at).join(' ');
                const [e, p] = rowValues({ ...row, label }, row.cols[a], row.cols[b]);
                hits[key] = { label, page: row.page, [EDITION]: e, [PREVIOUS]: p };
            }
        }
    }
    return hits;
}

const S6_START = /STATEMENT\s+O[FN]\s+BORROWINGS?\s+AND\s+OTHER\s+LIABILITIES/;
const S6_STOP = /STATEMENT\s+OF\s+LOANS\s+AND\s+ADVANCES/;
const letters = s => s.toLowerCase().replace(/\band\b|&/g, '').replace(/[^a-z]/g, '');

/**
 * Statement No. 6: the closing balance of total public debt and other liabilities. The total line is the first
 * line starting "Total ... Public Debt" whose label (with up to two following lines) reads "Public Debt and Other
 * Liabilities". The closing balance is accepted only if the line's values satisfy
 * opening (+ allocation) + receipts - repayments = closing.
 */
function statement6(pages) {
    const lines = region(linesOf(pages), S6_START, S6_STOP);
    if (!lines) return { error: 'Statement No. 6 heading not found' };
    for (let i = 0; i < lines.length; i++) {
        if (!/^\s*Total\b\W*(\(?[A-Z]\.?\)?\s*)?Public\s+Debt\b/i.test(lines[i].text)) continue;
        const win = lines.slice(i, i + 8).filter(l => l.text.trim()).slice(0, 3);
        const label = clean(win.map(l => l.text.replace(VALUE, ' ')).join(' '));
        if (!letters(label).includes('publicdebtotherliabilities')) continue;
        const above = lines.slice(0, i).map(x => x.text).join('\n');
        if (!(/March,?\s*2025|31\.0?3\.2025/i.test(above) || (/31\s*(st)?\s*March/i.test(above) && /\b2025\b/.test(above)))) return { error: `PDF page ${lines[i].page}: no "31 March 2025" column heading above the total line` };
        if (!/in\s+crore/i.test(above)) return { error: `PDF page ${lines[i].page}: no "in crore" unit above the total line` };
        const withValues = win.find(l => (l.text.match(VALUE) ?? []).filter(t => !NIL.test(t)).length >= 4);
        if (!withValues) return { error: `PDF page ${lines[i].page}: the total line has fewer than four values` };
        const toks = withValues.text.match(VALUE).filter(t => !NIL.test(t)).map(t => t.replace(/\s+/g, ' '));
        const v = toks.map(croreToRupees);
        const near = (x, y) => Math.abs(x - y) <= TOLERANCE;
        if (near(v[0] + v[1] - v[2], v[3])) return { page: withValues.page, opening: toks[0], closing: toks[3], difference: v[0] + v[1] - v[2] - v[3], line: withValues.text.trim() };
        if (v.length >= 5 && near(v[0] + v[1] + v[2] - v[3], v[4])) return { page: withValues.page, opening: toks[0], closing: toks[4], difference: v[0] + v[1] + v[2] - v[3] - v[4], line: withValues.text.trim() };
        return { error: `PDF page ${withValues.page}: the total line's values do not satisfy opening + receipts - repayments = closing (${toks.slice(0, 5).join(', ')})` };
    }
    return { error: 'no "Total Public Debt and Other Liabilities" line found' };
}

// ---- measures
const MEASURES = {
    revenueReceipts: { label: 'Revenue receipts', definition: 'Tax revenue (own and share of union taxes), non-tax revenue and grants from the Union, as in Statement No. 2.' },
    ownTaxRevenue: { label: 'Own tax revenue', definition: 'Tax revenue raised by the state, as in Statement No. 2.' },
    revenueExpenditure: { label: 'Revenue expenditure', definition: 'As in Statement No. 2.' },
    capitalOutlay: { label: 'Capital outlay', definition: 'The line Statement No. 2 calls "Capital Expenditure": capital account spending, excluding loans and advances.' },
    loansAndAdvances: { label: 'Loans and advances disbursed', definition: 'As in Statement No. 2.' },
    totalExpenditure: { label: 'Total expenditure', definition: 'Derived here: revenue expenditure + capital outlay + loans and advances disbursed. Excludes repayment of public debt.' },
    revenueDeficit: { label: 'Revenue deficit', definition: 'As in Statement No. 2. Negative means a revenue surplus.' },
    fiscalDeficit: { label: 'Fiscal deficit', definition: 'As in Statement No. 2. Negative means a fiscal surplus.' },
    outstandingLiabilities: { label: 'Outstanding liabilities', definition: 'Total public debt and other liabilities at 31 March 2025, as in Statement No. 6.' },
};

const states = [];
const sources = [];
const gaps = new Set();
const failures = [];
for (const e of found.sort((a, b) => a.slug.localeCompare(b.slug))) {
    try { readState(e); } catch (err) { failures.push(`${e.slug}: ${err.message}`); }
}
function readState(e) {
    const sourceId = `cag-finance-accounts-${EDITION}-${e.slug}`;
    const pages = pagesOf(e.pdf);
    const chars = pages.join('').replace(/\s/g, '').length;
    if (chars < 20000) {
        missing.push({ state: e.slug, reason: `the ${EDITION} Finance Accounts Volume I (${e.doc.url}) is scanned page images with no text layer (${chars} characters of text in ${pages.length} pages)` });
        return;
    }
    let s2;
    s2 = statement2(pages);
    for (const g of Object.keys(UNRELIABLE)) {
        const [st, key] = g.split(':');
        if (st === e.slug) delete s2[key];
    }
    const n = (key, year) => croreToRupees(s2[key]?.[year] ?? null);
    const has = (key, year) => s2[key] && s2[key][year] != null && !NIL.test(s2[key][year]);
    const figures = [];
    const checks = [];
    const fig = (measure, year, key) => {
        const h = s2[key];
        const value = n(key, year);
        if (value == null) return;
        figures.push({ measure, year, value, stage: 'accounts', basis: 'official_record', unit: 'crore', sourceValue: h[year], sourceLabel: h.label, sourceId, locator: `Statement No. 2, PDF page ${h.page}, ${h.label}, column ${year}` });
    };
    const balance = (measure, year, deficitKey, surplusKey, value) => {
        const key = n(deficitKey, year) ? deficitKey : n(surplusKey, year) ? surplusKey : s2[deficitKey] ? deficitKey : surplusKey;
        const h = s2[key];
        figures.push({ measure, year, value, stage: 'accounts', basis: 'official_record', unit: 'crore', sourceValue: h[year] ?? null, sourceLabel: h.label, sourceId, locator: `Statement No. 2, PDF page ${h.page}, ${h.label}, column ${year}` });
    };
    const fail = (year, what, diff) => failures.push(`${e.slug} ${year}: ${what} check off by ${diff / CRORE} crore (${JSON.stringify(Object.fromEntries(Object.entries(s2).map(([k, v]) => [k, v[year]])))})`);
    for (const year of [EDITION, PREVIOUS]) {
        const z = k => n(k, year) ?? 0;
        const gap = measure => gaps.add(`${e.slug}:${measure}:${year}`);
        // Revenue account: receipts, expenditure and the deficit (or surplus) must agree.
        const revenueOk = has('revenueReceipts', year) && has('revenueExpenditure', year) && (s2.revenueDeficit || s2.revenueSurplus);
        if (!revenueOk) { for (const m of ['revenueReceipts', 'revenueExpenditure', 'revenueDeficit', 'ownTaxRevenue']) gap(m); continue; }
        // Some states print a deficit with a minus sign; the side of the statement gives the meaning.
        const rd = Math.abs(z('revenueDeficit')) - Math.abs(z('revenueSurplus'));
        const rdCheck = z('revenueExpenditure') - z('revenueReceipts') - rd;
        checks.push({ year, check: 'revenue expenditure - revenue receipts - revenue deficit', difference: rdCheck });
        if (Math.abs(rdCheck) > TOLERANCE) { fail(year, 'revenue deficit', rdCheck); continue; }
        fig('revenueReceipts', year, 'revenueReceipts');
        fig('revenueExpenditure', year, 'revenueExpenditure');
        balance('revenueDeficit', year, 'revenueDeficit', 'revenueSurplus', rd);
        // Revenue receipts: own tax + non-tax revenue + share of union taxes + grants from the centre.
        if (['ownTaxRevenue', 'nonTaxRevenue', 'unionTaxShare', 'centralGrants'].every(k => has(k, year))) {
            const rrCheck = z('ownTaxRevenue') + z('nonTaxRevenue') + z('unionTaxShare') + z('centralGrants') - z('revenueReceipts');
            checks.push({ year, check: 'own tax + non-tax + share of union taxes + grants from the centre - revenue receipts', difference: rrCheck });
            if (Math.abs(rrCheck) <= TOLERANCE) fig('ownTaxRevenue', year, 'ownTaxRevenue');
            else { gap('ownTaxRevenue'); console.log(`${e.slug} ${year}: receipts check off by ${rrCheck / CRORE} crore (${['ownTaxRevenue', 'nonTaxRevenue', 'unionTaxShare', 'centralGrants', 'revenueReceipts'].map(k => `${k}=${s2[k]?.[year]} "${s2[k]?.label}"`).join('; ')})`); }
        } else {
            gap('ownTaxRevenue');
            if (!KNOWN_GAPS[`${e.slug}:ownTaxRevenue:${year}`]) console.log(`${e.slug} ${year}: receipts lines not all read (${['ownTaxRevenue', 'nonTaxRevenue', 'unionTaxShare', 'centralGrants'].map(k => `${k}=${s2[k]?.[year]} "${s2[k]?.label}"`).join('; ')})`);
        }
        // Fiscal account: the deficit (or surplus) must equal its components.
        const fiscalOk = has('capitalExpenditure', year) && (has('fiscalDeficit', year) || has('fiscalSurplus', year));
        if (!fiscalOk) { for (const m of ['capitalOutlay', 'loansAndAdvances', 'totalExpenditure', 'fiscalDeficit']) gap(m); continue; }
        const fd = Math.abs(z('fiscalDeficit')) - Math.abs(z('fiscalSurplus'));
        const fdBase = rd + z('capitalExpenditure') - z('capitalReceipts') + z('loansDisbursed') - z('recoveries')
            + z('interStateDisbursed') - z('interStateReceipts') - fd;
        // Appropriation to the contingency fund counts in some states' fiscal deficit and not in others'.
        const fdCheck = Math.abs(fdBase + z('contingencyDisbursed')) < Math.abs(fdBase) ? fdBase + z('contingencyDisbursed') : fdBase;
        checks.push({ year, check: 'components of the fiscal deficit - fiscal deficit', difference: fdCheck });
        if (Math.abs(fdCheck) > TOLERANCE) { fail(year, 'fiscal deficit', fdCheck); continue; }
        fig('capitalOutlay', year, 'capitalExpenditure');
        fig('loansAndAdvances', year, 'loansDisbursed');
        balance('fiscalDeficit', year, 'fiscalDeficit', 'fiscalSurplus', fd);
        figures.push({ measure: 'totalExpenditure', year, value: z('revenueExpenditure') + z('capitalExpenditure') + z('loansDisbursed'), stage: 'accounts', basis: 'official_record', derived: 'revenueExpenditure + capitalOutlay + loansAndAdvances', sourceId, locator: 'Statement No. 2: sum of the three lines' });
    }
    const debt = statement6(pages);
    if (debt.error) {
        gaps.add(`${e.slug}:outstandingLiabilities:${EDITION}`);
        if (!KNOWN_GAPS[`${e.slug}:outstandingLiabilities:${EDITION}`]) console.log(`${e.slug}: liabilities not read: ${debt.error}`);
    } else {
        figures.push({ measure: 'outstandingLiabilities', year: EDITION, asAt: CLOSE_DATE, value: croreToRupees(debt.closing), stage: 'accounts', basis: 'official_record', unit: 'crore', sourceValue: debt.closing, sourceLabel: 'Total Public Debt and Other Liabilities', sourceId, locator: `Statement No. 6, PDF page ${debt.page}, Total Public Debt and Other Liabilities, balance as on 31 March 2025` });
        checks.push({ year: EDITION, check: 'liabilities: opening + receipts - repayments - closing', difference: debt.difference });
    }
    for (const f of figures) if (NOTES[`${e.slug}:${f.measure}`]) f.note = NOTES[`${e.slug}:${f.measure}`];
    const order = Object.keys(MEASURES);
    figures.sort((a, b) => order.indexOf(a.measure) - order.indexOf(b.measure) || b.year.localeCompare(a.year));
    const stateGaps = [...gaps].filter(g => g.startsWith(`${e.slug}:`)).map(g => { const [, measure, year] = g.split(':'); return { measure, year, reason: KNOWN_GAPS[g] ?? 'not read' }; });
    states.push({ state: e.slug, name: e.name, sourceId, figures, ...(stateGaps.length ? { gaps: stateGaps } : {}), checks });
    sources.push({
        id: sourceId,
        title: `Finance Accounts ${EDITION}, ${e.doc.title}: ${e.name}`,
        publisher: 'Comptroller and Auditor General of India (cag.gov.in)',
        type: 'audited_accounts',
        url: e.doc.url,
        listedAt: e.url,
        retrievedAt: today,
        sha256: sha256(e.pdf),
        locator: 'Statement No. 2 (Statement of Receipts and Disbursements); Statement No. 6 (Statement of Borrowings and Other Liabilities)',
        note: `Figures printed in crore. PDF text read with xpdf pdftotext ${pdftotextVersion} (-table).`,
    });
}

for (const g of gaps) if (!KNOWN_GAPS[g]) failures.push(`unlisted gap: ${g}`);
for (const g of Object.keys(KNOWN_GAPS)) if (!gaps.has(g)) failures.push(`KNOWN_GAPS entry is no longer a gap: ${g}`);
if (failures.length) {
    console.error(`\n${failures.length} problem(s):\n - ${failures.join('\n - ')}`);
    process.exit(1);
}

mkdirSync(resolve(OUT, '..'), { recursive: true });
writeFileSync(OUT, JSON.stringify({
    id: 'state-finances',
    asOf: today,
    currency: 'INR',
    edition: EDITION,
    measures: MEASURES,
    sources,
    states,
    missing: missing.sort((a, b) => a.state.localeCompare(b.state)),
}, null, 1) + '\n');

const worst = states.flatMap(s => s.checks.map(c => ({ state: s.state, ...c }))).sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference))[0];
console.log(`states.json: ${states.length} states, ${states.reduce((t, s) => t + s.figures.length, 0)} figures; ${gaps.size} known gaps; ${missing.length} missing (${missing.map(m => m.state).join(', ')})`);
if (worst) console.log(`largest check difference: ${worst.state} ${worst.year} "${worst.check}" ${worst.difference / CRORE} crore`);
