import { back, defineFeature, open, type ViewProps } from '@nm/core/app';

function MainView(_: ViewProps) {
  return (
    <div class="view">
      <header class="view-header">
        <button class="icon-btn" aria-label="חזרה" onClick={back}>→</button>
        <h2>מפות אופליין</h2>
      </header>
      <p class="muted">עוד אין כאן כלום.</p>
    </div>
  );
}

export default defineFeature({
  id: 'offline',
  title: 'מפות אופליין',
  enabledByDefault: false,
  setup(ctx) {
    ctx.registerView('offline', MainView);
    ctx.registerMenuItem({ id: 'offline', label: 'מפות אופליין', icon: '✨', order: 50, run: () => open({ kind: 'offline' }) });
  },
});
