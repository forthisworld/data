/**
 * How alike two Indian names are when written in Latin letters. The same person or place is spelt in many
 * ways ("Choudhary", "Chaudhari"; "Tirupathur", "Tiruppattur"), so names from two lists are compared by
 * sound and by word, never letter for letter. Pure, no I/O.
 */

/** Titles and the like, which one list has and the other leaves out. */
const NOT_A_NAME = new Set('shri sri shree sh smt shrimati kumari km ku ms mr mrs dr prof adv advocate er col capt captain maj major retd hon thiru tmt tmty selvi selvan pu pi md mohd mohammad mohammed muhammad mohamed muhammed alias urf late sardar maulana sushri miss ca adc gen lt'.split(' '));

/** A word by its sound: long and short vowels, th/t, sh/s, w/v and doubled letters are one. */
const sound = w => w
    .replace(/ph/g, 'f').replace(/([kgcjtdpb])h/g, '$1').replace(/sh/g, 's').replace(/ck|q/g, 'k').replace(/c(?=[aou]|$)/g, 'k')
    .replace(/w/g, 'v').replace(/z/g, 'j').replace(/x/g, 'ks')
    .replace(/ee|ie|ea/g, 'i').replace(/oo/g, 'u').replace(/ou|au/g, 'o').replace(/ai|ay|ei|ey/g, 'e').replace(/y/g, 'i')
    .replace(/(.)\1+/g, '$1');

export const words = s => s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/\([^)]*\)/g, ' ').toLowerCase().replace(/['’.`]/g, ' ').split(/[^a-z0-9]+/).filter(Boolean);

function distance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        row = next;
    }
    return row[b.length];
}
const ratio = (a, b) => (a || b ? 1 - distance(a, b) / Math.max(a.length, b.length) : 0);

/** 0 to 1: two places' names. "Salem (West)" and "Salem North" are kept apart by their last word. */
export function placesAlike(a, b) {
    const flat = s => words(s.replace(/\(\s*(?:s\.?\s*[ct]\.?|gen|bl)\s*\)/gi, ' ').replace(/[()]/g, ' ')).map(w => sound(w));
    const x = flat(a), y = flat(b);
    return Math.max(ratio(x.join(''), y.join('')), x.length > 1 && x.length === y.length ? ratio([...x].sort().join(''), [...y].sort().join('')) : 0);
}

/**
 * 0 to 1: two people's names. Words are paired by sound in any order; an initial pairs with a word it begins. A
 * name that one list gives in full and the other in part ("Ajay Solanki", "Ajay Kumar Solanki") counts as alike.
 */
export function peopleAlike(a, b) {
    const parts = s => { const all = words(s); const kept = all.filter(w => !NOT_A_NAME.has(w)); return (kept.length ? kept : all).map(sound); };
    let x = parts(a), y = parts(b);
    if (!x.length || !y.length) return 0;
    const whole = ratio(x.join(''), y.join(''));
    if (x.length > y.length) [x, y] = [y, x];
    const left = [...y];
    let got = 0, weight = 0;
    for (const w of [...x].sort((p, q) => q.length - p.length)) {
        const score = v => (w.length === 1 || v.length === 1 ? (w[0] === v[0] ? 0.9 : 0) : ratio(w, v));
        const best = left.reduce((m, v, i) => (score(v) > score(left[m]) ? i : m), 0);
        const own = w.length === 1 ? 0.3 : w.length;
        got += own * (left.length ? score(left[best]) : 0);
        weight += own;
        left.splice(best, 1);
    }
    return Math.max(whole, got / weight);
}
