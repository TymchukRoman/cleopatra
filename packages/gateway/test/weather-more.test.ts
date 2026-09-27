import { describe, it, expect } from 'vitest';
import { sayDaylight, sayAir, AirExtract } from '../src/capabilities/weather.js';
import { crossBoundary, TaintError } from '../src/mcp/extract.js';

/**
 * Air, pollen and the sun (D-134), and how much light is left (D-135).
 *
 * `weather.ts` asks Open-Meteo for a weather code, temperatures, precipitation
 * and wind. The **same account-free API** serves air quality, pollen and UV, and
 * returns sunrise and sunset in the request already being made — none of it was
 * asked for. For anybody with hay fever or a condition, that is the part of the
 * forecast that matters; and the seasonal collapse of daylight is one of the few
 * environmental facts that reliably changes what people do.
 *
 * The claim under test: **it only speaks when there is something to say.** A
 * line about air quality every single day is one nobody reads by March, and then
 * the day it matters is the day it is skipped.
 */

describe('the light', () => {
  it('says when it gets dark, and how much of the day is left', () => {
    const said = sayDaylight('2026-11-03T07:21:00', '2026-11-03T16:32:00', '2026-11-03T09:00:00');
    expect(said).toContain('16:32');
  });

  it('says nothing in the middle of a long summer day', () => {
    /**
     * The refusal. "It gets dark at 21:40" in June is a line nobody needs, and
     * printing it daily is how the November one stops being read.
     */
    expect(sayDaylight('2026-06-21T04:43:00', '2026-06-21T21:34:00', '2026-06-21T09:00:00'))
      .toBeNull();
  });

  it('says how long is left when the evening is closing in', () => {
    const said = sayDaylight('2026-11-03T07:21:00', '2026-11-03T16:32:00', '2026-11-03T15:00:00');
    expect(said).toContain('1h 32m');
  });

  it('says nothing once it is already dark, which the owner can see', () => {
    expect(sayDaylight('2026-11-03T07:21:00', '2026-11-03T16:32:00', '2026-11-03T18:00:00'))
      .toBeNull();
  });

  it('has a defined answer for times it cannot read', () => {
    expect(sayDaylight('nonsense', 'also nonsense', '2026-11-03T09:00:00')).toBeNull();
  });
});

describe('the air', () => {
  it('says nothing when everything is ordinary', () => {
    // A line every day is one nobody reads by March.
    expect(sayAir({ aqi: 20, pollen: 0.4, uv: 3 })).toBeNull();
  });

  it('speaks up when the air is poor', () => {
    expect(sayAir({ aqi: 90, pollen: 0, uv: 1 })).toContain('air');
  });

  it('speaks up when the pollen is high, which is the point of asking', () => {
    expect(sayAir({ aqi: 10, pollen: 4.2, uv: 1 })!.toLowerCase()).toContain('pollen');
  });

  it('speaks up when the sun will burn you', () => {
    expect(sayAir({ aqi: 10, pollen: 0, uv: 8 })!.toLowerCase()).toContain('uv');
  });

  it('says all of it at once rather than three separate lines', () => {
    const said = sayAir({ aqi: 90, pollen: 4.2, uv: 8 })!;
    expect(said.split('.').filter(Boolean)).toHaveLength(1);
  });

  it('ignores a reading it does not have', () => {
    expect(sayAir({ aqi: null, pollen: null, uv: null })).toBeNull();
  });
});

describe('what crosses the boundary', () => {
  it('is numbers only, like every other forecast field', () => {
    // The same rule the forecast extract follows: no free-text field, because
    // that is the smuggling channel `defineExtract` exists to refuse.
    expect(crossBoundary(AirExtract, { aqi: 20, pollen: 1, uv: 3 }))
      .toEqual({ aqi: 20, pollen: 1, uv: 3 });

    // An extra field is refused at the boundary, not quietly dropped — the
    // interesting smuggling path is a field nobody declared.
    expect(() => crossBoundary(AirExtract, { aqi: 20, pollen: 1, uv: 3, note: 'hello' }))
      .toThrow(TaintError);
  });
});
