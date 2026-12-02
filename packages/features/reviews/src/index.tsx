import { useEffect, useState } from 'preact/hooks';
import {
  formatStars,
  isReviewable,
  MIN_FOR_AVERAGE,
  parseTakeoutReviews,
  REVIEW_TAGS,
  tagsFor,
  type ImportedReview,
  type Place,
  type ReviewRow,
  type ReviewSummary,
} from '@nm/core';
import { back, defineFeature, Icon, incognito, open, openPlace, registerArrivedSection, toast, type ViewProps } from '@nm/core/app';
import { flag, importReviews, mine, problem, rate, service, summaryFor, unrate, version, type MyReview } from './api.ts';
import { GoogleSection } from './google.tsx';
import './reviews.css';

// ---------- small pieces ----------

export function Stars({ value, size = 16 }: { value: number; size?: number }) {
  return (
    <span class="rv-stars" role="img" aria-label={`${formatStars(value)} מתוך 5 כוכבים`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Icon key={i} name="star" size={size} class={value >= i - 0.25 ? 'on' : value >= i - 0.75 ? 'half' : ''} />
      ))}
    </span>
  );
}

function StarInput({ value, onPick, size = 32 }: { value: number; onPick: (n: number) => void; size?: number }) {
  return (
    <span class="rv-star-input" role="group" aria-label="דירוג בכוכבים">
      {[1, 2, 3, 4, 5].map((i) => (
        <button key={i} type="button" class={i <= value ? 'on' : ''} aria-label={i === 1 ? 'כוכב אחד' : `${i} כוכבים`} aria-pressed={i === value} onClick={() => onPick(i)}>
          <Icon name="star" size={size} />
        </button>
      ))}
    </span>
  );
}

const when = new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' });
function monthYear(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : when.format(d);
}

const tagLabel = (t: string) => REVIEW_TAGS[t as keyof typeof REVIEW_TAGS] ?? t;

// ---------- the place card section ----------

function useSummary(p: Place): [ReviewSummary | null, boolean] {
  const [s, setS] = useState<ReviewSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const v = version.value;
  useEffect(() => {
    let live = true;
    setFailed(false);
    summaryFor(p).then(
      (x) => live && setS(x),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [p.id, v]);
  return [s, failed];
}

function Editor({ p, start, onDone }: { p: Place; start: { stars: number; tags: string[]; body: string; mine: boolean }; onDone: () => void }) {
  const [stars, setStars] = useState(start.stars);
  const [tags, setTags] = useState<string[]>(start.tags);
  const [body, setBody] = useState(start.body);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!stars) return toast('בחרו כמה כוכבים');
    setBusy(true);
    try {
      await rate(p, stars, tags, body);
      toast('תודה! הדירוג נשמר');
      onDone();
    } catch (e) {
      toast(problem(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await unrate(p.id);
      toast('הביקורת נמחקה');
      onDone();
    } catch (e) {
      toast(problem(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="rv-editor" role="form" aria-label="הביקורת שלי">
      <StarInput value={stars} onPick={setStars} />
      <p class="muted small">מה בלט? (לא חובה)</p>
      <div class="rv-tags">
        {tagsFor(p.category).map((t) => (
          <button key={t} type="button" class="chip" aria-pressed={tags.includes(t)} onClick={() => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t])}>
            {REVIEW_TAGS[t]}
          </button>
        ))}
      </div>
      <textarea class="rv-text" rows={3} maxLength={2000} placeholder="ספרו לאחרים איך היה (לא חובה)" value={body} onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)} aria-label="הביקורת שלכם" />
      <p class="muted small">הביקורת תוצג לכולם בלי שם. אפשר לערוך או למחוק אותה בכל זמן.</p>
      <div class="rv-actions">
        <button class="btn primary" disabled={busy || !stars} onClick={send}>
          פרסום
        </button>
        <button class="btn" disabled={busy} onClick={onDone}>
          ביטול
        </button>
        {start.mine && (
          <button class="btn danger" disabled={busy} onClick={remove}>
            מחיקה
          </button>
        )}
      </div>
    </div>
  );
}

function ReviewItem({ r }: { r: ReviewRow }) {
  const [flagged, setFlagged] = useState(false);
  return (
    <li class="rv-item">
      <div class="rv-item-head">
        <Stars value={r.stars} size={14} />
        <span class="muted small">{monthYear(r.created_at)}</span>
        {r.mine && <span class="rv-badge">שלך</span>}
        {r.source === 'google_import' && <span class="muted small">· נכתבה במקור בגוגל</span>}
        {!r.mine && !flagged && (
          <button
            class="icon-btn rv-flag"
            aria-label="דיווח על ביקורת לא ראויה"
            onClick={async () => {
              try {
                await flag(r.id);
                setFlagged(true);
                toast('תודה, נבדוק. ביקורת שכמה אנשים דיווחו עליה מוסתרת.');
              } catch (e) {
                toast(problem(e));
              }
            }}
          >
            <Icon name="flag" size={16} />
          </button>
        )}
      </div>
      {r.tags.length > 0 && <p class="rv-item-tags">{r.tags.map(tagLabel).join(' · ')}</p>}
      {r.body && <p class="rv-item-body">{r.body}</p>}
    </li>
  );
}

function Histogram({ s }: { s: ReviewSummary }) {
  const max = Math.max(1, ...s.hist);
  return (
    <div class="rv-hist" aria-hidden="true">
      {[5, 4, 3, 2, 1].map((n) => (
        <div key={n} class="rv-hist-row">
          <span>{n}</span>
          <span class="rv-bar">
            <span style={{ width: `${(s.hist[n - 1] / max) * 100}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

function ReviewsSection({ place: p }: { place: Place }) {
  const [s, failed] = useSummary(p);
  const [editing, setEditing] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    setEditing(null);
    setAll(false);
  }, [p.id]);
  if (!isReviewable(p)) return null;
  const ours = !!service();
  const my = s?.reviews.find((r) => r.mine);
  const written = s?.reviews.filter((r) => r.body || r.tags.length) ?? [];
  const shown = all ? written : written.slice(0, 3);
  return (
    <section class="rv" aria-label="דירוגים וביקורות">
      <h3 class="section-title">דירוגים וביקורות</h3>
      {ours && (
        <>
          {s && s.count >= MIN_FOR_AVERAGE && s.avg !== null ? (
            <div class="rv-summary">
              <div class="rv-big">
                <span class="rv-avg">{formatStars(s.avg)}</span>
                <Stars value={s.avg} />
                <span class="muted small">{s.count} דירוגים</span>
              </div>
              <Histogram s={s} />
            </div>
          ) : s && s.count > 0 ? (
            <p class="muted small">{s.count === 1 ? 'דירוג אחד' : `${s.count} דירוגים`} עד עכשיו. הממוצע יוצג מ־{MIN_FOR_AVERAGE} דירוגים.</p>
          ) : s ? (
            <p class="muted small">עוד אין כאן דירוגים. היו הראשונים.</p>
          ) : failed ? (
            <p class="muted small">לא הצלחנו לטעון את הדירוגים.</p>
          ) : (
            <div class="skeleton" style={{ height: '18px', width: '50%' }} />
          )}
          {s && s.tags.length > 0 && (
            <p class="rv-top-tags">
              {s.tags.slice(0, 4).map(([t, n]) => (
                <span key={t} class="rv-tag">
                  {tagLabel(t)} <span class="muted">{n}</span>
                </span>
              ))}
            </p>
          )}
          {editing === null ? (
            <div class="rv-rate">
              <span>{my ? 'הדירוג שלך' : 'דרגו את המקום'}</span>
              <StarInput value={my?.stars ?? 0} onPick={(n) => setEditing(n)} size={28} />
            </div>
          ) : (
            <Editor
              p={p}
              start={{ stars: editing, tags: my?.tags ?? [], body: my?.body ?? '', mine: !!my }}
              onDone={() => setEditing(null)}
            />
          )}
          {shown.length > 0 && (
            <ul class="rv-list">
              {shown.map((r) => (
                <ReviewItem key={r.id} r={r} />
              ))}
            </ul>
          )}
          {!all && written.length > 3 && (
            <button class="btn small" onClick={() => setAll(true)}>
              כל {written.length} הביקורות
            </button>
          )}
        </>
      )}
      <GoogleSection place={p} />
    </section>
  );
}

// ---------- "how was it?" when navigation arrives ----------

function ArrivedRate({ place: p }: { place: Place }) {
  const [sent, setSent] = useState(0);
  if (!service() || incognito.value || !isReviewable(p)) return null;
  if (sent)
    return (
      <div class="rv-arrived">
        <p>תודה! הדירוג נשמר.</p>
        <button class="link-like small" onClick={() => openPlace(p)}>
          להוסיף כמה מילים
        </button>
      </div>
    );
  return (
    <div class="rv-arrived">
      <p>איך היה ב{p.name}?</p>
      <StarInput
        value={0}
        onPick={async (n) => {
          try {
            await rate(p, n);
            setSent(n);
          } catch (e) {
            toast(problem(e));
          }
        }}
      />
    </div>
  );
}

// ---------- my reviews + import from Google ----------

function ImportBox({ onDone }: { onDone: () => void }) {
  const [found, setFound] = useState<ImportedReview[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const pick = async (file: File) => {
    if (/\.zip$/i.test(file.name)) return toast('פתחו קודם את קובץ ה־zip, ובחרו את Reviews.json שבתוכו');
    try {
      setFound(parseTakeoutReviews(JSON.parse(await file.text())));
    } catch {
      toast('זה לא נראה כמו קובץ הביקורות של גוגל (Reviews.json)');
    }
  };
  const go = async () => {
    if (!found) return;
    setBusy('שולח…');
    try {
      const n = await importReviews(found, (d) => setBusy(`נשלחו ${d} מתוך ${found.length}`));
      toast(`יובאו ${n} ביקורות`);
      setFound(null);
      onDone();
    } catch (e) {
      toast(problem(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section class="rv-import" aria-label="ייבוא מגוגל">
      <h3 class="section-title">להביא את הביקורות שכתבת בגוגל</h3>
      <ol class="small">
        <li>
          היכנסו ל־
          <a href="https://takeout.google.com/settings/takeout/custom/local_actions" target="_blank" rel="noopener noreferrer">
            Google Takeout
          </a>
          , שם מסומן רק "מפות (המקומות שלך)".
        </li>
        <li>לחצו "השלב הבא" ואז "יצירת ייצוא". גוגל ישלחו מייל עם קובץ zip.</li>
        <li>פתחו את ה־zip ובחרו כאן את הקובץ Reviews.json.</li>
      </ol>
      {found === null ? (
        <label class="btn">
          <Icon name="upload_file" size={18} />
          בחירת Reviews.json
          <input type="file" accept=".json,application/json" hidden onChange={(e) => {
            const f = (e.target as HTMLInputElement).files?.[0];
            if (f) void pick(f);
          }} />
        </label>
      ) : found.length === 0 ? (
        <p>לא מצאנו בקובץ ביקורות עם כוכבים.</p>
      ) : (
        <div>
          <p>
            מצאנו {found.length} ביקורות. הן יוצגו כאן לכולם בלי שם, עם הציון שנכתבו במקור בגוגל.
          </p>
          <div class="rv-actions">
            <button class="btn primary" disabled={!!busy} onClick={go}>
              {busy ?? `ייבוא ${found.length} ביקורות`}
            </button>
            <button class="btn" disabled={!!busy} onClick={() => setFound(null)}>
              ביטול
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function MyReviewsView(_: ViewProps) {
  const [list, setList] = useState<MyReview[] | null>(null);
  const v = version.value;
  useEffect(() => {
    mine().then(setList, () => setList([]));
  }, [v]);
  const imported = list?.filter((r) => r.source === 'google_import').length ?? 0;
  return (
    <div class="view">
      <header class="view-header">
        <button class="icon-btn" aria-label="חזרה" onClick={back}>
          <Icon name="arrow_forward" />
        </button>
        <h2>הביקורות שלי</h2>
      </header>
      {!service() ? (
        <p class="muted">ביקורות לא זמינות כאן.</p>
      ) : (
        <>
          <ImportBox onDone={() => undefined} />
          <h3 class="section-title">{list && list.length ? `${list.length} ביקורות` : 'עוד לא דירגת מקומות'}</h3>
          <ul class="rv-mine">
            {list?.map((r) => (
              <li key={r.id}>
                <button class="list-item" onClick={() => openPlace({ id: r.place_key.startsWith('takeout:') ? `pt:${r.lng},${r.lat}` : r.place_key, name: r.name, lng: r.lng, lat: r.lat })}>
                  <span class="li-body">
                    <span class="li-title">{r.name}</span>
                    <span class="li-sub">
                      <Stars value={r.stars} size={13} /> {r.body ?? ''}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {imported > 0 && (
            <button
              class="btn danger small"
              onClick={async () => {
                try {
                  const n = await unrate('takeout:*');
                  toast(`נמחקו ${n} ביקורות שיובאו מגוגל`);
                } catch (e) {
                  toast(problem(e));
                }
              }}
            >
              מחיקת {imported} הביקורות שיובאו מגוגל
            </button>
          )}
        </>
      )}
    </div>
  );
}

export default defineFeature({
  id: 'reviews',
  title: 'ביקורות',
  description: 'דירוגים וביקורות על מקומות: שלנו, מגוגל, ודירוג בהקשה אחת כשמגיעים ליעד',
  enabledByDefault: true,
  setup(ctx) {
    ctx.registerPlaceSection({ id: 'reviews', order: 1, Component: ReviewsSection });
    registerArrivedSection({ id: 'reviews', order: 10, Component: ArrivedRate });
    ctx.registerView('my-reviews', MyReviewsView);
    ctx.registerMenuItem({ id: 'my-reviews', label: 'הביקורות שלי', icon: 'rate_review', order: 22, run: () => open({ kind: 'my-reviews' }) });
  },
});
