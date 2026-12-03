import { mapillaryNearUrl, parseStreetImages, type LngLat, type StreetImage } from '@nm/core';
import { getJson, ProviderError, type ToolContext } from '../define.ts';

export const MAPILLARY_NO_TOKEN = 'תמונות רחוב לא הוגדרו כאן (חסר טוקן Mapillary).';

/** Street-level photos near a point, nearest first. The token never appears in errors. */
export async function streetImagesNear(ctx: ToolContext, at: LngLat, radiusM: number, limit: number): Promise<StreetImage[]> {
  const token = ctx.config.mapillaryToken;
  if (!token) throw new ProviderError(MAPILLARY_NO_TOKEN, 503, 'mapillary');
  try {
    const data = await getJson<{ data?: Parameters<typeof parseStreetImages>[0]['data'] }>(ctx, mapillaryNearUrl(token, at, radiusM, Math.min(50, limit * 2)), {}, 'mapillary', 10000);
    return parseStreetImages(data, at).slice(0, limit);
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    throw new ProviderError(e.status === 401 || e.status === 403 ? 'טוקן Mapillary לא תקין.' : 'שירות תמונות הרחוב לא זמין כרגע.', e.status, 'mapillary');
  }
}
