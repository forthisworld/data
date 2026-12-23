/** Whether two candidates of different elections in one seat are the same person. Pure, no I/O. */
import { peopleAlike, words } from './alike.mjs';

/** Words so common in names that sharing one says little. */
const COMMON = /^(kumar|kumari|singh|devi|lal|ram|prasad|chandra|md|khan|das|bai|begum|patel|yadav)$/;
/**
 * Is this candidate of an earlier election the person who won the later one? Sex and age must agree, and every word of
 * the shorter name must have its own word in the longer one, at least one of them a full word on both sides. Within one
 * party an initial may stand for a word, and a spelling may be only near. Across parties the shared words must do more:
 * two full words, a full word and two initials, or the whole name of somebody whose age fits to the year; and a near
 * spelling needs two exact, uncommon words beside it.
 */
export function samePerson(then, now, years, sameParty) {
    if (then.sex !== now.sex || !then.age || !now.age) return false;
    const ageOff = Math.abs(now.age - then.age - years);
    if (ageOff > 3) return false;
    const bare = c => { const w = words(c.name).filter(x => !/^(dr|adv|prof|shri|smt|er|md|mohd|alias|urf|mr|mrs|kumari)$/.test(x)); return w.length ? w : words(c.name); };
    let [a, b] = [bare(then), bare(now)];
    if (a.join('') === b.join('')) return sameParty || ageOff <= 1 || a.filter(w => w.length > 2).length >= 2;
    if (a.length > b.length) [a, b] = [b, a];
    if (a.length < 2 && !(sameParty && a[0].length > 4)) return false;
    const left = [...b];
    let [full, initials, loose, exactUncommon] = [0, 0, 0, 0];
    for (const w of [...a].sort((p, q) => q.length - p.length)) {
        let at = left.indexOf(w);
        const exact = at >= 0;
        if (!exact) { at = left.findIndex(v => w.length > 1 && v.length > 1 && peopleAlike(w, v) >= 0.75); loose++; }
        if (at < 0 && sameParty) at = left.findIndex(v => (w.length === 1 || v.length === 1) && w[0] === v[0]);
        if (at < 0) return joinedAlike(a, b, sameParty);
        if (w.length > 2 && left[at].length > 2) { full++; if (exact && !COMMON.test(w)) exactUncommon++; } else initials++;
        left.splice(at, 1);
    }
    if (!full) return false;
    if (sameParty) return true;
    return ((!left.length && ageOff <= 1) || full >= 2 || initials >= 2) && (!loose || exactUncommon >= 2);
}
/** "Baggu Ramana Murthy" and "Baggu Ramanamurthy": the same letters, split another way. */
const joinedAlike = (a, b, sameParty) => sameParty && a.join('').length >= 8 && peopleAlike(a.join(''), b.join('')) >= 0.88;
