# data.ftw: how to work on this repository

What the project is: `README.md`. Rules for data: `data/SOURCING.md`. How people contribute: `CONTRIBUTING.md`.
The owner's plan is `PLAN.md`; it is personal, kept on their machines only, and must never be committed.

## Branches
- `main` is the live site: a push to it deploys https://data.forthis.world. Never commit to it directly.
- `develop` takes code. `data` takes changes to the published record, including contributions from the public.
- Work on a short-lived branch from `develop` or `data`, and open a pull request back to the one it came from. A change
  that needs both (a new kind of data and the page that shows it) goes to `develop`.
- To release: merge `develop` or `data` into `main` when its Check run passes, then bring `main` back into both, so all
  three start level. Delete the short-lived branch.
- Do not rebase or squash work that is already on another long-lived branch: it leaves two copies of the same commit.

## Before a pull request
`npm run typecheck && npm run data:validate && npm run lint && npm test && npm run build`. CI runs the same.

## Data
- Every fact needs a source someone has read. If a refresh changes something about a named person (a death, a resignation, a
  new party), confirm it in a second, independent source before publishing.
- Refresh with the scripts, never by hand, in this order: `data:lok-sabha`, `data:karnataka-assembly`,
  `data:tamil-nadu-assembly`, `data:assemblies` (29 states; `-- --check <state>` compares with a second list), `data:mplads`,
  `data:activity` (about 1,300 requests; run it after a session of Parliament ends). Read the diff before committing.
- `data:elections` ties each member to the Election Commission's result. Run it by hand after an election or a by-election, once
  the Commission has published it: add its page to `scripts/lib/elections.mjs`, run, and read `temp/eci/doubtful.txt`, the
  names that matched loosely. Until then a new member is shown without a result. Only www.eci.gov.in may be read by a script:
  old.eci.gov.in forbids it (robots.txt). Do not use the Trivedi Centre's Lok Dhaba archive: its terms are non-commercial.
- Cities (`data/in/local-bodies/`) are written by hand, each fact about a person from two sources. `data:cities` fills in their
  assembly seats; run it after adding a city or redrawing a state. A city's slug may not be a state's (Delhi is
  `delhi-corporation`). Kolkata's next hearing is on 6 January 2027; the three Hyderabad corporations have no poll date yet.
- One party has one name and one short name everywhere, from `scripts/lib/party-names.mjs`; `data:validate` checks it.
- `.github/workflows/refresh.yml` does this on a schedule (`scripts/refresh.mjs`): member lists every Monday, the rest on the
  2nd of each month. It opens an issue with what changed; a person opens and merges the pull request into `data`.
- Office-holders must have been read in the last six months, or `data:validate` fails for everyone.
- Arunachal Pradesh, Maharashtra and Telangana have no list a script can read. A person looks for changes at least every
  six months and enters them in `scripts/lib/assemblies.mjs`; the comment there says how. The Kerala and Chhattisgarh lists
  stop when a seat has a new name: look the person up, then correct `scripts/elected/<state>.json`.
- After a state election the assembly has a new number and `data:assemblies` stops for that state: check the new list, run it
  with `--new-assembly`, and delete the old file. If seats were redrawn, take the state out of `scripts/lib/assembly-seats.mjs`.
- Maps need a licence that allows any use. Assam's assembly seats are not drawn: no open map of the 2023 seats was found.
- The seat maps that may be used are wrong by kilometres in places, so `geo:ac` corrects them with polling stations and
  village outlines (`scripts/lib/redraw-seats.mjs`). After `geo:build`, or a change to that script, run `geo:ac -- all`, then
  `geo:pc`; both need about 5 GB of memory. `node scripts/test-seats.mjs <state>` measures how good the lines are.
- A renamed state goes in `scripts/lib/state-names.mjs` and, with its gazette source, in `data/in/regions/states.json`.
  Its slug stays the same, so links keep working.
- Folders starting with `_` are drafts and are not published. `data/in/affidavits/_pilot/` is waiting for a decision and a
  legal review.
- Do not switch off certificate checking for a government site: use `scripts/lib/get-text.mjs`.

## Contributions from strangers
`src/lib/contrib/` turns them into pull requests. Treat every field as hostile: it may not reach a file path, a commit
message or a pull request's formatted text unchecked. The limits are described in `src/lib/contrib/limit.ts`.
