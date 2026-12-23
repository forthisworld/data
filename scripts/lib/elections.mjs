/**
 * Which of the Election Commission's result files to read, for scripts/fetch-election-results.mjs.
 *
 * Each election has a page on eci.gov.in with its files, and the page has a number:
 *   category   /statistical-report/ae/<year>/<number>      from late 2023 on
 *   doc        /statistical-report/ae/<year>/doc/<number>  before that
 * They are listed on https://www.eci.gov.in/statistical-reports.
 *
 * After an election: put it first in the state's list, with the month the votes were counted. If its seats were
 * redrawn, remove the older ones: a seat's number then means another place.
 */
const category = (counted, number) => ({ counted, category: number });
const doc = (counted, number) => ({ counted, doc: number });

/** Latest first. The older ones are where a member's earlier contests in the same seat are looked for. */
export const GENERAL = {
    'lok-sabha': [
        { ...category('2024-06', 1), unopposed: { 'gujarat|Surat': ['Mukeshkumar Chandrakaant Dalal', 'BJP'] } }, // its report 2A
        { counted: '2019-05', folder: 1551, redrawnSince: ['assam', 'jammu-and-kashmir'] },
    ],
    'andhra-pradesh': [category('2024-06', 2), doc('2019-05', 11673)],
    'arunachal-pradesh': [{
        ...category('2024-06', 3),
        // Ten seats had one candidate and no vote. They are in its report 8, not in the detailed results.
        unopposed: {
            3: ['Pema Khandu', 'BJP'], 7: ['Dongru Siongju', 'BJP'], 13: ['Techi Kaso', 'BJP'], 15: ['Ratu Techi', 'BJP'], 17: ['Hage Appa', 'BJP'],
            20: ['Jikke Tako', 'BJP'], 23: ['Nyato Dukam', 'BJP'], 43: ['Mutchu Mithi', 'BJP'], 45: ['Dasanglu Pul', 'BJP'], 46: ['Chowna Mein', 'BJP'],
        },
    }, doc('2019-05', 11675)],
    assam: [category('2026-05', 23)], // seats redrawn in 2023
    bihar: [category('2025-11', 16), doc('2020-11', 12787)],
    chhattisgarh: [{ counted: '2023-12', files: { results: 'full-statistical-reports/chhattisgarh/2023/Detailed_Results.xlsx', parties: 'full-statistical-reports/chhattisgarh/2023/List_Of_Political_Parties_Participated.xlsx' }, page: 'https://www.eci.gov.in/chhattisgarh-legislative-election-2023-statistical-report' }],
    delhi: [category('2025-02', 10), doc('2020-02', 12027)],
    goa: [doc('2022-03', 14168), doc('2017-03', 3862)],
    gujarat: [doc('2022-12', 14750), doc('2017-12', 3841)],
    haryana: [category('2024-10', 6), doc('2019-10', 11697)],
    'himachal-pradesh': [doc('2022-12', 14751), doc('2017-12', 3815)],
    'jammu-and-kashmir': [category('2024-10', 7)], // seats redrawn in 2022
    jharkhand: [category('2024-11', 9), doc('2019-12', 11813)],
    karnataka: [doc('2023-05', 15163), doc('2018-05', 6933)],
    kerala: [category('2026-05', 24), doc('2016-05', 3767)], // 2021 (doc 13827): the Commission's server fails on its files
    'madhya-pradesh': [category('2023-12', 33)],
    maharashtra: [category('2024-11', 8), doc('2019-10', 11699)],
    manipur: [doc('2022-03', 14166), doc('2017-03', 3713)],
    meghalaya: [doc('2023-03', 15053), doc('2018-03', 3694)],
    mizoram: [category('2023-12', 32)],
    nagaland: [doc('2023-03', 14874), doc('2018-03', 3652)],
    odisha: [category('2024-06', 4), doc('2019-05', 11679)],
    puducherry: [category('2026-05', 25), doc('2021-05', 13417), doc('2016-05', 3474)],
    punjab: [doc('2022-03', 14165), doc('2017-03', 3614)],
    rajasthan: [category('2023-12', 34)],
    sikkim: [category('2024-06', 5), doc('2019-05', 11677)],
    'tamil-nadu': [category('2026-05', 26), doc('2021-05', 13680), doc('2016-05', 3473)],
    telangana: [category('2023-12', 35)],
    tripura: [doc('2023-03', 14875), doc('2018-03', 3472)],
    'uttar-pradesh': [doc('2022-03', 14185), doc('2017-03', 3471)],
    uttarakhand: [doc('2022-03', 14169), doc('2017-03', 3470)],
    'west-bengal': [category('2026-05', 28), doc('2021-05', 14106), doc('2016-05', 3469)],
};
// Chhattisgarh, Madhya Pradesh, Mizoram, Rajasthan and Telangana 2018 are published as PDF only, or without votes.

/** Pages with one card for each by-election, January 2022 on. The first number found works: some are on both lists. */
export const BY_ELECTIONS = [
    ...[38, 37, 17, 14, 13, 12, 31, 30, 29].map(n => ({ category: n })),
    ...[15328, 14777, 14395].map(n => ({ doc: n })),
];
export const BY_ELECTIONS_SINCE = '2022-01';

/** Two spellings of one person that the comparison cannot see, read by a person: seat → the winner's name in the results. */
export const SAME_PERSON = { 'west-bengal:7': 'Ajay Ray', 'madhya-pradesh:180': 'Archana Didi' };

/** Seats whose member was decided by a court, not by the last count. The reason is shown in place of a result. */
export const DECIDED_BY_COURT = {
    'madhya-pradesh:2': { member: 'Ramniwas Rawat', why: 'the 2024 by-election was won by Mukesh Malhotra; the High Court set that result aside and declared the runner-up, Ramniwas Rawat, elected, and the Supreme Court upheld this on 9 December 2026' },
};
