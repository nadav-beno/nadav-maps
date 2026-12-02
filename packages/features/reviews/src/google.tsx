import { useEffect, useRef, useState } from 'preact/hooks';
import type { Place } from '@nm/core';
import { load, providers, save } from '@nm/core/app';

/**
 * Google's own rating, reviews, photos and hours for a place, through Google's Places UI Kit
 * (the <gmp-place-details> element). Google allows this component next to a non-Google map;
 * its rules: keep Google's attribution, keep it visually separate from our content, don't
 * store what it shows. We store only Google's place id, which Google allows.
 *
 * Cost: Google bills each element that loads. The element is created only when the section
 * scrolls into view on a business, and finding Google's id uses Text Search with only the id
 * field (Google's "IDs only" tier). A daily cap is set in the Cloud console.
 */

declare global {
  interface Window {
    google?: { maps?: { importLibrary(name: string): Promise<any> } };
    __nmGmaps?: () => void;
  }
}

let loading: Promise<{ importLibrary(name: string): Promise<any> }> | null = null;

function maps(key: string) {
  loading ??= new Promise((resolve, reject) => {
    if (window.google?.maps?.importLibrary) return resolve(window.google.maps);
    window.__nmGmaps = () => resolve(window.google!.maps!);
    const s = document.createElement('script');
    const lang = document.documentElement.lang || 'he';
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&language=${lang}&callback=__nmGmaps`;
    s.async = true;
    s.onerror = () => {
      loading = null;
      reject(new Error('google maps'));
    };
    document.head.append(s);
  });
  return loading;
}

const ID_TTL = 30 * 86400_000;
const NONE_TTL = 7 * 86400_000;

/** Google's id for one of our places: a text search right around it, id field only. */
async function googleId(key: string, p: Place): Promise<string | null> {
  const stored = load<{ id: string | null; at: number } | null>(`google:pid:${p.id}`, null);
  if (stored && Date.now() - stored.at < (stored.id ? ID_TTL : NONE_TTL)) return stored.id;
  const g = await maps(key);
  const { Place: GPlace } = await g.importLibrary('places');
  const d = 0.0025; // about 250 m
  const { places } = await GPlace.searchByText({
    textQuery: p.name,
    fields: ['id'],
    locationRestriction: { north: p.lat + d, south: p.lat - d, east: p.lng + d, west: p.lng - d },
    maxResultCount: 1,
  });
  const id: string | null = places?.[0]?.id ?? null;
  save(`google:pid:${p.id}`, { id, at: Date.now() });
  return id;
}

type State = 'idle' | 'loading' | 'shown' | 'none' | 'error';

export function GoogleSection({ place }: { place: Place }) {
  const key = providers.value.googleKey;
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>('idle');

  useEffect(() => {
    if (!key || !box.current) return;
    setState('idle');
    const el = box.current;
    let gone = false;
    let started = false;
    const start = async () => {
      if (started) return;
      started = true;
      setState('loading');
      try {
        const id = await googleId(key, place);
        if (gone) return;
        if (!id) return setState('none');
        const g = await maps(key);
        await g.importLibrary('places');
        if (gone) return;
        const details = document.createElement('gmp-place-details');
        const req = document.createElement('gmp-place-details-place-request');
        req.setAttribute('place', id);
        details.append(req, document.createElement('gmp-place-all-content'));
        details.addEventListener('gmp-error', () => !gone && setState('error'));
        el.querySelector('.rv-google-body')?.replaceChildren(details);
        setState('shown');
      } catch {
        if (!gone) setState('error');
      }
    };
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void start(), { rootMargin: '200px' });
    io.observe(el);
    return () => {
      gone = true;
      io.disconnect();
      el.querySelector('.rv-google-body')?.replaceChildren();
    };
  }, [key, place.id]);

  if (!key || state === 'none' || state === 'error') return null;
  return (
    <div ref={box} class="rv-google" aria-label="מידע מגוגל">
      <p class="rv-google-head">מגוגל</p>
      {state !== 'shown' && <div class="skeleton" style={{ height: '64px' }} />}
      <div class="rv-google-body" />
    </div>
  );
}
