import { z } from 'zod';
import type { ProviderConfig } from '@nm/core';
import { relayRoute } from './flights-proxy.ts';

export interface ToolContext {
  config: ProviderConfig;
  fetch: typeof fetch;
  signal?: AbortSignal;
  /** UI language for names and instructions. */
  lang: string;
}

/**
 * One definition, three uses: called directly by the web app, exposed as REST
 * (POST /api/tools/<name>) and as an MCP tool for Claude and other AI clients.
 * The Zod schema is the single source of truth for validation and docs.
 */
export interface Tool<I extends z.ZodType = z.ZodType, O = unknown> {
  name: string;
  title: string;
  description: string;
  input: I;
  run(input: z.infer<I>, ctx: ToolContext): Promise<O>;
}

export function defineTool<I extends z.ZodType, O>(t: Tool<I, O>): Tool<I, O> {
  return t;
}

export class ProviderError extends Error {
  readonly status?: number;
  readonly provider?: string;
  constructor(message: string, status?: number, provider?: string) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.provider = provider;
  }
}

/** Feeds without CORS headers go through our relay when one is configured (see flights-proxy.ts). */
const RELAYED = new Set(['flights', 'opensky', 'curlbus', 'traces']);

function relayed(ctx: ToolContext, url: string, init: RequestInit, provider: string, signal: AbortSignal): [string, RequestInit] {
  const relay = ctx.config.flightsRelayUrl;
  if (!relay || !RELAYED.has(provider)) return [url, { ...init, signal }];
  const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
  return [relay, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, body }), signal }];
}

/**
 * Answers from the relay that are shared for a while anyway (its RELAY_ROUTES `cacheMs`) are
 * kept here too, and a second ask while the first is on its way waits for it: two screens
 * polling the same stop (your bus and the stop card) cost one relay call, not two.
 */
const SHARED_MAX_MS = 10 * 60_000;
const shared = new Map<string, { at: number; ttl: number; text: Promise<string> }>();

function sharedTtl(ctx: ToolContext, url: string, init: RequestInit, provider: string): number {
  if (!ctx.config.flightsRelayUrl || !RELAYED.has(provider) || init.body || (init.method && init.method !== 'GET')) return 0;
  return Math.min(relayRoute(url)?.cacheMs ?? 0, SHARED_MAX_MS);
}

function sharedText(ctx: ToolContext, url: string, provider: string, timeoutMs: number, ttl: number): Promise<string> {
  const now = Date.now();
  const hit = shared.get(url);
  if (hit && now - hit.at < hit.ttl) return hit.text;
  for (const [k, v] of shared) if (now - v.at >= v.ttl) shared.delete(k);
  if (shared.size > 100) shared.delete(shared.keys().next().value!);
  // Not tied to one caller's signal: another caller may still want the answer.
  const text = (async () => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
    try {
      const res = await ctx.fetch(...relayed(ctx, url, {}, provider, ac.signal));
      const body = await res.text().catch(() => '');
      if (!res.ok) throw new ProviderError(`${provider} ${res.status}${body ? `: ${body.slice(0, 200)}` : ''}`, res.status, provider);
      return body;
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw new ProviderError(ac.signal.aborted ? `${provider} timeout` : `${provider} unreachable`, undefined, provider);
    } finally {
      clearTimeout(timer);
    }
  })();
  shared.set(url, { at: now, ttl, text });
  text.catch(() => shared.get(url)?.text === text && shared.delete(url));
  return text;
}

/** Forgets the shared relay answers (tests). */
export function clearSharedRelay(): void {
  shared.clear();
}

/** fetch + JSON with a timeout and readable errors. */
export async function getJson<T>(ctx: ToolContext, url: string, init: RequestInit = {}, provider = 'provider', timeoutMs = 12000): Promise<T> {
  const ttl = sharedTtl(ctx, url, init, provider);
  if (ttl > 0) {
    const text = sharedText(ctx, url, provider, timeoutMs, ttl);
    const signal = ctx.signal;
    if (!signal) return JSON.parse(await text) as T;
    if (signal.aborted) throw signal.reason;
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      text.then(
        (t) => {
          signal.removeEventListener('abort', onAbort);
          try {
            resolve(JSON.parse(t) as T);
          } catch {
            reject(new ProviderError(`${provider} bad answer`, undefined, provider));
          }
        },
        (e) => {
          signal.removeEventListener('abort', onAbort);
          reject(e);
        },
      );
    });
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
  const onAbort = () => ac.abort(ctx.signal?.reason);
  ctx.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await ctx.fetch(...relayed(ctx, url, init, provider, ac.signal));
    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.text()).slice(0, 200);
      } catch {
        /* ignore */
      }
      throw new ProviderError(`${provider} ${res.status}${detail ? `: ${detail}` : ''}`, res.status, provider);
    }
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    if (ctx.signal?.aborted) throw e;
    const timeout = (e as Error)?.name === 'TimeoutError' || ac.signal.reason?.name === 'TimeoutError';
    throw new ProviderError(timeout ? `${provider} timeout` : `${provider} unreachable`, undefined, provider);
  } finally {
    clearTimeout(timer);
    ctx.signal?.removeEventListener('abort', onAbort);
  }
}

/** Our relay is resting until the month ends, to stay within the free plan (usage-meter.ts). */
export function isRelayPaused(e: unknown): boolean {
  return e instanceof ProviderError && e.status === 503 && /paused/.test(e.message);
}

export const RELAY_PAUSED_TEXT = 'התצוגה החיה נחה זמנית כדי שהאפליקציה תישאר חינמית לכולם. היא תחזור בקרוב.';
