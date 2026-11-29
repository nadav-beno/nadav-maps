import { signal, useSignal, useSignalEffect } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { back, currentView, embedded, home, Icon, immersive, isDark, open, sheet, toastMessage, viewStack, type SheetSize } from '@nm/core/app';
import { fabs, homeSections, menuItems, slots, tabs, views } from './registry.ts';

const wide = signal(typeof matchMedia === 'function' && matchMedia('(min-width: 768px)').matches);
if (typeof matchMedia === 'function') matchMedia('(min-width: 768px)').addEventListener('change', (e) => (wide.value = e.matches));
export const isWide = wide;

function Home() {
  return (
    <div class="home">
      {homeSections.value.map(({ id, Component }) => (
        <Component key={id} />
      ))}
    </div>
  );
}

function Menu() {
  // Live flights, ships and the game: fun, but not navigation, so they wait here, off the map.
  const extras = menuItems.value.filter((m) => m.group === 'extras');
  return (
    <div class="view">
      <header class="view-header">
        <button class="icon-btn" aria-label="חזרה" onClick={back}>
          <Icon name="arrow_back" />
        </button>
        <h2>תפריט</h2>
      </header>
      <div class="account">
        <span class="avatar big" aria-hidden="true">
          <Icon name="person" size={26} />
        </span>
        <div>
          <div style={{ fontWeight: '500' }}>Nadav Maps</div>
          <div class="muted small">בלי חשבון: הכול נשמר במכשיר שלך</div>
        </div>
      </div>
      {extras.length > 0 && (
        <section class="menu-extras" aria-labelledby="menu-extras-h">
          <h3 id="menu-extras-h">עוד במפות נדב</h3>
          <div class="menu-tiles">
            {extras.map((m) => (
              <button key={m.id} class="menu-tile" onClick={m.run}>
                <span class="menu-tile-icon">
                  <Icon name={m.icon} size={26} />
                </span>
                {m.label}
              </button>
            ))}
          </div>
        </section>
      )}
      <ul class="menu-list">
        {menuItems.value.filter((m) => !m.group).map((m) => (
          <li key={m.id}>
            <button class="menu-item" onClick={m.run}>
              <span class="menu-icon">
                <Icon name={m.icon} />
              </span>
              {m.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Which bottom tab is current: home when no screen is open, else the tab whose view is on top. */
const currentTab = () => {
  const v = currentView.value;
  if (v.kind === 'home') return 'home';
  return tabs.value.find((t) => t.view === v.kind && viewStack.value.length === 1)?.id ?? null;
};

/** Google Maps' bottom navigation: Explore, saved places, contribute... */
function Tabs() {
  const cur = currentTab();
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || wide.value) return;
    document.documentElement.style.setProperty('--tabs-h', `${el.offsetHeight}px`);
    return () => document.documentElement.style.setProperty('--tabs-h', '0px');
  });
  const all = [{ id: 'home', label: 'סביבה', icon: 'explore', view: 'home' }, ...tabs.value];
  return (
    <nav ref={ref} class="tabs" aria-label="ניווט ראשי">
      {all.map((t) => (
        <button
          key={t.id}
          class="tab"
          aria-current={cur === t.id ? 'page' : undefined}
          onClick={() => (t.view === 'home' ? home() : open({ kind: t.view }, { reset: true }))}
        >
          <span class="tab-icon">
            <Icon name={cur === t.id ? t.icon : ICON_OUTLINE[t.icon] ?? t.icon} />
          </span>
          {t.label}
        </button>
      ))}
    </nav>
  );
}

/** Unselected tabs use the outlined icon, like Google's navigation bar. */
const ICON_OUTLINE: Record<string, string> = { explore: 'explore_outline', bookmark: 'bookmark_outline', person: 'person_outline', bookmarks: 'bookmarks_outline' };

function PanelContent() {
  const v = currentView.value;
  if (v.kind === 'home') return <Home />;
  if (v.kind === 'menu') return <Menu />;
  const entry = views.get(v.kind);
  if (!entry) {
    return (
      <div class="view empty">
        <p>המסך הזה לא זמין.</p>
        <button class="btn" onClick={home}>
          חזרה למפה
        </button>
      </div>
    );
  }
  const C = entry.Component;
  return <C key={v.kind} view={v} />;
}

const SNAP: SheetSize[] = ['peek', 'half', 'full'];

/** env(safe-area-inset-top) in pixels (CSS custom properties hold it unresolved). */
let safeTopProbe: HTMLElement | null = null;
function safeTop(): number {
  if (!safeTopProbe) {
    safeTopProbe = document.createElement('div');
    safeTopProbe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none';
    safeTopProbe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(safeTopProbe);
  }
  return safeTopProbe.offsetHeight;
}

/** Mobile bottom sheet with three snap points; drag the handle or tap it to cycle. */
function Sheet() {
  const drag = useSignal<number | null>(null);
  const startY = useRef(0);
  const startH = useRef(0);
  const ref = useRef<HTMLElement>(null);

  const heightFor = (s: SheetSize) => {
    const vh = window.innerHeight;
    const tabsH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tabs-h')) || 0;
    // Full height stops below the search bar, which sits under the status bar when installed.
    return s === 'peek' ? 132 : s === 'half' ? Math.round(vh * 0.48) : vh - 72 - safeTop() - tabsH;
  };

  // Back on the home screen the sheet shrinks so the map is visible.
  useSignalEffect(() => {
    if (viewStack.value.length === 0) sheet.value = 'peek';
  });

  const onDown = (e: PointerEvent) => {
    startY.current = e.clientY;
    startH.current = ref.current?.getBoundingClientRect().height ?? heightFor(sheet.value);
    drag.value = startH.current;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (drag.value === null) return;
    drag.value = Math.max(80, Math.min(window.innerHeight - 40, startH.current + (startY.current - e.clientY)));
  };
  const onUp = (e: PointerEvent) => {
    if (drag.value === null) return;
    const moved = Math.abs(e.clientY - startY.current);
    const h = drag.value;
    drag.value = null;
    if (moved < 6) {
      const i = SNAP.indexOf(sheet.value);
      sheet.value = SNAP[(i + 1) % SNAP.length];
      return;
    }
    let best: SheetSize = 'half';
    let bestD = Infinity;
    for (const s of SNAP) {
      const d = Math.abs(heightFor(s) - h);
      if (d < bestD) {
        best = s;
        bestD = d;
      }
    }
    sheet.value = best;
  };

  const h = drag.value ?? heightFor(sheet.value);
  document.documentElement.style.setProperty('--sheet-h', `${Math.min(h, heightFor('half'))}px`);
  const showTabs = currentTab() !== null;
  return (
    <section
      ref={ref}
      class={`sheet ${drag.value !== null ? 'dragging' : ''} ${showTabs ? '' : 'no-tabs'}`}
      style={{ height: `${h}px` }}
      aria-label="לוח מידע"
    >
      <div
        class="sheet-handle"
        role="slider"
        aria-label="גודל הלוח"
        aria-valuetext={sheet.value === 'peek' ? 'מקופל' : sheet.value === 'half' ? 'חצי מסך' : 'מסך מלא'}
        tabIndex={0}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={(e) => {
          const i = SNAP.indexOf(sheet.value);
          if (e.key === 'ArrowUp') sheet.value = SNAP[Math.min(2, i + 1)];
          if (e.key === 'ArrowDown') sheet.value = SNAP[Math.max(0, i - 1)];
        }}
      >
        <span />
      </div>
      <div class="sheet-body">
        <PanelContent />
      </div>
    </section>
  );
}

function SidePanel() {
  return (
    <section
      class={`side-panel ${currentView.value.kind === 'home' ? 'is-home' : ''} ${views.get(currentView.value.kind)?.hideTop ? 'no-top' : ''}`}
      aria-label="לוח מידע"
    >
      <div class="side-body">
        <PanelContent />
      </div>
      {currentTab() !== null && <Tabs />}
    </section>
  );
}

function Toast() {
  const t = toastMessage.value;
  if (!t) return null;
  return (
    <div class="toast" role="status">
      <span>{t.text}</span>
      {t.action && (
        <button
          class="toast-action"
          onClick={() => {
            t.action!.run();
            toastMessage.value = null;
          }}
        >
          {t.action.label}
        </button>
      )}
    </div>
  );
}

/** Inside another site's iframe: the map, the card for a shared place, and a way out to the full app. */
function Embedded() {
  const full = () => {
    const u = new URL(location.href);
    u.searchParams.delete('embed');
    return u.toString().replace(/%3A/g, ':');
  };
  const hasView = currentView.value.kind !== 'home';
  return (
    <>
      {hasView && (wide.value ? <SidePanel /> : <Sheet />)}
      <a class="embed-open" href={full()} target="_blank" rel="noopener noreferrer" onClick={(e) => ((e.currentTarget as HTMLAnchorElement).href = full())}>
        <Icon name="open_in_new" size={18} />
        פתיחה במפות נדב
      </a>
      <Toast />
    </>
  );
}

/**
 * The floating buttons under the search bar (layers, flights, ships, game, compass). When the
 * sheet is half open on a phone the column used to run into the "my location" button and hide
 * the last ones behind it; then they wrap into a second column instead.
 */
function MapControls({ children }: { children: preact.ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.removeProperty('--ctrl-rows');
      el.classList.remove('wrapped');
      const fabsEl = document.querySelector<HTMLElement>('.fabs');
      const items = [...el.children] as HTMLElement[];
      if (!fabsEl || items.length < 2 || getComputedStyle(fabsEl).opacity === '0') return;
      const top = el.getBoundingClientRect().top;
      const fabTops = [...fabsEl.children].map((c) => c.getBoundingClientRect().top).filter((t) => t > 0);
      if (!fabTops.length) return;
      const limit = Math.min(...fabTops) - 12;
      if (el.getBoundingClientRect().bottom <= limit) return;
      const step = items[0].offsetHeight + 12;
      const rows = Math.max(1, Math.floor((limit - top + 12) / step));
      if (rows >= items.length) return;
      el.style.setProperty('--ctrl-rows', String(rows));
      el.classList.add('wrapped');
    };
    let timer = 0;
    const later = () => {
      fit();
      clearTimeout(timer);
      // The "my location" button slides with the sheet (0.25 s): measure again where it stops.
      timer = window.setTimeout(fit, 300);
    };
    const ro = new ResizeObserver(later);
    ro.observe(el);
    ro.observe(document.documentElement);
    const fabsEl = document.querySelector('.fabs');
    if (fabsEl) ro.observe(fabsEl);
    const mo = new MutationObserver(later);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    if (fabsEl) mo.observe(fabsEl, { childList: true, attributes: true, attributeFilter: ['class'] });
    later();
    return () => {
      ro.disconnect();
      mo.disconnect();
      clearTimeout(timer);
    };
  }, []);
  return (
    <div class="map-controls" ref={ref}>
      {children}
    </div>
  );
}

export function App() {
  useSignalEffect(() => {
    document.documentElement.dataset.theme = isDark.value ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]:not([media])')?.remove();
    // Browser chrome follows the app's theme, also when it is set by hand in Settings.
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"][media]')) {
      meta.content = isDark.value ? '#202124' : '#ffffff';
    }
  });
  const top = slots.value.filter((s) => s.slot === 'top');
  const controls = slots.value.filter((s) => s.slot === 'controls');
  const overlay = slots.value.filter((s) => s.slot === 'overlay');
  const showTabs = !wide.value && currentTab() !== null && !embedded.value;
  if (embedded.value) return <Embedded />;
  return (
    <>
      {!immersive.value && (
        <>
          <div class="top-bar" hidden={!!views.get(currentView.value.kind)?.hideTop}>
            {top.map(({ Component }, i) => (
              <Component key={i} />
            ))}
          </div>
          {(wide.value || sheet.value !== 'full') && (
            <MapControls>
              {controls.map(({ Component }, i) => (
                <Component key={i} />
              ))}
            </MapControls>
          )}
          <div class={`fabs ${wide.value ? 'wide' : `sheet-${sheet.value}`}`}>
            {fabs.value.map(({ id, Component }) => (
              <Component key={id} />
            ))}
          </div>
          {wide.value ? <SidePanel /> : <Sheet />}
          {showTabs && <Tabs />}
        </>
      )}
      {overlay.map(({ Component }, i) => (
        <Component key={i} />
      ))}
      <Toast />
    </>
  );
}
