import { signal } from '@preact/signals';
import { satelliteSource } from '@nm/core';
import { back, defineFeature, Icon, layerSections, liveTransit, mapLayers, mapType, open, providers, region, theme, type FeatureContext, type MapLayers, type MapTypePref, type ThemePref, type ViewProps } from '@nm/core/app';
import { addAirLayers, AirLegend, airOn, hasAir, refreshAir } from './air.tsx';
import { AtlasIncidentView, AtlasNote, atlasConfigured, atlasInView, atlasState, initAtlas, setAtlasRunning } from './atlas.tsx';
import { currentTraffic, hasTraffic, onTrafficClick, PROVIDER_NAME, syncTraffic, TrafficIncidentView, trafficOn, TrafficToggle } from './traffic.tsx';

let map: FeatureContext['map'];
const bearing = signal(0);
const pitch = signal(0);

const TYPES: { id: MapTypePref; label: string }[] = [
  { id: 'default', label: 'ברירת מחדל' },
  { id: 'bright', label: 'בהיר וצבעוני' },
  { id: 'satellite', label: 'לוויין' },
  { id: 'terrain', label: 'פני שטח' },
];

const THEMES: { id: ThemePref; label: string; icon: string }[] = [
  { id: 'light', label: 'בהיר', icon: 'light_mode' },
  { id: 'dark', label: 'כהה', icon: 'dark_mode' },
  { id: 'sun', label: 'יום/לילה', icon: 'brightness_auto' },
];

const DETAILS: { id: keyof MapLayers; label: string; thumb: string }[] = [
  { id: 'transit', label: 'תחבורה ציבורית', thumb: 'transit' },
  { id: 'bike', label: 'רכיבה על אופניים', thumb: 'bike' },
  { id: 'buildings3d', label: 'תלת־ממד', thumb: '3d' },
];

function toggle(id: keyof MapLayers) {
  const on = !mapLayers.value[id];
  mapLayers.value = { ...mapLayers.value, [id]: on };
  // Like Google: turning 3D on tilts the map, turning it off flattens it.
  if (id === 'buildings3d') map.easeTo({ pitch: on ? 55 : 0, zoom: on ? Math.max(map.getZoom(), 16) : map.getZoom(), duration: 600 });
}

function LayersView(_: ViewProps) {
  return (
    <div class="view">
      <header class="view-header">
        <button class="icon-btn" aria-label="חזרה" onClick={back}>
          <Icon name="arrow_back" />
        </button>
        <h2>שכבות</h2>
      </header>
      <h3 class="section-title">סוג מפה</h3>
      <div class="layer-grid four" role="radiogroup" aria-label="סוג מפה">
        {TYPES.map((t) => (
          <button key={t.id} class="layer-opt" role="radio" aria-checked={mapType.value === t.id} aria-pressed={mapType.value === t.id} onClick={() => (mapType.value = t.id)}>
            <span class={`layer-thumb thumb-${t.id}`} />
            {t.label}
          </button>
        ))}
      </div>
      <h3 class="section-title">מצב תצוגה</h3>
      <div class="segmented layer-theme" role="group" aria-label="מצב תצוגה">
        {THEMES.map((t) => (
          <button key={t.id} aria-pressed={theme.value === t.id} onClick={() => (theme.value = t.id)}>
            <Icon name={t.icon} size={18} />
            {t.label}
          </button>
        ))}
      </div>
      <h3 class="section-title">פרטי מפה</h3>
      <div class="layer-grid">
        {DETAILS.map((d) => (
          <button key={d.id} class="layer-opt" aria-pressed={mapLayers.value[d.id]} onClick={() => toggle(d.id)}>
            <span class={`layer-thumb thumb-${d.thumb}`} />
            {d.label}
          </button>
        ))}
        {hasAir() && (
          <button
            class="layer-opt"
            aria-pressed={airOn.value}
            onClick={() => {
              airOn.value = !airOn.value;
              refreshAir(map);
            }}
          >
            <span class="layer-thumb thumb-air" />
            איכות אוויר
          </button>
        )}
        {hasTraffic() && (
          <TrafficToggle
            onToggle={() => {
              trafficOn.value = !trafficOn.value;
              syncTraffic(map);
            }}
          />
        )}
      </div>
      {hasTraffic() && trafficOn.value && !(atlasState.value.kind === 'ok' && atlasInView.value) && <TrafficNote />}
      {atlasConfigured() && trafficOn.value && <AtlasNote />}
      <div class="layer-live">
        <button class="chip" aria-pressed={liveTransit.value} onClick={() => (liveTransit.value = !liveTransit.value)}>
          <Icon name="rss_feed" size={18} /> {liveTransit.value ? 'הסתרת תחבורה בזמן אמת' : 'הצגת תחבורה בזמן אמת'}
        </button>
        <p class="muted small">
          אוטובוסים ורכבות בזמן אמת מזום קרוב, עד שמכבים אותם (הקישו על רכב לפרטים). בישראל במיקום ה-GPS שהאוטובוסים דיווחו, בשאר המקומות במיקום משוער לפי זמני הנסיעה. בניווט בתחבורה ציבורית מוצג תמיד האוטובוס שלכם.
        </p>
      </div>
      <AirLegend />
      {layerSections.value.map(({ id, Component }) => (
        <Component key={id} />
      ))}
      {mapType.value === 'satellite' && (
        <p class="muted small">
          {satelliteSource(providers.value.satellite, providers.value.satelliteKey)?.detailed
            ? 'תצלומי אוויר ולוויין מפורטים של Esri, עד רמת הבית הבודד.'
            : 'תצלומי לוויין Sentinel-2 (רזולוציה של 10 מטר לפיקסל): מתאימים למבט על אזורים, לא לזיהוי בתים.'}
        </p>
      )}
      {mapType.value === 'bright' && <p class="muted small">מפה צבעונית בניגודיות גבוהה, נוחה לקריאה גם בשמש חזקה. תמיד בהירה, גם כשהאפליקציה במצב כהה.</p>}
      {mapType.value === 'terrain' && <p class="muted small">הצללת תבליט וקווי גובה כל 10 עד 100 מטר, לפי רמת הזום.</p>}
    </div>
  );
}

function TrafficNote() {
  const t = currentTraffic();
  if (!t) return null;
  const name = PROVIDER_NAME[t.id];
  return (
    <p class="muted small">
      תנועה בזמן אמת מ-{name}: ירוק זורם, כתום ואדום איטי, אדום כהה פקק. הקישו על סמל של אירוע לפרטים.
      {region.value.bbox && !t.live && ` ל-${name} אין עדיין נתוני תנועה בזמן אמת ב${region.value.name}, אז ייתכן שלא יופיע כאן כלום.`}
    </p>
  );
}

function LayersButton() {
  return (
    <button class="ctrl" aria-label="שכבות" title="שכבות" onClick={() => open({ kind: 'layers' })}>
      <Icon name="layers" size={22} />
    </button>
  );
}

/** Appears when the map is rotated or tilted; tap to face north and flatten, like Google. */
function Compass() {
  if (Math.abs(bearing.value) < 1 && pitch.value < 1) return null;
  return (
    <button class="ctrl" aria-label="צפון למעלה" title="צפון למעלה" onClick={() => map.easeTo({ bearing: 0, pitch: 0, duration: 500 })}>
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" style={{ transform: `rotate(${-bearing.value}deg)` }}>
        <path d="M12 2 7.5 12h9z" fill="#ea4335" />
        <path d="M12 22 7.5 12h9z" fill="currentColor" />
      </svg>
    </button>
  );
}

export default defineFeature({
  id: 'layers',
  title: 'שכבות',
  description: 'סוג מפה (לוויין, פני שטח) ושכבות: תחבורה ציבורית, אופניים, תלת־ממד ותנועה',
  enabledByDefault: true,
  setup(ctx) {
    map = ctx.map;
    ctx.registerView('layers', LayersView);
    ctx.registerSlot('controls', LayersButton, 0);
    ctx.registerSlot('controls', Compass, 10);
    if (hasAir()) {
      ctx.onStyle((m) => {
        addAirLayers(m);
        if (airOn.peek()) refreshAir(m);
      });
      ctx.map.on('moveend', () => airOn.peek() && refreshAir(ctx.map));
    }
    if (hasTraffic()) {
      ctx.registerView('traffic-incident', TrafficIncidentView);
      ctx.onStyle(syncTraffic);
      // The provider follows the region on screen (HERE in Israel, TomTom elsewhere when both keys exist).
      let seen = region.peek().id;
      region.subscribe((r) => {
        if (r.id === seen) return;
        seen = r.id;
        try {
          syncTraffic(ctx.map);
        } catch {
          /* style still loading: onStyle will add the right layers */
        }
      });
      ctx.onMapClick((_e, features) => onTrafficClick(ctx.map, features as never), 60);
      if (atlasConfigured()) {
        ctx.registerView('atlas-incident', AtlasIncidentView);
        initAtlas(ctx.map, () => syncTraffic(ctx.map));
        trafficOn.subscribe(setAtlasRunning);
      }
    }
    const sync = () => {
      bearing.value = ctx.map.getBearing();
      pitch.value = ctx.map.getPitch();
    };
    ctx.map.on('rotate', sync);
    ctx.map.on('pitch', sync);
    sync();
    if (ctx.initialUrl.panel === 'layers') open({ kind: 'layers' });
  },
});
