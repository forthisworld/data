/**
 * Other names people search for, keyed by "<state slug>/<district name as in the 2011 Census>".
 * The map's districts carry their 2011 names (Bangalore, Gurgaon, Allahabad); many have been
 * renamed since, or are better known by a city name. Search uses these; the map keeps the
 * 2011 name until the boundaries are updated to current districts.
 */
export const PLACE_ALIASES: Record<string, string[]> = {
    'karnataka/Bangalore': ['Bengaluru', 'Bengaluru Urban'],
    'karnataka/Bangalore Rural': ['Bengaluru Rural'],
    'karnataka/Ramanagara': ['Bengaluru South'],
    'karnataka/Mysore': ['Mysuru'],
    'karnataka/Belgaum': ['Belagavi'],
    'karnataka/Gulbarga': ['Kalaburagi'],
    'karnataka/Bijapur': ['Vijayapura'],
    'karnataka/Shimoga': ['Shivamogga'],
    'karnataka/Tumkur': ['Tumakuru'],
    'karnataka/Bellary': ['Ballari'],
    'karnataka/Chikmagalur': ['Chikkamagaluru'],
    'karnataka/Chamrajnagar': ['Chamarajanagar'],
    'karnataka/Bagalkot': ['Bagalkote'],
    'karnataka/Dakshina Kannada': ['Mangaluru', 'Mangalore'],
    'haryana/Gurgaon': ['Gurugram'],
    'haryana/Mewat': ['Nuh'],
    'uttar-pradesh/Allahabad': ['Prayagraj'],
    'uttar-pradesh/Faizabad': ['Ayodhya'],
    'uttar-pradesh/Gautam Buddha Nagar': ['Noida', 'Greater Noida'],
    'uttar-pradesh/Kanpur Nagar': ['Kanpur'],
    'madhya-pradesh/Hoshangabad': ['Narmadapuram'],
    'west-bengal/Haora': ['Howrah'],
    'west-bengal/Hugli': ['Hooghly'],
    'west-bengal/Barddhaman': ['Bardhaman', 'Burdwan'],
    'west-bengal/Darjiling': ['Darjeeling'],
    'west-bengal/Koch Bihar': ['Cooch Behar'],
    'west-bengal/Kolkata': ['Calcutta'],
    'maharashtra/Aurangabad': ['Chhatrapati Sambhajinagar'],
    'maharashtra/Osmanabad': ['Dharashiv'],
    'maharashtra/Ahmadnagar': ['Ahilyanagar'],
    'maharashtra/Mumbai': ['Bombay'],
    'maharashtra/Pune': ['Poona'],
    'telangana/Rangareddy': ['Ranga Reddy'],
    'telangana/Mahbubnagar': ['Mahabubnagar'],
    'tamil-nadu/Chennai': ['Madras'],
    'tamil-nadu/Kancheepuram': ['Kanchipuram'],
    'tamil-nadu/Thoothukkudi': ['Tuticorin'],
    'tamil-nadu/Tiruchirappalli': ['Trichy'],
    'andhra-pradesh/Visakhapatnam': ['Vizag'],
    'kerala/Ernakulam': ['Kochi', 'Cochin'],
    'kerala/Thiruvananthapuram': ['Trivandrum'],
    'gujarat/Vadodara': ['Baroda'],
    'puducherry/Puducherry': ['Pondicherry'],
    'rajasthan/Dhaulpur': ['Dholpur'],
    'rajasthan/Jhunjhunun': ['Jhunjhunu'],
};

/**
 * Other spellings of a seat's name, for search only: "Bangalore South" is also "Bengaluru South",
 * and "Mysore" is also "Mysuru". Seats keep the names the houses use; people search for the names
 * they know. Worked out from the names above, one word for one word, so "Ramanagara" (the district
 * now called Bengaluru South) does not turn its seat into another seat's name.
 */
export function seatSpellings(state: string, seatName: string): string[] {
    const found = new Set<string>();
    for (const [key, aliases] of Object.entries(PLACE_ALIASES)) {
        if (!key.startsWith(`${state}/`)) continue;
        const names = [key.slice(state.length + 1), ...aliases];
        for (const from of names) {
            const at = ` ${seatName} `.toLowerCase().indexOf(` ${from.toLowerCase()} `);
            if (at < 0) continue;
            for (const to of names) if (to !== from && !to.includes(' ')) found.add(seatName.slice(0, at) + to + seatName.slice(at + from.length));
        }
    }
    found.delete(seatName);
    return [...found];
}
