import { useEffect, useState } from 'preact/hooks';
import {
  account,
  accountApi,
  accountNote,
  back,
  defineFeature,
  finishGoogleSignIn,
  Icon,
  open,
  providers,
  signInWithGoogle,
  signOutGoogle,
  SupabaseError,
  toast,
  type ViewProps,
} from '@nm/core/app';
import { checkout } from './paddle.ts';
import './account.css';

/**
 * "חשבון": sign in with Google (the account that keeps friends, reviews and reports on every
 * device), and "API למפתחים": keys, usage and plans for our public REST API and MCP server
 * (apps/server, deployed as a Cloudflare Worker). The rules live in the database
 * (supabase/migrations/20261203000000_accounts_api.sql); this screen only shows them.
 */

function Header({ title }: { title: string }) {
  return (
    <header class="view-header">
      <button class="icon-btn" aria-label="חזרה" onClick={back}>
        <Icon name="arrow_back" />
      </button>
      <h2>{title}</h2>
    </header>
  );
}

function Note() {
  const n = accountNote.value;
  if (!n) return null;
  return (
    <div class="acc-note" role="status">
      <span>{n}</span>
      <button class="icon-btn" aria-label="סגירה" onClick={() => (accountNote.value = null)}>
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}

function GoogleButton() {
  const [busy, setBusy] = useState(false);
  const { peopleUrl, peopleKey } = providers.value;
  if (!peopleUrl || !peopleKey) return <p class="muted">החשבונות עוד לא הוגדרו באתר הזה.</p>;
  const go = async () => {
    setBusy(true);
    try {
      await signInWithGoogle(peopleUrl, peopleKey);
    } catch {
      setBusy(false);
      toast('לא הצלחנו להתחבר. בדקו את החיבור ונסו שוב.');
    }
  };
  return (
    <button class="btn primary big full acc-google" disabled={busy} onClick={go}>
      <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
        <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
        <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
        <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
        <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
      </svg>
      {busy ? 'מעבירים ל־Google…' : 'כניסה עם Google'}
    </button>
  );
}

function AccountView(_: ViewProps) {
  const me = account.value;
  return (
    <div class="view acc">
      <Header title="חשבון" />
      <Note />
      {me ? (
        <>
          <div class="acc-me">
            {me.avatar ? <img class="acc-avatar" src={me.avatar} alt="" referrerpolicy="no-referrer" /> : <Icon name="account_circle" size={56} />}
            <div>
              <div class="li-title">{me.name || me.email}</div>
              {me.name && <div class="li-sub">{me.email}</div>}
            </div>
          </div>
          <p class="muted">החברים, הביקורות והדיווחים שלכם שמורים בחשבון, ויופיעו בכל מכשיר שתיכנסו ממנו.</p>
          <button class="list-item" onClick={() => open({ kind: 'developers', props: { url: { panel: 'developers' } } })}>
            <span class="li-icon">
              <Icon name="code" size={20} />
            </span>
            <span class="li-body">
              <div class="li-title">API ו־MCP למפתחים</div>
              <div class="li-sub">מפתחות, שימוש ותוכניות</div>
            </span>
          </button>
          <button
            class="list-item"
            onClick={() => {
              signOutGoogle();
              toast('יצאתם מהחשבון במכשיר הזה');
            }}
          >
            <span class="li-icon">
              <Icon name="logout" size={20} />
            </span>
            <span class="li-body">
              <div class="li-title">יציאה</div>
              <div class="li-sub">רק במכשיר הזה. החשבון והמידע נשארים.</div>
            </span>
          </button>
        </>
      ) : (
        <>
          <p>היכנסו עם Google כדי לשמור את החברים, הביקורות והדיווחים שלכם, ולקבל אותם בכל מכשיר.</p>
          <p class="muted">מה שכבר יש לכם באפליקציה עובר לחשבון. אנחנו מקבלים מ־Google רק שם, אימייל ותמונה.</p>
          <GoogleButton />
        </>
      )}
    </div>
  );
}

// ---------- developers ----------

interface Plan {
  id: string;
  name: string;
  monthlyCalls: number;
  perMinute: number;
  tools: string[] | null;
  priceUsd: number;
  commercial: boolean;
  forSale: boolean;
  priceId: string;
}

interface Me {
  plan: string;
  status: string;
  renewsAt: string | null;
  used: number;
  keys: { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null }[];
}

const num = new Intl.NumberFormat('he-IL');
const day = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'short' });

function copy(text: string) {
  navigator.clipboard?.writeText(text).then(
    () => toast('הועתק'),
    () => toast('לא הצלחנו להעתיק'),
  );
}

function Code({ text }: { text: string }) {
  return (
    <div class="acc-code">
      <code dir="ltr">{text}</code>
      <button class="icon-btn" aria-label="העתקה" onClick={() => copy(text)}>
        <Icon name="content_copy" size={18} />
      </button>
    </div>
  );
}

function problem(e: unknown): string {
  if (e instanceof SupabaseError && (e.code === 'PGRST202' || e.code === '42883' || e.status === 404)) return 'ה־API עוד לא הופעל בשרת.';
  return 'לא הצלחנו לטעון. בדקו את החיבור ונסו שוב.';
}

function DevelopersView(_: ViewProps) {
  const me = account.value;
  const { peopleUrl, peopleKey, apiUrl, paddleToken } = providers.value;
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [data, setData] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!peopleUrl || !peopleKey) return;
    fetch(`${peopleUrl}/rest/v1/rpc/api_plans_list`, { method: 'POST', headers: { apikey: peopleKey, 'content-type': 'application/json' }, body: '{}' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new SupabaseError(r.statusText, String(r.status), r.status))))
      .then(setPlans, (e) => setError(problem(e)));
  }, [peopleUrl, peopleKey]);

  useEffect(() => {
    const api = accountApi(peopleUrl, peopleKey);
    if (!api) return;
    api.rpc<Me>('api_me').then(setData, (e) => setError(problem(e)));
  }, [me?.userId, tick]);

  const api = accountApi(peopleUrl, peopleKey);
  const create = async () => {
    if (!api) return;
    setBusy(true);
    try {
      const r = await api.rpc<{ key: string }>('api_key_create', { p_name: name.trim() || 'מפתח' });
      setFresh(r.key);
      setName('');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e instanceof SupabaseError && e.code === '54000' ? 'אפשר עד 5 מפתחות. מחקו אחד קודם.' : problem(e));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (id: string) => {
    if (!api) return;
    try {
      await api.rpc('api_key_revoke', { p_id: id });
      setTick((t) => t + 1);
      toast('המפתח בוטל');
    } catch (e) {
      toast(problem(e));
    }
  };

  const plan = plans?.find((p) => p.id === (data?.plan ?? 'free'));
  const base = apiUrl || 'https://<api>';
  const shownKey = fresh ?? 'nm_…';

  return (
    <div class="view acc">
      <Header title="API ו־MCP למפתחים" />
      <Note />
      <p>
        אותם נתונים שהמפה משתמשת בהם, לאפליקציות ולסוכני AI: חיפוש מקומות וכתובות (עם הנתונים שלנו לישראל), כתובת לפי נקודה, פרטי מקום, עסקים בסביבה, תמונות,
        והתראות דרך (מצלמות ודיווחי נהגים).
      </p>
      {error && <p class="acc-error">{error}</p>}

      {!me ? (
        <>
          <p class="muted">כדי לקבל מפתח חינם, היכנסו עם Google.</p>
          <GoogleButton />
        </>
      ) : (
        <>
          <h3 class="section-title">השימוש החודש</h3>
          {data && plan ? (
            <div class="acc-usage">
              <div class="acc-usage-top">
                <b>{plan.name}</b>
                <span dir="ltr">
                  {num.format(data.used)} / {num.format(plan.monthlyCalls)}
                </span>
              </div>
              <div class="acc-bar" role="progressbar" aria-valuemin={0} aria-valuemax={plan.monthlyCalls} aria-valuenow={data.used}>
                <span style={{ width: `${Math.min(100, (data.used / plan.monthlyCalls) * 100)}%` }} />
              </div>
              <div class="li-sub">
                עד {num.format(plan.perMinute)} קריאות בדקה{data.renewsAt ? ` · מתחדש ב־${day.format(new Date(data.renewsAt))}` : ''}
              </div>
            </div>
          ) : (
            !error && <p class="muted">טוען…</p>
          )}

          <h3 class="section-title">מפתחות</h3>
          {fresh && (
            <div class="acc-fresh">
              <b>המפתח החדש שלכם. העתיקו אותו עכשיו: לא נוכל להציג אותו שוב.</b>
              <Code text={fresh} />
            </div>
          )}
          {data?.keys.map((k) => (
            <div class="list-item acc-key" key={k.id}>
              <span class="li-icon">
                <Icon name="key" size={20} />
              </span>
              <span class="li-body">
                <div class="li-title">{k.name}</div>
                <div class="li-sub">
                  <span dir="ltr">{k.prefix}…</span> · נוצר ב־{day.format(new Date(k.createdAt))}
                  {k.lastUsedAt ? ` · שימוש אחרון ${day.format(new Date(k.lastUsedAt))}` : ' · עוד לא בשימוש'}
                </div>
              </span>
              <button class="btn small danger" onClick={() => revoke(k.id)}>
                ביטול
              </button>
            </div>
          ))}
          <div class="acc-new">
            <input class="input" placeholder="שם למפתח (למשל: האפליקציה שלי)" maxLength={60} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
            <button class="btn primary" disabled={busy} onClick={create}>
              <Icon name="add" size={18} /> מפתח חדש
            </button>
          </div>

          <h3 class="section-title">חיבור</h3>
          <p class="li-sub">REST: שלחו JSON לכל כלי, עם המפתח בכותרת.</p>
          <Code text={`curl -X POST ${base}/api/tools/search_places -H "Authorization: Bearer ${shownKey}" -H "content-type: application/json" -d '{"query":"דיזנגוף סנטר"}'`} />
          <p class="li-sub">MCP (ל־Claude, ChatGPT ושאר סוכני AI): הכתובת עם המפתח בסוף.</p>
          <Code text={`${base}/mcp/${shownKey}`} />
          <p class="li-sub">
            רשימת הכלים והסכמות:{' '}
            <a href={`${base}/api/tools`} target="_blank" rel="noopener" dir="ltr">
              {base}/api/tools
            </a>
          </p>
        </>
      )}

      <h3 class="section-title">תוכניות</h3>
      {plans?.map((p) => {
        const current = (data?.plan ?? 'free') === p.id;
        return (
          <div class={`acc-plan${current ? ' current' : ''}`} key={p.id}>
            <div class="acc-plan-top">
              <b>{p.name}</b>
              <span>{p.priceUsd ? `$${num.format(p.priceUsd)} לחודש` : 'חינם'}</span>
            </div>
            <div class="li-sub">
              {num.format(p.monthlyCalls)} קריאות בחודש · {num.format(p.perMinute)} בדקה · {p.commercial ? 'מותר שימוש מסחרי' : 'לשימוש לא מסחרי בלבד'}
              {p.tools ? ` · ${p.tools.length} כלים` : ''}
            </div>
            {current ? (
              <span class="acc-current">התוכנית שלכם</span>
            ) : p.priceUsd > 0 ? (
              me && p.forSale && paddleToken ? (
                <button class="btn tonal small" onClick={() => checkout(paddleToken, p.priceId, me).catch(() => toast('התשלום לא נפתח. נסו שוב.'))}>
                  שדרוג
                </button>
              ) : (
                <span class="acc-current muted">בקרוב</span>
              )
            ) : null}
          </div>
        );
      })}
      <p class="muted acc-small">
        התוכניות בתשלום כוללות רק נתונים שמותר למכור: OpenStreetMap, Overture Maps, Wikimedia והנתונים שלנו (ביקורות ודיווחי נהגים). תחזית מזג אוויר, תחבורה
        ציבורית, טיסות וספינות זמינים רק בתוכנית החינמית, לשימוש לא מסחרי, לפי תנאי המקורות. נתוני מפה © OpenStreetMap contributors.
      </p>
    </div>
  );
}

export default defineFeature({
  id: 'account',
  title: 'חשבון',
  description: 'כניסה עם Google, ו־API למפתחים',
  enabledByDefault: true,
  setup(ctx) {
    ctx.registerView('account', AccountView);
    ctx.registerView('developers', DevelopersView);
    ctx.registerMenuItem({ id: 'account', label: 'חשבון', icon: 'account_circle', order: 5, run: () => open({ kind: 'account', props: { url: { panel: 'account' } } }) });
    ctx.registerMenuItem({ id: 'developers', label: 'API למפתחים', icon: 'code', order: 88, run: () => open({ kind: 'developers', props: { url: { panel: 'developers' } } }) });
    const { peopleUrl, peopleKey } = providers.peek();
    if (peopleUrl && peopleKey) void finish(peopleUrl, peopleKey);
    const panel = ctx.initialUrl.panel;
    if (panel === 'account') open({ kind: 'account', props: { url: { panel: 'account' } } });
    if (panel === 'developers') open({ kind: 'developers', props: { url: { panel: 'developers' } } });
  },
});

async function finish(url: string, key: string) {
  await finishGoogleSignIn(url, key).catch(() => (accountNote.value = 'הכניסה עם Google לא הצליחה. נסו שוב.'));
}
