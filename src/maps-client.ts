/**
 * Typed fetch wrappers for all Google Maps Platform REST APIs.
 *
 * Auth split:
 *   Legacy APIs (Static Maps, Street View, Geocoding, Elevation, Timezone)
 *     → ?key= query param
 *   New APIs (Places v1, Routes, Address Validation)
 *     → X-Goog-Api-Key header
 */

const MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY ?? '';

if (!MAPS_API_KEY) {
  console.warn('WARNING: GOOGLE_MAPS_API_KEY is not set. All API calls will fail.');
}

// ── Helpers ──────────────────────────────────────────────────────────────────

// Surface the API's own error message instead of a bare status code.
// `error.message` covers the newer APIs; `error_message` covers legacy ones (Geocoding).
function apiErrorMessage(raw: string): string {
  try {
    const j = JSON.parse(raw);
    return j.error?.message ?? j.error_message ?? raw.slice(0, 500);
  } catch {
    return raw.slice(0, 500);
  }
}

async function mapsGet(baseUrl: string, params: Record<string, string>): Promise<unknown> {
  const qs = new URLSearchParams({ ...params, key: MAPS_API_KEY });
  const res = await fetch(`${baseUrl}?${qs}`);
  const body = await res.text();
  if (!res.ok) throw new Error(`Maps API error (${res.status}): ${apiErrorMessage(body)}`);
  return JSON.parse(body);
}

async function mapsPost(
  url: string,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': MAPS_API_KEY,
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Maps API error (${res.status}): ${apiErrorMessage(text)}`);
  return JSON.parse(text);
}

async function mapsGetNew(
  baseUrl: string,
  params: Record<string, string>,
  extraHeaders: Record<string, string> = {},
): Promise<unknown> {
  const qs = new URLSearchParams(params);
  const res = await fetch(`${baseUrl}?${qs}`, {
    headers: {
      'X-Goog-Api-Key': MAPS_API_KEY,
      ...extraHeaders,
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Maps API error (${res.status}): ${apiErrorMessage(text)}`);
  return JSON.parse(text);
}

// ── URL builders (no network call) ───────────────────────────────────────────

export function buildStaticMapUrl(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) qs.set(k, v);
  }
  qs.set('key', MAPS_API_KEY);
  return `https://maps.googleapis.com/maps/api/staticmap?${qs}`;
}

export function buildStreetViewUrl(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) qs.set(k, v);
  }
  qs.set('key', MAPS_API_KEY);
  return `https://maps.googleapis.com/maps/api/streetview?${qs}`;
}

export function buildEmbedUrl(mode: string, params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) qs.set(k, v);
  }
  qs.set('key', MAPS_API_KEY);
  return `https://www.google.com/maps/embed/v1/${mode}?${qs}`;
}

// ── Maps APIs ─────────────────────────────────────────────────────────────────

export async function getElevation(
  params: Record<string, string>,
): Promise<unknown> {
  return mapsGet('https://maps.googleapis.com/maps/api/elevation/json', params);
}

// ── Geocoding / Timezone ──────────────────────────────────────────────────────

export async function geocode(params: Record<string, string>): Promise<unknown> {
  return mapsGet('https://maps.googleapis.com/maps/api/geocode/json', params);
}

export async function getTimezone(params: Record<string, string>): Promise<unknown> {
  return mapsGet('https://maps.googleapis.com/maps/api/timezone/json', params);
}

// ── Places API v1 (New) ───────────────────────────────────────────────────────

export async function getPlaceDetails(
  placeId: string,
  fieldMask: string,
  languageCode: string,
): Promise<unknown> {
  return mapsGetNew(
    `https://places.googleapis.com/v1/places/${placeId}`,
    { languageCode },
    { 'X-Goog-FieldMask': fieldMask },
  );
}

export async function textSearch(body: unknown, fieldMask: string): Promise<unknown> {
  return mapsPost(
    'https://places.googleapis.com/v1/places:searchText',
    body,
    { 'X-Goog-FieldMask': fieldMask },
  );
}

export async function nearbySearch(body: unknown, fieldMask: string): Promise<unknown> {
  return mapsPost(
    'https://places.googleapis.com/v1/places:searchNearby',
    body,
    { 'X-Goog-FieldMask': fieldMask },
  );
}

export async function autocomplete(body: unknown): Promise<unknown> {
  return mapsPost('https://places.googleapis.com/v1/places:autocomplete', body);
}

export async function getPlacePhotos(
  placeId: string,
  maxPhotos: number,
  maxWidthPx: number,
  maxHeightPx: number,
): Promise<unknown> {
  // 1. Fetch place details to get photo resource names
  const details = (await getPlaceDetails(
    placeId,
    'photos',
    'en',
  )) as { photos?: Array<{ name: string; authorAttributions?: Array<{ displayName: string }> }> };

  const photos = details.photos?.slice(0, maxPhotos) ?? [];

  // 2. Fetch each photo media URL (skipHttpRedirect=true → returns JSON with photoUri)
  const results = await Promise.all(
    photos.map(async (photo) => {
      const qs = new URLSearchParams({
        maxWidthPx: String(maxWidthPx),
        maxHeightPx: String(maxHeightPx),
        skipHttpRedirect: 'true',
        key: MAPS_API_KEY,
      });
      const res = await fetch(
        `https://places.googleapis.com/v1/${photo.name}/media?${qs}`,
        { headers: { 'X-Goog-Api-Key': MAPS_API_KEY } },
      );
      const text = await res.text();
      if (!res.ok) return null;
      const data = JSON.parse(text) as { photoUri?: string };
      return {
        uri: data.photoUri ?? '',
        attribution: photo.authorAttributions?.[0]?.displayName ?? '',
      };
    }),
  );

  return { photos: results.filter(Boolean) };
}

// ── Address Validation ────────────────────────────────────────────────────────

export async function validateAddress(body: unknown): Promise<unknown> {
  return mapsPost('https://addressvalidation.googleapis.com/v1:validateAddress', body);
}

// ── Routes API v2 ─────────────────────────────────────────────────────────────

export async function computeRoutes(body: unknown, fieldMask: string): Promise<unknown> {
  return mapsPost(
    'https://routes.googleapis.com/directions/v2:computeRoutes',
    body,
    { 'X-Goog-FieldMask': fieldMask },
  );
}

export async function computeRouteMatrix(body: unknown, fieldMask: string): Promise<unknown> {
  return mapsPost(
    'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix',
    body,
    { 'X-Goog-FieldMask': fieldMask },
  );
}

// ── Route Optimization ────────────────────────────────────────────────────────

export async function optimizeTours(projectId: string, body: unknown): Promise<unknown> {
  return mapsPost(
    `https://routeoptimization.googleapis.com/v1/projects/${projectId}:optimizeTours`,
    body,
  );
}

// ── Helpers for Routes API waypoint format ────────────────────────────────────

export function parseWaypoint(input: string): unknown {
  // If input looks like "lat,lng" use latLng, otherwise use address
  const latLngMatch = input.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);
  if (latLngMatch) {
    const latitude = parseFloat(latLngMatch[1]);
    const longitude = parseFloat(latLngMatch[2]);
    if (latitude < -90 || latitude > 90) throw new Error(`Invalid latitude: ${latitude} (must be -90..90)`);
    if (longitude < -180 || longitude > 180) throw new Error(`Invalid longitude: ${longitude} (must be -180..180)`);
    return { location: { latLng: { latitude, longitude } } };
  }
  return { address: input };
}
