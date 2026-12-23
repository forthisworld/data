/**
 * The state assemblies whose member lists are read from NeVA (scripts/fetch-assemblies.mjs). Karnataka and Tamil Nadu
 * have their own scripts, because their own sites say more. Seats and their numbers are in assembly-seats.json.
 *
 * Not here, because NeVA has no current list of them (checked 23 December 2026): Arunachal Pradesh and Kerala
 * (still the assemblies before the last election), Chhattisgarh, Goa, Maharashtra and Telangana (nearly empty).
 *
 * house: the assembly's name in its NeVA address. article: the Wikipedia article for `--check`.
 */
export const ASSEMBLIES = {
    'andhra-pradesh': { house: 'apa', name: 'Andhra Pradesh Legislative Assembly', article: '16th Andhra Pradesh Assembly' },
    assam: { house: 'asla', name: 'Assam Legislative Assembly', article: '16th Assam Assembly' },
    bihar: { house: 'bla', name: 'Bihar Legislative Assembly', article: '18th Bihar Assembly' },
    delhi: { house: 'dla', name: 'Delhi Legislative Assembly', article: '8th Delhi Assembly' },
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
    'madhya-pradesh': { house: 'mpla', name: 'Madhya Pradesh Legislative Assembly', article: '16th Madhya Pradesh Assembly' },
    manipur: { house: 'manipur', name: 'Manipur Legislative Assembly', article: '12th Manipur Assembly' },
    meghalaya: { house: 'mgla', name: 'Meghalaya Legislative Assembly', article: '11th Meghalaya Assembly' },
    mizoram: { house: 'mizo', name: 'Mizoram Legislative Assembly', article: '9th Mizoram Legislative Assembly' },
    nagaland: { house: 'nagaland', name: 'Nagaland Legislative Assembly', article: '14th Nagaland Assembly' },
    odisha: { house: 'odisha', name: 'Odisha Legislative Assembly', article: '17th Odisha Legislative Assembly' },
    puducherry: { house: 'puddu', name: 'Puducherry Legislative Assembly', article: '16th Puducherry Assembly' },
    punjab: { house: 'pvs', name: 'Punjab Legislative Assembly', article: '16th Punjab Assembly' },
    rajasthan: { house: 'raj', name: 'Rajasthan Legislative Assembly', article: '16th Rajasthan Assembly' },
    sikkim: { house: 'sikkim', name: 'Sikkim Legislative Assembly', article: '11th Sikkim Assembly' },
    tripura: { house: 'tripura', name: 'Tripura Legislative Assembly', article: '13th Tripura Assembly' },
    'uttar-pradesh': { house: 'upvs', name: 'Uttar Pradesh Legislative Assembly', article: '18th Uttar Pradesh Assembly' },
    uttarakhand: { house: 'utkh', name: 'Uttarakhand Legislative Assembly', article: '5th Uttarakhand Assembly' },
    'west-bengal': { house: 'wbla', name: 'West Bengal Legislative Assembly', article: '18th West Bengal Assembly' },
};
