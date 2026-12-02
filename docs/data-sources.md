# Data sources: audit, risks and what to add

Checked on 2026-10-10. Each claim links the page it was verified against; anything marked
**(unverified)** could not be confirmed from the source page (blocked, JS-only or silent) and should be
re-checked before relying on it.

## תקציר לנדב

- **חדש: חיפוש, כתובות, "מה יש כאן" ופרטי מקומות בישראל מגיעים עכשיו מנתונים שלנו.** פעם בשבוע (וגם בכל פריסה, אם עבר שבוע) GitHub Actions מוריד את קובץ ה-OpenStreetMap של ישראל מ-Geofabrik, בונה ממנו קבצי חיפוש קטנים ומפרסם אותם יחד עם האתר (`data/il/`). האפליקציה קוראת אותם קודם, ורק כשאין שם תשובה טובה (מקום בחו"ל, חיפוש באותיות לטיניות, נקודה בים) פונה ל-Photon ול-Overpass כמו קודם. אין שרת, אין עלות, ואין מגבלת בקשות. מסלולים עדיין מגיעים מ-Valhalla הציבורי: ניתוב צריך שרת שמחשב, ואי אפשר לעשות אותו מקבצים סטטיים. פרטים בסעיף [Our own geodata](#our-own-geodata-self-hosted-israel).
- **הכול עובד היום בחינם ובלי מפתחות, אבל כמעט כל שירות שאנחנו משתמשים בו הוא שרת ציבורי קהילתי בלי שום התחייבות לזמינות.** לחיפוש (Photon), למסלולים (Valhalla של FOSSGIS) ולפרטי מקומות (Overpass) יש מדיניות שימוש שאוסרת במפורש עומס כבד ומפנה להקים שרת משלך. ברגע שתהיה תנועה אמיתית לאתר, אלה הדברים הראשונים שייחסמו.
- **Transitous (תחבורה ציבורית) מותר רק לפרויקט קוד פתוח ולא מסחרי.** אם Nadav Maps יהיה מסחרי (פרסומות, מנויים), צריך להחליף או להקים MOTIS משלנו על GTFS של משרד התחבורה.
- **חדש: עסקים ואטרקציות בישראל מאריחים שלנו.** בכל פריסה, אם Overture פרסמה גרסה חדשה (פעם בחודש), GitHub Actions קורא את נתוני המקומות של Overture (שמאחדים את Meta, Microsoft ו-Foursquare, רישיון פתוח), משאיר מקומות פתוחים שיש ביטחון סביר שהם קיימים, מוסיף שמות בעברית כשיש, ובונה קובץ `data/il/places.pmtiles` שמתפרסם עם האתר. בישראל המפה מציגה אותו במקום האריחים של Overture (שהם עצמם כותבים שלא לסמוך עליהם בפרודקשן), ומחוץ לישראל נשארים האריחים שלהם. פרטים בסעיף [Our own places tiles](#our-own-places-tiles-israel).
- **חדש: תחבורה ציבורית בזמן אמת על המפה, בחינם ובלי מפתח.** כשמדליקים את שכבת "תחבורה ציבורית" (מזום 12), האוטובוסים בישראל מופיעים במיקום ה-GPS שהם עצמם דיווחו, מתוך ה-API הציבורי Open Bus Stride של הסדנא לידע ציבורי (שאוסף את פיד ה-SIRI של משרד התחבורה כל דקה, כך שהמיקום בן דקה עד כמה דקות). רכבות, רכבת קלה ושאר העולם מגיעים מ-Transitous: מיקום שמחושב לאורך המסלול לפי זמני אמת של המפעיל, או לפי לוח הזמנים כשאין זמן אמת (מסומן בצבע חלש יותר). **שני דברים לשים לב:** Transitous מבקשים ליצור איתם קשר לפני שימוש כבד ב-endpoints יקרים, ו-`map/trips` נקרא כל 20 שניות לכל משתמש שהשכבה דולקת אצלו, אז לפני השקה רחבה כדאי לכתוב להם; ול-Open Bus אין התחייבות לזמינות (כשהוא נופל, האוטובוסים בישראל מחושבים מ-Transitous). פרטים בטבלה למטה.
- **חדש: זמני הגעה בזמן אמת בתחנות (כמו מוביט).** בישראל, כרטיס תחנה ו"יציאות קרובות" מראים לכל אוטובוס בעוד כמה דקות הוא מגיע, לפי תחזית ה-SIRI (Stop Monitoring) של משרד התחבורה, אותו מקור שמוביט משתמשת בו. קוראים אותו דרך curlbus.app (שירות חינמי של אלעד אלפסה, בלי מפתח), ובגלל שאין לו CORS האתר עובר דרך ה-relay שלנו. כשהאוטובוס מדווח איפה הוא, לוחצים על סמל האוטובוס ורואים אותו על המפה עם זמן ההגעה לתחנה. אם curlbus לא זמין, חוזרים ללוח הזמנים של Transitous. **לשים לב:** curlbus הוא פרויקט של מתנדב אחד בלי התחייבות לזמינות.
- **לוויין:** אנחנו משתמשים בגרסת 2016 של Sentinel-2 cloudless, היחידה ברישיון CC BY 4.0. כל הגרסאות החדשות לא מסחריות (CC BY-NC-SA) או בתשלום ל-EOX.
- **TomTom חובר, כבוי עד שתוסיף מפתח:** שכבת "תנועה" בשכבות (צבעים כמו בגוגל, אירועים עם פרטים בהקשה), זמן נסיעה "עם תנועה" במסלולי רכב, וכלי `traffic_incidents` ב-REST וב-MCP. **הממצא החשוב: לפי התיעוד של TomTom, אין להם תנועה בזמן אמת בישראל** (ישראל לא ברשימת הכיסוי של Traffic API, ובניתוב מסומנת בלי Real-time Traffic). בארה"ב, באירופה ובמפרץ זה יעבוד. **לישראל, HERE כן מכסה תנועה ואירועים** (חינם עד 30 אלף אריחי תנועה בחודש), ולכן HERE חובר עכשיו באותו מבנה.
- **HERE חובר, כבוי עד שתוסיף מפתח:** אותה שכבת "תנועה", אותם אירועים ואותו "עם תנועה" במסלולים, מנתוני HERE. בישראל האפליקציה בוחרת HERE (גם אם יש מפתח TomTom), בארה"ב ובבריטניה TomTom כשיש את שני המפתחות, ו-HERE לבד עובד בכל מקום שהוא מכסה. הקרדיט "© HERE" מופיע רק כשהשכבה דולקת. **שים לב למכסה:** אירועי תנועה של HERE (Traffic API) חינם רק עד 5,000 בקשות בחודש; אנחנו קוראים להם רק כשמקישים על אירוע.
- **מה כדאי לעשות קודם (לפי סדר):** (1) שרת Valhalla משלנו לישראל (בערך 20 עד 40 דולר בחודש על VPS אחד; החיפוש ופרטי המקומות בישראל כבר אצלנו, ראו למעלה); (2) ~~אריחי Overture משלנו~~ (נעשה לישראל); (3) מפתח HERE לתנועה בישראל, ומפתח TomTom לשאר העולם; (4) Open-Meteo למזג אוויר ואיכות אוויר (חינם לשימוש לא מסחרי); (5) Mapillary לתמונות רחוב (חינם עם טוקן).
- **מה אתה צריך לעשות כדי להדליק את TomTom:** פרטים בסעיף [Switching TomTom on](#switching-tomtom-on). בקצרה: חשבון ב-developer.tomtom.com, מפתח, הגבלת המפתח לדומיין שלנו, ומשתנה `VITE_TOMTOM_KEY` ב-GitHub (Settings > Secrets and variables > Actions > Variables).
- **מה אתה צריך לעשות כדי להדליק את HERE (לישראל):** פרטים בסעיף [Switching HERE on](#switching-here-on). בקצרה: חשבון ב-platform.here.com, אפליקציה עם API key, Trusted Domains עם הדומיין שלנו, ומשתנה `VITE_HERE_KEY` באותו מקום ב-GitHub.

## The sources we use today

| What | Source (default endpoint) | Env | License / attribution | Usage policy | Risk | Recommendation |
|---|---|---|---|---|---|---|
| Base map vector tiles + fonts | OpenFreeMap `tiles.openfreemap.org/planet` | `VECTOR_TILES_URL`, `GLYPHS_URL` | OpenMapTiles + © OSM contributors (ODbL); credits shown by MapLibre | Free, "no limits on the number of map views or requests", commercial use allowed, no SLA ([openfreemap.org](https://openfreemap.org/)) | Low-medium: one volunteer-run service, donation funded, no SLA | **Keep.** Plan B: self-host OpenFreeMap / Planetiler tiles (~€20–40/month VPS + CDN) |
| Search, addresses, reverse geocode, place details, label identify **in Israel** (new) | **Our own static files** `<site>/data/il/`, built weekly in CI from the Geofabrik extract `download.geofabrik.de/asia/israel-and-palestine-latest.osm.pbf` | `GEODATA_URL` (web default: the site's own `data/`; server default off) | © OSM contributors (ODbL), extract by Geofabrik | Ours: no rate limit. Geofabrik's free downloads: we fetch one file once a week | Low: if a weekly build fails, the last good build is deployed again; if the files are missing the app uses Photon/Overpass | **Keep.** See [Our own geodata](#our-own-geodata-self-hosted-israel) |
| Search, reverse geocode (outside Israel, and the fallback) | Photon by komoot `photon.komoot.io` | `PHOTON_URL` | © OSM (ODbL) | "reasonable limit… Extensive usage will be throttled or completely banned… consider setting up your own private instance… no guarantees for availability" ([Photon README](https://raw.githubusercontent.com/komoot/photon/master/README.md)) | Medium now (Israel traffic mostly answered locally), **high** for a worldwide launch | Add more regions to our own geodata; self-host Photon only for worldwide coverage (planet needs ~64+ GB RAM) |
| Car / walk / bike routing | Valhalla on FOSSGIS `valhalla1.openstreetmap.de` | `VALHALLA_URL` | © OSM (ODbL) | FOSSGIS routing servers: "One request per second max. No scraping, no heavy usage. Use a valid user agent" ([routing.openstreetmap.de/about](https://routing.openstreetmap.de/about.html)); the full FOSSGIS terms page is behind bot protection, so applying it to the Valhalla instance is **(unverified)** | **High**: 1 req/s for the whole app is far below real traffic (every route = 1 + up to 3 more for the mode tabs) | **Self-host Valhalla** (Israel tiles build in minutes; ~$20–40/month VM, can share the Photon box) |
| Nearby by category; place details and identify outside Israel (and the fallback) | Overpass API `overpass-api.de` | `OVERPASS_URL` | © OSM (ODbL) | "maximum of about 10000 requests per day… download volume below about 1 GB per day"; heavier use should run its own instance ([Overpass manual](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html)) | **High**: 10K/day across *all* our users | **Self-host Overpass** for Israel, or move details to our own POI database (OSM + Overture + Foursquare OS Places) |
| Businesses outside regions with our own places tiles (Overture places) | Overture PMTiles on S3 `overturemaps-extras-us-west-2…/tiles/{release}/places.pmtiles` | `PLACES_URL` | Meta and Microsoft data CDLA Permissive 2.0, Foursquare data Apache 2.0 ([Overture attribution](https://docs.overturemaps.org/attribution/)) | Overture "warns against using these tiles in production": layers, properties and zooms may change in any release ([cloud sources](https://docs.overturemaps.org/getting-data/cloud-sources/)). Releases are archived, retention not stated | Medium: schema changes break our style; old releases vanish (we already resolve `{release}` daily) | **Build our own PMTiles** from the GeoParquet each month (one job, store on R2/S3, a few $/month) |
| Satellite imagery | EOX Sentinel-2 cloudless **2016** `tiles.maps.eox.at` | `SATELLITE_URL` | 2016 edition: CC BY 4.0; 2018 and later: CC BY-NC-SA 4.0 ([EOX 2018 release note](https://eox.at/2019/02/sentinel-2-cloudless-2018/)); commercial use of newer editions needs an EOX commercial licence ([EOX licence](https://cloudless.eox.at/documentation/license)) | No published rate limit for the tile service **(unverified)** | Medium: 10 m/pixel and 2016; EOX may restrict the free WMTS | **Keep 2016** as the no-account default (don't switch the year without a licence). Sharp screens ask for 128-px tiles (one zoom deeper) |
| Satellite imagery, detailed (new, optional) | Esri World Imagery through ArcGIS Location Platform `ibasemaps-api.arcgis.com`, sub-metre, to zoom 19 | `SATELLITE_KEY` (an ArcGIS API key; empty = Sentinel-2 above) | Esri terms: an ArcGIS account and key are required, with the "Powered by Esri" credit ([Location Platform](https://www.esri.com/en-us/arcgis/products/arcgis-location-platform/services/basemaps-mapping), [basemap usage](https://developers.arcgis.com/documentation/mapping-and-location-services/mapping/basemaps/basemap-usage-styles/)) | Free tier: 2,000,000 basemap tiles a month, then pay as you go | Low | **Use** once Nadav sets `VITE_SATELLITE_KEY` |
| Hillshade, contours, elevation profile | Mapzen Terrain Tiles on AWS Open Data `s3.amazonaws.com/elevation-tiles-prod` | `TERRAIN_URL` | Per-source credits (SRTM/USGS public domain, EU-DEM, etc.), plus "Mapzen" ([attribution.md](https://raw.githubusercontent.com/tilezen/joerd/master/docs/attribution.md)); no AWS account needed ([registry](https://registry.opendata.aws/terrain-tiles/)) | No usage policy published; AWS Open Data sponsorship | Low: static, sponsored dataset (not updated, but terrain doesn't move) | **Keep.** Our credit says "Mapzen Terrain" and links the list, which matches the attribution doc |
| Public transport | Transitous (MOTIS) `api.transitous.org` | `TRANSIT_URL` | Must "link to transitous.org/sources in a visible place" + OSM attribution ([API terms](https://transitous.org/api/)) | Only for projects that are **open source and not commercial**; "commercial use is not allowed"; contact them before resource-intensive endpoints; send a User-Agent with contact ([API terms](https://transitous.org/api/)) | **High if we go commercial**, medium otherwise (volunteer service) | **Keep while non-commercial** (we now link the sources page in About). Before any monetisation: self-host MOTIS with Israel GTFS (~$20–40/month) |
| Live vehicles on the map, worldwide (new) | Same Transitous server: `/api/v6/map/trips` (stop-to-stop segments in the visible box for the next 2 minutes; we move each vehicle along them) | `TRANSIT_URL` | As above | As above. One call per 20 s per user with the transit layer on, plus one per map move, only from zoom 12 and boxes up to 1° | Medium: `map/trips` is heavier than a departures call; the terms ask to contact them before resource-intensive use | **Keep; email Transitous before a wide launch.** Positions are computed: live where the operator publishes GTFS-RT, else from the timetable (drawn lighter) |
| Live bus positions in Israel (new) | Open Bus Stride API by Hasadna `open-bus-stride-api.hasadna.org.il` (`/siri_vehicle_locations/list` + `/gtfs_routes/list`) | `OPEN_BUS_URL` | Data from Israel's Ministry of Transport SIRI feed, archived by the Public Knowledge Workshop (Hasadna); we credit "Open Bus, הסדנא לידע ציבורי" on the vehicle card. Licence terms of the API **(unverified)** | Public, no key; no published rate limit **(unverified)**; CORS from the browser **(unverified from the sandbox, blocked here)** | Medium: volunteer service, positions lag the bus by about 1 to a few minutes **(unverified)**; if it fails we fall back to computed Transitous buses | **Keep.** The long-term option is our own SIRI client (needs MoT registration and a static IP) |
| Live bus arrivals at stops in Israel (new) | curlbus `curlbus.app` (`/nearby?lat&lon&radius`, `/<code>+<code>` with `Accept: application/json`), a JSON front end to the MoT SIRI stop monitoring (SIRI-SM) | `CURLBUS_URL`; region field `busArrivals` | Data from Israel's Ministry of Transport; curlbus is GPL code by Elad Alfassa; we credit "SIRI של משרד התחבורה דרך curlbus". Terms of the hosted service **(unverified)** | Public, no key, max 30 stops per request; no CORS, so the web app reads it through our relay (`flights-proxy.ts`, cached 15 s per stop set, 6 h for `/nearby`) | Medium-high: one volunteer's server; some stops answer HTTP 500. If it fails, stop times fall back to Transitous | **Keep** while it works; our own SIRI client is the replacement |
| Place descriptions and photos | Wikipedia REST + Wikidata | (fixed) | CC BY-SA, link back | Be considerate, requests in series, descriptive User-Agent ([API:Etiquette](https://www.mediawiki.org/wiki/API:Etiquette)) | Low | **Keep** |
| Photo gallery on place cards (new) | Wikimedia Commons API `commons.wikimedia.org/w/api.php` (geosearch, landmarks only) | `PHOTOS_URL` | Each file's own licence (CC BY, CC BY-SA, CC0…); we show author, licence and a link to the file page under every photo | Same MediaWiki etiquette as above; anonymous CORS with `origin=*` | Low | **Keep** |
| Air quality layer (new) | Open-Meteo Air Quality `air-quality-api.open-meteo.com` (CAMS model, ~10 km) | `AIR_QUALITY_URL` | CC BY 4.0, "Open-Meteo" credit in the legend | Free without a key for non-commercial use, under 10,000 calls a day ([terms](https://open-meteo.com/en/terms)); commercial use needs their paid plan | Medium if we go commercial | **Keep while non-commercial**; one call per map move with the layer on (up to 50 points) |
| Weather: screen, place card, map chip and weather map layers (new) | Open-Meteo Forecast `api.open-meteo.com/v1/forecast` (best-match models: ECMWF IFS ~9 km, ICON, GFS; current, 15-minute, hourly, 10 days) | `WEATHER_URL` | CC BY 4.0, "Open-Meteo" credit on the weather screen and the layer bar | Same terms as air quality: non-commercial, < 10,000 calls a day, 5,000 an hour, 600 a minute, counted **per client IP** ([terms](https://open-meteo.com/en/terms)), so per user since the browser calls it. A forecast weighs ~2-3 calls (17 hourly variables); map layers fetch a fixed lattice (≤160 points, 8 variables, 48 h) once per point per 30 min, and every layer and hour reuse it | Medium if we go commercial (their API Standard plan, or self-host their AGPL server). Precipitation on the map is model output, **not radar**: no free radar we may use covers Israel (RainViewer's free tier is personal/educational only since 2026-01; LibreWXR has no Israeli radar) | **Keep while non-commercial.** Spec: `/mnt/project-files/specs/weather-spec.md` |
| Sea state: waves, swell, sea temperature (weather screen tile, beach place cards) (new) | Open-Meteo Marine `marine-api.open-meteo.com/v1/marine` (MeteoFrance ~5 km near Europe and the Mediterranean, ECMWF WAM / NCEP elsewhere), `cell_selection=sea` | `MARINE_URL` | CC BY 4.0, Open-Meteo credit on the weather screen | Same terms and per-IP limits as the forecast; one call per point (cached 30 min). Points more than ~20 km from the nearest sea cell show nothing | Same as the forecast | **Keep while non-commercial** |
| Daily satellite image (weather layers, "לוויין") (new) | NASA GIBS WMTS `gibs.earthdata.nasa.gov`, VIIRS SNPP Corrected Reflectance true colour, one image a day (early afternoon pass), to zoom 9 (~300 m) | `WEATHER_SAT_URL` (a `{z}/{y}/{x}` template with `{date}`) | NASA data is free and open with no restrictions; credit "NASA GIBS / VIIRS" in the map attribution | No key, no stated rate limits for tiles ([GIBS](https://nasa-gibs.github.io/gibs-api-docs/)) | Low. Not live: a daily mosaic, with swath gaps near the equator on the newest day, so we show yesterday by default | **Keep** |
| Speed limits and lane arrows in navigation (new) | Same Valhalla server: `/trace_attributes` (edge speed limits) and `/route` with `format=osrm` (lanes) | `VALHALLA_URL` | © OSM (ODbL); only where OSM has `maxspeed` and `turn:lanes` | Two more calls per navigation start (and re-route) | Same as routing | Comes with self-hosting Valhalla |
| Live traffic, incidents, traffic-aware car times (new, off) | TomTom `api.tomtom.com` | `TOMTOM_KEY` | "© TomTom" (we show it in the map credits and About only while it's on) | Free tier per month: 200K traffic vector tiles, 2.5K Incident Details, 20K Routing ([pricing](https://docs.tomtom.com/pricing)); commercial use allowed "even as part of the free evaluation" ([FAQ](https://docs.tomtom.com/platform/documentation/status-and-support/faqs)) | **No live traffic in Israel** (see below); browser key is public by nature | **Key-based, wired, off.** Use for the US/Europe/Gulf; HERE for Israel |
| Live traffic, incidents, traffic-aware car times (new, off) | HERE `traffic.vector.hereapi.com`, `data.traffic.hereapi.com`, `router.hereapi.com` | `HERE_KEY` | "© <year> HERE" (map credits and About, only while it's on) | Free per month: 30K Traffic Vector Tile, 5K Traffic (v7 incidents), 30K Routing car ([HERE plans](https://developers.here.com/plans)) | Low-medium: 5K incident calls/month is small; browser key is public (limit it with Trusted Domains) | **Key-based, wired, off.** The provider for Israel |
| Measured road speeds and official incidents, Hong Kong (new, off) | Atlas (our own service) `atlas-traffic-command.nadav747710.chatgpt.site` | `ATLAS_URL`, `ATLAS_KEY` | Atlas's `attribution` string from `/api/status` (map credits while drawn) and the DATA.GOV.HK terms link | Publishable key: 600 req/min per key, 120/min per IP ([OpenAPI](https://atlas-traffic-command.nadav747710.chatgpt.site/openapi.json)) | Medium: refreshes when read, so a first read after a quiet spell may be stale (see below); Hong Kong only | **Wired, off until `VITE_ATLAS_KEY` is set.** See [Atlas](#atlas-our-own-traffic-service) |
| Find my flight; live flights map close up (new) | adsb.lol `api.adsb.lol` (`/v2/callsign/{cs}`, `/v2/point/{lat}/{lon}/{nm}`, readsb JSON; airplanes.live speaks the same paths) | `FLIGHTS_URL` | Data ODbL, credited on the flights screens | No key today; rate limits "dynamic based on the environment load", a feeder key "will be required in the future" ([adsblol/api](https://github.com/adsblol/api)). The live map asks for at most 4 circles of up to 250 NM every 8 s while the screen is open and visible | Medium: no SLA, terms may tighten; no CORS headers, so the site goes through our relay (`FLIGHTS_RELAY_URL`, Supabase Edge Function `flights`, project `nadav-maps`; it caches each answer 4 s so viewers share calls) | **Keep**; if a key becomes mandatory, run a feeder or switch `FLIGHTS_URL` |
| Flight routes on the aircraft card (new) | adsb.im `POST /api/0/routeset` (the route database behind adsb.lol's map) | `ROUTES_URL` | adsb.im / adsb.lol | No key; callsign and position only; no CORS, so through the relay | Low | **Keep** |
| Flown track on the aircraft card (new) | adsb.lol readsb trace files `GET /data/traces/<xx>/trace_full_<hex>.json` + `trace_recent_` (what globe.adsb.lol draws its trails from) | `TRACES_URL` | adsb.lol (ODbL) | No key; ICAO hex only; no CORS, so through the relay (route `https://adsb.lol/data/traces/`, not cached: a long-haul day is a few MB). adsb.fi and airplanes.live serve the same files behind a Cloudflare challenge, so not used | Low | **Keep** |
| Live flights map zoomed out, up to the whole world (new) | OpenSky Network `opensky-network.org/api/states/all` (anonymous) | `OPENSKY_URL` | OpenSky Network, credited on the flights screen | Anonymous: 400 credits a day per IP, 1-4 credits a call by box area (4 for the whole world), 10 s resolution ([REST docs](https://openskynetwork.github.io/opensky-api/rest.html)); non-commercial research and personal use. We refresh about once a minute and only when the view leaves the box already loaded; on 429 the map falls back to adsb.lol around the middle of the view and says so | Medium: ~100 world-wide refreshes a day per user, then the fallback; no CORS headers, and it doesn't answer our relay's cloud IPs, so the deployed site turns it off (`VITE_OPENSKY_URL=''`) and uses the world cells below | **Keep for apps/server and builds without the relay**; a free OpenSky account (OAuth client, so through our own server) gives 4,000 credits |
| Live flights map zoomed out, up to the whole world, on the site (new) | Our relay's **world cells** (`packages/tools/src/world-cells.ts`): the world cut into ~1,300 cells of one 250 NM circle each, read from adsb.fi `opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/250` (airplanes.live answers 403 to Supabase's servers: they ask projects to email them first), cached in Postgres (`flight_cells`, migrations in `supabase/migrations/`) and shared by every viewer. A pg_cron job (`flights-sweep`, migration `*_flights_sweep.sql`) calls the relay with `{sweep: true}` once a minute, so every cell stays fresh even when no one is watching | `FLIGHTS_RELAY_URL` (`POST {world: [w,s,e,n]}`) | adsb.fi (personal, non-commercial; must cite and link adsb.fi), credited with a link on the flights screen | adsb.fi allows 1 request a second per IP, so at most 9 cells are refreshed per 10 s across the sweep and all viewers, with a 1.1 s gap (~54 cells a minute: the first fill of the world takes ~25 min, then busy cells refresh every few minutes); cells with aircraft are due after 30 s, empty ones (oceans) after an hour, never-seen ones first, then the most overdue. adsb.lol is not used here: without a key it allows 500 requests a day per IP (our adhoc key: 1,000 a day, kept for close-up maps and tracks). Answers come from the cache at once and are gzipped; only positions from the last 15 minutes are returned | Medium: zoomed out, busy areas are a few minutes old (planes glide on between updates); close up stays live from adsb.lol. The sweep is ~54 adsb.fi calls a minute around the clock. Supabase free tier: 5 GB egress a month, a world answer is ~100-300 KB gzipped | **Keep**; a feeder (adsb.lol re-api) or a paid feed (e.g. ADS-B Exchange) would give one world snapshot per call |
| Aircraft photos on the plane card (new) | Planespotters.net `api.planespotters.net/pub/photos/hex/{hex}` | `PLANE_PHOTOS_URL` | Photographer's name and a link to the photo page, next to the photo, as their terms ask | No key; the browser calls it directly (CORS); their terms forbid proxying, re-hosting or re-serving it (so it is not a tool or MCP data), and paywalling it | Low | **Keep** |
| Live ships worldwide (new) | aisstream.io WebSocket `wss://stream.aisstream.io/v0/stream`, through our Edge Function `ships` (`packages/tools/src/ships-relay.ts`): one shared stream for every viewer, positions cached in Postgres (`ships`, `ship_track`, migration in `supabase/migrations/`) | `SHIPS_URL` (`POST {box}` / `{track: mmsi}`); secret `AISSTREAM_API_KEY` in the Edge Function | aisstream.io credited on the ships screens; no written licence found **(unverified)** | Free with a key (GitHub sign-in); "Direct browser connections are not permitted"; 3 connections per account; uncompressed connections get per-user bandwidth limits from September 2026 ([docs](https://aisstream.io/documentation)). We stream the 8 most recently wanted 10° tiles for 30 s at a time (max 7,000 messages, the free Edge runtime's CPU budget) | Medium-high: no SLA, coastal receivers only (thin at mid-ocean), no written terms. Without the key the relay serves only its cache | **Keep for a non-commercial site**; ask aisstream before any monetisation. Plan B: our own AIS receiver (~₪300 + Raspberry Pi) feeding the same table |
| Live ships in the Baltic (new) | Fintraffic Digitraffic `meri.digitraffic.fi/api/ais/v1/locations` + `/vessels` | `DIGITRAFFIC_URL` | CC BY 4.0: "Source: Fintraffic / digitraffic.fi, license CC 4.0 BY" on the ships screen ([terms](https://www.digitraffic.fi/en/terms-of-service)) | No key; 60 requests/min per IP without a `Digitraffic-User` header (we don't send it from the browser, to avoid a CORS preflight); CORS open (`Access-Control-Allow-Origin: *`, verified 2026-11-14). We load the whole Baltic once, then only changes, at most every 10 s, and only while the map overlaps the Baltic | Low | **Keep** |
| Ship facts by IMO: year built, builder, tonnage, owner, photo (new) | Wikidata SPARQL `query.wikidata.org` (IMO = P458) + Commons (`Category:IMO <n>`) | (fixed), `PHOTOS_URL` | CC0 (Wikidata); each photo's own licence shown | One query per opened ship with an IMO | Low; only well-known ships have entries | **Keep** |
Things that are already done right: provider URLs are all env driven, `''` switches a source off, the
User-Agent identifies us, our own server logs never carry coordinates or search text, and error
reports strip the URL query and hash. Note that every third-party provider above (and TomTom when on)
does receive the coordinates or search text it needs to answer; that is unavoidable without self-hosting.

## Our own geodata (self-hosted, Israel)

Search, addresses, reverse geocoding, place details and "which OSM object is this label" for Israel
no longer need a public server. They are answered from static JSON files we build ourselves from raw
OpenStreetMap and publish with the site on GitHub Pages.

- **Pipeline** (`scripts/geodata/`, run by `.github/workflows/deploy.yml`): `build-all.sh` downloads the
  extract named in `packages/core/src/region.ts` (`geodata.extract`, today Geofabrik's
  `israel-and-palestine-latest.osm.pbf`, © OpenStreetMap contributors, ODbL), keeps named objects,
  addresses, places and municipal boundaries (`osmium tags-filter`), exports them as GeoJSONSeq with each
  object's OSM type and id (`osmium export -a type,id`), and streams that through `build.ts`.
  The output is copied to `apps/web/dist/data/<region>/` before the Pages upload.
- **Refresh**: weekly. The output is cached with `actions/cache`, keyed by ISO week and a hash of the
  builder, so normal deploys reuse it; a Monday 03:17 UTC `schedule` run rebuilds it. If the download or
  the build fails, the deploy continues with the newest older cache (restore-keys), and with none at all
  the app simply uses Photon/Overpass.
- **Formats** (`packages/core/src/geoindex.ts`, version 1): `manifest.json`; `names.json` (unique names
  with kind, weight and city, top 150,000 by weight, for spell correction); `places.json` (settlements and
  neighbourhoods); search shards `s/<prefix>.json` (each record is stored under the first 2 letters of
  every word of every name, prefixes that get too big are split to 3+ letters, so a query reads 1–2 files
  of at most ~300 KB); `a/<n>.json` housenumbers per street (by hash); `d/<n>.json` OSM tags per object
  (by hash of the id); `r/<x>_<y>.json` a 0.02° reverse-geocoding grid with addresses, simplified street
  lines and POIs. Keys go through `searchKey()` (our Hebrew normalisation plus final letters).
- **Expected size for Israel** (estimated from a synthetic Israel-sized input: 1,200 settlements, 114K
  named street ways, 555K addresses, 118K named POIs, 208 MB of GeoJSONSeq): ~120 MB on disk in ~4,600
  files, ~30 MB gzipped (Pages serves JSON gzipped); `names.json` 8.5 MB raw / 1.5 MB gzipped; the
  largest single file ~300 KB. Build time ~1 minute plus download and osmium; peak memory ~0.6 GB (the
  workflow allows 6 GB). The real extract has more streets and tags, so expect up to ~2x. The build fails
  (and the old data stays) if any file would exceed 20 MB.
- **How the app uses it** (`packages/tools/src/providers/localgeo.ts`): `search_places` asks our data
  first when the map centre (or the default region) has `geodata`; a Hebrew/Arabic query with a complete
  match, or a resolved "street number" address, is answered without Photon. Latin-script queries (often
  foreign places) and misses also ask Photon, with our settlements and exact matches kept on top.
  `reverse_geocode` (address within 35 m, POI within 20 m, street within 70 m, else the settlement),
  `place_details` and `identify_place` read our files first and fall back to Photon/Overpass on a miss or
  an error. The same provider works in the REST/MCP server with `GEODATA_URL=https://nadav-beno.github.io/nadav-maps/data/`.
- **Limits**: data is up to a week old; other countries still use Photon (add a `geodata` entry in
  `region.ts` with a Geofabrik extract to cover one); ranking is simpler than Photon's (word/prefix
  matches, kind and population weight, distance to the map centre); "nearby by category" still uses
  Overpass. **Routing stays on public Valhalla**: a route is a graph search over the whole road network
  that depends on both end points, so it cannot be precomputed into static files; it needs a running
  router (Valhalla, OSRM or GraphHopper) on a server of our own (~$20–40/month for Israel).
- **Privacy**: shard and grid file names reveal the first letters of a query and a ~2 km cell to the
  static host (GitHub Pages), never the full text or the exact point, and we keep no logs of our own;
  this is less than Photon receives.
- **Geofabrik**: free downloads of OSM extracts, updated daily; please don't hammer the server (our use
  is one file a week). Their exact fair-use wording was not re-checked here **(unverified)**.

## Our own places tiles (Israel)

Restaurants, cafés, shops, attractions and services for regions with `geodata` (Israel) come from a
PMTiles file we build ourselves, not from Overture's unsupported tiles.

- **Source**: Overture Maps places GeoParquet, `s3://overturemaps-us-west-2/release/<release>/theme=places/type=place/`
  (anonymous, monthly releases; the newest is `latest` in `https://stac.overturemaps.org/catalog.json`,
  [cloud sources](https://docs.overturemaps.org/getting-data/cloud-sources/)). Since the 2025-09 release it
  merges Meta, Microsoft and ~6 million Foursquare Open Source Places. Licences: CDLA-Permissive-2.0; rows whose
  source is Foursquare are Apache-2.0 (attribution kept in the map credits:
  [release notes](https://docs.overturemaps.org/blog/2025/09/24/release-notes/)). Foursquare's own full dataset
  now needs a Places Portal account and token ([access](https://docs.foursquare.com/data-products/docs/access-fsq-os-places)),
  so we use the part Overture already carries.
- **Pipeline** (`scripts/places/`, run by `.github/workflows/deploy.yml`, proven on PRs by `places-check.yml`):
  `build.py` (DuckDB) reads the region's bbox, keeps places with a name, `confidence >= 0.4` and not
  `permanently_closed`, writes the same properties as Overture's tiles (`id`, `@name`, `basic_category`,
  `confidence`, phones, websites, socials, emails, brand, first address) with `@name` in Hebrew when Overture
  has one (`name` keeps the original), and `mz`, the first zoom a place is tiled at (well-known kinds sure to exist at z13, the
  other well-known kinds at z14, offices and services at z15; a `-j` zoom filter, because tippecanoe's own
  per-feature minzoom kept one place per tile). `tippecanoe` (Ubuntu package) builds
  `places.pmtiles` (z13–z15; the map stretches z15 tiles above that). Cached by Overture release + builder
  hash, so it rebuilds once a month; on failure the newest older build is deployed.
- **On the map** (`apps/web/src/shell/map.ts`, `basemap/style.ts`): the app checks that
  `<GEODATA_URL><region>/places.pmtiles` answers (remembered on the device), adds it as source
  `places-<region>`, and draws Overture's tiles only outside that region's bbox. Taps, search, "similar places"
  and the timeline read every places source through `queryPlaceFeatures()`; ids stay `ovt:<uuid>`, so shared
  links work with both.
- **Limits**: Overture's data is as fresh as its monthly release; it has no reviews, photos or opening hours.
  The file must stay under GitHub Pages' 100 MB per file (the deploy skips a file over 95 MB and keeps
  Overture's tiles). Opening hours and more attractions still come from OpenStreetMap (the base map and our geodata).

## TomTom: what we verified

- **Coverage. Israel has no TomTom live traffic.** The Traffic API market coverage lists ~73 markets and
  says "If a market is missing in the following tables, it is not currently supported"; Israel is not
  listed, while the US, UK, most of Europe, Egypt, Türkiye and the Gulf states are
  ([Orbis traffic coverage](https://docs.tomtom.com/traffic-api/documentation/tomtom-orbis-maps/product-information/market-coverage),
  [v1 traffic coverage](https://docs.tomtom.com/traffic-api/documentation/tomtom-maps/v1/product-information/market-coverage)).
  The Routing API lists Israel for Calculate Route but **without** "Real-time Traffic"
  ([routing coverage](https://docs.tomtom.com/routing-api/documentation/tomtom-maps/product-information/market-coverage)).
  The app copes: the region entry for Israel lists only HERE under `coverage.traffic`, so
  `trafficProvider()` picks HERE there when its key exists. With only a TomTom key, the layers screen
  says TomTom has no live data in Israel and the directions screen shows "עם תנועה" there only if
  TomTom reports a real delay (≥ 1 minute).
- **Endpoints we use** (v4 "Genesis", GA; TomTom recommends Orbis for new work, and the Orbis raster
  flow tiles currently document only `light`/`dark` styles): vector flow tiles
  ([doc](https://docs.tomtom.com/traffic-api/documentation/traffic-flow/vector-flow-tiles)), vector
  incident tiles with descriptions in `he-IL` ([doc](https://docs.tomtom.com/traffic-api/documentation/traffic-incidents/vector-incident-tiles)),
  Incident Details v5 (bbox ≤ 10,000 km², `he-IL` supported, [doc](https://docs.tomtom.com/traffic-api/documentation/traffic-incidents/incident-details)),
  Calculate Route with `traffic=true` and `supportingPoints` so TomTom times **our** Valhalla line
  ([doc](https://docs.tomtom.com/routing-api/documentation/tomtom-maps/calculate-route)).
- **Free tier vs our usage** ([pricing](https://docs.tomtom.com/pricing)): 200K traffic vector tile
  requests/month (we request flow + incidents tiles only while the layer is on, zoom ≥ 6, overzoomed
  after z18); 2.5K Incident Details/month (we call it only when someone taps an incident, or via the
  `traffic_incidents` tool); 20K Routing/month (one call per car route the user looks at). A few hundred
  daily users would exceed the tile allowance; pay-as-you-go prices are not on the pricing page
  **(unverified)**.
- **Key protection**: TomTom keys can be limited to a list of domains (wildcards allowed) and to chosen
  products, and have a default rate limit ([key management](https://docs.tomtom.com/platform/documentation/api-best-practices/api-key-management-best-practices)).
- **Showing TomTom traffic on a non-TomTom base map, and caching**: the developer Terms and Conditions
  page ([docs.tomtom.com/legal/terms-and-conditions](https://docs.tomtom.com/legal/terms-and-conditions/))
  renders only with JavaScript and could not be read here, so **both points are unverified**. TomTom's
  own docs show the traffic tiles as overlays and the FAQ allows commercial apps on the free tier, but
  before launch read the T&C sections on "Content", storage/caching and attribution. Until then we do
  not cache TomTom responses beyond the browser's normal HTTP cache and the tool client's 5-minute
  in-memory cache, and we show "© TomTom" whenever the layer is on.

## HERE: what we verified

- **Coverage.** Israel is listed with Flow ✅ and Incidents ✅ (code E0435); the UK and every US row too
  ([HERE Traffic API v7 coverage](https://docs.here.com/traffic-api/docs/traffic-here-traffic-api-v7-coverage-information)).
- **Which provider where** (`trafficProvider(region, keys)` in `packages/core/src/region.ts`, unit tested):
  each region lists the providers with live traffic, best first (Israel `['here']`, US/UK
  `['tomtom', 'here']`). The first listed one with a key wins; else any configured key (TomTom first),
  marked not live. The map layer follows the region on screen; the tools pick by the box centre / route start.
- **Endpoints we use** (all with `apiKey=`):
  - Flow + incidents on the map: Traffic Vector Tile API v2,
    `https://traffic.vector.hereapi.com/v2/traffictiles/traffic/mc/{z}/{x}/{y}/omv`, zoom 0 to 17, layers
    `traffic_flow` (`kind` free/minor/slow/queuing/stationary, `drives_on_left`), `traffic_incidents`
    (`road_closed`), `incident_icons` (`kind`, `warning_level`, `is_primary`)
    ([get started](https://docs.here.com/traffic-api/docs/get-started-with-traffic-vector-tile),
    [layers](https://docs.here.com/traffic-api/docs/traffic-vector-tile-layers)). We draw it ourselves in the
    same Google-like colours as TomTom, under our labels and route lines, re-added after every style swap,
    slightly translucent in dark mode. The raster alternative, Traffic Raster Tile API v3
    `https://traffic.maps.hereapi.com/v3/flow/mc/{z}/{x}/{y}/png?style=explore.day` (HERE's own colours,
    [reference](https://docs.here.com/traffic-api/reference/here-traffic-raster-tile-api-v3-gettile)), is not used.
  - Incident details: Traffic API v7 `https://data.traffic.hereapi.com/v7/incidents?in=bbox:w,s,e,n&locationReferencing=shape&lang=he-IL`;
    the box may be at most 1° wide and 1° tall ([geospatial filters](https://docs.here.com/traffic-api/docs/geospatial-filters-here-traffic-api-v7-concepts),
    [reference](https://docs.here.com/traffic-api/reference/traffic-api-v7-getincidents)). v7 has no delay
    in seconds, so HERE incidents show severity (criticality) instead.
  - Traffic-aware car time: Routing v8 `https://router.hereapi.com/v8/routes?transportMode=car&origin=…&destination=…&via=lat,lng!passThrough=true…&departureTime=<now>&return=summary,typicalDuration`
    ([reference](https://docs.here.com/routing/reference/routing-api-v8-calculateroutes)). Up to 30
    pass-through points from our Valhalla line (plus each stop) make HERE time *our* route; we read
    `duration` and `baseDuration` (free flow).
- **Free tier vs our usage** ([HERE Base plan](https://developers.here.com/plans)): Traffic Vector Tile
  30K/month then $0.113 per 1,000; Traffic (v7 incidents) 5K/month then $2.75 per 1,000 (called only when
  someone taps an incident or uses `traffic_incidents`); Routing car 30K/month then $0.83 per 1,000 (one
  call per car route looked at). Whether a `departureTime` route counts as plain "Car" or as the pricier
  "Time Aware" routing line on that page is **(unverified)**. The page does not say a card is needed for
  the Base plan **(unverified)**; without payment details the Limited plan's requests-per-second caps apply.
- **Key protection**: Trusted Domains on the app's credentials (up to 20 in the web UI); requests from other
  sites "may be rejected" ([HERE KB](https://docs.here.com/here-kb/docs/trusted-domains-for-api-keys-allow-only-approved-websites-to-use-your-credentials)).
  How server calls without a Referer are treated is **(unverified)**, so give the REST/MCP server its own
  key without domain limits.
- **HERE data on a non-HERE base map, and caching**: not checked against HERE's service terms
  **(unverified)**; until then no caching beyond the browser's HTTP cache and the tool client's 5-minute
  in-memory cache, and "© HERE" whenever the layer is on.

## Atlas: our own traffic service

Atlas is the traffic service Nadav built separately (contract: `<ATLAS_URL>/openapi.json`, API v4.0.0).
What it really offers today, and how the app uses it (`packages/core/src/atlas.ts`, `packages/features/layers/src/atlas.tsx`):

- **Data:** Hong Kong Transport Department average speeds per road segment, joined exactly
  (segment_id = ROUTE_ID) to the official CSDI CENTERLINE geometry, plus the Transport Department's
  official special traffic news. Measured km/h only: no baseline speed yet (`typical_kph` and `ratio`
  appear once Atlas has 21 nights of history), no ETA, nothing in Israel. Atlas is global by design;
  we show only the coverage its status reports.
- **Tiles:** `GET /api/v1/tiles/flow/{z}/{x}/{y}.pbf?key=&v=<tiles_version>`, zoom 8 to 17, layer
  `traffic_flow`, immutable per version. We colour by absolute speed (a sequential palette, legend
  "מהירות נמדדת בקמ״ש"), never as congestion. The tile's `stale` field is frozen `false` since v4; we
  still filter `stale=true` for tiles a browser cached from before.
- **Status and freshness:** `GET /api/status` (public, no key) about once a minute while the traffic
  layer is on and the page visible. Atlas is drawn only when `stale` is false, `source_status` is `ok`
  and a `tiles_version` and coverage exist; a new version swaps the tile template with `setTiles`.
  The layer hides itself at `stale_after`, converted to the device clock with `server_time` (midpoint
  of the request), even if later reads fail. Otherwise the layers screen says it is stale,
  unavailable (also `source_status: unavailable`, which comes with `stale: true` but has no data at
  all) or refused (401/403, no retries).
- **Refresh on read:** Atlas fetches new data when it is read (no cron, no secret on our side), so the
  first read after a quiet spell can be stale. After a stale answer we read again after 15 seconds,
  up to three times, then every minute.
- **Incidents:** `GET /api/v1/incidents?key=&bbox=` for Atlas's coverage box, every 5 minutes while
  Atlas is drawn (the key's JSON quota is shared by all users). Located announcements that are not
  `closed` become tappable icons; the details screen shows the source's own English text and the
  announcement time (`announced_at`, epoch seconds). An answer with `stale: true` or a `source_status`
  other than `ok` shows no icons (the layers screen says so) and is read again after a minute.
  The source has no start, end or severity, so we show none. Announcements without coordinates are
  only counted in the layers screen; we do not geocode their road names.
- **Direction:** v4 adds `direction`, `one_way` and `driving_side`. We do not offset lines by them:
  one-way segments in CENTERLINE are already drawn per carriageway, and Atlas has no flag telling
  separated carriageways apart, so an offset would shift them off the road.
- **Where:** only where its coverage box is on screen; there it replaces HERE/TomTom flow (our data
  first). Elsewhere the layers screen says "אין כיסוי של Atlas באזור הזה".
- **Keys:** publishable read keys that Atlas binds to an origin. The production key (for
  `https://nadav-beno.github.io`) goes in the repository variable `VITE_ATLAS_KEY`, like the HERE and
  TomTom keys; empty = Atlas off. A separate development key works from any port on `localhost` or
  `127.0.0.1`, via `?atlas=<key>`. Keys are not kept in the repository.
- **Known limit:** Atlas's host blocks some non-browser clients at the edge (HTTP 403, error 1010),
  so a server-side (REST/MCP) Atlas tool would need that fixed first; the web app is not affected.
- **Terms:** DATA.GOV.HK and CSDI terms permit redistribution with acknowledgement of the source and
  government ownership, as is, without endorsement; we show Atlas's attribution string and link the terms.
- **Tests:** `e2e/atlas.spec.ts` answers Atlas offline from `e2e/atlas/`. `e2e/atlas/v4/` is Atlas's
  own v4 fixture pack, unchanged (statuses ok/stale/error/unavailable, tile 14/13389/7148 fresh, stale
  and empty); a unit test checks it against its `manifest.json` hashes. `flow-real.json` is the same
  real observation as GeoJSON for other zooms, and `incidents.json` is an incidents answer we wrote in
  the OpenAPI shape (not a real announcement). `key=test` does not exist on the real service.

## Gaps vs Google Maps, and what would close them

| Gap | Best source | Terms / cost (verified where linked) | Notes |
|---|---|---|---|
| Live traffic and incidents, **Israel** | HERE Traffic API / Traffic Vector Tiles | Israel listed with flow and incidents ([HERE coverage](https://docs.here.com/traffic-api/docs/here-traffic-api-v7-coverage-information)); free 30K traffic tiles/month then $0.113 per 1,000, Traffic API 5K free then $2.75 per 1,000 ([HERE plans](https://developers.here.com/plans)) | **Wired** (`HERE_KEY`, off until set), see above. HERE terms on non-HERE base maps **(unverified)** |
| Live traffic and incidents, rest of world | TomTom (wired) | See above | Covers US, UK, EU, Gulf |
| Traffic-aware ETAs | TomTom Routing (wired, 20K/month free), HERE Routing (30K/month free) | [TomTom pricing](https://docs.tomtom.com/pricing), [HERE plans](https://developers.here.com/plans) | Valhalla stays the route source; the provider only times it |
| Business hours, photos, reviews | OSM + Overture (no reviews), **Foursquare OS Places** (open, Apache 2.0, also a PMTiles file; [access](https://docs.foursquare.com/data-products/docs/access-fsq-os-places)); TomTom Places (Details 5K/month free, [pricing](https://docs.tomtom.com/pricing)) | | Reviews and user photos are the one thing no open dataset has; they need our own accounts + moderation, or a paid provider |
| Street-level imagery | Mapillary | Client token from the developer dashboard; tiles 50,000/day per app ([API docs](https://www.mapillary.com/developer/api-documentation)); imagery licence CC BY-SA **(unverified on that page)** | Coverage tiles + a viewer in the place card |
| Google's rating, reviews, photos and hours on place cards | Google Maps Platform **Places UI Kit** (`<gmp-place-details>`), Google's place id found with Text Search asking only for `id` | Browser key `VITE_GOOGLE_KEY` on a Cloud project with billing; billed per element that loads, with a monthly free allowance ([overview](https://developers.google.com/maps/documentation/javascript/places-ui-kit/overview)). Google allows this component "on a non-Google map" ([GA post](https://mapsplatform.google.com/resources/blog/places-ui-kit-is-now-generally-available-bring-googles-rich-places-content-to-any-map/)); keep its attribution, keep it visually separate, don't store its content (place ids may be stored) ([policies](https://developers.google.com/maps/documentation/places/web-service/policies)). The plain Places API may not be shown on a non-Google map | Loaded only when the section scrolls into view on a business; set a daily cap in the Cloud console |
| Our own ratings and reviews | Supabase `place_reviews` (`supabase/migrations/20261202000000_place_reviews.sql`) | Same project and anonymous sign-in as "אנשים" | Includes reviews people import from their own Google Takeout (their own content). Tripadvisor was ruled out: its terms forbid mixing its ratings with others and collecting our own reviews |
| Speed cameras, road alerts (Israel) | OSM `highway=speed_camera` and `enforcement` relations via our own Overpass / extract | ODbL | Tag docs page did not load **(unverified)**; legality of showing cameras differs by country (allowed in Israel **(unverified)**) |
| Weather | Open-Meteo | Free API only for non-commercial use, < 10,000 calls/day, 5,000/hour, 600/minute, data CC BY 4.0 ([terms](https://open-meteo.com/en/terms)) | Commercial use needs a paid plan |
| Air quality | Open-Meteo Air Quality API (same terms); Israel's Ministry of Environmental Protection monitoring network **(no public API found)** | | |
| Transit real time (Israel) | MoT SIRI web service | Documented in Hebrew on gov.il ([open-bus wiki](https://github.com/hasadna/open-bus/wiki/Bus-Real-Time-(SIRI)-Data-Documentation)); registration and a whitelisted static IP are required **(unverified)** | Live positions now come free from the Open Bus Stride API (see the table above), a few minutes behind. Our own SIRI client would cut the lag and add live arrival predictions at stops; it needs our own server, then publish as GTFS-RT into our own MOTIS. Transitous's Israel config (2026-11-11) has GTFS-RT only for one Tel Aviv feed (`busofash`), so live stop times in Israel are mostly timetable |

## Switching TomTom on

1. Create an account at [developer.tomtom.com](https://developer.tomtom.com/) and create an API key
   (the free tier needs no card **(unverified)**).
2. In the key's settings, enable only the products we use: **Traffic API** (flow, incidents) and
   **Routing API**. Add the domain whitelist: `nadav-beno.github.io` (and `localhost` if you want to try it locally).
3. In GitHub: repository **Settings > Secrets and variables > Actions > Variables > New repository
   variable**, name `VITE_TOMTOM_KEY`, value = the key. (A variable is fine: the key ends up in the
   public JavaScript anyway, which is why step 2 matters.) For the REST/MCP server set `TOMTOM_KEY`
   in its environment.
4. Re-run the "Deploy to GitHub Pages" workflow (or push to main). The "תנועה" button appears under
   שכבות; nothing changes for anyone while the variable is empty.
5. Watch usage in the TomTom dashboard for the first weeks; remember Israel shows no live flow (see above).

To try a key locally without a build: `pnpm dev` and open `http://localhost:5173/?tomtom=<key>`
(the `?tomtom=` override is ignored on any host except localhost).

## Switching HERE on

1. Create an account at [platform.here.com](https://platform.here.com/) (Base plan). Under
   **Access Manager > Apps**, register an app and create an **API key** for it.
2. On the same app, open **Trusted Domains** and add `nadav-beno.github.io` (and `localhost` to try it
   locally). The key ends up in the public JavaScript, so this is what stops others from using it.
3. In GitHub: repository **Settings > Secrets and variables > Actions > Variables > New repository
   variable**, name `VITE_HERE_KEY`, value = the key. For the REST/MCP server set `HERE_KEY` in its
   environment (use a second key without Trusted Domains there).
4. Re-run the "Deploy to GitHub Pages" workflow (or push to main). The "תנועה" button appears under
   שכבות; in Israel it shows HERE traffic, and car routes there show "עם תנועה".
5. Watch usage in the HERE platform for the first weeks, mainly the 5K/month Traffic (incidents) line.

To try a key locally without a build: `pnpm dev` and open `http://localhost:5173/?here=<key>`
(ignored on any host except localhost).

## People ("אנשים"): our own location sharing

Not a third-party source: our Supabase project (`nadav-maps`) holds it, under our own rules.

- **Sign-in:** Supabase anonymous users (Authentication > Sign In / Providers > "Allow anonymous sign-ins" must be on). No phone, email or password. Clearing the browser's storage loses the account; linking an email or Apple/Google sign-in is a later step.
- **What is stored:** a display name, an emoji and a colour; who shares with whom and until when; pending requests and invite links (7 days); arrive/leave alerts; and each person's **last** position only, kept only while they share with someone (stopping, hiding or deleting the account removes it). No history.
- **Who can read it:** clients have no table rights at all (RLS on, no policies, `revoke all`). Every call is a `security definer` function in `supabase/migrations/20261116000000_people.sql` that acts as `auth.uid()` and returns a position only to a viewer with an active share.
- **Limits:** the free Supabase tier (500 MB database, 50,000 monthly active users for Auth). Each open app calls `people_snapshot` every 10 s (30 s in the background, 60 s hidden) and `people_publish` at most every 8 s, usually once a minute.
- **iPhone:** a web app can't read the location in the background, so friends see "updated X ago" while the app is closed. Background sharing needs a native app (Capacitor + an Apple Developer account).

## Road alerts: cameras, police, hazards ahead (navigation)

What a driver is warned about on the route ahead, Waze style (`road_alerts` tool, UI in `packages/features/navigation/src/alerts.tsx`). Three sources, all free:

- **Enforcement cameras from OpenStreetMap** (ODbL): `highway=speed_camera` nodes and `type=enforcement` relations (`maxspeed`, `traffic_signals`, `average_speed` with `from`/`to`), built weekly into `data/<region>/cameras.json` by `scripts/geodata/cameras.ts` (step in `build-all.sh`). Only as complete as OSM is; drivers can report a missing fixed camera, which stays a year. There is no current official open list of camera locations in Israel (the Standards Institute published 64 in 2013).
- **Drivers' reports, our own** (`supabase/migrations/20261130000000_road_reports.sql`): police, mobile cameras, accidents, hazards, stopped vehicles, closures, speed cameras. Reading is open with the publishable key (`road_reports_in`, boxes up to 3°); reporting and "still there?" votes need the anonymous sign-in (its own account, `roads:session`), 20 reports an hour per driver. A report lasts 1 h (police, cameras, stopped vehicles) to 12 h (closures); a "yes" renews it, two more "no" than "yes" hides it. We keep only the reported point and the reporter's anonymous id (for the rate limit), and delete rows a day after they expire. Same free tier as People; the app reads once per route and every 2 minutes while driving.
- **Official incidents** from HERE (Israel) or TomTom, through the existing `traffic_incidents` code, only when a key is set: accidents, closures, road works, broken-down vehicles, dangerous conditions. No police.

**What we don't use and why:** Waze has no public API for its alerts; Waze for Cities shares data only with government partners; reading the Waze live map is against Waze's terms. Google exposes none of this. So live police reports come only from our own drivers.

**Law:** we found no Israeli ban on apps warning about cameras or police (Waze does it in Israel). Some countries ban it (Switzerland; Germany forbids drivers to use it; France allows only a vague "danger zone"). The app does not switch it off by country: it is the owner's personal app, his choice (2026-11-30). Revisit before any public launch abroad.
