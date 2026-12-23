/**
 * The data.ftw MCP server, served over HTTP at /api/mcp so any MCP client
 * (Claude, Cursor, ChatGPT connectors, ...) can use the published record by URL.
 *
 * Read tools serve the bundled published record. submit_contribution opens a
 * pull request against the `data` branch after the sourcing checks pass;
 * nothing is published until a reviewer merges it.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getCountryData, findEntity } from '@/lib/data/store';
import { searchAll } from '@/services/search.service';
import { getDataGaps } from '@/services/toll-road-analytics';
import { assembliesOnRecord, getRepresentative, getStateFinances, listRepresentatives } from '@/services/representative.service';
import { ContributionSchema, bundledFile, submitContribution } from '@/lib/contrib/contribute';
import { contributionLimited, type Limiter } from '@/lib/contrib/limit';

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const json = (v: unknown) => text(JSON.stringify(v, null, 2));

export const MCP_INSTRUCTIONS = `data.ftw is an open, cited record of Indian governance data: who represents each place (every Lok Sabha seat; the assemblies of ${assembliesOnRecord('in')}), what MPs did with their local fund (MPLADS), their attendance and questions, each state's audited accounts, Bengaluru's city government, and toll roads (who built them, what they cost, who sanctioned them, what they earned, why they are still tolled).
Start with search: it finds people, seats, places and roads, and gives each one's path. Then use get_representative for a seat and its MP or MLA, list_representatives to compare the members of a state, get_state_finances for a state's accounts, and get_entity for a road, person, state or city.
Always cite the source given with a figure and the date it was read, and repeat its caveats where they matter. In records with a basis, court_finding, audit_finding, official_record and company_filing are established; reported and claim are not. Never present a claim as a fact.
What is not on record is unknown, not zero and not evidence of wrongdoing. Say it is missing, and offer get_data_gaps or draft_rti (a Right to Information request). submit_contribution proposes a sourced change, which becomes a pull request for human review.`;

/** @param address who is asking, and @param limiter what counts them, to limit contributions per address */
export function createMcpServer(address = 'local', limiter?: Limiter): McpServer {
    const server = new McpServer({ name: 'data.ftw', version: '0.4.0' }, { instructions: MCP_INSTRUCTIONS });

    server.tool(
        'search',
        'Search the record: MPs and MLAs by name or seat (old and new place names both work), states, districts, cities, toll roads. Every word must match, so use few words, e.g. "Tejasvi Surya" or "Bengaluru South MP". Returns name, type, short description and the page path. At most 20 results.',
        { query: z.string().min(2), country: z.string().default('in') },
        async ({ query, country }) => {
            const results = await searchAll(country, query);
            return results.length ? json(results) : text(`Nothing on record matches '${query}'. Try fewer words or another spelling. MLAs are on record only for ${assembliesOnRecord(country)} so far.`);
        }
    );

    server.tool(
        'get_representative',
        'One Lok Sabha or assembly seat and who holds it: party and terms, the MP\'s local fund (MPLADS) proposed, sanctioned and paid, attendance and questions, election record, the seats above and inside it, what is not on record, and the source and caveats of each part. Takes the path from search.',
        { path: z.string().describe('A seat\'s path, e.g. "/in/karnataka/lok-sabha/29-25" or "/in/karnataka/assembly/165"'), country: z.string().default('in') },
        async ({ path, country }) => {
            const found = await getRepresentative(country, path);
            return found ? json(found) : text(`No seat at '${path}'. Use search with the member's or the seat's name to get its path.`);
        }
    );

    server.tool(
        'list_representatives',
        `All the seats of one state in one house, a short row each, to compare members: for MPs the share of the local fund proposed and paid, days signed and questions; for MLAs the winning margin. Assemblies are on record only for ${assembliesOnRecord('in')} so far.`,
        {
            state: z.string().describe('State slug, e.g. "karnataka", "tamil-nadu"'),
            house: z.enum(['lok_sabha', 'assembly']).default('lok_sabha'),
            party: z.string().optional().describe('Only this party: its full or short name, e.g. "INC"'),
            country: z.string().default('in'),
        },
        async ({ state, house, party, country }) => json(await listRepresentatives(country, state, house, party))
    );

    server.tool(
        'get_state_finances',
        'A state\'s audited accounts (CAG Finance Accounts) for the two latest years on record: receipts, own taxes, spending, capital outlay, deficits and what it owes. Each figure has its place in the source document. Says why if a state is missing.',
        { state: z.string().describe('State slug, e.g. "karnataka"'), country: z.string().default('in') },
        async ({ state, country }) => json(await getStateFinances(country, state))
    );

    server.tool(
        'get_entity',
        'Full record for one toll road, person, state or city by slug (e.g. "nice-bmic", "dnd-flyway", "karnataka", "narendra-modi", "bengaluru"), including every source. For an MP or MLA\'s seat use get_representative. Each money value has sourceId and basis.',
        { slug: z.string(), country: z.string().default('in') },
        async ({ slug, country }) => {
            const d = getCountryData(country);
            if (!d) return text(`No data for country '${country}'`);
            const found = d.tollRoads.find(t => t.slug === slug) ?? findEntity(d.persons, slug) ?? findEntity(d.infrastructure, slug) ?? findEntity(d.regions, slug) ?? d.localBodies.find(b => b.slug === slug);
            return found ? json(found) : text(`Not found: ${slug}. Use search first.`);
        }
    );

    server.tool(
        'list_toll_roads',
        'All toll roads in the record with tolling status, project cost and number of sources.',
        { country: z.string().default('in') },
        async ({ country }) => json((getCountryData(country)?.tollRoads ?? []).map(t => ({
            slug: t.slug, name: t.name, regions: t.regionIds, tolling: t.tolling?.status ?? 'unknown',
            projectCost: t.projectCost ? { ...t.projectCost } : null, sources: t.sources.length,
        })))
    );

    server.tool(
        'get_data_gaps',
        'What is NOT yet known about a toll road or a city: open questions, ready-to-file RTI drafts (roads), and claims that still need a primary source. This is where contributions help most. For a seat, see notOnRecord in get_representative.',
        { slug: z.string(), country: z.string().default('in') },
        async ({ slug, country }) => {
            const city = getCountryData(country)?.localBodies.find(b => b.slug === slug);
            if (city) return json({ openQuestions: city.openQuestions });
            const road = getCountryData(country)?.tollRoads.find(t => t.slug === slug);
            if (!road) return text(`No list of gaps for '${slug}'. Toll roads and cities have one; use search to find their slugs.`);
            return json({
                openQuestions: road.analysis?.openQuestions ?? [],
                gaps: getDataGaps(road).map(g => ({ label: g.label, whyItMatters: g.whyItMatters, authority: g.departmentHint, rtiSubject: g.rtiSubject, rtiBody: g.rtiBody })),
                claimsToConfirm: (road.claims ?? []).map(c => ({ claimedBy: c.claimedBy, date: c.date, text: c.text })),
            });
        }
    );

    server.tool(
        'draft_rti',
        'Draft a Right to Information (RTI Act, 2005) application about a toll road, seat, state, city or person on record. Returns subject and body; file it at https://rtionline.gov.in for central authorities, or by post to the Public Information Officer for state ones.',
        { slug: z.string().describe('A slug, or a seat\'s path from search'), question: z.string().min(10), country: z.string().default('in') },
        async ({ slug, question, country }) => {
            const d = getCountryData(country);
            if (!d) return text(`No data for country '${country}'`);
            const road = d.tollRoads.find(t => t.slug === slug);
            const seat = road ? null : await getRepresentative(country, slug);
            const name = road?.name
                ?? (seat ? `the ${seat.seat} ${seat.role === 'MP' ? 'Lok Sabha' : 'assembly'} constituency, ${seat.state}` : undefined)
                ?? (findEntity(d.persons, slug) ?? findEntity(d.regions, slug) ?? d.localBodies.find(b => b.slug === slug))?.name;
            if (!name) return text(`Not found: ${slug}. Use search first.`);
            const authority = road?.concession?.grantingAuthority ?? 'the relevant public authority';
            return json({
                authority,
                subject: `RTI Application - ${name}: ${question.slice(0, 80)}`,
                body: [
                    'To,', 'The Public Information Officer,', `[${authority}]`, '',
                    'Subject: Application under the Right to Information Act, 2005', '', 'Sir/Madam,', '',
                    `I request the following information regarding ${name}:`, '',
                    `1. ${question}`, '2. Copies of any documents, statements or audits containing this information', '',
                    'I am willing to pay the applicable fees as prescribed under the RTI Act.', '',
                    'Thanking you,', '[YOUR NAME]', '[YOUR ADDRESS]',
                ].join('\n'),
                afterwards: 'When you get a reply, contribute it with submit_contribution (source type "rti_response") so everyone can use it.',
            });
        }
    );

    server.tool(
        'submit_contribution',
        'Propose a sourced change to one record. It must pass the sourcing rules (every number needs sourceId + basis; every source needs a url and the date you read it as retrievedAt). If it passes, a pull request is opened against the data branch for human review; nothing is published until it is merged.',
        {
            entityType: z.enum(['toll_road', 'person', 'infrastructure', 'region']),
            entitySlug: z.string(),
            patch: z.record(z.string(), z.unknown()).describe('Fields to add or replace, e.g. {"collections":[...]} or {"projectCost":{...}}'),
            sources: ContributionSchema.shape.sources,
            submitter: z.string().describe('Your name or handle, for attribution'),
            note: z.string().optional().describe('Context for the reviewer'),
            country: z.string().default('in'),
        },
        async args => {
            const parsed = ContributionSchema.safeParse(args);
            if (!parsed.success) return json({ status: 'rejected', errors: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`) });
            if (await contributionLimited(address, limiter)) return text('Too many submissions from this address; try again later.');
            const c = parsed.data;
            try {
                return json(await submitContribution(c, bundledFile(c.country, c.entityType, c.entitySlug)));
            } catch (e) {
                console.error('Contribution failed:', e);
                return text('Could not open the pull request; try again later.');
            }
        }
    );

    return server;
}
