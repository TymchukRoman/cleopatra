import { z } from 'zod';
import type { CapabilityState } from '@cleo/shared';
import { defineExtract, type ExtractSchema } from '../mcp/extract.js';

/**
 * What the sky is doing (ledger #151).
 *
 * Not in the morning, and not available as a condition — so "remind me to take
 * the washing in if rain is forecast" could not be expressed at all. It is the
 * single most-asked thing of any assistant and she had no answer.
 *
 * ## Why this is a capability and not a `fetch_page`
 *
 * A forecast read off a web page is untrusted prose that would have to cross
 * the D-02 boundary, and it changes layout without warning. Open-Meteo returns
 * *numbers* against a documented schema, needs no account, and is free for
 * personal use — so what crosses is a typed extract by construction rather
 * than by careful reading (Concerns §2).
 *
 * No key, so nothing to store; the only configuration is where the owner is,
 * and until they say, this reports `unconfigured` and the morning simply does
 * not mention weather (D-36).
 */

/** Open-Meteo's documented codes, grouped into the words a person uses. */
const CONDITIONS = [
  'clear', 'cloudy', 'fog', 'drizzle', 'rain', 'snow', 'showers', 'thunderstorm', 'unknown',
] as const;

export type Condition = (typeof CONDITIONS)[number];

export interface ForecastShape {
  condition: Condition;
  highC: number;
  lowC: number;
  /** Chance of rain, 0-100. */
  rainChance: number;
  windKph: number;
}

/**
 * Every field a number or an enum.
 *
 * Deliberately no `summary` string — the forecast is exactly the kind of
 * third-party text that would be convenient to pass straight through, and
 * exactly the smuggling channel `defineExtract` exists to refuse.
 */
export const ForecastExtract: ExtractSchema<ForecastShape> = defineExtract(
  'forecast',
  z.object({
    condition: z.enum(CONDITIONS),
    highC: z.number(),
    lowC: z.number(),
    rainChance: z.number(),
    windKph: z.number(),
  }),
);

/** WMO weather codes, as Open-Meteo documents them. */
export function conditionOf(code: number): Condition {
  if (code === 0 || code === 1) return 'clear';
  if (code === 2 || code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if (code >= 61 && code <= 67) return 'rain';
  if (code >= 71 && code <= 77) return 'snow';
  if (code >= 80 && code <= 82) return 'showers';
  // Bounded at 99: the WMO table ends there, and an open-ended `>= 95` called
  // any out-of-range number a thunderstorm — a confident wrong answer where
  // "unknown" was available.
  if (code >= 95 && code <= 99) return 'thunderstorm';
  return 'unknown';
}

/**
 * The forecast in a sentence, built only from typed fields.
 *
 * Every word here is ours; only the numbers and the enum came from outside.
 * That is what makes it safe to put in the morning.
 */
export function describeForecast(f: ForecastShape): string {
  const wet = f.rainChance >= 40 ? ` — ${Math.round(f.rainChance)}% chance of rain` : '';
  const windy = f.windKph >= 40 ? `, windy` : '';
  return `${f.condition}, ${Math.round(f.lowC)} to ${Math.round(f.highC)}°C${wet}${windy}.`;
}

/** Is it worth mentioning at all? Most days it is not. */
export function worthSaying(f: ForecastShape): boolean {
  return f.rainChance >= 40
    || f.condition === 'snow' || f.condition === 'thunderstorm'
    || f.windKph >= 40 || f.lowC <= 0 || f.highC >= 28;
}

export interface Where {
  latitude: number;
  longitude: number;
}

export class Weather {
  constructor(
    private readonly where: Where | null,
    private readonly doFetch: typeof fetch = fetch,
  ) {}

  capability(): CapabilityState {
    if (!this.where) {
      return { status: 'unconfigured', needs: ['weather.latitude', 'weather.longitude'] };
    }
    return { status: 'ready' };
  }

  /**
   * Today's forecast, or null.
   *
   * Never throws. A forecast service being down is not a reason for the
   * morning to fail — it is a reason for the morning not to mention weather.
   */
  /**
   * Sunrise and sunset, from the request already being made (D-135).
   *
   * Two extra fields on a call that happens anyway. Local times as the service
   * returns them, so no timezone arithmetic happens here — the one place this
   * would silently be an hour wrong for half the year.
   */
  async light(): Promise<{ sunrise: string; sunset: string } | null> {
    if (!this.where) return null;

    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', String(this.where.latitude));
    url.searchParams.set('longitude', String(this.where.longitude));
    url.searchParams.set('daily', 'sunrise,sunset');
    url.searchParams.set('forecast_days', '1');
    url.searchParams.set('timezone', 'auto');

    try {
      const res = await this.doFetch(url.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      const body = await res.json() as { daily?: { sunrise?: string[]; sunset?: string[] } };
      const sunrise = body.daily?.sunrise?.[0];
      const sunset = body.daily?.sunset?.[0];
      // Bounded hard: these are timestamps, and anything longer than one is not
      // a timestamp (Concerns §2).
      return sunrise && sunset && sunrise.length < 40 && sunset.length < 40
        ? { sunrise, sunset }
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Air quality, pollen and UV (D-134).
   *
   * A different Open-Meteo host and the same bargain: no account, documented
   * numbers, and a typed extract by construction rather than by careful reading.
   */
  async air(): Promise<AirShape | null> {
    if (!this.where) return null;

    const url = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
    url.searchParams.set('latitude', String(this.where.latitude));
    url.searchParams.set('longitude', String(this.where.longitude));
    url.searchParams.set('current',
      'european_aqi,uv_index,alder_pollen,birch_pollen,grass_pollen,ragweed_pollen');
    url.searchParams.set('timezone', 'auto');

    try {
      const res = await this.doFetch(url.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;

      const body = await res.json() as { current?: Record<string, unknown> };
      const now = body.current;
      if (!now) return null;

      const num = (key: string): number | null => {
        const value = Number(now[key]);
        return Number.isFinite(value) ? value : null;
      };

      // The worst of the pollens, because the owner reacts to one of them and
      // this cannot know which — reporting the highest is the safe direction.
      const pollens = ['alder_pollen', 'birch_pollen', 'grass_pollen', 'ragweed_pollen']
        .map(num)
        .filter((n): n is number => n !== null);

      const parsed = AirExtract.schema.safeParse({
        aqi: num('european_aqi'),
        pollen: pollens.length > 0 ? Math.max(...pollens) : null,
        uv: num('uv_index'),
      });
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async today(): Promise<ForecastShape | null> {
    if (!this.where) return null;

    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', String(this.where.latitude));
    url.searchParams.set('longitude', String(this.where.longitude));
    url.searchParams.set('daily',
      'weather_code,temperature_2m_max,temperature_2m_min,'
      + 'precipitation_probability_max,wind_speed_10m_max');
    url.searchParams.set('forecast_days', '1');
    url.searchParams.set('timezone', 'auto');

    try {
      const res = await this.doFetch(url.toString(), {
        // Not followed, for the reason D-69 gives: the owner is asking this
        // address, and a silent hop answers about a different one.
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;

      const body = await res.json() as { daily?: Record<string, unknown[]> };
      const daily = body.daily;
      if (!daily) return null;

      const first = (key: string): number => Number(daily[key]?.[0] ?? NaN);

      const parsed = ForecastExtract.schema.safeParse({
        condition: conditionOf(first('weather_code')),
        highC: first('temperature_2m_max'),
        lowC: first('temperature_2m_min'),
        rainChance: first('precipitation_probability_max'),
        windKph: first('wind_speed_10m_max'),
      });
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
}

/**
 * Air, pollen and the sun (D-134), and how much light is left (D-135).
 *
 * The same account-free API already being called serves air quality, pollen and
 * UV, and returns sunrise and sunset in the request `today()` was making anyway.
 * None of it was asked for — and for anybody with hay fever or a condition, that
 * is the part of the forecast that matters.
 *
 * ## It only speaks when there is something to say
 *
 * A line about air quality every single day is one nobody reads by March, and
 * then the day it matters is the day it gets skipped. Same instinct as
 * `worthSaying` for the forecast itself.
 */

export interface AirShape {
  /** European AQI. Higher is worse. */
  aqi: number | null;
  /** Grains per cubic metre, the worst of the pollens reported. */
  pollen: number | null;
  uv: number | null;
}

/**
 * Numbers only, like every other forecast field.
 *
 * Deliberately no `advice` string. The one thing air-quality APIs love to return
 * is a sentence of guidance, and a sentence is exactly the smuggling channel
 * `defineExtract` exists to refuse (Concerns §2).
 */
export const AirExtract: ExtractSchema<AirShape> = defineExtract(
  'air',
  z.object({
    aqi: z.number().nullable(),
    pollen: z.number().nullable(),
    uv: z.number().nullable(),
  }),
);

/** Above these, it is worth a sentence. Below, it is a Tuesday. */
const POOR_AIR = 60;
const HIGH_POLLEN = 3;
const BURNING_UV = 6;

/** What is worth saying about the air today, if anything. */
export function sayAir(air: AirShape): string | null {
  const parts: string[] = [];
  if (air.aqi !== null && air.aqi >= POOR_AIR) parts.push(`the air is poor (${Math.round(air.aqi)})`);
  if (air.pollen !== null && air.pollen >= HIGH_POLLEN) parts.push('pollen is high');
  if (air.uv !== null && air.uv >= BURNING_UV) parts.push(`UV is ${Math.round(air.uv)}`);

  // One sentence rather than three lines: they are all the same subject, and
  // three separate mentions of the outdoors reads as nagging.
  return parts.length === 0 ? null : `Outside: ${parts.join(', ')}.`;
}

/** Minutes between two local times, or null when either will not read. */
function minutesBetween(from: string, to: string): number | null {
  const a = Date.parse(from);
  const b = Date.parse(to);
  return Number.isNaN(a) || Number.isNaN(b) ? null : Math.round((b - a) / 60_000);
}

/**
 * When it gets dark, and how long is left (D-135).
 *
 * Silent through the long half of the year: "it gets dark at 21:40" in June is a
 * line nobody needs, and printing it daily is how the November one stops being
 * read. Silent after sunset too — the owner can see that it is dark.
 */
export function sayDaylight(sunrise: string, sunset: string, now: string): string | null {
  const dayLength = minutesBetween(sunrise, sunset);
  const left = minutesBetween(now, sunset);
  if (dayLength === null || left === null) return null;

  // Already dark, or a day long enough that nobody is counting.
  if (left <= 0 || dayLength > 13 * 60) return null;

  const at = sunset.slice(11, 16);
  if (left > 3 * 60) return `Dark at ${at}.`;

  const hours = Math.floor(left / 60);
  const minutes = left % 60;
  const span = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
  return `Dark at ${at} — ${span} of light left.`;
}
