import { currentView, defineFeature } from '@nm/core/app';
import { FlightView, setupFlight, startFlight } from './flight.tsx';
import { AIRCRAFT_VIEW, AircraftView, isLiveOn, LIVE_VIEW, LiveFlightsButton, LiveFlightsView, openLiveFlights, setupLive } from './live.tsx';

export default defineFeature({
  id: 'flight',
  title: 'טיסות',
  description: 'טיסות בעולם בזמן אמת, ומצב טיסה: רואים את עצמכם על המפה גם בטיסה, בלי אינטרנט',
  enabledByDefault: true,
  setup(ctx) {
    ctx.registerView('flight', FlightView, { hideTop: true });
    ctx.registerView(LIVE_VIEW, LiveFlightsView, { hideTop: true });
    ctx.registerView(AIRCRAFT_VIEW, AircraftView, { hideTop: true });
    // From the menu, the new screen takes the menu's place.
    ctx.registerMenuItem({ id: 'live-flights', label: 'טיסות בזמן אמת', icon: 'travel_explore', order: 31, group: 'extras', run: () => openLiveFlights(currentView.peek().kind === 'menu') });
    ctx.registerMenuItem({ id: 'flight', label: 'מצב טיסה', icon: 'flight', order: 32, group: 'extras', run: () => startFlight(currentView.peek().kind === 'menu') });
    // The map is for getting around: flights open from the menu, and their button shows on the
    // map only while they are on, to hide them again.
    ctx.registerSlot('controls', () => (isLiveOn.value ? <LiveFlightsButton /> : null), 5);
    setupFlight(ctx);
    setupLive(ctx);
    if (ctx.initialUrl.panel === 'flight') startFlight();
    if (ctx.initialUrl.panel === 'flights') openLiveFlights();
  },
});
