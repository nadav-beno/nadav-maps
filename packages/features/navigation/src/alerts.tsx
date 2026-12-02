import { signal } from '@preact/signals';
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  averageKmh,
  formatDistance,
  nextAlertAhead,
  REPORTABLE_KINDS,
  ROAD_ALERT_KINDS,
  sectionAt,
  speaksAlert,
  spokenAlert,
  warnDistanceM,
  type AlertOnRoute,
  type LngLat,
  type RoadAlertGroup,
  type RoadAlertKind,
} from '@nm/core';
import { EMPTY, ensureLayer, Icon, load, providers, save, setGeoJSON, SupabaseApi, SupabaseError, toast, units, userLocation } from '@nm/core/app';
import { roadAlerts, tools } from '@nm/tools';

/**
 * Waze-style alerts while driving: cameras, police, hazards ahead on the route (the `road_alerts`
 * tool), a spoken warning once per alert, the average speed inside an average-speed section,
 * "still there?" after passing a driver's report, and a report button.
 */

export interface AlertSettings {
  cameras: boolean;
  police: boolean;
  hazards: boolean;
  /** Railway crossings and speed bumps. */
  road: boolean;
}
export const alertSettings = signal<AlertSettings>({ cameras: true, police: true, hazards: true, road: true, ...load<Partial<AlertSettings>>('nav:alerts', {}) });
alertSettings.subscribe((v) => save('nav:alerts', v));

/** Alerts on the current route, in order. */
const alerts = signal<AlertOnRoute[]>([]);
/** The alert being warned about now, and how far ahead it is. */
const ahead = signal<{ alert: AlertOnRoute; aheadM: number } | null>(null);
/** Inside an average-speed section: the section and our average so far. */
const section = signal<{ alert: AlertOnRoute; avgKmh: number | null } | null>(null);
/** A driver's report we just passed: "still there?". */
const stillThere = signal<AlertOnRoute | null>(null);
export const reportOpen = signal(false);

const REFRESH_MS = 2 * 60_000;
let map: MapLibreMap | null = null;
let speak: (text: string) => void = () => {};
let geometry: LngLat[] | null = null;
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let announced = new Set<string>();
/** Alerts announced on this drive so far (for the trip summary; kept across re-routes). */
let announcedTotal = 0;
export const alertsAnnounced = () => announcedTotal;
let asked = new Set<string>();
let sectionStart: { id: string; doneM: number; t: number } | null = null;
let stillTimer: ReturnType<typeof setTimeout> | null = null;
let simulate = false;

function mutedGroups(): Set<RoadAlertGroup> {
  const s = alertSettings.peek();
  const out = new Set<RoadAlertGroup>();
  if (!s.cameras) out.add('cameras');
  if (!s.police) out.add('police');
  if (!s.hazards) out.add('hazards');
  if (!s.road) out.add('road');
  return out;
}

function draw() {
  if (!map?.getSource('nav-alerts')) return;
  const muted = mutedGroups();
  setGeoJSON(map, 'nav-alerts', {
    type: 'FeatureCollection',
    features: alerts.peek()
      .filter((a) => !muted.has(ROAD_ALERT_KINDS[a.kind].group))
      .map((a) => ({
        type: 'Feature' as const,
        properties: { id: a.id, color: ROAD_ALERT_KINDS[a.kind].color, label: a.maxspeed ? String(a.maxspeed) : '', r: ROAD_ALERT_KINDS[a.kind].group === 'road' ? 6 : 10 },
        geometry: { type: 'Point' as const, coordinates: a.point },
      })),
  });
}

async function refresh() {
  const g = geometry;
  if (!g) return;
  try {
    const r = await tools().call(roadAlerts, { geometry: g }, { cache: false });
    if (geometry !== g) return;
    alerts.value = r.alerts;
    draw();
  } catch {
    /* alerts are an extra: keep the last ones */
  }
}

export function setupAlerts(m: MapLibreMap, say: (text: string) => void) {
  map = m;
  speak = say;
  alertSettings.subscribe(() => draw());
}

/** Layers for the alert pins (call from onStyle). */
export function addAlertLayers(m: MapLibreMap) {
  setGeoJSON(m, 'nav-alerts', EMPTY);
  ensureLayer(m, {
    id: 'nav-alerts',
    type: 'circle',
    source: 'nav-alerts',
    paint: { 'circle-radius': ['coalesce', ['get', 'r'], 10], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 },
  });
  ensureLayer(m, {
    id: 'nav-alerts-label',
    type: 'symbol',
    source: 'nav-alerts',
    layout: { 'text-field': ['get', 'label'], 'text-size': 11, 'text-allow-overlap': true, 'text-font': ['Noto Sans Bold'] },
    paint: { 'text-color': '#ffffff' },
  });
  draw();
}

/** A new route (start or re-route): fetch its alerts now and every two minutes. */
export function alertsForRoute(g: LngLat[], isSimulation: boolean) {
  geometry = g;
  simulate = isSimulation;
  alerts.value = [];
  ahead.value = null;
  section.value = null;
  sectionStart = null;
  draw();
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(() => void refresh(), REFRESH_MS);
  void refresh();
}

export function stopAlerts() {
  geometry = null;
  announcedTotal = 0;
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
  if (stillTimer) clearTimeout(stillTimer);
  stillTimer = null;
  announced = new Set();
  asked = new Set();
  sectionStart = null;
  alerts.value = [];
  ahead.value = null;
  section.value = null;
  stillThere.value = null;
  reportOpen.value = false;
  draw();
}

/** Called on every position along the route: `doneM` meters travelled, speed in m/s. */
export function alertsProgress(doneM: number, speedMs: number | null | undefined) {
  const list = alerts.peek();
  const muted = mutedGroups();
  const next = nextAlertAhead(list, doneM, muted);
  if (next) {
    const aheadM = Math.max(0, next.alongM - doneM);
    if (aheadM <= warnDistanceM(next.kind, speedMs)) {
      ahead.value = { alert: next, aheadM };
      if (!announced.has(next.id)) {
        announced.add(next.id);
        announcedTotal++;
        if (speaksAlert(next.kind, speedMs)) speak(spokenAlert(next, aheadM));
      }
    } else ahead.value = null;
  } else ahead.value = null;

  // Passed a driver's report: ask whether it is still there (once, not in a preview).
  if (!simulate && !stillThere.peek()) {
    const passed = list.find((a) => a.source === 'report' && !asked.has(a.id) && doneM - a.alongM > 20 && doneM - a.alongM < 300 && !muted.has(ROAD_ALERT_KINDS[a.kind].group));
    if (passed) {
      asked.add(passed.id);
      stillThere.value = passed;
      if (stillTimer) clearTimeout(stillTimer);
      stillTimer = setTimeout(() => (stillThere.value = null), 15_000);
    }
  }

  const sec = muted.has('cameras') ? null : sectionAt(list, doneM);
  if (sec) {
    const now = Date.now();
    if (sectionStart?.id !== sec.id) sectionStart = { id: sec.id, doneM, t: now };
    section.value = { alert: sec, avgKmh: averageKmh(doneM - sectionStart.doneM, now - sectionStart.t) };
  } else {
    sectionStart = null;
    section.value = null;
  }
}

// ---------- reporting ----------

let api: SupabaseApi | null = null;
function service(): SupabaseApi | null {
  if (api) return api;
  const { peopleUrl, peopleKey } = providers.peek();
  if (!peopleUrl || !peopleKey) return null;
  api = new SupabaseApi(peopleUrl, peopleKey, 'roads:session');
  return api;
}

function problem(e: unknown): string {
  if (e instanceof SupabaseError) {
    if (e.code === '54000') return 'שלחתם הרבה דיווחים בשעה האחרונה. נסו שוב מאוחר יותר.';
    if (e.code === 'PGRST202' || e.code === '42883' || e.status === 404) return 'הדיווחים עוד לא הופעלו בשרת.';
  }
  return 'הדיווח לא נשלח. בדקו את החיבור ונסו שוב.';
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const a = service();
  if (!a) throw new Error('off');
  if (!a.signedIn) await a.signIn();
  return a.rpc<T>(fn, args);
}

export async function report(kind: RoadAlertKind, heading?: number | null) {
  reportOpen.value = false;
  const u = userLocation.peek();
  if (simulate) return toast('בתצוגה מקדימה אי אפשר לדווח');
  if (!u) return toast('אין מיקום לדיווח');
  if (!service()) return toast('דיווחים לא זמינים כאן');
  try {
    await call('road_report_add', { p_kind: kind, p_lng: u.lng, p_lat: u.lat, p_heading: heading ?? u.heading ?? null });
    toast(`תודה! הדיווח על ${ROAD_ALERT_KINDS[kind].label} יוצג לנהגים אחרים`);
  } catch (e) {
    toast(problem(e));
  }
}

async function vote(a: AlertOnRoute, still: boolean) {
  stillThere.value = null;
  try {
    await call('road_report_vote', { p_id: a.id.replace(/^report:/, ''), p_still: still });
    toast(still ? 'תודה על האישור' : 'תודה, נסיר את הדיווח אם גם אחרים יאשרו');
    if (!still) {
      alerts.value = alerts.peek().filter((x) => x.id !== a.id);
      draw();
    }
  } catch (e) {
    toast(problem(e));
  }
}

// ---------- UI ----------

function ago(iso?: string): string {
  if (!iso) return '';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? 'דווח עכשיו' : m < 60 ? `דווח לפני ${m} דק׳` : `דווח לפני ${Math.round(m / 60)} שע׳`;
}

/** The alert card under the turn banner. */
export function AlertCard() {
  const st = stillThere.value;
  if (st) {
    const info = ROAD_ALERT_KINDS[st.kind];
    return (
      <div class="nav-alert still" role="dialog" aria-label="האם הדיווח עדיין נכון">
        <span class="nav-alert-icon" style={{ background: info.color }}>
          <Icon name={info.icon} size={22} />
        </span>
        <span class="nav-alert-body">
          <strong>{info.label} עדיין שם?</strong>
        </span>
        <button class="chip" onClick={() => void vote(st, true)}>
          <Icon name="thumb_up" size={18} />
          כן
        </button>
        <button class="chip" onClick={() => void vote(st, false)}>
          <Icon name="thumb_down" size={18} />
          לא
        </button>
      </div>
    );
  }
  const sec = section.value;
  if (sec) {
    const limit = sec.alert.maxspeed;
    const over = limit !== undefined && sec.avgKmh !== null && sec.avgKmh > limit;
    return (
      <div class={`nav-alert section ${over ? 'over' : ''}`} role="status" aria-label="קטע אכיפת מהירות ממוצעת">
        <span class="nav-alert-icon" style={{ background: ROAD_ALERT_KINDS.average_speed.color }}>
          <Icon name="speed" size={22} />
        </span>
        <span class="nav-alert-body">
          <strong>קטע מהירות ממוצעת</strong>
          <span class="small">
            הממוצע שלך: {sec.avgKmh ?? '–'} קמ״ש{limit ? ` · מותר ${limit}` : ''}
          </span>
        </span>
      </div>
    );
  }
  const a = ahead.value;
  if (!a) return null;
  const info = ROAD_ALERT_KINDS[a.alert.kind];
  const sub = a.alert.source === 'report' ? [ago(a.alert.reportedAt), a.alert.confirmations ? `${a.alert.confirmations} אישרו` : ''].filter(Boolean).join(' · ') : a.alert.text && a.alert.text !== info.label ? a.alert.text : '';
  return (
    <div class="nav-alert" role="status" aria-live="assertive" aria-label={info.label}>
      <span class="nav-alert-icon" style={{ background: info.color }}>
        <Icon name={info.icon} size={22} />
      </span>
      <span class="nav-alert-body">
        <strong>
          {info.label} · {formatDistance(a.aheadM, units.value)}
        </strong>
        {sub && <span class="small">{sub}</span>}
      </span>
      {a.alert.maxspeed && info.group === 'cameras' && (
        <span class="speed-limit" aria-label={`מהירות מותרת ${a.alert.maxspeed}`}>
          {a.alert.maxspeed}
        </span>
      )}
    </div>
  );
}

/** "What do you see?" — one tap per kind. */
export function ReportPanel() {
  if (!reportOpen.value) return null;
  return (
    <div class="nav-along-panel nav-report" role="dialog" aria-label="דיווח על הדרך">
      <h3>מה יש בדרך?</h3>
      <div class="report-grid">
        {REPORTABLE_KINDS.map((k) => {
          const info = ROAD_ALERT_KINDS[k];
          return (
            <button key={k} class="report-kind" onClick={() => void report(k)}>
              <span class="nav-alert-icon" style={{ background: info.color }}>
                <Icon name={info.icon} size={26} />
              </span>
              {info.label}
            </button>
          );
        })}
      </div>
      <button class="link-like small" onClick={() => (reportOpen.value = false)}>
        סגירה
      </button>
    </div>
  );
}

export function AlertSettingsFields() {
  const s = alertSettings.value;
  const set = (patch: Partial<AlertSettings>) => (alertSettings.value = { ...alertSettings.peek(), ...patch });
  return (
    <>
      <label>
        <input type="checkbox" checked={s.cameras} onChange={(e) => set({ cameras: (e.target as HTMLInputElement).checked })} /> התראות על מצלמות
      </label>
      <label>
        <input type="checkbox" checked={s.police} onChange={(e) => set({ police: (e.target as HTMLInputElement).checked })} /> התראות על שוטרים וניידות
      </label>
      <label>
        <input type="checkbox" checked={s.hazards} onChange={(e) => set({ hazards: (e.target as HTMLInputElement).checked })} /> התראות על תאונות, מפגעים וחסימות
      </label>
      <label>
        <input type="checkbox" checked={s.road} onChange={(e) => set({ road: (e.target as HTMLInputElement).checked })} /> התראות על מעברי רכבת ובמפרים
      </label>
    </>
  );
}
