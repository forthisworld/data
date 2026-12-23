import Link from 'next/link';

export const metadata = {
    title: 'Licences and map credits',
    description: 'What you may do with data.ftw: code under MIT, data under the ODbL, and the credits for the map.',
};

const ROWS: { what: string; licence: string; href: string; note: string }[] = [
    { what: 'The published record (data/)', licence: 'Open Database License (ODbL) 1.0', href: 'https://opendatacommons.org/licenses/odbl/1-0/', note: 'Use it for anything, including commercial use, with credit to data.ftw (ForThisWorld). If you publish a changed copy of the database, it must also be under the ODbL.' },
    { what: 'The code', licence: 'MIT', href: 'https://github.com/forthisworld/data/blob/main/LICENSE', note: 'Use, copy and change it for any purpose, keeping the copyright notice.' },
    { what: 'State, district and national boundaries', licence: 'CC0 1.0 (public domain)', href: 'https://github.com/ramSeraph/indian_admin_boundaries', note: 'States and the national outline from the Survey of India’s map; the districts of the 2011 Census from the government’s Local Government Directory, both collected by ramSeraph with the DataMeet community. The edge of the area where the Census was not taken is from DataMeet’s map (CC BY 2.5 India). How they were built: /geo/in/ATTRIBUTION.md.' },
    { what: 'Lok Sabha seat boundaries', licence: 'CC0 1.0 (public domain)', href: 'https://github.com/datameet/maps/tree/master/parliamentary-constituencies', note: 'DataMeet’s simplified 2019 constituencies by Arun Ganesh, used only where we do not draw a Lok Sabha seat from its assembly seats: Ladakh and the union territories without an assembly. Assam and Jammu & Kashmir were redrawn since; see the next row.' },
    { what: 'Seats of Jammu & Kashmir and Sikkim, and Assam’s Lok Sabha seats', licence: 'The Unlicense (public domain)', href: 'https://github.com/shijithpk/2024_maps_supplement', note: 'Maps by Shijith Kunhitty, made from the maps of the Election Commission and the Chief Electoral Officers, simplified and clipped to our state boundaries. The lines are approximate: near a line, a spot can fall in the seat next to its own.' },
    { what: 'Who holds each Lok Sabha seat', licence: 'Facts from the Lok Sabha Secretariat’s member list', href: 'https://sansad.in/ls/members', note: 'Only each seat’s member, party, terms and status are taken, with the date read; no photos, biographies or contact details.' },
    { what: 'Assembly seat boundaries', licence: 'CC BY 2.5 India', href: 'https://github.com/datameet/maps/tree/master/assembly-constituencies', note: 'DataMeet’s assembly constituencies, clipped to our state boundaries and corrected with polling stations and village outlines (next two rows). Assam’s assembly seats, redrawn in 2023, are not drawn.' },
    { what: 'Corrections to seat boundaries', licence: 'CC0 1.0 (public domain)', href: 'https://github.com/ramSeraph/indian_facilities', note: 'Where polling stations stand, and the seat of each, from the Election Commission’s lists of 2014 and 2017 and lists of four states, collected by Aaron Rudkin and ramSeraph. Where they show that a line of the map is wrong, it is moved. The lines are still approximate: within some hundred metres of one, a spot can fall in the seat next to its own.' },
    { what: 'Village outlines used to correct seat boundaries', licence: 'CC0 1.0 (public domain)', href: 'https://github.com/ramSeraph/indian_admin_boundaries', note: 'From the Survey of India, and for Rajasthan and Tripura from the Local Government Directory, collected by ramSeraph. Outside towns a seat is made of whole villages, so its line follows their edges.' },
    { what: 'Who holds each Karnataka assembly seat', licence: 'Facts from the Karnataka Legislative Assembly’s member list', href: 'https://kla.kar.nic.in/assembly/member/members.htm', note: 'Only each seat’s member, party, by-election date and status are taken, with the date read.' },
    { what: 'Who holds each Tamil Nadu assembly seat', licence: 'Facts from the Tamil Nadu Legislative Assembly’s member list', href: 'https://assembly.tn.gov.in/17thassembly/members.php', note: 'Only each seat’s member, party, office and status are taken, with the date read; no addresses, telephone numbers or e-mail addresses. By-election dates are from the news report cited.' },
    { what: 'Who holds each seat of the other assemblies', licence: 'Facts from the assemblies’ member lists, on the National e-Vidhan Application or their own sites', href: 'https://neva.gov.in', note: 'For Arunachal Pradesh, Maharashtra and Telangana: the Election Commission’s list of those elected, with later changes from the reports cited on each seat. Only each seat’s member, party and status are taken, with the date read; no photos, addresses, telephone numbers or dates of birth.' },
    { what: 'How each member was elected', licence: 'Figures from the Election Commission of India’s statistical reports and index cards', href: 'https://www.eci.gov.in/statistical-reports', note: 'Votes, shares, margins and turnout in each sitting member’s seat, with the date read. The files also give each candidate’s sex, age and category, which we do not publish. The Commission says the returning officers’ statutory forms are final.' },
    { what: 'MPLADS works and spending', licence: 'Figures from MoSPI’s e-SAKSHI portal', href: 'https://mplads.mospi.gov.in/digigov/dashboard.html', note: 'Per-seat totals and, for Karnataka, each work: amounts, dates, stage, implementing agency and who was paid, as the portal lists them, with the date read.' },
    { what: 'Roads drawn on the map', licence: 'ODbL 1.0, © OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright', note: 'Each toll road is drawn from the OpenStreetMap ways listed in scripts/routes.json.' },
    { what: 'Streets, water and place names at city zoom', licence: 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap (ODbL 1.0)', href: 'https://openfreemap.org', note: 'Loaded from OpenFreeMap’s servers; the tiles follow the OpenMapTiles schema (openmaptiles.org) and the data is © OpenStreetMap contributors. Their borders and country names are not drawn; only our boundary files draw borders.' },
    { what: 'Source documents', licence: 'Their publishers’ own terms', href: 'https://github.com/forthisworld/data/blob/main/data/SOURCING.md', note: 'We link to judgments, audits, gazettes, filings and reports; we do not relicense them.' },
    { what: 'Map software and fonts', licence: 'BSD-3-Clause (MapLibre GL JS), SIL OFL (Geist)', href: 'https://github.com/maplibre/maplibre-gl-js/blob/main/LICENSE.txt', note: '' },
];

export default function LicencesPage() {
    return (
        <div className="min-h-screen bg-ftw-bg text-ftw-text">
            <div className="container mx-auto max-w-3xl px-4 py-12">
                <p className="text-sm text-ftw-muted"><Link href="/in" className="hover:underline">← Back to the atlas</Link></p>
                <h1 className="mt-3 text-4xl font-semibold tracking-tight">Licences and map credits</h1>
                <p className="mt-3 text-ftw-muted">
                    data.ftw is meant to be reused. Credit it as <em>data.ftw (ForThisWorld)</em>, and credit the map sources below
                    when you reuse the map.
                </p>
                <div className="mt-8 divide-y divide-ftw-line rounded-2xl border border-ftw-line bg-ftw-surface">
                    {ROWS.map(r => (
                        <section key={r.what} className="p-5">
                            <h2 className="font-semibold">{r.what}</h2>
                            <p className="mt-0.5 text-sm"><a href={r.href} target="_blank" rel="noopener noreferrer" className="font-medium text-ftw-accent hover:underline">{r.licence}</a></p>
                            {r.note && <p className="mt-1.5 text-sm text-ftw-muted">{r.note}</p>}
                        </section>
                    ))}
                </div>
            </div>
        </div>
    );
}
