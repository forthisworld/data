'use client';

/**
 * The app: a full-screen map of India with everything else on top of it.
 *   - Zooming in reveals more: states, then districts and their names, then roads up close.
 *   - Toll roads are drawn on the map (OpenStreetMap geometry, coloured tolled / toll-free).
 *   - A tap on the map opens "this spot": the MP, the MLA and the city for that exact point,
 *     whichever lines are showing. (At country zoom the first tap opens the state.)
 *   - Selecting a place, road or person opens the panel: a tall card on the left on wide
 *     screens, a drawer from the bottom on phones. The selection is kept in the URL (?v=...).
 *   - Search at the bottom covers places, roads and people, in the browser: what is typed is not sent anywhere.
 *
 * `data` holds what every view needs. A state's assembly (its members and seat shapes) is read when that state
 * is opened or its seats come into view, and the list of all MLAs when the search box is first used.
 *
 * Boundaries come from one official-outline topology (public/geo/in/ATTRIBUTION.md). From city
 * zoom, streets, water and local names come from OpenStreetMap tiles with every border and
 * country/state name left out (./basemap.ts), so that outline stays the only border.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import maplibregl, { type LngLatBoundsLike, type MapGeoJSONFeature } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import Fuse from 'fuse.js';
import { Search, X, MapPin, User, Route as RouteIcon, Plus, Minus, LocateFixed } from 'lucide-react';
import { electionScope } from '@/lib/elections';
import type { HouseElections } from '@/services/country.service';
import { isAssemblySeat, stateOfSeat, type AssemblyFile, type AssemblySearch, type AtlasCore } from '@/lib/atlas-files';
import CompassMark from '@/components/CompassMark';
import { useTheme } from '@/lib/theme';
import Sheet, { PEEK_PX, useWide, type Snap } from './Sheet';
import QuickSettings from './QuickSettings';
import { addBasemap, paintBasemap, BASEMAP_GLYPHS, BASEMAP_PALETTE } from './basemap';
import { PlaceView, RoadView, PersonView, RoadsView, SeatView, SpotView, ROLE, shortName, type MpladsInfo, type ElectionInfo, type ActivityInfo, type FinanceInfo, type Seat } from './PanelViews';
import { loadSeats, paintSeats, showLines, seatFillLayers, seatAt, pointIn, SEAT_PALETTE, SEAT_ZOOM, type SeatGeo, type SeatPrefix } from './seats';
import { PLACE_ALIASES, seatSpellings } from '@/lib/place-aliases';
import { activityStanding, financeStanding, fundStanding } from '@/lib/standing';
import { atlasPath, parseAtlasPath, parseAtlasHash, type AtlasRoute } from '@/lib/atlas-route';
import { geoUrl } from '@/lib/geo-url';
import { hasNoAssembly } from '@/lib/no-assembly';

type Geom = GeoJSON.Polygon | GeoJSON.MultiPolygon;
type Bounds = [[number, number], [number, number]];

interface Place {
    kind: 'state' | 'district';
    name: string;
    state?: string;
    stateSlug: string;
    code?: string;
    bounds: Bounds;
}

type View =
    | { kind: 'roads' }
    | { kind: 'spot'; at: [number, number] }
    | { kind: 'seat'; id: string }
    | { kind: 'place'; place: Place }
    | { kind: 'road'; slug: string }
    | { kind: 'person'; slug: string };

interface Label {
    name: string;
    kind: 'state' | 'district';
    stateSlug: string;
    code?: string;
    area: number;
    lngLat: [number, number];
}

interface RouteInfo {
    slug: string;
    bounds: Bounds;
    labelAt: [number, number];
    districts: Set<string>;
    states: Set<string>;
}

const INDIA_BOUNDS: LngLatBoundsLike = [[67.5, 6.2], [98.0, 37.6]];
const DISTRICT_ZOOM = 5.2;
const CITY_ZOOM = 8.5;
/**
 * The zoom from which the unit inside a state (district or seat) is drawn and selectable. Below it
 * the state is the unit. Lines, hover and tap all follow this one number per mode, so a line on the
 * map always means "this can be selected".
 */
const UNIT_ZOOM: Record<'districts' | SeatPrefix, number> = { districts: DISTRICT_ZOOM, ...SEAT_ZOOM };
/**
 * From this zoom a tap means "this spot". Below it a tap means the state, unless that state is
 * already open: then the second tap is the spot. So nobody has to zoom to a number to get an answer.
 */
const SPOT_ZOOM = 7;
type Shape = { f: GeoJSON.Feature<Geom, Record<string, string>>; b: Bounds };
const shapeAt = (list: Shape[], at: [number, number]) => list.find(({ f, b }) => at[0] >= b[0][0] && at[0] <= b[1][0] && at[1] >= b[0][1] && at[1] <= b[1][1] && pointIn(f.geometry, at))?.f;

const PALETTE = {
    light: {
        sea: '#e3e8ee', land: '#fbfbfa', landData: '#eef3fd', stateLine: '#c2c9d2', districtLine: '#d9dee5', outline: '#6b7584',
        hover: '#0f172a', hoverOpacity: 0.05, select: '#2563eb', selectOpacity: 0.07,
        tolled: '#ea580c', free: '#059669', casing: '#ffffff',
    },
    dark: {
        sea: '#0b0f14', land: '#161c24', landData: '#18233a', stateLine: '#344150', districtLine: '#232c37', outline: '#8b95a3',
        hover: '#ffffff', hoverOpacity: 0.06, select: '#60a5fa', selectOpacity: 0.12,
        tolled: '#fb923c', free: '#34d399', casing: '#0b0f14',
    },
};
type Palette = typeof PALETTE.light;

function bboxOf(geom: Geom | GeoJSON.MultiLineString): Bounds {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const pts = geom.type === 'Polygon' ? geom.coordinates.flat() : geom.type === 'MultiPolygon' ? geom.coordinates.flat(2) : geom.coordinates.flat();
    for (const [x, y] of pts) {
        if (x < minX) minX = x; if (y < minY) minY = y;
        if (x > maxX) maxX = x; if (y > maxY) maxY = y;
    }
    return [[minX, minY], [maxX, maxY]];
}
const union = (a: Bounds, b: Bounds): Bounds => [[Math.min(a[0][0], b[0][0]), Math.min(a[0][1], b[0][1])], [Math.max(a[1][0], b[1][0]), Math.max(a[1][1], b[1][1])]];

/** Districts big enough to name at this zoom (smaller ones appear as you zoom in). */
const districtAreaThreshold = (zoom: number) => 25000 / Math.pow(2.6, zoom - DISTRICT_ZOOM);

function applyPalette(map: maplibregl.Map, p: Palette) {
    const set = (layer: string, prop: string, value: unknown) => { if (map.getLayer(layer)) map.setPaintProperty(layer, prop, value); };
    set('sea', 'background-color', p.sea);
    set('states-fill', 'fill-color', ['case', ['boolean', ['feature-state', 'data'], false], p.landData, p.land]);
    set('hover-shade', 'fill-color', p.hover);
    set('hover-shade', 'fill-opacity', ['case', ['boolean', ['feature-state', 'hover'], false], p.hoverOpacity, 0]);
    set('districts-fill', 'fill-color', p.hover);
    set('districts-fill', 'fill-opacity', ['case', ['boolean', ['feature-state', 'hover'], false], p.hoverOpacity, 0]);
    for (const src of ['states', 'districts']) {
        set(`${src}-selected-fill`, 'fill-color', p.select);
        set(`${src}-selected-fill`, 'fill-opacity', ['case', ['boolean', ['feature-state', 'selected'], false], p.selectOpacity, 0]);
        set(`${src}-selected`, 'line-color', p.select);
    }
    set('districts-line', 'line-color', p.districtLine);
    set('states-line', 'line-color', p.stateLine);
    set('india-outline', 'line-color', p.outline);
    set('routes-casing', 'line-color', p.casing);
    const road = ['match', ['get', 'tolling'], 'toll_free', p.free, p.tolled];
    set('routes-line', 'line-color', road);
    set('routes-selected', 'line-color', road);
}

async function getJson<T>(url: string): Promise<T> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.json();
}

interface AtlasProps {
    countryCode: string;
    countryName: string;
    data: AtlasCore;
    /** The view named by the URL the page was opened at. */
    initial?: AtlasRoute;
}

export default function Atlas({ countryCode, countryName, data, initial }: AtlasProps) {
    const { regions, roads, people, lokSabha, assemblies, mplads, localBodies, activity, finances } = data;
    const { choice, dark, setTheme } = useTheme();
    const wide = useWide();

    const container = useRef<HTMLDivElement>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const markersRef = useRef<{ states: maplibregl.Marker[]; districts: maplibregl.Marker[]; roads: maplibregl.Marker[] }>({ states: [], districts: [], roads: [] });
    const selectedRef = useRef<{ source: string; id: string } | null>(null);
    const routesRef = useRef(new Map<string, RouteInfo>());
    const wideRef = useRef(wide);
    const darkRef = useRef(dark);
    wideRef.current = wide;
    darkRef.current = dark;

    const [ready, setReady] = useState(false);
    const [loadError, setLoadError] = useState(false);
    const [places, setPlaces] = useState<Place[]>([]);
    const [view, setView] = useState<View | null>(null);
    const [snap, setSnap] = useState<Snap>('half');
    const [query, setQuery] = useState('');
    const [searchOpen, setSearchOpen] = useState(false);
    const [bearing, setBearing] = useState(0);
    const [moving, setMoving] = useState(false);
    // The mark's opening swing plays once; after the first map move it only settles gently.
    const [intro, setIntro] = useState(true);
    // What the lines inside states show: 2011 districts, Lok Sabha seats (pc) or assembly seats (ac).
    const [mode, setMode] = useState<'districts' | SeatPrefix>('districts');
    const modeRef = useRef(mode);
    modeRef.current = mode;
    // Bounds, districts and Lok Sabha seat of every seat loaded so far (both houses; ids do not clash).
    const [seatGeo, setSeatGeo] = useState<Map<string, SeatGeo> | null>(null);
    const pcLoad = useRef<Promise<Map<string, SeatGeo>> | null>(null);
    // The assemblies read so far, by state, and how each one that was asked for stands.
    const [houses, setHouses] = useState<Record<string, AssemblyFile>>({});
    const [houseStatus, setHouseStatus] = useState<Record<string, 'loading' | 'ready' | 'failed'>>({});
    const acLoad = useRef<Record<string, Promise<{ house: AssemblyFile; geo: Map<string, SeatGeo> }>>>({});
    /** How each MP was elected: read when a Lok Sabha seat is first opened. */
    const [mpElections, setMpElections] = useState<HouseElections | 'failed' | null>(null);
    const inViewRun = useRef(0);
    const [searchIndex, setSearchIndex] = useState<AssemblySearch | null>(null);
    /** Counts selections, so a seat that finishes loading after the reader has moved on is not marked. */
    const selection = useRef(0);
    const relayout = useRef<() => void>(() => {});
    // Per kind of seat, once loaded: the fill layers to hit-test and the states that have seat shapes.
    const seatHit = useRef<Partial<Record<SeatPrefix, { layers: string[]; states: Set<string> }>>>({});
    // State and district shapes, kept to answer "which one is this point in".
    const shapes = useRef<{ states: Shape[]; districts: Shape[] }>({ states: [], districts: [] });
    const spotMarker = useRef<maplibregl.Marker | null>(null);
    /** The state the open panel is about, if any: a tap inside it means "this spot". */
    const focusState = useRef<string | null>(null);
    const [locating, setLocating] = useState<'no' | 'busy' | 'failed' | 'outside'>('no');

    const roadBySlug = useMemo(() => new Map(roads.map(r => [r.slug, r])), [roads]);
    const personBySlug = useMemo(() => new Map(people.map(p => [p.slug, p])), [people]);
    const seats = useMemo(() => lokSabha?.seats ?? [], [lokSabha]);
    const seatById = useMemo(() => new Map([...seats, ...Object.values(houses).flatMap(h => h.seats)].map(x => [x.id, x])), [seats, houses]);
    const placeName = useCallback((slug: string) => regions[slug]?.name ?? places.find(p => p.kind === 'state' && p.stateSlug === slug)?.name ?? slug, [regions, places]);

    // ---------- search (all client-side) ----------
    type Item = { type: 'place' | 'road' | 'person' | 'seat'; label: string; sub: string; extra: string[]; place?: Place; slug?: string };

    const items = useMemo<Item[]>(() => [
        ...seats.map(x => ({
            type: 'seat' as const, label: x.member?.name ?? `${x.name} (vacant)`, slug: x.id,
            sub: `MP for ${x.name}, ${placeName(x.state)}${x.member ? ` · ${x.member.partyShort ?? x.member.party}` : ''}`,
            extra: [x.name, ...seatSpellings(x.state, x.name), x.member?.party ?? '', x.member?.partyShort ?? ''],
        })),
        ...Object.entries(searchIndex?.states ?? {}).flatMap(([state, rows]) => rows.map(([no, seat, member, party]) => {
            const [short, full] = searchIndex!.parties[party] ?? ['', ''];
            return {
                type: 'seat' as const, label: member || `${seat} (vacant)`, slug: `${state}:${no}`,
                sub: `MLA for ${seat}, ${placeName(state)}${short ? ` · ${short}` : ''}`,
                extra: [seat, ...seatSpellings(state, seat), full, short],
            };
        })),
        ...roads.map(r => ({ type: 'road' as const, label: shortName(r.name), sub: `Toll road · ${r.regionIds.map(placeName).join(', ')}`, extra: [r.name, r.officialName ?? '', r.operatorCompany ?? ''], slug: r.slug })),
        ...people.map(p => ({ type: 'person' as const, label: p.name, sub: [ROLE[p.role] || p.role, p.party].filter(Boolean).join(' · '), extra: [p.party ?? '', p.role], slug: p.slug })),
        ...places.map(p => {
            const aka = p.kind === 'district' ? PLACE_ALIASES[`${p.stateSlug}/${p.name}`] ?? [] : regions[p.stateSlug]?.formerNames ?? [];
            return {
                type: 'place' as const, label: p.name, extra: aka, place: p,
                sub: p.kind === 'district'
                    ? `District · ${p.state}${aka.length ? ` · also ${aka.join(', ')}` : ''}`
                    : regions[p.stateSlug]?.level === 'union_territory' ? 'Union territory' : 'State',
            };
        }),
    ], [roads, people, places, regions, placeName, seats, searchIndex]);
    const fuse = useMemo(() => new Fuse(items, { keys: [{ name: 'label', weight: 3 }, { name: 'extra', weight: 1 }], threshold: 0.25, ignoreLocation: true }), [items]);
    const matches = query.trim().length >= 2 ? fuse.search(query.trim(), { limit: 8 }).map(r => r.item) : [];

    // The list of all MLAs is read when the search box is first used.
    useEffect(() => {
        if (!searchOpen || searchIndex) return;
        let gone = false;
        getJson<AssemblySearch>(data.assemblySearch).then(x => { if (!gone) setSearchIndex(x); }).catch(e => console.error('The list of MLAs could not be loaded', e));
        return () => { gone = true; };
    }, [searchOpen, searchIndex, data.assemblySearch]);

    // ---------- selection ----------
    const padding = useCallback(() => {
        const h = window.innerHeight;
        return wideRef.current
            ? { top: 96, bottom: 110, left: 440 + 56, right: 80 }
            : { top: 80, bottom: Math.round(h * 0.52) + 24, left: 28, right: 28 };
    }, []);

    const clearHighlights = useCallback(() => {
        const map = mapRef.current;
        if (!map) return;
        selection.current++;
        if (selectedRef.current) map.setFeatureState(selectedRef.current, { selected: false });
        selectedRef.current = null;
        if (map.getLayer('routes-selected')) map.setFilter('routes-selected', ['==', ['get', 'slug'], '']);
    }, []);

    const openPlace = useCallback((place: Place, fly = true) => {
        const map = mapRef.current;
        if (!map) return;
        clearHighlights();
        selectedRef.current = place.kind === 'state' ? { source: 'states', id: place.stateSlug } : { source: 'districts', id: place.code! };
        map.setFeatureState(selectedRef.current, { selected: true });
        setView({ kind: 'place', place });
        // A district is drawn only with district lines; show them, so its edge and name are on the map.
        if (place.kind === 'district') setMode('districts');
        setSnap('half');
        setQuery('');
        setSearchOpen(false);
        if (fly) map.fitBounds(place.bounds, { padding: padding(), maxZoom: place.kind === 'district' ? 9 : 7, duration: 900 });
    }, [clearHighlights, padding]);

    const openRoad = useCallback((slug: string, fly = true) => {
        const map = mapRef.current;
        if (!map || !roadBySlug.has(slug)) return;
        clearHighlights();
        if (map.getLayer('routes-selected')) map.setFilter('routes-selected', ['==', ['get', 'slug'], slug]);
        setView({ kind: 'road', slug });
        setSnap('half');
        setQuery('');
        setSearchOpen(false);
        const r = routesRef.current.get(slug);
        if (fly && r) map.fitBounds(r.bounds, { padding: padding(), maxZoom: 12, duration: 1100 });
    }, [clearHighlights, padding, roadBySlug]);

    const openPerson = useCallback((slug: string, fly = true) => {
        const map = mapRef.current;
        const person = personBySlug.get(slug);
        if (!map || !person) return;
        clearHighlights();
        setView({ kind: 'person', slug });
        setSnap('half');
        setQuery('');
        setSearchOpen(false);
        const home = person.regionId ? places.find(p => p.kind === 'state' && p.stateSlug === person.regionId) : undefined;
        if (home) {
            selectedRef.current = { source: 'states', id: home.stateSlug };
            map.setFeatureState(selectedRef.current, { selected: true });
            if (fly) map.fitBounds(home.bounds, { padding: padding(), maxZoom: 7, duration: 900 });
        }
    }, [clearHighlights, padding, personBySlug, places]);

    /** Adds seat shapes that have just been loaded to the map, whichever lines are showing. */
    const seatsAdded = useCallback((map: maplibregl.Map, prefix: SeatPrefix, geo: Map<string, SeatGeo>) => {
        const states = [...geo.keys()].map(stateOfSeat);
        seatHit.current[prefix] = { layers: seatFillLayers(map, prefix), states: new Set([...(seatHit.current[prefix]?.states ?? []), ...states]) };
        showLines(map, modeRef.current);
        setSeatGeo(prev => new Map([...(prev ?? []), ...geo]));
    }, []);

    /** The Lok Sabha seats of the whole country (one file, about 0.6 MB to download), once. */
    const ensurePc = useCallback(() => {
        const map = mapRef.current;
        if (!map) return Promise.reject(new Error('no map'));
        return pcLoad.current ??= loadSeats(map, 'pc', { polys: geoUrl(countryCode, 'pc.geojson'), lines: geoUrl(countryCode, 'pc-lines.geojson') },
            SEAT_PALETTE[darkRef.current ? 'dark' : 'light'], 'states-line', 'pc', new Map(seats.map(x => [x.id, x.name])))
            .then(geo => { seatsAdded(map, 'pc', geo); return geo; })
            .catch(e => { pcLoad.current = null; throw e; });
    }, [countryCode, seats, seatsAdded]);

    /** One state's assembly, once: its members, and its seat shapes if we have them. */
    const ensureAssembly = useCallback((state: string) => {
        const map = mapRef.current;
        const ref = assemblies[state];
        if (!map || !ref) return Promise.reject(new Error(`no map, or no assembly for ${state}`));
        if (state in acLoad.current) return acLoad.current[state];
        const status = (v: 'loading' | 'ready' | 'failed') => setHouseStatus(prev => ({ ...prev, [state]: v }));
        status('loading');
        const members = getJson<AssemblyFile>(ref.file).then(house => { setHouses(prev => ({ ...prev, [state]: house })); return house; });
        const shapesOf = ref.drawn
            ? loadSeats(map, 'ac', { polys: geoUrl(countryCode, `ac/${state}.geojson`), lines: geoUrl(countryCode, `ac/${state}-lines.geojson`) },
                SEAT_PALETTE[darkRef.current ? 'dark' : 'light'], 'states-line', `ac-${state}`, members.then(h => new Map(h.seats.map(x => [x.id, x.name]))))
                .then(geo => { seatsAdded(map, 'ac', geo); return geo; })
            : Promise.resolve(new Map<string, SeatGeo>());
        return acLoad.current[state] = Promise.all([members, shapesOf])
            .then(([house, geo]) => { status('ready'); return { house, geo }; })
            .catch(e => { delete acLoad.current[state]; status('failed'); throw e; });
    }, [assemblies, countryCode, seatsAdded]);

    /** With assembly seats showing: reads the states in view, nearest to the middle first, three at a time. */
    const loadInView = useCallback(() => {
        const map = mapRef.current;
        const run = ++inViewRun.current;
        if (!map || modeRef.current !== 'ac' || map.getZoom() < SEAT_ZOOM.ac) return;
        const b = map.getBounds(), c = map.getCenter();
        const away = ([[x0, y0], [x1, y1]]: Bounds) => Math.hypot((x0 + x1) / 2 - c.lng, (y0 + y1) / 2 - c.lat);
        const wanted = shapes.current.states
            .filter(s => assemblies[s.f.properties.slug]?.drawn && !(s.f.properties.slug in acLoad.current))
            .filter(s => s.b[0][0] < b.getEast() && s.b[1][0] > b.getWest() && s.b[0][1] < b.getNorth() && s.b[1][1] > b.getSouth())
            .sort((p, q) => away(p.b) - away(q.b)).map(s => s.f.properties.slug);
        const next = async () => {
            while (wanted.length && run === inViewRun.current) await ensureAssembly(wanted.shift()!).catch(e => console.error('Assembly seats could not be loaded', e));
        };
        for (let i = 0; i < 3; i++) void next();
    }, [assemblies, ensureAssembly]);

    const closeView = useCallback(() => {
        clearHighlights();
        setView(null);
    }, [clearHighlights]);

    const openSeat = useCallback((id: string, fly = true) => {
        const map = mapRef.current;
        const ac = isAssemblySeat(id);
        const state = stateOfSeat(id);
        if (!map || (ac ? !assemblies[state] : !seatById.has(id))) return;
        clearHighlights();
        const mine = selection.current;
        setView({ kind: 'seat', id });
        setMode(ac ? 'ac' : 'pc');
        setSnap('half');
        setQuery('');
        setSearchOpen(false);
        const load = ac ? ensureAssembly(state).then(({ house, geo }) => ({ geo, exists: house.seats.some(x => x.id === id) })) : ensurePc().then(geo => ({ geo, exists: true }));
        load.then(({ geo, exists }) => {
            if (mine !== selection.current) return; // something else has been opened since
            if (!exists) return closeView();
            const g = geo.get(id);
            if (g) {
                selectedRef.current = { source: ac ? `ac-${state}` : 'pc', id };
                map.setFeatureState(selectedRef.current, { selected: true });
                if (fly) map.fitBounds(g.bounds, { padding: padding(), maxZoom: ac ? 12 : 10.5, duration: 900 });
            } else if (fly) {
                const st = places.find(p => p.kind === 'state' && p.stateSlug === state);
                if (st) map.fitBounds(st.bounds, { padding: padding(), maxZoom: 7, duration: 900 });
            }
        }).catch(() => {});
    }, [assemblies, clearHighlights, closeView, ensureAssembly, ensurePc, padding, places, seatById]);

    /** "This spot": who governs the point. Coordinates are kept to 4 decimals (about 11 m). */
    const openSpot = useCallback((at: [number, number], fly = true) => {
        const map = mapRef.current;
        if (!map) return;
        clearHighlights();
        setView({ kind: 'spot', at: [Math.round(at[0] * 1e4) / 1e4, Math.round(at[1] * 1e4) / 1e4] });
        setSnap('half');
        setQuery('');
        setSearchOpen(false);
        if (fly) map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 11), padding: padding(), duration: 900 });
    }, [clearHighlights, padding]);

    /** "Use my location": asked of the browser only when the button is pressed, and never sent anywhere. */
    const locate = useCallback(() => {
        if (!navigator.geolocation) return setLocating('failed');
        setLocating('busy');
        navigator.geolocation.getCurrentPosition(
            pos => {
                const at: [number, number] = [pos.coords.longitude, pos.coords.latitude];
                if (!shapeAt(shapes.current.states, at)) return setLocating('outside');
                setLocating('no');
                openSpot(at);
            },
            () => setLocating('failed'),
            { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
        );
    }, [openSpot]);

    const openRoads = useCallback(() => {
        clearHighlights();
        setView({ kind: 'roads' });
        setSnap('half');
        setSearchOpen(false);
    }, [clearHighlights]);

    // Map callbacks are bound once; route them to the latest handlers.
    const handlers = useRef({ openPlace, openRoad, openSeat, openSpot, closeView, loadInView });
    handlers.current = { openPlace, openRoad, openSeat, openSpot, closeView, loadInView };

    // ---------- the map ----------
    useEffect(() => {
        if (!container.current) return;
        const pal = PALETTE[darkRef.current ? 'dark' : 'light'];
        const map = new maplibregl.Map({
            container: container.current,
            style: { version: 8, glyphs: BASEMAP_GLYPHS, sources: {}, layers: [{ id: 'sea', type: 'background', paint: { 'background-color': pal.sea } }] },
            bounds: INDIA_BOUNDS,
            maxBounds: [[40, -10], [125, 50]],
            minZoom: 2.5,
            maxZoom: 15,
            maxPitch: 0,
            attributionControl: false,
        });
        map.addControl(new maplibregl.ScaleControl({ maxWidth: 96, unit: 'metric' }), 'bottom-right');
        map.on('rotate', () => setBearing(map.getBearing()));
        map.on('movestart', () => { setMoving(true); setIntro(false); });
        map.on('moveend', () => setMoving(false));
        mapRef.current = map;
        // Handle for automated checks in development only.
        if (process.env.NODE_ENV !== 'production') (window as unknown as { __atlasMap?: maplibregl.Map }).__atlasMap = map;

        map.on('load', async () => {
            let india: GeoJSON.FeatureCollection, states: GeoJSON.FeatureCollection, districts: GeoJSON.FeatureCollection;
            try {
                [india, states, districts] = await Promise.all(['india', 'states', 'districts'].map(f =>
                    fetch(geoUrl(countryCode, `${f}.geojson`)).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
                ));
            } catch {
                setLoadError(true);
                return;
            }
            const [labelJson, routeJson] = await Promise.all(['labels', 'routes'].map(f =>
                fetch(geoUrl(countryCode, `${f}.geojson`)).then(r => (r.ok ? r.json() : null)).catch(() => null)
            ));
            const labels: Label[] = (labelJson?.features ?? []).map((f: GeoJSON.Feature<GeoJSON.Point, Record<string, string | number>>) => ({
                name: String(f.properties.name), kind: f.properties.kind as 'state' | 'district', stateSlug: String(f.properties.stateSlug),
                code: f.properties.census2011Code ? String(f.properties.census2011Code) : undefined,
                area: Number(f.properties.areaKm2 ?? 0), lngLat: f.geometry.coordinates as [number, number],
            }));

            // Roads: tag each section with whether it is tolled, and work out where to label it.
            const routes: GeoJSON.FeatureCollection<GeoJSON.MultiLineString> = routeJson ?? { type: 'FeatureCollection', features: [] };
            routes.features = routes.features.filter(f => roadBySlug.has(f.properties?.slug));
            for (const f of routes.features) {
                const slug = f.properties!.slug as string;
                f.properties!.tolling = roadBySlug.get(slug)!.tolling?.status ?? 'tolled';
                const b = bboxOf(f.geometry);
                const prev = routesRef.current.get(slug);
                const longest = f.geometry.coordinates.reduce((a, l) => (l.length > a.length ? l : a), [] as GeoJSON.Position[]);
                routesRef.current.set(slug, {
                    slug,
                    bounds: prev ? union(prev.bounds, b) : b,
                    labelAt: prev?.labelAt ?? (longest[Math.floor(longest.length / 2)] as [number, number]),
                    districts: new Set([...(prev?.districts ?? []), ...(f.properties!.districts as string[])]),
                    states: new Set([...(prev?.states ?? []), ...(f.properties!.states as string[])]),
                });
            }

            const withBounds = (fc: GeoJSON.FeatureCollection) => (fc.features as Shape['f'][]).filter(x => x.geometry).map(x => ({ f: x, b: bboxOf(x.geometry) }));
            shapes.current = { states: withBounds(states), districts: withBounds(districts).filter(x => x.f.properties.census2011Code && x.f.properties.census2011Code !== '0') };
            map.addSource('states', { type: 'geojson', data: states, promoteId: 'slug' });
            map.addSource('districts', { type: 'geojson', data: districts, promoteId: 'census2011Code' });
            map.addSource('india', { type: 'geojson', data: india });
            map.addSource('routes', { type: 'geojson', data: routes });

            // States with a toll road on record get a light tint. (Members are on record nearly everywhere, so they do not count.)
            const withData = new Set(Object.values(regions).filter(r => r.tollRoads.length).map(r => r.slug));
            for (const r of routesRef.current.values()) r.states.forEach(s => withData.add(s));
            for (const slug of withData) map.setFeatureState({ source: 'states', id: slug }, { data: true });

            map.addLayer({ id: 'states-fill', type: 'fill', source: 'states', paint: {} });
            map.addLayer({ id: 'hover-shade', type: 'fill', source: 'states', paint: {} });
            map.addLayer({ id: 'states-selected-fill', type: 'fill', source: 'states', paint: {} });
            map.addLayer({ id: 'districts-fill', type: 'fill', source: 'districts', minzoom: DISTRICT_ZOOM, paint: {} });
            map.addLayer({ id: 'districts-selected-fill', type: 'fill', source: 'districts', paint: {} });
            map.addLayer({ id: 'districts-line', type: 'line', source: 'districts', minzoom: DISTRICT_ZOOM, paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 10, 1.2] } });
            map.addLayer({ id: 'states-line', type: 'line', source: 'states', paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.6, 8, 1.6] } });
            map.addLayer({ id: 'india-outline', type: 'line', source: 'india', paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.2, 8, 2.2] } });
            for (const src of ['states', 'districts'] as const) {
                map.addLayer({ id: `${src}-selected`, type: 'line', source: src, paint: { 'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 2, 0] } });
            }
            const roadWidth = (base: number) => ['interpolate', ['exponential', 1.6], ['zoom'], 4, base, 9, base * 2.2, 13, base * 4.5];
            map.addLayer({ id: 'routes-casing', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': roadWidth(3.4) as unknown as number } });
            map.addLayer({ id: 'routes-line', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': roadWidth(1.6) as unknown as number } });
            map.addLayer({
                id: 'routes-selected', type: 'line', source: 'routes', filter: ['==', ['get', 'slug'], ''],
                layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': roadWidth(3) as unknown as number, 'line-opacity': 0.9 },
            });
            // A wide invisible line so roads are easy to tap.
            map.addLayer({ id: 'routes-hit', type: 'line', source: 'routes', paint: { 'line-width': 22, 'line-opacity': 0 } });
            applyPalette(map, pal);
            // Streets, water and local names from city zoom (src/components/atlas/basemap.ts).
            addBasemap(map, BASEMAP_PALETTE[darkRef.current ? 'dark' : 'light'], { fills: 'hover-shade', roads: 'states-line' });

            setPlaces([
                ...(states.features as GeoJSON.Feature<Geom, Record<string, string>>[]).map(f => ({
                    kind: 'state' as const, name: f.properties.name, stateSlug: f.properties.slug, bounds: bboxOf(f.geometry),
                })),
                ...(districts.features as GeoJSON.Feature<Geom, Record<string, string>>[])
                    .filter(f => f.properties.census2011Code && f.properties.census2011Code !== '0')
                    .map(f => ({
                        kind: 'district' as const, name: f.properties.name, state: f.properties.state, stateSlug: f.properties.stateSlug,
                        code: f.properties.census2011Code, bounds: bboxOf(f.geometry),
                    })),
            ]);

            // ---- labels: roads first, then districts (once zoomed in), then states ----
            const roadLabels = [...routesRef.current.values()].map(r => {
                const road = roadBySlug.get(r.slug)!;
                const el = document.createElement('button');
                el.type = 'button';
                el.className = 'atlas-label atlas-road';
                el.style.setProperty('--road', road.tolling?.status === 'toll_free' ? 'var(--ftw-free)' : 'var(--ftw-tolled)');
                el.innerHTML = '<i></i><span></span>';
                el.querySelector('span')!.textContent = shortName(road.name);
                el.setAttribute('aria-label', `${road.name}: open`);
                el.addEventListener('click', e => { e.stopPropagation(); handlers.current.openRoad(r.slug); });
                markersRef.current.roads.push(new maplibregl.Marker({ element: el, anchor: 'left', offset: [-5, 0] }).setLngLat(r.labelAt).addTo(map));
                return { el, at: r.labelAt, w: shortName(road.name).length * 7 + 24 };
            });
            const stateLabels = labels.filter(x => x.kind === 'state').map(l => {
                const el = document.createElement('div');
                el.className = 'atlas-label atlas-label-state';
                el.textContent = l.name;
                markersRef.current.states.push(new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(l.lngLat).addTo(map));
                return { label: l, el, data: withData.has(l.stateSlug) };
            });
            const districtLabels = labels.filter(x => x.kind === 'district').sort((a, b) => b.area - a.area);

            const layoutLabels = () => {
                const z = map.getZoom();
                const zoomed = z >= DISTRICT_ZOOM;
                container.current?.classList.toggle('atlas-zoomed', zoomed);
                container.current?.classList.toggle('atlas-zoomed-city', z >= CITY_ZOOM);
                const small = window.innerWidth < 640;
                const placed: [number, number, number, number][] = [];
                const fits = (x: number, y: number, w: number, h: number, ax: 'center' | 'left' = 'center') => {
                    const x0 = ax === 'left' ? x : x - w / 2;
                    const box: [number, number, number, number] = [x0, y - h / 2, x0 + w, y + h / 2];
                    if (placed.some(p => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])) return false;
                    placed.push(box);
                    return true;
                };
                for (const r of roadLabels) {
                    const p = map.project(r.at);
                    r.el.style.display = fits(p.x - 6, p.y, r.w, 20, 'left') ? '' : 'none';
                }
                markersRef.current.districts.forEach(m => m.remove());
                markersRef.current.districts = [];
                if (zoomed && z < 10.5 && modeRef.current === 'districts') {
                    const b = map.getBounds();
                    const min = districtAreaThreshold(z);
                    const sel = selectedRef.current?.source === 'districts' ? selectedRef.current.id : null;
                    const ordered = sel ? [...districtLabels.filter(l => l.code === sel), ...districtLabels.filter(l => l.code !== sel)] : districtLabels;
                    for (const l of ordered) {
                        if ((l.area < min && l.code !== sel) || !b.contains(l.lngLat)) continue;
                        const p = map.project(l.lngLat);
                        if (!fits(p.x, p.y, l.name.length * 6.8 + 8, 18)) continue;
                        const el = document.createElement('div');
                        el.className = 'atlas-label atlas-label-district';
                        el.textContent = l.name;
                        markersRef.current.districts.push(new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(l.lngLat).addTo(map));
                        if (markersRef.current.districts.length >= 150) break;
                    }
                }
                const px = zoomed ? 13 : small ? 9 : 11;
                for (const s of [...stateLabels].sort((a, b) => Number(b.data) - Number(a.data) || b.label.area - a.label.area)) {
                    if (!s.data && s.label.area < 5000 && !zoomed) { s.el.style.display = 'none'; continue; }
                    const p = map.project(s.label.lngLat);
                    s.el.style.display = fits(p.x, p.y, s.label.name.length * px * 0.82 + 10, px * 1.6) ? '' : 'none';
                }
            };
            map.on('moveend', layoutLabels);
            map.on('moveend', () => handlers.current.loadInView());
            // Also while the map moves (a few times a second), so names keep up instead of jumping in at the end.
            let lastLayout = 0;
            map.on('move', () => {
                const t = performance.now();
                if (t - lastLayout < 160) return;
                lastLayout = t;
                layoutLabels();
            });
            relayout.current = layoutLabels;
            layoutLabels();

            // ---- hover and click: roads win over the unit in view (district or seat), the unit over states ----
            // Seat and district shapes do not meet exactly everywhere. A point that falls in a crack takes
            // the unit a few pixels away, in the same state, and never the whole state by accident.
            const unitAt = (pt: maplibregl.Point, layers: string[], stateSlug?: string): MapGeoJSONFeature | undefined => {
                for (const r of [0, 4, 9]) {
                    const found = map.queryRenderedFeatures(r ? [[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]] : pt, { layers });
                    const f = r && stateSlug ? found.find(x => x.properties?.stateSlug === stateSlug) : found[0];
                    if (f) return f;
                }
            };
            const hit = (pt: maplibregl.Point): MapGeoJSONFeature | undefined => {
                const road = map.queryRenderedFeatures(pt, { layers: ['routes-hit'] })[0];
                if (road) return road;
                const mode = modeRef.current;
                const state = map.queryRenderedFeatures(pt, { layers: ['hover-shade'] })[0];
                if (map.getZoom() < UNIT_ZOOM[mode]) return state;
                const seats = mode === 'districts' ? undefined : seatHit.current[mode];
                const layers = mode === 'districts' ? ['districts-fill'] : seats?.layers ?? [];
                const unit = layers.length ? unitAt(pt, layers, state?.properties?.slug) : undefined;
                if (unit) return unit;
                // No seat here although this state's seats are drawn (an area the seat map leaves empty):
                // that is nothing, not the state. States with no seat shapes still open as states.
                if (mode === 'districts' || (state && seats?.states.has(state.properties?.slug))) return undefined;
                return state;
            };
            let hovered: { source: string; id: string | number } | null = null;
            const clearHover = () => {
                if (hovered) map.setFeatureState(hovered, { hover: false });
                hovered = null;
                map.getCanvas().style.cursor = '';
            };
            map.on('mousemove', e => {
                const f = hit(e.point);
                if (!f) return clearHover();
                map.getCanvas().style.cursor = 'pointer';
                if (f.layer.id === 'routes-hit' || f.id === undefined) { if (hovered) { map.setFeatureState(hovered, { hover: false }); hovered = null; } return; }
                const source = f.source;
                if (!hovered || hovered.id !== f.id || hovered.source !== source) {
                    clearHover();
                    hovered = { source, id: f.id };
                    map.setFeatureState(hovered, { hover: true });
                    map.getCanvas().style.cursor = 'pointer';
                }
            });
            map.on('mouseout', clearHover);
            map.on('click', e => {
                const road = map.queryRenderedFeatures(e.point, { layers: ['routes-hit'] })[0];
                if (road) return handlers.current.openRoad((road.properties as Record<string, string>).slug, false);
                const state = map.queryRenderedFeatures(e.point, { layers: ['hover-shade'] })[0];
                if (!state) return handlers.current.closeView(); // the sea, or another country
                const p = state.properties as Record<string, string>;
                // Zoomed in, or inside the state already open: this spot. Otherwise the state first.
                if (map.getZoom() >= SPOT_ZOOM || focusState.current === p.slug) return handlers.current.openSpot([e.lngLat.lng, e.lngLat.lat], false);
                handlers.current.openPlace({ kind: 'state', name: p.name, stateSlug: p.slug, bounds: bboxOf(state.geometry as Geom) }, false);
            });

            map.resize();
            map.fitBounds(INDIA_BOUNDS, { padding: { top: 80, bottom: 110, left: 20, right: 20 }, animate: false });
            container.current?.setAttribute('data-ready', 'true');
            setReady(true);
        });

        const markers = markersRef.current;
        return () => {
            [...markers.states, ...markers.districts, ...markers.roads].forEach(m => m.remove());
            map.remove();
            mapRef.current = null;
        };
        // The map is created once; data and country are fixed for the page's lifetime.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Districts or seats: load the seat layers the first time, then swap which lines show.
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !ready) return;
        showLines(map, mode);
        relayout.current();
        if (mode === 'ac') loadInView();
        if (mode === 'pc') ensurePc().catch(e => { console.error('Seats could not be loaded', e); setMode('districts'); });
    }, [mode, ready, ensurePc, loadInView]);

    // Place and seat panels list the representatives whose seats cover them, so they need the seats of their state.
    useEffect(() => {
        if (!ready || !view || (view.kind !== 'place' && view.kind !== 'seat' && view.kind !== 'spot')) return;
        ensurePc().catch(() => {});
        const state = view.kind === 'place' ? view.place.stateSlug : view.kind === 'seat' ? stateOfSeat(view.id) : shapeAt(shapes.current.states, view.at)?.properties.slug;
        if (state && assemblies[state]) ensureAssembly(state).catch(() => {});
    }, [view, ready, ensurePc, ensureAssembly, assemblies]);

    // The Lok Sabha and assembly shapes arrive in any order: until the first are here, a spot's MP is still being found.
    const pcReady = useMemo(() => !!seatGeo && [...seatGeo.keys()].some(k => !isAssemblySeat(k)), [seatGeo]);

    // ---------- this spot ----------
    // Every level of government for the tapped point. The MP comes from the assembly seat's own Lok Sabha
    // seat where we have one, so the two always agree; otherwise from the Lok Sabha seat shapes.
    const spot = useMemo(() => {
        if (view?.kind !== 'spot' || !ready) return null;
        const at = view.at;
        const state = shapeAt(shapes.current.states, at)?.properties;
        const district = shapeAt(shapes.current.districts, at)?.properties;
        const acKey = seatGeo ? seatAt(seatGeo, at, isAssemblySeat) : undefined;
        const ac = acKey ? seatById.get(acKey) : undefined;
        const pcKey = ac?.lokSabhaSeat ?? (seatGeo ? seatAt(seatGeo, at, k => !isAssemblySeat(k)) : undefined);
        const pc = pcKey ? seatById.get(pcKey) : undefined;
        // In a city the map draws whole although it votes in several Lok Sabha seats, the shape does not say which.
        const oneOf = !ac && pc?.sharedCity ? { area: pc.sharedCity.area, seats: pc.sharedCity.seats.map(id => seatById.get(id)).filter((s): s is Seat => !!s) } : undefined;
        return { at, stateSlug: state?.slug, stateName: state?.name, districtCode: district?.census2011Code, districtName: district?.name, ac, pc: oneOf ? undefined : pc, oneOf };
    }, [view, ready, seatGeo, seatById]);

    // Mark the spot, and outline the most local seat it lies in (the Lok Sabha seat when those lines show).
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !ready) return;
        if (!spot) { spotMarker.current?.remove(); spotMarker.current = null; return; }
        if (!spotMarker.current) {
            const el = document.createElement('div');
            el.className = 'atlas-spot';
            spotMarker.current = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(spot.at).addTo(map);
        } else spotMarker.current.setLngLat(spot.at);
        if (selectedRef.current) map.setFeatureState(selectedRef.current, { selected: false });
        const seat = mode === 'pc' ? spot.pc : spot.ac ?? spot.pc;
        const target = !seat
            ? (spot.districtCode ? { source: 'districts', id: spot.districtCode } : null)
            : { source: isAssemblySeat(seat.id) ? `ac-${seat.state}` : 'pc', id: seat.id };
        selectedRef.current = target && map.getSource(target.source) ? target : null;
        if (selectedRef.current) map.setFeatureState(selectedRef.current, { selected: true });
    }, [spot, mode, ready]);

    // Shares, ranks and middle values are worked out in src/lib/standing.ts, which the AI tools use too.
    const fundOf = useCallback((seat: { id: string; state: string }): MpladsInfo | undefined => fundStanding(mplads, seat), [mplads]);
    const activityOf = useCallback((seat: { id: string; state: string }): ActivityInfo | undefined => activityStanding(activity, seat), [activity]);
    const financeOf = useCallback((stateSlug: string): FinanceInfo | undefined => financeStanding(finances, stateSlug), [finances]);

    // How a sitting member was elected, or why that is not shown.
    const electionOf = useCallback((seat: { id: string; state: string }): { info?: ElectionInfo; missing?: string } => {
        const e = isAssemblySeat(seat.id) ? houses[seat.state]?.elections : mpElections;
        if (e === 'failed') return { missing: 'the results could not be loaded, so check your connection and open this page again' };
        if (!e) return isAssemblySeat(seat.id) || !data.lokSabhaElections ? {} : { missing: 'loading' };
        const summary = e.bySeat[seat.id];
        if (!summary) return { missing: e.why[seat.id] };
        const cited = new Set([summary.last, ...(summary.earlier ?? [])].map(c => c.sourceId));
        return { info: { summary, sources: e.sources.filter(s => cited.has(s.id)), scope: electionScope(e, seat.state), note: e.note } };
    }, [houses, mpElections, data.lokSabhaElections]);

    const onMp = view?.kind === 'seat' && !isAssemblySeat(view.id);
    useEffect(() => {
        if (!onMp || !data.lokSabhaElections || (mpElections && mpElections !== 'failed')) return;
        let gone = false;
        getJson<HouseElections>(data.lokSabhaElections).then(x => { if (!gone) setMpElections(x); })
            .catch(e => { console.error('The election results could not be loaded', e); if (!gone) setMpElections('failed'); });
        return () => { gone = true; };
        // A failed read is tried again when the next seat is opened, not at once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [onMp, view, data.lokSabhaElections]);

    // Theme: repaint, don't rebuild.
    useEffect(() => {
        const map = mapRef.current;
        if (map && ready) {
            applyPalette(map, PALETTE[dark ? 'dark' : 'light']);
            paintBasemap(map, BASEMAP_PALETTE[dark ? 'dark' : 'light']);
            paintSeats(map, SEAT_PALETTE[dark ? 'dark' : 'light']);
        }
    }, [dark, ready]);

    // ---------- URLs and the Back button ----------
    // Each view has a path (src/lib/atlas-route.ts). Opening something pushes a history entry,
    // so Back closes the panel (or returns to the previous view); views applied from the URL
    // itself (first load, Back/Forward) replace instead of pushing.
    const fromUrl = useRef(true);

    const routeOf = useCallback((v: View | null): AtlasRoute =>
        !v ? { kind: 'home' }
            : v.kind === 'roads' ? { kind: 'roads' }
            : v.kind === 'spot' ? { kind: 'spot', lat: v.at[1], lng: v.at[0] }
            : v.kind === 'seat' ? (isAssemblySeat(v.id)
                ? { kind: 'assembly', state: stateOfSeat(v.id), number: v.id.slice(v.id.indexOf(':') + 1) }
                : { kind: 'seat', state: stateOfSeat(v.id), seat: v.id.slice(v.id.indexOf(':') + 1) })
            : v.kind === 'road' ? { kind: 'road', slug: v.slug }
            : v.kind === 'person' ? { kind: 'person', slug: v.slug }
            : v.place.kind === 'state' ? { kind: 'state', slug: v.place.stateSlug }
            : { kind: 'district', state: v.place.stateSlug, code: v.place.code! }, []);

    const applyRoute = useCallback((r: AtlasRoute) => {
        fromUrl.current = true;
        // If the route changes nothing (already showing it), no effect consumes the flag.
        setTimeout(() => { fromUrl.current = false; }, 100);
        switch (r.kind) {
            case 'home': return closeView();
            case 'roads': return openRoads();
            case 'spot': return openSpot([r.lng, r.lat]);
            case 'seat': return openSeat(`${r.state}:${r.seat}`);
            case 'assembly': return openSeat(`${r.state}:${r.number}`);
            case 'road': return openRoad(r.slug);
            case 'person': return openPerson(r.slug);
            case 'state':
            case 'district': {
                const p = places.find(x => r.kind === 'state'
                    ? x.kind === 'state' && x.stateSlug === r.slug
                    : x.kind === 'district' && x.code === r.code);
                return p ? openPlace(p) : closeView();
            }
        }
    }, [closeView, openPlace, openPerson, openRoad, openRoads, openSeat, openSpot, places]);

    // First load: the route the server was asked for (or an old ?v= link).
    useEffect(() => {
        if (!ready || !places.length) return;
        const v = new URLSearchParams(window.location.search).get('v');
        if (v) {
            const [kind, id] = [v.slice(0, v.indexOf(':')), v.slice(v.indexOf(':') + 1)];
            const legacy: AtlasRoute | null = kind === 'road' ? { kind: 'road', slug: id } : kind === 'person' ? { kind: 'person', slug: id }
                : kind === 'state' ? { kind: 'state', slug: id }
                : kind === 'district' ? { kind: 'district', state: places.find(p => p.code === id)?.stateSlug ?? '', code: id } : null;
            if (legacy) return applyRoute(legacy);
        }
        const here = parseAtlasHash(window.location.hash) ?? parseAtlasPath(window.location.pathname.split('/').filter(Boolean).slice(1));
        applyRoute(here ?? initial ?? { kind: 'home' });
        // Only on first load.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ready, places.length]);

    useEffect(() => {
        const onPop = () => {
            const segs = window.location.pathname.split('/').filter(Boolean).slice(1);
            applyRoute(parseAtlasHash(window.location.hash) ?? parseAtlasPath(segs) ?? { kind: 'home' });
        };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, [applyRoute]);

    useEffect(() => {
        if (!ready) return;
        const path = atlasPath(countryCode, routeOf(view));
        const replace = fromUrl.current;
        fromUrl.current = false;
        const here = window.location.pathname + (parseAtlasHash(window.location.hash) ? window.location.hash : '');
        if (path === here && !window.location.search) return; // already there (first load, Back/Forward)
        if (replace) window.history.replaceState(null, '', path);
        else window.history.pushState(null, '', path);
    }, [view, ready, countryCode, routeOf]);

    // ---------- what the panel shows ----------
    const panel = (() => {
        if (!view) return null;
        // While a state's assembly is on its way, or if it did not arrive, panels say so instead of "not on record".
        const assemblyNote = (state: string) => hasNoAssembly(state) ? `${placeName(state)} is a union territory without an assembly. It elects an MP but no MLAs.`
            : !assemblies[state] || houseStatus[state] === 'ready' ? undefined
            : houseStatus[state] === 'failed' ? `The members of the ${assemblies[state].house} could not be loaded. Check your connection and open this again.`
            : `Loading the members of the ${assemblies[state].house}…`;
        if (view.kind === 'roads') {
            return { key: 'roads', body: <RoadsView roads={roads} placeName={placeName} onRoad={s => openRoad(s)} /> };
        }
        if (view.kind === 'spot') {
            if (!spot?.stateSlug) return null;
            const district = spot.districtCode ? places.find(p => p.kind === 'district' && p.code === spot.districtCode) : undefined;
            const house = houses[spot.stateSlug];
            return {
                key: `spot:${spot.at.join(',')}`,
                body: <SpotView stateName={spot.stateName ?? placeName(spot.stateSlug)} districtName={spot.districtName}
                    mp={spot.pc} mpOneOf={spot.oneOf} mpHouse={lokSabha ?? undefined} fund={spot.pc ? fundOf(spot.pc) : undefined}
                    mla={spot.ac} mlaHouse={house} mlaElection={spot.ac ? electionOf(spot.ac).info : undefined} loading={!pcReady} mlaNote={assemblyNote(spot.stateSlug)} noAssembly={hasNoAssembly(spot.stateSlug)} mlaUndrawn={!!assemblies[spot.stateSlug] && !assemblies[spot.stateSlug].drawn}
                    citySeats={house?.seats.filter(x => x.undrawnIn && x.undrawnIn.district === spot.districtCode)}
                    cities={spot.ac ? localBodies.filter(b => b.seats.ids.includes(spot.ac!.id)) : []}
                    country={countryCode} onSeat={id => openSeat(id)}
                    onDistrict={district ? () => openPlace(district) : undefined}
                    onState={() => { const st = places.find(p => p.kind === 'state' && p.stateSlug === spot.stateSlug); if (st) openPlace(st); }} />,
            };
        }
        if (view.kind === 'seat') {
            const seat = seatById.get(view.id);
            const ac = isAssemblySeat(view.id);
            const house = ac ? houses[stateOfSeat(view.id)] : lokSabha;
            const note = assemblyNote(stateOfSeat(view.id));
            if (!seat && ac && note) return { key: `seat:${view.id}`, body: <p className="px-5 py-6 text-sm text-ftw-muted">{note}</p> };
            if (!seat || !house) return null;
            const codes = seatGeo?.get(seat.id)?.districts ?? [];
            const districts = codes.map(c => places.find(p => p.kind === 'district' && p.code === c)).filter((p): p is Place => !!p);
            const parent = ac && seat.lokSabhaSeat ? seatById.get(seat.lokSabhaSeat) : undefined;
            const inside = ac ? undefined : (houses[seat.state]?.seats ?? []).filter(x => x.lokSabhaSeat === seat.id);
            // Cities are tied to assembly seats until ward boundaries are drawn.
            const acHere = ac ? [seat.id] : (inside ?? []).map(x => x.id);
            const cities = localBodies.filter(b => acHere.some(id => b.seats.ids.includes(id)));
            const election = electionOf(seat);
            return {
                key: `seat:${seat.id}`,
                body: <SeatView seat={seat} house={house} stateName={placeName(seat.state)} country={countryCode}
                    districts={districts.map(d => ({ code: d.code!, name: d.name }))}
                    cityWith={seat.sharedCity?.seats.filter(id => id !== seat.id).map(id => seatById.get(id)?.name ?? id)}
                    parent={parent} parentHouse={lokSabha ?? undefined} inside={inside} insideHouse={houses[seat.state]} insideNote={note} cities={cities}
                    mplads={ac ? undefined : fundOf(seat)} activity={ac ? undefined : activityOf(seat)} election={election.info} noElection={election.missing}
                    onPlace={c => { const d = districts.find(x => x.code === c); if (d) openPlace(d); }} onSeat={id => openSeat(id)} />,
            };
        }
        if (view.kind === 'road') {
            const road = roadBySlug.get(view.slug);
            return road ? { key: `road:${road.slug}`, body: <RoadView road={road} country={countryCode} stateNames={road.regionIds.map(placeName)} /> } : null;
        }
        if (view.kind === 'person') {
            const person = personBySlug.get(view.slug);
            return person ? { key: `person:${person.slug}`, body: <PersonView person={person} country={countryCode} regionName={person.regionId ? placeName(person.regionId) : undefined} /> } : null;
        }
        const pl = view.place;
        const inPlace = roads.filter(r => {
            const route = routesRef.current.get(r.slug);
            return pl.kind === 'district' ? !!route?.districts.has(pl.code!) : r.regionIds.includes(pl.stateSlug) || !!route?.states.has(pl.stateSlug);
        });
        const here = people.filter(p => p.regionId === pl.stateSlug || (p.regionIds ?? []).includes(pl.stateSlug));
        const seatsHere = pl.kind === 'state'
            ? seats.filter(x => x.state === pl.stateSlug)
            : seats.filter(x => seatGeo?.get(x.id)?.districts.includes(pl.code!));
        const assembly = houses[pl.stateSlug] ?? null;
        const mlasHere = !assembly ? [] : pl.kind === 'state'
            ? assembly.seats
            : assembly.seats.filter(x => seatGeo?.get(x.id)?.districts.includes(pl.code!) || x.undrawnIn?.district === pl.code);
        return {
            key: `place:${pl.kind}:${pl.code ?? pl.stateSlug}`,
            body: <PlaceView place={pl} region={regions[pl.stateSlug]} roads={inPlace} people={here} seats={seatsHere} seatsLoading={pl.kind === 'district' && !pcReady} mlasNote={assemblyNote(pl.stateSlug)}
                undrawn={pl.kind === 'district' && !!assemblies[pl.stateSlug] && !assemblies[pl.stateSlug].drawn}
                lokSabha={lokSabha} mlas={mlasHere} assembly={assembly} country={countryCode} finances={pl.kind === 'state' ? financeOf(pl.stateSlug) : undefined}
                cities={pl.kind === 'district' ? localBodies.filter(b => mlasHere.some(x => b.seats.ids.includes(x.id))) : []} onRoad={s => openRoad(s)} onPerson={s => openPerson(s)} onSeat={id => openSeat(id)} />,
        };
    })();

    focusState.current = !view ? null
        : view.kind === 'place' ? view.place.stateSlug
        : view.kind === 'seat' ? stateOfSeat(view.id)
        : view.kind === 'spot' ? spot?.stateSlug ?? null
        : null;

    // Where the bottom-right controls sit: above the search bar, or above the drawer at peek.
    const drawerOpen = !wide && !!panel;
    const ctrlHidden = drawerOpen && snap !== 'peek';
    // Phones with the drawer at peek: above the credit line that rides on the drawer.
    const ctrlBottom = wide ? 16 : drawerOpen ? PEEK_PX + 34 : 104;
    const north = Math.abs(bearing) > 0.5;
    /** The mark is the compass: it points the map north if it is turned, otherwise shows the whole country. */
    const goHome = (e: React.MouseEvent) => {
        const map = mapRef.current;
        if (!map || e.metaKey || e.ctrlKey || e.shiftKey) return; // no map yet, or "open in a new tab": follow the link
        e.preventDefault();
        if (north) return void map.easeTo({ bearing: 0, duration: 500 });
        closeView();
        map.fitBounds(INDIA_BOUNDS, { padding: { top: 80, bottom: 110, left: 20, right: 20 }, duration: 900 });
    };

    return (
        <div className="atlas relative h-[100dvh] w-full overflow-hidden bg-ftw-bg text-ftw-text"
            style={{ ['--ctrl-bottom' as string]: `${ctrlBottom}px`, ['--ctrl-right' as string]: wide ? '72px' : '12px', ['--ctrl-visible' as string]: ctrlHidden ? 'hidden' : 'visible' }}>
            {/* h-full, not absolute: maplibre-gl.css sets .maplibregl-map { position: relative } */}
            <div ref={container} className="h-full w-full" />

            {/* Brand */}
            <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-start justify-between sm:inset-x-4 sm:top-4">
                <a href={`/${countryCode}`} onClick={goHome}
                    title={north ? 'Point the map north' : `Show all of ${countryName}`} aria-label={`data.ftw, ${countryName}: ${north ? 'point the map north' : 'show the whole country'}`}
                    className="pointer-events-auto flex h-11 items-center gap-2.5 rounded-full border border-ftw-line bg-ftw-surface/95 pl-2 pr-4 shadow-sm backdrop-blur hover:bg-ftw-surface">
                    {/* The mark turns with the map, so its red needle always points north. */}
                    <span className="block transition-transform duration-150" style={{ transform: `rotate(${-bearing}deg)` }}>
                        <CompassMark live intro={intro} moving={moving} className="h-7 w-7 text-ftw-text" />
                    </span>
                    <span className="text-[15px] font-semibold tracking-tight">data.ftw</span>
                    <span className="hidden h-4 w-px bg-ftw-line sm:block" />
                    <span className="hidden text-sm text-ftw-muted sm:block">{countryName}</span>
                </a>
                <div className="pointer-events-auto flex items-start gap-2">
                    {lokSabha && (
                        <div role="radiogroup" aria-label="Lines inside states" className="flex h-11 items-center rounded-full border border-ftw-line bg-ftw-surface/95 p-1 shadow-sm backdrop-blur">
                            {([['districts', 'Districts'], ['pc', 'MPs'], ...(Object.keys(assemblies).length ? [['ac', 'MLAs']] : [])] as ['districts' | SeatPrefix, string][]).map(([v, label]) => (
                                <button key={v} role="radio" aria-checked={mode === v} onClick={() => setMode(v)}
                                    title={v === 'pc' ? 'Lok Sabha seats and their MPs' : v === 'ac' ? 'Assembly seats and their MLAs' : '2011 districts'}
                                    className={`h-full rounded-full px-2.5 text-xs font-semibold sm:px-3.5 ${mode === v ? 'bg-ftw-text text-ftw-surface' : 'text-ftw-muted hover:text-ftw-text'}`}>
                                    {label}
                                </button>
                            ))}
                        </div>
                    )}
                    <QuickSettings country={countryCode} theme={choice} onTheme={setTheme} onRoads={openRoads} />
                </div>
            </div>

            {/* Legend, wide screens with nothing open (phones: in the menu) */}
            {wide && !panel && ready && (
                <div className="absolute bottom-4 left-4 z-10 space-y-1.5 rounded-xl border border-ftw-line bg-ftw-surface/95 px-3 py-2.5 text-xs text-ftw-muted shadow-sm backdrop-blur">
                    <p className="flex items-center gap-2"><span className="h-1 w-6 rounded-full bg-ftw-tolled" />Tolled road</p>
                    <p className="flex items-center gap-2"><span className="h-1 w-6 rounded-full bg-ftw-free" />Toll-free road</p>
                    <p className="flex items-center gap-2"><span className="h-3 w-6 rounded-sm border border-ftw-accent/40 bg-ftw-accent/10" />State with a toll road on record</p>
                </div>
            )}

            {/* Panel / drawer */}
            {panel && (
                <Sheet wide={wide} snap={snap} onSnap={setSnap} onClose={closeView} viewKey={panel.key}
                    // Phones hide the search bar and its credit line while the drawer is open, so the credit rides above the drawer.
                    above={<span className="inline-block whitespace-nowrap rounded-full bg-ftw-surface/85 px-2.5 py-1 text-[10px] leading-none text-ftw-muted backdrop-blur"><MapCredit short /></span>}>
                    {panel.body}
                </Sheet>
            )}

            {/* Zoom (wide screens; phones pinch). North and "whole country" are on the mark, top left. */}
            {wide && (
                <div className="absolute right-3 z-20 flex flex-col overflow-hidden rounded-full border border-ftw-line bg-ftw-surface/95 shadow-sm backdrop-blur transition-[bottom] duration-200 sm:right-4"
                    style={{ bottom: ctrlBottom, visibility: ctrlHidden ? 'hidden' : 'visible' }}>
                    <button onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in" className="flex h-10 w-11 items-center justify-center text-ftw-text hover:bg-ftw-raised"><Plus className="h-4 w-4" /></button>
                    <span className="mx-2.5 h-px bg-ftw-line" />
                    <button onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out" className="flex h-10 w-11 items-center justify-center text-ftw-text hover:bg-ftw-raised"><Minus className="h-4 w-4" /></button>
                </div>
            )}

            {/* Search, at the bottom (phones: hidden while the drawer is open) */}
            {!drawerOpen && (
                <div className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 flex justify-center px-3"
                    style={{ left: wide && panel ? 472 : 0, right: wide ? 72 : 0 }}>
                    <div className="w-full max-w-xl">
                        {searchOpen && query.trim().length >= 2 && (
                            <div className="mb-2 max-h-[50dvh] overflow-y-auto rounded-2xl border border-ftw-line bg-ftw-surface p-1.5 text-sm shadow-[0_8px_40px_rgba(0,0,0,0.15)]">
                                {matches.length ? matches.map(m => (
                                    <button key={`${m.type}-${m.slug ?? m.place?.code ?? m.place?.stateSlug}`}
                                        onClick={() => m.type === 'place' ? openPlace(m.place!) : m.type === 'road' ? openRoad(m.slug!) : m.type === 'seat' ? openSeat(m.slug!) : openPerson(m.slug!)}
                                        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-ftw-raised">
                                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ftw-raised">
                                            {m.type === 'road' ? <RouteIcon className="h-4 w-4 text-ftw-tolled" /> : m.type === 'person' || m.type === 'seat' ? <User className="h-4 w-4 text-ftw-muted" /> : <MapPin className="h-4 w-4 text-ftw-muted" />}
                                        </span>
                                        <span className="min-w-0">
                                            <span className="block truncate font-medium">{m.label}</span>
                                            <span className="block truncate text-xs text-ftw-muted">{m.sub}</span>
                                        </span>
                                    </button>
                                )) : <p className="px-4 py-3 text-ftw-muted">{searchIndex ? '' : 'Still reading the list of MLAs. '}Nothing found for “{query.trim()}”.</p>}
                            </div>
                        )}
                        <div className="relative">
                            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ftw-muted" />
                            <input
                                value={query}
                                onChange={e => { setQuery(e.target.value); setSearchOpen(true); }}
                                onFocus={() => setSearchOpen(true)}
                                onKeyDown={e => {
                                    if (e.key === 'Escape') { setQuery(''); setSearchOpen(false); }
                                    if (e.key === 'Enter' && matches[0]) {
                                        const m = matches[0];
                                        if (m.type === 'place') openPlace(m.place!); else if (m.type === 'road') openRoad(m.slug!); else if (m.type === 'seat') openSeat(m.slug!); else openPerson(m.slug!);
                                    }
                                }}
                                placeholder="Find your area, MP, MLA or a road"
                                aria-label="Search the atlas"
                                className="h-14 w-full rounded-full border border-ftw-line bg-ftw-surface pl-12 pr-12 text-base text-ftw-text shadow-[0_4px_24px_rgba(0,0,0,0.10)] placeholder:text-ftw-faint focus:border-ftw-accent focus:outline-none"
                            />
                            {query ? (
                                <button onClick={() => setQuery('')} aria-label="Clear search" className="absolute right-4 top-1/2 -translate-y-1/2 text-ftw-muted"><X className="h-5 w-5" /></button>
                            ) : (
                                <button onClick={locate} disabled={locating === 'busy'} title="Who governs where I am" aria-label="Use my location: who governs where I am"
                                    className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-ftw-accent hover:bg-ftw-raised disabled:opacity-50">
                                    <LocateFixed className={`h-5 w-5 ${locating === 'busy' ? 'animate-pulse' : ''}`} />
                                </button>
                            )}
                        </div>
                        {(locating === 'failed' || locating === 'outside') && (
                            <p role="status" className="mt-1.5 text-center text-xs text-ftw-muted">
                                <span className="inline-block rounded-full bg-ftw-surface px-3 py-1 shadow-sm">
                                    {locating === 'outside' ? `Your location is outside ${countryName}.` : 'Your location could not be read. Tap the map instead.'}
                                </span>
                            </p>
                        )}
                        <p className="mt-1.5 text-center text-[10px] leading-none text-ftw-muted"><span className="inline-block rounded-full bg-ftw-surface/85 px-2.5 py-1 backdrop-blur"><MapCredit /></span></p>
                    </div>
                </div>
            )}

            {!ready && !loadError && (
                <div className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center text-sm text-ftw-muted">Loading the map…</div>
            )}
            {loadError && (
                <div className="absolute inset-0 z-20 flex items-center justify-center text-sm text-ftw-muted">Map boundaries could not be loaded.</div>
            )}
        </div>
    );
}

/**
 * Map credits, shown wherever the map is. OpenFreeMap asks for exactly
 * "OpenFreeMap © OpenMapTiles Data from OpenStreetMap", with links. `short` (phones, above the
 * drawer) keeps that line and puts the boundary credit behind "more", on the licences page.
 */
function MapCredit({ short }: { short?: boolean }) {
    const a = (href: string, text: string) => <a href={href} target="_blank" rel="noopener noreferrer" className="underline">{text}</a>;
    return (
        <>
            {a('https://openfreemap.org', 'OpenFreeMap')} {a('https://www.openmaptiles.org/', '© OpenMapTiles')} Data from {a('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}
            {short
                ? <>{' · '}<Link href="/licences" className="underline">more</Link></>
                : <>{' · '}boundaries {a('https://github.com/datameet/maps', 'DataMeet')}{' · '}<Link href="/licences" className="underline">licences</Link></>}
        </>
    );
}
