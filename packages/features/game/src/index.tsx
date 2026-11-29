import { defineFeature } from '@nm/core/app';
import { GAME_VIEW, GameOverlay, GameView, openGame, setupGame } from './game.tsx';
import './game.css';

export default defineFeature({
  id: 'game',
  title: 'מצב משחק',
  description: 'שומרי השמיים: משחק יירוט דמיוני מעל הטיסות האמיתיות בישראל',
  enabledByDefault: true,
  setup(ctx) {
    ctx.registerView(GAME_VIEW, GameView, { hideTop: true });
    ctx.registerMenuItem({ id: 'game', label: 'שומרי השמיים (משחק)', icon: 'sports_esports', order: 34, group: 'extras', run: openGame });
    // Only in the menu: the map's front stays for navigation.
    ctx.registerSlot('overlay', GameOverlay);
    setupGame(ctx);
    // No deep link on purpose: entering the app always shows the map (old `?panel=game` links just open the map).
  },
});
