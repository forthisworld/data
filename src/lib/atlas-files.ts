/**
 * How the atlas's data is cut into files, so that no page grows as more states are added:
 *
 *   atlas.json              what every view needs: places, roads, people, the Lok Sabha and its figures,
 *                           and one line for each assembly on record
 *   assembly/<state>.json   one state's assembly seats, members and their election records
 *   assembly-search.json    every assembly seat and member, as short rows, for the search box
 *
 * scripts/gen-record-files.ts writes them to public/record/<country>/ before every build. A page
 * carries only the address of atlas.json; the browser reads the other two when it needs them, and
 * keeps them. The server reads the record itself and does not use these files.
 */
import type { AtlasData, HouseData } from '@/services/country.service';

type Elections = NonNullable<AtlasData['elections']>;

/** One assembly, as atlas.json names it. */
export interface AssemblyRef {
    house: string;
    term: number;
    asOf: string;
    /** Whether the map has this assembly's seat boundaries. */
    drawn: boolean;
    /** The address of assembly/<state>.json. */
    file: string;
}

export interface AtlasCore extends Omit<AtlasData, 'assemblies'> {
    assemblies: Record<string, AssemblyRef>;
    /** The address of assembly-search.json. */
    assemblySearch: string;
}

export interface AssemblyFile extends HouseData {
    /** Members' election records, by seat id. */
    elections: Elections['bySeat'];
}

/** Seat number, seat name, member ("" when vacant), party (an index into `parties`, -1 when vacant). */
export type AssemblySearchRow = [number: number, seat: string, member: string, party: number];
export interface AssemblySearch {
    /** Short name and full name. */
    parties: [short: string, full: string][];
    states: Record<string, AssemblySearchRow[]>;
}

/** Assembly seats are numbered ("karnataka:163"); Lok Sabha seats are not ("karnataka:29-25", "assam:barpeta"). */
export const isAssemblySeat = (id: string) => /:\d+$/.test(id);
export const stateOfSeat = (id: string) => id.slice(0, id.indexOf(':'));

const pick = <T>(all: Record<string, T>, keep: (id: string) => boolean) => Object.fromEntries(Object.entries(all).filter(([id]) => keep(id)));

export function assemblyFile(data: AtlasData, state: string): AssemblyFile {
    return { ...data.assemblies[state], elections: pick(data.elections?.bySeat ?? {}, id => isAssemblySeat(id) && stateOfSeat(id) === state) };
}

export function assemblySearch(data: AtlasData): AssemblySearch {
    const parties: AssemblySearch['parties'] = [];
    const indexOf = new Map<string, number>();
    const party = (short: string, full: string) => {
        const key = `${short}\n${full}`;
        if (!indexOf.has(key)) indexOf.set(key, parties.push([short, full]) - 1);
        return indexOf.get(key)!;
    };
    return {
        states: Object.fromEntries(Object.entries(data.assemblies).map(([state, h]) => [state, h.seats.map((s): AssemblySearchRow =>
            [s.number!, s.name, s.member?.name ?? '', s.member ? party(s.member.partyShort ?? s.member.party, s.member.party) : -1])])),
        parties,
    };
}

export function atlasCore(data: AtlasData, urls: { assembly: (state: string) => string; search: string }): AtlasCore {
    return {
        ...data,
        elections: data.elections && { ...data.elections, bySeat: pick(data.elections.bySeat, id => !isAssemblySeat(id)) },
        assemblies: Object.fromEntries(Object.entries(data.assemblies).map(([state, h]) => [state, {
            house: h.house, term: h.term, asOf: h.asOf, drawn: h.seats.some(s => s.drawn), file: urls.assembly(state),
        }])),
        assemblySearch: urls.search,
    };
}
