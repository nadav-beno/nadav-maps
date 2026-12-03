/**
 * Data provider endpoints. Defaults are the free public servers, which is fine for
 * development and low traffic. When we self-host (phase 3 server), set the env vars
 * (VITE_* in the web build, plain names on the server) and nothing else changes.
 */
export interface ProviderConfig {
  /** Photon geocoder base, e.g. https://photon.komoot.io */
  photonUrl: string;
  /** Valhalla router base, e.g. https://valhalla1.openstreetmap.de */
  valhallaUrl: string;
  /** Overpass API interpreter URL. */
  overpassUrl: string;
  /** Base map: OpenMapTiles-schema vector TileJSON, glyph template, Terrarium elevation tiles ('' = no hill shading). */
  vectorTiles: string;
  glyphs: string;
  terrain: string;
  /**
   * Overture places PMTiles archive ('' = off). "{release}" is replaced with the newest
   * release found in the bucket, since Overture removes old releases after a few months.
   */
  places: string;
  /** Satellite imagery XYZ template for the "satellite" map type ('' = hide that option). */
  satellite: string;
  /**
   * Public transport router (MOTIS API: routes, departures, stops), '' = no transit.
   * Transitous is a free community service for open-source, non-commercial apps.
   */
  transitUrl: string;
  /**
   * Open Bus Stride API (Hasadna's public archive of Israel's Ministry of Transport SIRI feed, no key)
   * for live GPS positions of buses in regions with `busPositions: 'open-bus'`, '' = off (those
   * regions then show positions computed from Transitous times, like everywhere else).
   */
  openBusUrl: string;
  /**
   * curlbus (a free JSON front end to the Ministry of Transport's SIRI stop monitoring, no key):
   * live arrival predictions at Israeli stops, read through our relay ('' = off).
   */
  curlbusUrl: string;
  /**
   * TomTom API key ('' = off): live traffic layer, incidents and traffic-aware travel times.
   * In the browser build it is public by nature; restrict it to our domain in TomTom's dashboard.
   */
  tomtomKey: string;
  /**
   * HERE API key ('' = off): the same traffic features, preferred where TomTom has no live
   * traffic (Israel). Public in the browser build too; limit it with HERE's trusted domains.
   */
  hereKey: string;
  /** Atlas, our own traffic service (measured speeds, Hong Kong today), '' = off. See atlas.ts. */
  atlasUrl: string;
  /**
   * Atlas publishable read key ('' = off). Public in the browser build by design: Atlas binds each
   * key to the site's origin and rate-limits it.
   */
  atlasKey: string;
  /**
   * Live aircraft positions by callsign (adsb.lol's readsb-style API, open data under ODbL),
   * '' = no "find my flight". Only the flight number is sent, never the user's location.
   */
  flightsUrl: string;
  /**
   * OpenSky Network REST API for the live flights map zoomed out ('' = far views show only the
   * middle of the map from `flightsUrl`). Anonymous: 400 credits a day per IP, non-commercial.
   * Only the visible map box is sent.
   */
  openskyUrl: string;
  /**
   * Our relay for the flight feeds ('' = call them directly). adsb.lol and OpenSky send no CORS
   * headers, so the browser build sends those requests through it (packages/tools/src/flights-proxy.ts).
   */
  flightsRelayUrl: string;
  /**
   * Our ships relay ('' = off): the Supabase Edge Function "ships", which keeps one shared
   * aisstream.io connection (worldwide AIS, key kept server-side) and caches positions in Postgres
   * (packages/tools/src/ships-relay.ts).
   */
  shipsUrl: string;
  /** Fintraffic Digitraffic marine API (Baltic AIS, CC BY 4.0, no key, CORS open), '' = off. */
  digitrafficUrl: string;
  /** Flight routes by callsign (adsb.im's routeset, the database behind adsb.lol's map), '' = off. */
  routesUrl: string;
  /**
   * Full flown tracks by ICAO hex (adsb.lol's readsb trace files, `<url><xx>/trace_full_<hex>.json`),
   * '' = off. No CORS, so through the relay.
   */
  tracesUrl: string;
  /**
   * Aircraft photos by ICAO hex (Planespotters.net's public API), '' = off. Read straight from the
   * browser (its terms forbid proxying or re-serving it), so it is not a tool.
   */
  planePhotosUrl: string;
  /**
   * Our own static geodata built from OpenStreetMap (scripts/geodata), '' = off. Folder URL ending
   * in "/", may be relative to the page (the web build defaults to the site's own `<base>data/`).
   * Regions with `geodata` in region.ts are answered from `<geodataUrl><region>/` first; Photon and
   * Overpass remain the fallback.
   */
  geodataUrl: string;
  /**
   * Wikimedia Commons API for photos taken near a place ('' = no photo gallery beyond the
   * place's own image). Free files with authors and licences shown next to each photo.
   */
  photosUrl: string;
  /**
   * Open-Meteo air quality API for the air quality layer ('' = layer hidden). Free for
   * non-commercial use without a key, CC BY 4.0; a self-hosted instance takes the same URL.
   */
  airQualityUrl: string;
  /**
   * Open-Meteo forecast API for weather (screen, place card, map layers; '' = weather hidden).
   * Free for non-commercial use without a key, CC BY 4.0; a self-hosted instance takes the same URL.
   */
  weatherUrl: string;
  /**
   * Open-Meteo marine API (waves, swell, sea temperature) for the sea tile and beach cards
   * ('' = hidden). Same terms as the forecast API.
   */
  marineUrl: string;
  /**
   * Daily satellite image tiles for the weather layers ('' = hidden): a {z}/{y}/{x} template
   * with {date} (YYYY-MM-DD, UTC). NASA GIBS VIIRS true colour by default, free and open, no key.
   */
  weatherSatUrl: string;
  /**
   * "אנשים" (location sharing with friends): our Supabase project's URL ('' = the feature shows
   * that it isn't set up). Sign-in is anonymous; every read and write goes through the people_*
   * SQL functions (supabase/migrations/20261116000000_people.sql).
   */
  peopleUrl: string;
  /** That project's publishable (anon) key. Public by design: the SQL functions decide what anyone may see. */
  peopleKey: string;
  /**
   * Google Maps Platform browser key for the Places UI Kit ('' = no Google section on place
   * cards): Google's own rating, reviews, photos and hours, shown in its own component, which
   * Google allows next to a non-Google map. Restrict it to our site and to "Places API (New)" +
   * "Maps JavaScript API" in the Cloud console.
   */
  googleKey: string;
  /** Our public API and MCP server (apps/server as a Cloudflare Worker), '' = the developers screen hides the URLs. */
  apiUrl: string;
  /**
   * Paddle client-side token ('' = paid plans show "soon"): opens Paddle's checkout for an API plan.
   * Public by design (Paddle "live_…"/"test_…" client tokens are meant for the browser).
   */
  paddleToken: string;
  /** Identifies us to public servers, as their usage policies ask. */
  userAgent: string;
}

export const DEFAULT_PROVIDERS: ProviderConfig = {
  photonUrl: 'https://photon.komoot.io',
  valhallaUrl: 'https://valhalla1.openstreetmap.de',
  overpassUrl: 'https://overpass-api.de/api/interpreter',
  vectorTiles: 'https://tiles.openfreemap.org/planet',
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  terrain: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  places: 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/{release}/places.pmtiles',
  // Sentinel-2 cloudless 2016 by EOX (CC BY 4.0). Later editions are non-commercial only.
  satellite: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
  transitUrl: 'https://api.transitous.org',
  openBusUrl: 'https://open-bus-stride-api.hasadna.org.il',
  curlbusUrl: 'https://curlbus.app',
  tomtomKey: '',
  hereKey: '',
  atlasUrl: 'https://atlas-traffic-command.nadav747710.chatgpt.site',
  atlasKey: '',
  flightsUrl: 'https://api.adsb.lol',
  openskyUrl: 'https://opensky-network.org/api',
  flightsRelayUrl: '',
  routesUrl: 'https://adsb.im/api/0/routeset',
  shipsUrl: '',
  digitrafficUrl: 'https://meri.digitraffic.fi',
  tracesUrl: 'https://adsb.lol/data/traces/',
  planePhotosUrl: 'https://api.planespotters.net/pub/photos',
  // Off unless configured: the web build sets it to its own <base>data/ (providersFromEnv).
  geodataUrl: '',
  photosUrl: 'https://commons.wikimedia.org/w/api.php',
  airQualityUrl: 'https://air-quality-api.open-meteo.com/v1/air-quality',
  weatherUrl: 'https://api.open-meteo.com/v1/forecast',
  marineUrl: 'https://marine-api.open-meteo.com/v1/marine',
  weatherSatUrl: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/{date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg',
  peopleUrl: '',
  peopleKey: '',
  googleKey: '',
  apiUrl: '',
  paddleToken: '',
  userAgent: 'NadavMaps/0.2 (+https://github.com/nadav-beno/nadav-maps)',
};

export function providersFromEnv(env: Record<string, string | undefined>, prefix = ''): ProviderConfig {
  const get = (k: string) => env[prefix + k] || undefined;
  return {
    photonUrl: get('PHOTON_URL') ?? DEFAULT_PROVIDERS.photonUrl,
    valhallaUrl: get('VALHALLA_URL') ?? DEFAULT_PROVIDERS.valhallaUrl,
    overpassUrl: get('OVERPASS_URL') ?? DEFAULT_PROVIDERS.overpassUrl,
    vectorTiles: get('VECTOR_TILES_URL') ?? DEFAULT_PROVIDERS.vectorTiles,
    glyphs: get('GLYPHS_URL') ?? DEFAULT_PROVIDERS.glyphs,
    terrain: env[prefix + 'TERRAIN_URL'] ?? DEFAULT_PROVIDERS.terrain,
    places: env[prefix + 'PLACES_URL'] ?? DEFAULT_PROVIDERS.places,
    satellite: env[prefix + 'SATELLITE_URL'] ?? DEFAULT_PROVIDERS.satellite,
    transitUrl: env[prefix + 'TRANSIT_URL'] ?? DEFAULT_PROVIDERS.transitUrl,
    openBusUrl: env[prefix + 'OPEN_BUS_URL'] ?? DEFAULT_PROVIDERS.openBusUrl,
    curlbusUrl: env[prefix + 'CURLBUS_URL'] ?? DEFAULT_PROVIDERS.curlbusUrl,
    tomtomKey: (env[prefix + 'TOMTOM_KEY'] ?? '').trim(),
    hereKey: (env[prefix + 'HERE_KEY'] ?? '').trim(),
    atlasUrl: env[prefix + 'ATLAS_URL'] ?? DEFAULT_PROVIDERS.atlasUrl,
    atlasKey: (env[prefix + 'ATLAS_KEY'] ?? '').trim(),
    flightsUrl: env[prefix + 'FLIGHTS_URL'] ?? DEFAULT_PROVIDERS.flightsUrl,
    openskyUrl: env[prefix + 'OPENSKY_URL'] ?? DEFAULT_PROVIDERS.openskyUrl,
    flightsRelayUrl: env[prefix + 'FLIGHTS_RELAY_URL'] ?? DEFAULT_PROVIDERS.flightsRelayUrl,
    routesUrl: env[prefix + 'ROUTES_URL'] ?? DEFAULT_PROVIDERS.routesUrl,
    shipsUrl: env[prefix + 'SHIPS_URL'] ?? DEFAULT_PROVIDERS.shipsUrl,
    digitrafficUrl: env[prefix + 'DIGITRAFFIC_URL'] ?? DEFAULT_PROVIDERS.digitrafficUrl,
    tracesUrl: env[prefix + 'TRACES_URL'] ?? DEFAULT_PROVIDERS.tracesUrl,
    planePhotosUrl: env[prefix + 'PLANE_PHOTOS_URL'] ?? DEFAULT_PROVIDERS.planePhotosUrl,
    // Vite's BASE_URL is set in the browser build: default to the data published with the site.
    geodataUrl: withSlash(env[prefix + 'GEODATA_URL'] ?? (env.BASE_URL !== undefined ? `${env.BASE_URL}data/` : DEFAULT_PROVIDERS.geodataUrl)),
    photosUrl: env[prefix + 'PHOTOS_URL'] ?? DEFAULT_PROVIDERS.photosUrl,
    airQualityUrl: env[prefix + 'AIR_QUALITY_URL'] ?? DEFAULT_PROVIDERS.airQualityUrl,
    weatherUrl: env[prefix + 'WEATHER_URL'] ?? DEFAULT_PROVIDERS.weatherUrl,
    marineUrl: env[prefix + 'MARINE_URL'] ?? DEFAULT_PROVIDERS.marineUrl,
    weatherSatUrl: env[prefix + 'WEATHER_SAT_URL'] ?? DEFAULT_PROVIDERS.weatherSatUrl,
    peopleUrl: (env[prefix + 'PEOPLE_URL'] ?? DEFAULT_PROVIDERS.peopleUrl).trim().replace(/\/+$/, ''),
    peopleKey: (env[prefix + 'PEOPLE_KEY'] ?? DEFAULT_PROVIDERS.peopleKey).trim(),
    googleKey: (env[prefix + 'GOOGLE_KEY'] ?? '').trim(),
    apiUrl: (env[prefix + 'API_URL'] ?? '').trim().replace(/\/+$/, ''),
    paddleToken: (env[prefix + 'PADDLE_TOKEN'] ?? '').trim(),
    userAgent: DEFAULT_PROVIDERS.userAgent,
  };
}

function withSlash(u: string): string {
  const t = u.trim();
  return t && !t.endsWith('/') ? `${t}/` : t;
}

/**
 * Lets tests (and developers) switch on key-based sources without a build: `?tomtom=<key>`,
 * `?here=<key>`, `?atlas=<key>`, and a flights relay with `?flightsrelay=<url>`.
 * Honoured only on localhost, so the public site can't be pointed at someone else's key.
 */
export function withDevOverrides(cfg: ProviderConfig, href: string): ProviderConfig {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return cfg;
  }
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return cfg;
  const tomtom = url.searchParams.get('tomtom');
  const here = url.searchParams.get('here');
  const atlas = url.searchParams.get('atlas');
  // A flights relay (e2e tests stub one to try the world view).
  const relay = url.searchParams.get('flightsrelay');
  const relayOk = !!relay && /^https?:\/\/[^\s]+$/.test(relay);
  const ships = url.searchParams.get('shipsrelay');
  const shipsOk = !!ships && /^https?:\/\/[^\s]+$/.test(ships);
  // A people service (e2e tests stub one); the key defaults to "test".
  const people = url.searchParams.get('people');
  const google = url.searchParams.get('google');
  const peopleOk = !!people && /^https?:\/\/[^\s]+$/.test(people);
  if (!tomtom && !here && !atlas && !relayOk && !shipsOk && !peopleOk && !google) return cfg;
  return {
    ...cfg,
    ...(tomtom ? { tomtomKey: tomtom } : {}),
    ...(here ? { hereKey: here } : {}),
    ...(atlas ? { atlasKey: atlas } : {}),
    ...(google ? { googleKey: google } : {}),
    ...(relayOk ? { flightsRelayUrl: relay } : {}),
    ...(shipsOk ? { shipsUrl: ships } : {}),
    ...(peopleOk ? { peopleUrl: people.replace(/\/+$/, ''), peopleKey: cfg.peopleKey || 'test' } : {}),
  };
}
