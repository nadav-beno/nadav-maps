/**
 * The tools the public API (the Cloudflare Worker) offers. Which of them each plan may call is
 * decided in the database (public.api_plans.tools); this list only keeps out tools that would
 * lean on servers we may not load with other people's traffic:
 *   - routing (get_directions, route_guidance, search_along_route): the public FOSSGIS Valhalla
 *     allows 1 request a second and "no heavy usage"; offer them once we run our own Valhalla.
 *   - weather_grid, transit_vehicles: heavy map-layer calls, made for the app's own screens.
 *   - traffic_*: need a HERE/TomTom key whose terms don't allow reselling.
 * Licences per source: docs/data-sources.md. Paid plans get only tools whose sources allow
 * commercial use (OSM, Overture, Wikimedia, our own reviews and road reports).
 */
export const PUBLIC_TOOLS = [
  'search_places',
  'reverse_geocode',
  'place_details',
  'identify_place',
  'search_nearby',
  'places_inside',
  'place_photos',
  'place_summary',
  'road_alerts',
  // Free (non-commercial) plan only, see api_plans:
  'weather_forecast',
  'air_quality',
  'marine_forecast',
  'transit_directions',
  'transit_departures',
  'transit_trip',
  'flight_position',
  'flight_route',
  'flight_track',
  'live_flights',
  'live_ships',
  'ship_track',
  'vessel_info',
];
