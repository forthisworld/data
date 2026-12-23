/**
 * The state assemblies read by scripts/fetch-assemblies.mjs. Karnataka and Tamil Nadu have their own scripts, because
 * their own sites say more. Seats and their numbers are in assembly-seats.json.
 *
 * There are three ways in, best first:
 *  - `house`: the assembly's current list on NeVA, by the name in its address there.
 *  - `list`: the list on the assembly's own site (lib/house-lists.mjs), where NeVA has an old one.
 *  - `elected`: no list a script can read. The members are those the Election Commission notified after the general
 *    election (scripts/elected/<state>.json), with every change since then in `changes`, each with its source. Nothing
 *    updates these but a person: look for deaths, resignations, by-elections and changes of party, compare with
 *    `--check`, then move `checked` to that day. If nobody does for six months, `data:validate` fails.
 *    Telangana's site turns scripts away, Maharashtra's has only the gazette of 2024, Arunachal Pradesh's does not answer.
 *
 * article: the Wikipedia article for `--check`.
 */
import { readChhattisgarh, readGoa, readKerala } from './house-lists.mjs';

const news = (id, publisher, publishedDate, title, url, note) => ({ id, title, publisher, type: 'news_article', url, publishedDate, retrievedAt: '2026-12-23', ...(note ? { note } : {}) });

const SPEAKER = {
    dec: news('tnm-speaker-2025-12', 'The News Minute', '2025-12-18', '‘No proof of defection’: Telangana Speaker rejects disqualification pleas on 5 BRS MLAs', 'https://www.thenewsminute.com/telangana/no-proof-of-defection-telangana-speaker-rejects-disqualification-pleas-on-5-brs-mlas'),
    jan: news('siasat-speaker-2026-01', 'The Siasat Daily', '2026-01-15', 'BRS MLA defection: Speaker dismisses two more disqualification pleas', 'https://www.siasat.com/brs-mla-defection-speaker-dismisses-two-more-disqualification-pleas-3326305/'),
    mar: news('etv-speaker-2026-03', 'ETV Bharat', '2026-03-11', 'Telangana Assembly Speaker Dismisses Disqualification Petitions Against Danam Nagender, Kadiyam Srihari', 'https://www.etvbharat.com/en/state/telangana-assembly-speaker-dismisses-disqualification-plea-against-many-brs-mlas-enn26031102609'),
};
/** Elected for the BRS and said to have joined the Congress. The Speaker's word on a member's party stands until a court sets it aside. */
const ruledBRS = source => ({ note: 'Said to have joined the Congress; the Speaker rejected the petitions to disqualify them, and the High Court has been asked to overrule that', source });
const PPA = news('indiatodayne-ppa-2025-06', 'India Today NE', '2025-06-16', "NPP faces major blow as four MLAs defect to People's Party of Arunachal", 'https://www.indiatodayne.in/arunachal-pradesh/story/four-npp-mlas-defect-to-peoples-party-of-arunachal-1229889-2025-06-16', 'Reports the Assembly\'s bulletin recording the change.');
const toPPA = { party: 'PPA', note: 'Elected for the National People\'s Party; the Assembly recorded the change of party in June 2025', source: PPA };
const MH_BYPOLL = news('indiatv-bypolls-2026-05', 'India TV', '2026-05-04', "Maharashtra Bypoll Results 2026: Baramati landslide for Sunetra Pawar, BJP's Akshay Kardile sweeps Rahuri", 'https://www.indiatvnews.com/maharashtra/maharashtra-bypoll-results-2026-sunetra-pawar-baramati-akshay-kardile-rahuri-victory-margin-2026-05-04-1039916');

export const ASSEMBLIES = {
    'andhra-pradesh': { house: 'apa', name: 'Andhra Pradesh Legislative Assembly', article: '16th Andhra Pradesh Assembly' },
    'arunachal-pradesh': {
        elected: true, term: 11, checked: '2026-12-23', name: 'Arunachal Pradesh Legislative Assembly', article: '11th Arunachal Pradesh Assembly',
        changes: { 2: toPPA, 27: toPPA, 38: toPPA, 40: toPPA },
    },
    assam: { house: 'asla', name: 'Assam Legislative Assembly', article: '16th Assam Assembly' },
    bihar: { house: 'bla', name: 'Bihar Legislative Assembly', article: '18th Bihar Assembly' },
    chhattisgarh: {
        list: { url: 'https://cgvidhansabha.gov.in/hindi_new/mla_current.htm', read: readChhattisgarh }, name: 'Chhattisgarh Legislative Assembly', article: '6th Chhattisgarh Assembly',
        changes: {
            51: { name: 'Sunil Kumar Soni', party: 'BJP', since: '2024-11-23', source: news('statesman-raipur-2024-11', 'The Statesman', '2024-11-23', 'Landslide victory for BJP in Raipur South by-poll', 'https://www.thestatesman.com/india/landslide-victory-for-bjp-in-raipur-south-by-poll-1503368164.html') },
        },
        left: { 67: { name: 'Domanlal Korsewada', reason: 'died', date: '2026-10-30' } },
    },
    delhi: { house: 'dla', name: 'Delhi Legislative Assembly', article: '8th Delhi Assembly' },
    goa: { list: { url: 'https://www.goavidhansabha.gov.in/mlas.php', read: readGoa }, name: 'Goa Legislative Assembly', article: '8th Goa Assembly' },
    gujarat: { house: 'gujarat', name: 'Gujarat Legislative Assembly', article: '15th Gujarat Assembly' },
    haryana: { house: 'hrla', name: 'Haryana Legislative Assembly', article: '15th Haryana Assembly' },
    'himachal-pradesh': { house: 'hpvs', name: 'Himachal Pradesh Legislative Assembly', article: '14th Himachal Pradesh Assembly' },
    'jammu-and-kashmir': {
        house: 'jkla', name: 'Jammu and Kashmir Legislative Assembly', article: '1st Jammu and Kashmir Assembly (union territory)',
        corrections: {
            44: {
                listed: 'Peerzada Mohammad Syed', reason: 'died', date: '2026-11-26',
                source: {
                    id: 'statesman-2026-11-27', title: 'Peerzada Mohammad Syed, Congress MLA from Anantnag and former J&K minister, dies at 73 after brief illness',
                    publisher: 'The Statesman', type: 'news_article', publishedDate: '2026-11-27', retrievedAt: '2026-12-23',
                    url: 'https://www.thestatesman.com/india/peerzada-mohammad-syed-congress-mla-from-anantnag-and-former-jk-minister-dies-at-73-after-brief-illness-1503667579.html',
                    note: 'The Assembly\'s list still named him when it was read.',
                },
            },
        },
    },
    jharkhand: { house: 'jhla', name: 'Jharkhand Legislative Assembly', article: '6th Jharkhand Assembly' },
    kerala: { list: { url: 'https://niyamasabha.org/codes/members.htm', read: readKerala }, name: 'Kerala Legislative Assembly', article: '16th Kerala Assembly' },
    'madhya-pradesh': {
        house: 'mpla', name: 'Madhya Pradesh Legislative Assembly', article: '16th Madhya Pradesh Assembly',
        changes: {
            // Also read: Free Press Journal, 9 December 2026, and Dainik Jagran, 12 December 2026 (the oath).
            2: { for: 'Ramniwas Rawat', note: 'Declared elected by the High Court, which set aside the 2024 by-election result; upheld by the Supreme Court in December 2026', source: news('pioneer-vijaypur-2026-12', 'The Pioneer', '2026-12-10', "SC backs MP HC order, BJP's Rawat declared Vijaypur MLA", 'https://dailypioneer.com/india/sc-backs-mp-hc-order-bjps-rawat-declared-vijaypur-mla') },
        },
    },
    maharashtra: {
        elected: true, term: 15, checked: '2026-12-23', name: 'Maharashtra Legislative Assembly', article: '15th Maharashtra Assembly',
        changes: {
            201: { name: 'Sunetra Ajit Pawar', party: 'NCP', since: '2026-05-04', source: MH_BYPOLL },
            223: { name: 'Akshay Shivajirao Kardile', party: 'BJP', since: '2026-05-04', source: MH_BYPOLL },
        },
    },
    manipur: { house: 'manipur', name: 'Manipur Legislative Assembly', article: '12th Manipur Assembly' },
    meghalaya: { house: 'mgla', name: 'Meghalaya Legislative Assembly', article: '11th Meghalaya Assembly' },
    mizoram: { house: 'mizo', name: 'Mizoram Legislative Assembly', article: '9th Mizoram Legislative Assembly' },
    nagaland: { house: 'nagaland', name: 'Nagaland Legislative Assembly', article: '14th Nagaland Assembly' },
    odisha: { house: 'odisha', name: 'Odisha Legislative Assembly', article: '17th Odisha Legislative Assembly' },
    puducherry: { house: 'puddu', name: 'Puducherry Legislative Assembly', article: '16th Puducherry Assembly' },
    punjab: { house: 'pvs', name: 'Punjab Legislative Assembly', article: '16th Punjab Assembly' },
    rajasthan: { house: 'raj', name: 'Rajasthan Legislative Assembly', article: '16th Rajasthan Assembly' },
    sikkim: {
        house: 'sikkim', name: 'Sikkim Legislative Assembly', article: '11th Sikkim Assembly',
        noArea: {
            32: {
                text: 'only the Sangha, the clergy of Sikkim\'s recognised monasteries, may vote in it',
                source: {
                    id: 'rpa-1950-25a', title: 'Representation of the People Act, 1950, section 25A', type: 'legislative_record', retrievedAt: '2026-12-23',
                    publisher: 'Government of India (copy of the Chief Electoral Officer, Telangana)',
                    url: 'https://ceotelangana.nic.in/GE_2023/Representation%20of%20the%20people%20act,%201950.pdf',
                },
            },
        },
    },
    telangana: {
        elected: true, term: 3, checked: '2026-12-23', name: 'Telangana Legislative Assembly', article: '3rd Telangana Assembly',
        changes: {
            14: ruledBRS(SPEAKER.jan), 21: ruledBRS(SPEAKER.mar), 40: ruledBRS(SPEAKER.dec), 51: ruledBRS(SPEAKER.dec), 52: ruledBRS(SPEAKER.dec),
            53: ruledBRS(SPEAKER.jan), 79: ruledBRS(SPEAKER.dec), 99: ruledBRS(SPEAKER.mar), 119: ruledBRS(SPEAKER.dec),
            60: { vacant: { reason: 'disqualified by the High Court for defection', date: '2026-09-18' }, source: news('etv-khairatabad-2026-12', 'ETV Bharat', '2026-12-19', 'Telangana High Court Gives Green Signal For Khairatabad Bypoll', 'https://www.etvbharat.com/en/bharat/telangana-high-court-gives-green-signal-for-khairatabad-bypoll-enn26121905033') },
            61: { name: 'Naveen Yadav', party: 'INC', since: '2025-11-14', source: news('tnm-jubilee-hills-2025-11', 'The News Minute', '2025-11-14', 'Congress wins Jubilee Hills bye-poll, wrests seat from BRS', 'https://www.thenewsminute.com/telangana/congress-wins-jubilee-hills-bye-poll-wrests-seat-from-brs') },
            65: { party: 'IND', note: 'Elected for the Bharatiya Janata Party, which accepted this member\'s resignation from the party in July 2025', source: news('siasat-raja-singh-2025-07', 'The Siasat Daily', '2025-07-11', 'BJP accepts resignation of Goshamahal MLA Raja Singh from party', 'https://www.siasat.com/bjp-accepts-resignation-of-goshamahal-mla-raja-singh-from-party-3244633/') },
            71: { name: 'Sri Ganesh', party: 'INC', since: '2024-06-04', source: news('tnm-cantonment-2024-06', 'The News Minute', '2024-06-05', 'Congress wrests Secunderabad Cantonment Assembly seat from BRS', 'https://www.thenewsminute.com/telangana/congress-wrests-secunderabad-cantonment-assembly-seat-from-brs') },
        },
    },
    tripura: { house: 'tripura', name: 'Tripura Legislative Assembly', article: '13th Tripura Assembly' },
    'uttar-pradesh': { house: 'upvs', name: 'Uttar Pradesh Legislative Assembly', article: '18th Uttar Pradesh Assembly' },
    uttarakhand: { house: 'utkh', name: 'Uttarakhand Legislative Assembly', article: '5th Uttarakhand Assembly' },
    'west-bengal': { house: 'wbla', name: 'West Bengal Legislative Assembly', article: '18th West Bengal Assembly' },
};
