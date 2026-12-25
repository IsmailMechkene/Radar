// Which countries a posting's location names, and the region each belongs to. Used by the region
// choice (Settings > Search), the Country filter and the "can you work there" part of the score.
// Terms are folded (lower case, no accents). Not every city: the ones job boards write alone.
import { fold } from './text';

export const REGIONS = ['Europe', 'North America', 'Middle East', 'Elsewhere'] as const;
export type Region = (typeof REGIONS)[number];

export interface Place {
  name: string;
  region: Region;
  terms: readonly string[];
  /** EU/EEA and Switzerland: citizens of one can work in the others. */
  eea?: true;
  /** Words a remote posting uses for a wider area that includes this country. */
  area?: readonly string[];
}

const eu = (name: string, terms: string): Place => ({
  name,
  region: 'Europe',
  eea: true,
  terms: terms.split('|'),
});
const at = (name: string, region: Region, terms: string, area?: string): Place => ({
  name,
  region,
  terms: terms.split('|'),
  ...(area ? { area: area.split('|') } : {}),
});
const MENA = 'middle east|mena|emea';
const NORTH_AFRICA = 'africa|north africa|mena|emea|maghreb';
const AFRICA = 'africa|emea';

export const PLACES: readonly Place[] = [
  eu(
    'France',
    'france|paris|lyon|toulouse|grenoble|marseille|lille|nice|sophia antipolis|bordeaux|nantes|rennes|saint-denis|ile-de-france|la defense|courbevoie|puteaux|nanterre|boulogne-billancourt|issy-les-moulineaux|levallois-perret|montpellier|strasbourg|saclay|palaiseau|massy',
  ),
  eu(
    'Germany',
    'germany|deutschland|berlin|munich|munchen|hamburg|cologne|koln|frankfurt|stuttgart|dusseldorf|dortmund|karlsruhe|heidelberg|nuremberg|nurnberg|dresden|leipzig|bonn|aachen|darmstadt|hannover|potsdam|walldorf|freiburg|ulm|mannheim|bremen',
  ),
  eu(
    'Netherlands',
    'netherlands|nederland|holland|amsterdam|rotterdam|utrecht|eindhoven|delft|the hague|den haag|veldhoven|groningen|leiden|enschede',
  ),
  eu('Belgium', 'belgium|belgique|brussels|bruxelles|antwerp|ghent|gent|leuven|liege'),
  eu('Luxembourg', 'luxembourg'),
  eu(
    'Switzerland',
    'switzerland|schweiz|suisse|zurich|geneva|geneve|lausanne|basel|bern|zug|lugano',
  ),
  eu('Austria', 'austria|osterreich|vienna|wien|linz|graz|salzburg|innsbruck'),
  eu('Ireland', 'ireland|dublin|galway|limerick'),
  eu('Spain', 'spain|espana|madrid|barcelona|valencia|malaga|seville|sevilla|bilbao|zaragoza'),
  eu('Portugal', 'portugal|lisbon|lisboa|porto|braga|coimbra|aveiro'),
  eu(
    'Italy',
    'italy|italia|milan|milano|rome|roma|turin|torino|bologna|florence|padua|trento|pisa|naples',
  ),
  eu('Greece', 'greece|athens|thessaloniki|heraklion'),
  eu('Cyprus', 'cyprus|nicosia|limassol'),
  eu('Malta', 'malta|valletta'),
  eu('Sweden', 'sweden|sverige|stockholm|gothenburg|goteborg|malmo|lund|uppsala|linkoping'),
  eu('Denmark', 'denmark|danmark|copenhagen|kobenhavn|aarhus|odense|aalborg'),
  eu('Norway', 'norway|norge|oslo|bergen|trondheim|stavanger'),
  eu('Finland', 'finland|suomi|helsinki|espoo|tampere|oulu|turku'),
  eu('Iceland', 'iceland|reykjavik'),
  eu('Poland', 'poland|polska|warsaw|warszawa|krakow|cracow|wroclaw|gdansk|poznan|lodz|katowice'),
  eu('Czechia', 'czechia|czech republic|prague|praha|brno|ostrava'),
  eu('Slovakia', 'slovakia|bratislava|kosice'),
  eu('Hungary', 'hungary|budapest'),
  eu('Romania', 'romania|bucharest|bucuresti|cluj|cluj-napoca|iasi|timisoara|brasov'),
  eu('Bulgaria', 'bulgaria|sofia|plovdiv|varna'),
  eu('Croatia', 'croatia|zagreb|split'),
  eu('Slovenia', 'slovenia|ljubljana|maribor'),
  eu('Estonia', 'estonia|tallinn|tartu'),
  eu('Latvia', 'latvia|riga'),
  eu('Lithuania', 'lithuania|vilnius|kaunas'),
  at(
    'United Kingdom',
    'Europe',
    'united kingdom|uk|great britain|england|scotland|wales|northern ireland|london|cambridge|oxford|edinburgh|glasgow|manchester|bristol|birmingham|leeds|belfast|reading|cardiff',
    'europe|emea',
  ),
  at('Serbia', 'Europe', 'serbia|belgrade|beograd|novi sad', 'europe|emea'),
  at('Ukraine', 'Europe', 'ukraine|kyiv|kiev|lviv|kharkiv', 'europe|emea'),
  at('Moldova', 'Europe', 'moldova|chisinau', 'europe|emea'),
  at('Albania', 'Europe', 'albania|tirana', 'europe|emea'),
  at('North Macedonia', 'Europe', 'north macedonia|skopje', 'europe|emea'),
  at('Bosnia and Herzegovina', 'Europe', 'bosnia|sarajevo', 'europe|emea'),
  at('Montenegro', 'Europe', 'montenegro|podgorica', 'europe|emea'),
  at('Kosovo', 'Europe', 'kosovo|pristina', 'europe|emea'),
  at('Armenia', 'Europe', 'armenia|yerevan', 'emea'),
  at('Georgia', 'Europe', 'tbilisi', 'emea'),
  at(
    'United States',
    'North America',
    'united states|united states of america|usa|us|u.s.|u.s.a.|new york|new york city|nyc|san francisco|sf|bay area|palo alto|mountain view|menlo park|sunnyvale|seattle|boston|austin|chicago|los angeles|redmond|california|texas|massachusetts|colorado|illinois|north carolina|virginia|florida|pennsylvania|hawaii|washington|foster city|san jose|san diego|santa clara|cupertino|bellevue|denver|pittsburgh|raleigh|honolulu|atlanta|miami|dallas|houston|philadelphia|redwood city|san mateo|south san francisco|fremont|irvine|phoenix|salt lake city|ann arbor|detroit|minneapolis|baltimore|nashville',
    'north america|americas',
  ),
  at(
    'Canada',
    'North America',
    'canada|toronto|montreal|vancouver|ottawa|waterloo|calgary|edmonton|quebec|ontario|british columbia|longueuil',
    'north america|americas',
  ),
  at(
    'United Arab Emirates',
    'Middle East',
    'uae|united arab emirates|dubai|abu dhabi|sharjah',
    `${MENA}|gcc|gulf`,
  ),
  at(
    'Saudi Arabia',
    'Middle East',
    'saudi arabia|ksa|riyadh|jeddah|thuwal|dhahran|dammam|neom',
    `${MENA}|gcc|gulf`,
  ),
  at('Qatar', 'Middle East', 'qatar|doha', `${MENA}|gcc|gulf`),
  at('Kuwait', 'Middle East', 'kuwait', `${MENA}|gcc|gulf`),
  at('Bahrain', 'Middle East', 'bahrain|manama', `${MENA}|gcc|gulf`),
  at('Oman', 'Middle East', 'oman|muscat', `${MENA}|gcc|gulf`),
  at('Jordan', 'Middle East', 'jordan|amman', MENA),
  at('Lebanon', 'Middle East', 'lebanon|beirut', MENA),
  at('Iraq', 'Middle East', 'iraq|baghdad|erbil', MENA),
  at('Israel', 'Middle East', 'israel|tel aviv|tel aviv-yafo|haifa|jerusalem|herzliya', MENA),
  at('Turkey', 'Middle East', 'turkey|turkiye|istanbul|ankara|izmir', MENA),
  at('Egypt', 'Middle East', 'egypt|cairo|giza|alexandria', `${MENA}|africa|north africa`),
  at('Tunisia', 'Elsewhere', 'tunisia|tunisie|tunis|sfax|sousse|ariana|monastir', NORTH_AFRICA),
  at('Algeria', 'Elsewhere', 'algeria|algerie|algiers|alger|oran', NORTH_AFRICA),
  at('Morocco', 'Elsewhere', 'morocco|maroc|casablanca|rabat|tangier|marrakech', NORTH_AFRICA),
  at('Libya', 'Elsewhere', 'libya|tripoli', NORTH_AFRICA),
  at('Nigeria', 'Elsewhere', 'nigeria|lagos|abuja', AFRICA),
  at('Kenya', 'Elsewhere', 'kenya|nairobi', AFRICA),
  at('Ghana', 'Elsewhere', 'ghana|accra', AFRICA),
  at('Senegal', 'Elsewhere', 'senegal|dakar', AFRICA),
  at('Ivory Coast', 'Elsewhere', "ivory coast|cote d'ivoire|abidjan", AFRICA),
  at('Cameroon', 'Elsewhere', 'cameroon|cameroun|douala|yaounde', AFRICA),
  at('Rwanda', 'Elsewhere', 'rwanda|kigali', AFRICA),
  at('South Africa', 'Elsewhere', 'south africa|cape town|johannesburg|pretoria', AFRICA),
  at(
    'India',
    'Elsewhere',
    'india|bangalore|bengaluru|hyderabad|mumbai|pune|new delhi|delhi|gurgaon|gurugram|noida|chennai',
    'asia|apac',
  ),
  at('Pakistan', 'Elsewhere', 'pakistan|karachi|lahore|islamabad', 'asia|apac'),
  at('Bangladesh', 'Elsewhere', 'bangladesh|dhaka', 'asia|apac'),
  at('Sri Lanka', 'Elsewhere', 'sri lanka|colombo', 'asia|apac'),
  at('Singapore', 'Elsewhere', 'singapore', 'asia|apac'),
  at('Malaysia', 'Elsewhere', 'malaysia|kuala lumpur|penang', 'asia|apac'),
  at('Indonesia', 'Elsewhere', 'indonesia|jakarta', 'asia|apac'),
  at('Philippines', 'Elsewhere', 'philippines|manila', 'asia|apac'),
  at('Vietnam', 'Elsewhere', 'vietnam|ho chi minh|ho chi minh city|hanoi', 'asia|apac'),
  at('Thailand', 'Elsewhere', 'thailand|bangkok', 'asia|apac'),
  at('Japan', 'Elsewhere', 'japan|tokyo|osaka', 'asia|apac'),
  at('South Korea', 'Elsewhere', 'south korea|korea|seoul', 'asia|apac'),
  at('Taiwan', 'Elsewhere', 'taiwan|taipei|hsinchu', 'asia|apac'),
  at('China', 'Elsewhere', 'china|shanghai|beijing|shenzhen|hangzhou|guangzhou', 'asia|apac'),
  at('Hong Kong', 'Elsewhere', 'hong kong', 'asia|apac'),
  at(
    'Australia',
    'Elsewhere',
    'australia|sydney|melbourne|brisbane|perth|canberra',
    'apac|oceania',
  ),
  at('New Zealand', 'Elsewhere', 'new zealand|auckland|wellington', 'apac|oceania'),
  at(
    'Brazil',
    'Elsewhere',
    'brazil|brasil|sao paulo|rio de janeiro',
    'latam|latin america|americas',
  ),
  at(
    'Mexico',
    'Elsewhere',
    'mexico|mexico city|guadalajara|monterrey',
    'latam|latin america|americas',
  ),
  at('Argentina', 'Elsewhere', 'argentina|buenos aires', 'latam|latin america|americas'),
  at('Colombia', 'Elsewhere', 'colombia|bogota|medellin', 'latam|latin america|americas'),
  at('Chile', 'Elsewhere', 'chile|santiago', 'latam|latin america|americas'),
];

const EVERYWHERE = ['worldwide', 'anywhere', 'global', 'globally'];
const EU_AREA = ['europe', 'eu', 'eea', 'european union', 'emea'];

const escape = (w: string) =>
  w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s-]+/g, '[\\s-]+');
const words = (terms: readonly string[]) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'u');

const COMPILED = PLACES.map((p) => ({ place: p, re: words(p.terms) }));
const BY_NAME = new Map(PLACES.map((p) => [p.name, p]));
const UNITED_STATES = BY_NAME.get('United States')!;

/** "Austin, TX": a US state code after a comma, as job boards write it (upper case). */
const US_STATE =
  /,\s*(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])(?![\p{L}\p{N}])/u;
/** State codes that are also country codes ("Berlin, DE", "Pune, IN"). */
const ALSO_COUNTRY = /,\s*(?:DE|IN)(?![\p{L}\p{N}])/u;

const cache = new Map<string, readonly Place[]>();

/** Countries named in a location, in table order; empty when none is recognised. */
export function placesOf(location: string | null): readonly Place[] {
  if (!location) return [];
  const known = cache.get(location);
  if (known) return known;
  const found = new Set<Place>();
  for (const part of location.split(/[;·|•\n]|\s\/\s|\s(?:or|and|ou|et|und)\s/)) {
    const f = fold(part);
    const hits = COMPILED.filter((c) => c.re.test(f)).map((c) => c.place);
    // "Dublin, OH" and "Cambridge, MA" are in the US; "Berlin, DE" is not in Delaware.
    if (US_STATE.test(part) && !(ALSO_COUNTRY.test(part) && hits.length)) found.add(UNITED_STATES);
    else for (const p of hits) found.add(p);
  }
  const out = PLACES.filter((p) => found.has(p));
  if (cache.size > 20_000) cache.clear();
  cache.set(location, out);
  return out;
}

/** Stored next to a posting for the Country filter: "|France|Germany|", or null. */
export function countriesColumn(location: string | null): string | null {
  const names = placesOf(location).map((p) => p.name);
  return names.length ? `|${names.join('|')}|` : null;
}

export function countryNames(): string[] {
  return PLACES.map((p) => p.name).sort((a, b) => a.localeCompare(b));
}

export const placeByName = (name: string): Place | undefined => BY_NAME.get(name);

/** What a remote posting may say that is open to someone living in `country`. */
export function homeTerms(country: string): string[] {
  const p = BY_NAME.get(country);
  if (!country) return [...EVERYWHERE];
  if (!p) return [fold(country), ...EVERYWHERE];
  return [...p.terms, ...(p.eea ? EU_AREA : (p.area ?? [])), ...EVERYWHERE];
}
