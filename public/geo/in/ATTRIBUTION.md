# Map boundaries: sources and licences

Built by `scripts/build-geo.mjs` (`npm run geo:build`), `scripts/build-assembly.mjs` (`npm run geo:ac`) and
`scripts/build-constituencies.mjs` (`npm run geo:pc`). Every source file is pinned to a commit or by its sha256.

The four boundary files are cut from **one set of polygons**, simplified once, so a border shared by two layers is
exactly the same line in both.

| File | How it is made | Source | Licence |
| :--- | :--- | :--- | :--- |
| `states.geojson` | 36 states and union territories as they are today | Survey of India, state boundaries, from [indian_admin_boundaries](https://github.com/ramSeraph/indian_admin_boundaries/releases/tag/states) (`SOI_States`) | CC0 1.0, asking for credit to DataMeet and the government source |
| `india.geojson` | national outline: the states, and four small areas the Survey of India marks as disputed between states, merged | same file | same |
| `districts.geojson` | 640 districts as of Census 2011, fitted into today's states | Local Government Directory (LGD), districts of the 2011 Census, from the same collection ([`Districts_2011`](https://github.com/ramSeraph/indian_admin_boundaries/releases/tag/census-2011)); `SOI_Districts` for the land that moved from Khammam in 2014; `Districts/Census_2011/2011_Dist.shp` of DataMeet's [maps repository](https://github.com/datameet/maps) for the edge of the area where the Census was not taken | CC0 1.0; DataMeet's file CC BY 2.5 India |
| `labels.geojson` | one point inside each state and each district, with its area in km², for placing names | derived from the files above | as above |
| `pc.geojson`, `pc-lines.geojson` | Lok Sabha seats: each seat clipped to its state on `states.geojson`, so seat edges on a state border are the state line itself; lines are drawn only between seats in the same state. Parts of a state the source leaves in no seat (border strips where the two files differ, some water and marsh) are given to the neighbouring seat of the same state; islands and exclaves that touch no seat are given to the nearest seat of the same state (the build prints each one). Where a state's assembly seats are built (30 states), its Lok Sabha seats are drawn as the union of their assembly seats, so the two layers agree. Assam and Jammu & Kashmir (except Ladakh) were redrawn in 2023 and 2022: Jammu & Kashmir's seats are the union of its assembly seats, by table B of the Delimitation Commission's order of 5 May 2022, and Assam's are from `assam_ls_new_borders.geojson` of [2024_maps_supplement](https://github.com/shijithpk/2024_maps_supplement) (by Shijith Kunhitty, the Unlicense, commit `ea7b72f`), traced from the Election Commission's map. The part of Jammu & Kashmir that votes in no seat is left empty | `parliamentary-constituencies/india_pc_2019_simplified.geojson` (by Arun Ganesh), same pinned commit; built by `scripts/build-constituencies.mjs` (`npm run geo:pc`). One erratum fixed: seat 30 in Maharashtra is Mumbai South Central | CC0 1.0 |
| `ac/<state>.geojson`, `ac/<state>-lines.geojson` | Assembly seats for the 30 states and territories we have checked, clipped to the state on `states.geojson`, lines only between seats; each records its Lok Sabha seat and 2011 districts. Seat names follow each assembly's own member list. The Lok Sabha seat was compared with Wikipedia's lists of constituencies and corrected for a few seats in Delhi, Odisha, Punjab, Rajasthan, Tamil Nadu, Tripura, Uttar Pradesh and West Bengal, all listed in `scripts/lib/assembly-seats.mjs`. Jammu & Kashmir (redrawn in 2022) and Sikkim are from `j_and_k_assembly_new_borders.geojson` and `sikkim_assembly_updated.geojson` of [2024_maps_supplement](https://github.com/shijithpk/2024_maps_supplement) (by Shijith Kunhitty, the Unlicense, commit `ea7b72f`), made from the Chief Electoral Officer's and the Election Commission's maps and simplified to about 40 m; two towns checked near a line were 100 to 400 m on the wrong side of it. **Corrected with polling stations and village outlines:** see below. Not built: Assam (redrawn in 2023; no openly licensed map found). Sikkim's Sangha seat has no area. Border strips in no seat are given to the neighbouring seat, and exclaves to the nearest seat. One area in Bengaluru (about 10 km2) is drawn in the source with no seat number; it is BBMP ward 114, Agaram, which the BBMP 198-ward list of 2009 places in Shanti Nagar (seat 163), so it is joined to that seat | `assembly-constituencies/India_AC.shp`, same pinned commit; built by `scripts/build-assembly.mjs` (`npm run geo:ac -- karnataka`). DataMeet warns of shifts in this file, so only states that pass the seat-count check are built. Polling stations: `ECI_PollingStations_2017` (read from the Election Commission's psleci.nic.in by Aaron Rudkin), `ECI_PollingStations_2014`, `Bhuvan_AP_PollingStations_2014`, `Bhuvan_Punjab_PollingStations_2020`, `Bihar_PollingStations_2025` and `NESDR_Manipur_PollingStations` of [indian_facilities](https://github.com/ramSeraph/indian_facilities/releases/tag/elections). Villages: `SOI_villages` and `LGD_Villages` of [indian_admin_boundaries](https://github.com/ramSeraph/indian_admin_boundaries/releases/tag/villages) | CC BY 2.5 India; polling stations and villages CC0 1.0 |
| `routes.geojson` | toll roads as lines, one feature per section, with the 2011 districts and states each passes through | OpenStreetMap ways pinned in `scripts/routes.json`, fetched by `scripts/build-routes.mjs` (`npm run geo:routes`) | ODbL 1.0, © OpenStreetMap contributors |

NICE Road's two sections are matched to OSM by name and position, not from the 1997 Framework Agreement (which is not
public): the Peripheral Road is the ways named "NICE Road" (Hosur Road to Tumkur Road); the Link Road is the ways named
"NICE Expressway" on the city side of the Peripheral Road, about 9.9 km each way. The ~2.8 km of "NICE Expressway"
beyond the junction toward Mysore is left out, since this record does not cover the expressway.

Attribution: *State boundaries: Survey of India. Districts: Local Government Directory. Collected by ramSeraph and the [DataMeet India community](http://datameet.org/). Seat boundaries: DataMeet and Shijith Kunhitty, corrected with the Election Commission's polling stations and the Survey of India's village outlines. Roads © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).*

At city zoom the atlas also draws streets, water, parks and local place names from [OpenFreeMap](https://openfreemap.org)'s
OpenStreetMap tiles (ODbL; OpenMapTiles schema), loaded from their servers. Their `boundary` layer and country/state
names are not drawn, so the borders on the map are only the ones in this folder. Credit shown on the map, as
OpenFreeMap asks: *OpenFreeMap © OpenMapTiles Data from OpenStreetMap*. At street zoom the simplified
outline can sit a little off the OSM coastline (e.g. Mumbai); less-simplified boundaries will fix that.

## How seat lines were corrected

The open maps of assembly seats all go back to one drawing, which is wrong by kilometres in places. We correct it in two steps:

1. **Polling stations.** Six lists, mostly the Election Commission's of 2014 and 2017, give the position and the seat of
   stations at about 745,000 places. Where they agree with the map, the map's line is kept. Where they do not, each station
   takes the land nearer to it than to any other station for its own seat. This also draws the seats inside Ahmedabad, Surat
   and Indore, which the map has as one shape each. Stations whose position cannot be right are left out;
   `scripts/lib/polling-stations.mjs` says how that is decided.
2. **Villages.** Outside towns a seat is made of whole villages. Where a line cuts a village whose stations are all of one seat,
   or one with no station that lies mostly in one seat, the line is moved to the edge of the village. The outlines are the Survey
   of India's, and for Rajasthan and Tripura the Local Government Directory's. There are none for Arunachal Pradesh, Manipur,
   Meghalaya, Mizoram and Nagaland.

The lines are then thinned, which moves them by 80 m at most. A seat with too few stations we can believe keeps the map's line, apart
from the villages: 29 seats, among them seven around Haridwar, five in Nagaland and six in and around Mumbai and Pune. Jammu & Kashmir and Sikkim
use other maps and are not corrected.

Checked on 23 December 2026:

- All stations: 99.7% of the places are in their own seat, 92.7% before; 0.2% are more than 500 m outside it, 4.4% before.
  The lines were drawn with these stations, so the next test is the fairer one.
- A fifth of the stations hidden, by squares of about 500 m, and the lines drawn from the rest: 97.8% of the hidden ones fell in
  their own seat, and 0.6% were more than 500 m outside it. (`node scripts/test-seats.mjs`)
- Towns that a district is run from and that share a seat's name: 391 of 406 are in that seat, 382 before.

The lines are still approximate: near one, a spot can fall in the seat next to its own.

Notes:

- **Districts are 2011 boundaries.** Districts created since 2011 are not shown separately. `census2011Code` is the
  Census 2011 district code. A district is in the state most of it lies in today (Hyderabad in Telangana, Leh and
  Kargil in Ladakh). Where the two maps' lines differ, the Survey of India's state line counts, and a strip in no
  district goes to the neighbouring district of the same state.
- **Andhra Pradesh and Telangana.** The part of the 2011 district of Khammam that moved to Andhra Pradesh in 2014 is
  shown there, in East Godavari and West Godavari, as the Survey of India has it.
- **Disputed areas.** The Survey of India marks four areas of 4 to 15 km² as disputed between states (Madhya Pradesh and
  Gujarat; Rajasthan and Gujarat; Madhya Pradesh and Rajasthan; West Bengal, Bihar and Jharkhand). They are inside the
  national outline and in no state here.
- **The area where the Census was not taken** is the part of the former state of Jammu & Kashmir west and north of the
  districts that were enumerated, mostly the area under Pakistani administration. It is inside the boundary of India as
  the Survey of India draws it, so it is part of the national outline and of Jammu & Kashmir or Ladakh, but it is in no
  district and has no data. Its edge is that of "Data Not Available" in DataMeet's district file.
- **The national outline is the Survey of India's**, as India's geospatial guidelines (2021) ask of political maps.
- **Simplified for the web** (bends smaller than about 600 m straightened, coordinates to 0.001°). Small islands and
  enclaves are kept but coarsened.
- **No basemap borders are used.** Third-party basemaps draw their own international borders, which could contradict this
  outline, so the street layer at city zoom (OpenFreeMap) is drawn without its boundary layer or country/state names.
- These files are not part of the ODbL-licensed data.ftw database; they keep the licences above.
