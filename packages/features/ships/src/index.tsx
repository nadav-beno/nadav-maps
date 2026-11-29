import { currentView, defineFeature } from '@nm/core/app';
import { isShipsOn, LiveShipsView, openFromUrl, openShips, setupShips, SHIP_VIEW, ShipsButton, SHIPS_VIEW, ShipView } from './live.tsx';

export default defineFeature({
  id: 'ships',
  title: 'ספינות',
  description: 'ספינות בזמן אמת בכל העולם (AIS): סוג, יעד, זמן הגעה, מהירות ומסלול',
  enabledByDefault: true,
  setup(ctx) {
    ctx.registerView(SHIPS_VIEW, LiveShipsView, { hideTop: true });
    ctx.registerView(SHIP_VIEW, ShipView, { hideTop: true });
    ctx.registerMenuItem({ id: 'live-ships', label: 'ספינות בזמן אמת', icon: 'directions_boat', order: 33, group: 'extras', run: () => openShips(currentView.peek().kind === 'menu') });
    // Opened from the menu; on the map only while ships are shown, to hide them again.
    ctx.registerSlot('controls', () => (isShipsOn.value ? <ShipsButton /> : null), 6);
    setupShips(ctx);
    if (ctx.initialUrl.panel === 'ships') openFromUrl(ctx.initialUrl.ship);
  },
});
