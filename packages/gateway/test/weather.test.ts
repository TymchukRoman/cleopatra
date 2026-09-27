import { describe, it, expect } from 'vitest';
import {
  Weather, conditionOf, describeForecast, worthSaying, ForecastExtract,
} from '../src/capabilities/weather.js';

/**
 * What the sky is doing (ledger #151).
 *
 * Not in the morning and not available as a condition, so "remind me to take
 * the washing in if rain is forecast" could not be expressed at all.
 *
 * A forecast read off a web page would be untrusted prose crossing the D-02
 * boundary. Open-Meteo returns numbers against a documented schema, so what
 * crosses is a typed extract by construction — and the tests below are mostly
 * about keeping it that way.
 */

const ok = (daily: Record<string, unknown[]>) =>
  (async () => new Response(JSON.stringify({ daily }), { status: 200 })) as unknown as typeof fetch;

const HERE = { latitude: 50.45, longitude: 30.52 };

const DAY = {
  weather_code: [61],
  temperature_2m_max: [18.4],
  temperature_2m_min: [9.1],
  precipitation_probability_max: [70],
  wind_speed_10m_max: [12],
};

describe('reading the codes', () => {
  it('maps the WMO codes onto words a person uses', () => {
    expect(conditionOf(0)).toBe('clear');
    expect(conditionOf(3)).toBe('cloudy');
    expect(conditionOf(63)).toBe('rain');
    expect(conditionOf(73)).toBe('snow');
    expect(conditionOf(95)).toBe('thunderstorm');
  });

  it('says unknown rather than guessing at a code it does not have', () => {
    expect(conditionOf(999)).toBe('unknown');
  });
});

describe('fetching it', () => {
  it('returns a typed forecast', async () => {
    const out = await new Weather(HERE, ok(DAY)).today();
    expect(out).toMatchObject({ condition: 'rain', highC: 18.4, rainChance: 70 });
  });

  it('reports unconfigured with nowhere to look, and fetches nothing', async () => {
    const weather = new Weather(null, (() => {
      throw new Error('should not have been called');
    }) as unknown as typeof fetch);
    expect(weather.capability().status).toBe('unconfigured');
    expect(await weather.today()).toBeNull();
  });

  it('returns null rather than throwing when the service is down', async () => {
    /**
     * A forecast service being down is not a reason for the morning to fail —
     * it is a reason for the morning not to mention weather (D-36).
     */
    const down = (async () => new Response('', { status: 503 })) as unknown as typeof fetch;
    expect(await new Weather(HERE, down).today()).toBeNull();

    const broken = (async () => { throw new Error('network'); }) as unknown as typeof fetch;
    expect(await new Weather(HERE, broken).today()).toBeNull();
  });

  it('returns null on a response that does not fit the schema', async () => {
    const odd = ok({ weather_code: ['sunny' as unknown as number] });
    expect(await new Weather(HERE, odd).today()).toBeNull();
  });

  it('has no free-text field anywhere in the extract', () => {
    /**
     * The forecast is exactly the kind of third-party text it would be
     * convenient to pass straight through, and exactly the smuggling channel
     * the schema exists to refuse (Concerns §2).
     */
    const shape = (ForecastExtract.schema as unknown as {
      def: { shape: Record<string, unknown> };
    }).def.shape;
    expect(Object.keys(shape).sort())
      .toEqual(['condition', 'highC', 'lowC', 'rainChance', 'windKph']);
  });
});

describe('saying it', () => {
  const base = { condition: 'clear' as const, highC: 18, lowC: 9, rainChance: 5, windKph: 8 };

  it('reads as a sentence, built only from the typed fields', () => {
    expect(describeForecast({ ...base, condition: 'rain', rainChance: 70 }))
      .toBe('rain, 9 to 18°C — 70% chance of rain.');
  });

  it('leaves the rain clause out when rain is unlikely', () => {
    expect(describeForecast(base)).toBe('clear, 9 to 18°C.');
  });

  it('says nothing on an ordinary day', () => {
    // Weather in the morning every day is furniture; weather when it matters
    // is a reason to read the morning.
    expect(worthSaying(base)).toBe(false);
  });

  it('speaks up for rain, snow, storms, wind and extremes', () => {
    expect(worthSaying({ ...base, rainChance: 60 })).toBe(true);
    expect(worthSaying({ ...base, condition: 'snow' })).toBe(true);
    expect(worthSaying({ ...base, windKph: 55 })).toBe(true);
    expect(worthSaying({ ...base, lowC: -2 })).toBe(true);
    expect(worthSaying({ ...base, highC: 31 })).toBe(true);
  });
});
