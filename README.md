# data.ftw

An open atlas of public money in India, by [ForThisWorld](https://forthis.world), at
[data.forthis.world](https://data.forthis.world). It shows who represents each place, what they did with their local
fund, and what each state spends. For each toll road on record it shows who built it, what it cost, who sanctioned it, how much it has earned, and why it is still tolled. Every
number links to its source, and claims are kept apart from findings. Anything unknown becomes an RTI question.

The atlas is the app: a map of India in light or dark, where zooming in reveals districts and the roads on record.
Search at the bottom finds any state, district (including renamed ones, e.g. Bengaluru), road or person; selecting
one opens a side panel (a drawer on phones) with every figure's grade and source, and what is still unknown. Every view
has its own link (`/in/infrastructure/toll-roads/nice-bmic`, `/in/karnataka/district/572`), and the browser's Back button closes the panel. It installs as an app (PWA) and works offline once visited.

## Ways to contribute

Add or correct sourced data, file an RTI and share the reply, improve the code, or (later) fund the work.
See **[CONTRIBUTING.md](CONTRIBUTING.md)**. Every change is reviewed by a person before it is published.

## Use it from your AI assistant

data.ftw is an MCP server at `https://data.forthis.world/api/mcp` (`http://localhost:3000/api/mcp` in development). Add it as
a custom connector in Claude, with `claude mcp add --transport http data-ftw <url>` in Claude Code, or as a `url`
entry in Cursor's `mcp.json`. The site's `/connect` page has the details and starter prompts. Tools: `search`,
`get_representative`, `list_representatives`, `get_state_finances`, `get_entity`, `list_toll_roads`, `get_data_gaps`, `draft_rti`, `submit_contribution` (opens a pull request).

## What's here

| Path | What |
| :--- | :--- |
| `src/` | The website (Next.js app code built with vinext on Cloudflare Workers, Tailwind, MapLibre): the atlas, state pages, toll roads, people, the RTI tracker, `/connect` |
| `src/app/api/` | `mcp` (MCP over HTTP), `contributions` (sourced change → pull request) |
| `data/in/` | The published record: reviewed JSON, each fact with its citation. Rules in [data/SOURCING.md](data/SOURCING.md) |
| `public/geo/in/` | Map boundaries: states from the Survey of India and 2011 districts by `npm run geo:build`, Lok Sabha seats by `npm run geo:pc`, assembly seats by `npm run geo:ac -- <state>`, toll roads from OpenStreetMap by `npm run geo:routes`; licences in its ATTRIBUTION.md |
| `data/in/mplads/`, `public/data/mplads/` | MPLADS for the current Lok Sabha: per-seat totals (the record) and per-work lists for Karnataka, from MoSPI's eSAKSHI dashboard (`npm run data:mplads`) |
| `data/in/representatives/` | Who holds each Lok Sabha seat (`npm run data:lok-sabha`) and each state assembly seat: Karnataka (`npm run data:karnataka-assembly`) and Tamil Nadu (`npm run data:tamil-nadu-assembly`) from their own sites, the others (`npm run data:assemblies`) from the National e-Vidhan Application, where most assemblies publish their member lists, or the assembly's own site; Arunachal Pradesh, Maharashtra and Telangana have no list a script can read, so theirs is the Election Commission's list of winners with the changes since then, each with its source; must be refreshed at least every six months |
| `data/in/local-bodies/` | Who runs each big city: the corporation, its mayor or administrator, the last election, and which services other bodies run. Written by a person from cited reports; `npm run data:cities` works out the assembly seats in each city from its boundary |
| `data/in/elections/` | How each sitting MP and MLA was elected: votes, lead, turnout, and earlier contests in the same seat, from the Election Commission's result files (`npm run data:elections`) |
| `scripts/scrapers/` | Source adapters (NHAI TIS, data.gov.in, Gazette, MCA); they write overlays for review, never the published files |
| `mcp-server/` | A local (stdio) MCP server over a clone's `data/`; contributions go to the site's `/api/contributions` |

## How it stays fast as it grows

A page carries no data, only the address of `atlas.json`, which holds what every view needs. Everything that grows with
the number of states is a file of its own, read when someone opens that state: its assembly
and how its members were elected (`public/record/in/assembly/<state>.json`), and its seat shapes
(`public/geo/in/ac/`). How MPs were elected is one more file. `npm run data:index` writes `public/record/` from `data/` before each build;
`src/lib/atlas-files.ts` says what goes where. A new kind of data that is large, or that grows with states, seats or
years, should follow the same rule. Documents and bulk tables do not belong in this repository.

## Running it

```bash
npm install             # also generates the data index
npm run dev             # http://localhost:3000/in
npm run data:validate   # every fact must cite a source it was read from
npm test                # search, AI tools, contributions, page summaries
npm run build
```

There is no database. The site reads the published record in `data/` through a module generated at build time
(`npm run data:index`, run automatically by `dev`, `build` and `npm install`), so nothing reads the filesystem or a
database at request time. The site runs on Cloudflare Workers.

To let the site open pull requests for contributions, set `GITHUB_CONTRIB_TOKEN` (contents and pull-request write
access to the repository). At most 25 contributions wait for review at a time; after that new ones are turned away
until some are reviewed. Without the token, contributions are still checked and the contributor is told how to open the
pull request by hand.

## Licence

- **Code:** [MIT](LICENSE).
- **Data:** [Open Database License (ODbL) 1.0](LICENSE-DATA). You can use it for anything, including commercial use,
  with attribution. If you publish a changed copy of the database, it must also be ODbL. See
  [data/LICENSE.md](data/LICENSE.md). Cited source documents keep their own terms. Map boundaries keep DataMeet's
  licences, and roads, streets and place names drawn on the map are © OpenStreetMap contributors (ODbL), with street tiles
  from OpenFreeMap (`public/geo/in/ATTRIBUTION.md`).
