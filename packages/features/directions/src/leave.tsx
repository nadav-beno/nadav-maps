import { signal } from '@preact/signals';
import { formatClock, formatDuration, icsEvent, regionAt, trafficProvider, type LngLat, type Route } from '@nm/core';
import { Icon, providers, region, toast } from '@nm/core/app';
import { tools, trafficTravelTime } from '@nm/tools';

/**
 * "When should I leave to be there by 9:00?" (Waze's planned drives, Google's "arrive by" for
 * driving). With a traffic key the drive is timed with the traffic expected at that hour, which
 * depends on when you leave, so it takes a few rounds; without one it is the route's usual time.
 */
export async function leaveBy(arriveMs: number, baseS: number, estimate: ((departMs: number) => Promise<number | null>) | null, rounds = 3): Promise<{ departMs: number; durationS: number; traffic: boolean }> {
  let d = baseS;
  let traffic = false;
  if (estimate) {
    let prev: number | null = null;
    for (let i = 0; i < rounds; i++) {
      const next = await estimate(arriveMs - d * 1000);
      if (next === null) break;
      traffic = true;
      const settled = Math.abs(next - d) < 60;
      prev = d;
      d = next;
      if (settled) break;
      // Still swinging between two answers (the rush hour starts in between): the longer is safer.
      if (i === rounds - 1 && prev !== baseS) d = Math.max(d, prev);
    }
  }
  return { departMs: arriveMs - d * 1000, durationS: Math.round(d), traffic };
}

/** "2026-12-03T09:00" for a datetime-local input, an hour from now on the next quarter hour. */
function defaultArrival(): string {
  const t = new Date(Date.now() + 60 * 60_000);
  t.setMinutes(Math.ceil(t.getMinutes() / 15) * 15, 0, 0);
  const local = new Date(t.getTime() - t.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

const openFor = signal<Route | null>(null);
const arriveAt = signal(defaultArrival());
const result = signal<{ route: Route; arriveMs: number; departMs: number; durationS: number; traffic: boolean } | null>(null);
const busy = signal(false);

async function compute(route: Route, waypoints: LngLat[]) {
  const arriveMs = new Date(arriveAt.peek()).getTime();
  if (!Number.isFinite(arriveMs)) return;
  busy.value = true;
  const choice = trafficProvider(regionAt(route.geometry[0] ?? [0, 0]), providers.peek());
  const estimate = choice?.live
    ? async (departMs: number) => {
        const t = await tools()
          .call(trafficTravelTime, { waypoints, geometry: route.geometry, departAt: new Date(Math.max(Date.now(), departMs)).toISOString() })
          .catch(() => null);
        return t?.durationS ?? null;
      }
    : null;
  try {
    const r = await leaveBy(arriveMs, route.durationS, estimate);
    if (openFor.peek() === route) result.value = { route, arriveMs, ...r };
  } finally {
    busy.value = false;
  }
}

/** Shares the reminder as a calendar event (or downloads it where sharing files isn't possible). */
async function addToCalendar(departMs: number, arriveMs: number, destName: string) {
  const ics = icsEvent({
    uid: `leave-${departMs}-${Math.round(Math.random() * 1e9)}@nadav-maps`,
    title: `לצאת אל ${destName}`,
    start: new Date(departMs),
    end: new Date(arriveMs),
    alarmMin: 10,
    location: destName,
    description: 'תזכורת מנדב מפות',
  });
  const file = new File([ics], 'leave.ics', { type: 'text/calendar' });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  try {
    if (nav.canShare?.({ files: [file] }) && nav.share) {
      await nav.share({ files: [file], title: `לצאת אל ${destName}` });
      return;
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = 'leave.ics';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  toast('פתחו את הקובץ כדי להוסיף את התזכורת ליומן');
}

/** Under the driving routes: "When to leave?" */
export function LeavePlanner({ route, waypoints, destName }: { route: Route; waypoints: LngLat[]; destName: string }) {
  const isOpen = openFor.value === route;
  if (!isOpen)
    return (
      <button
        class="link-like small leave-open"
        onClick={() => {
          openFor.value = route;
          result.value = null;
          void compute(route, waypoints);
        }}
      >
        <Icon name="alarm" size={18} /> מתי לצאת כדי להגיע בזמן?
      </button>
    );
  const tz = region.value.timeZone;
  const r = result.value?.route === route ? result.value : null;
  const late = r && r.departMs < Date.now();
  return (
    <section class="leave-planner" aria-label="מתי לצאת">
      <label class="field">
        רוצה להגיע ב־
        <input
          class="input"
          type="datetime-local"
          value={arriveAt.value}
          onChange={(e) => {
            arriveAt.value = (e.target as HTMLInputElement).value;
            void compute(route, waypoints);
          }}
        />
      </label>
      {busy.value && <div class="skeleton line" role="progressbar" aria-label="מחשב" />}
      {r && !busy.value && (
        <div class="leave-result" role="status">
          {late ? (
            <strong>כדאי לצאת עכשיו · תגיעו בערך ב-{formatClock(new Date(Date.now() + r.durationS * 1000).toISOString(), tz)}</strong>
          ) : (
            <strong>
              צאו עד <span class="leave-time">{formatClock(new Date(r.departMs).toISOString(), tz)}</span>
            </strong>
          )}
          <span class="muted small">
            נסיעה של {formatDuration(r.durationS)} {r.traffic ? 'בתנועה הצפויה בשעה הזאת' : 'לפי זמן הנסיעה הרגיל (בלי נתוני תנועה)'}
          </span>
          {!late && (
            <button class="chip" onClick={() => void addToCalendar(r.departMs, r.arriveMs, destName)}>
              <Icon name="event_available" size={18} /> תזכורת ביומן
            </button>
          )}
        </div>
      )}
      <button class="link-like small" onClick={() => (openFor.value = null)}>
        סגירה
      </button>
    </section>
  );
}
