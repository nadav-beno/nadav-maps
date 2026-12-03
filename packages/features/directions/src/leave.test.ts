import { describe, expect, it } from 'vitest';
import { leaveBy } from './leave.tsx';

describe('when to leave', () => {
  const arrive = Date.parse('2026-12-03T07:00:00Z');

  it('without traffic: arrival minus the usual time', async () => {
    const r = await leaveBy(arrive, 1800, null);
    expect(r).toEqual({ departMs: arrive - 1800_000, durationS: 1800, traffic: false });
  });

  it('with traffic: uses the time expected for that departure', async () => {
    const est = async (dep: number) => (dep < Date.parse('2026-12-03T06:00:00Z') ? 2400 : 3000);
    const r = await leaveBy(arrive, 1800, est);
    expect(r).toMatchObject({ durationS: 3000, traffic: true });
    expect(new Date(r.departMs).toISOString()).toBe('2026-12-03T06:10:00.000Z');
  });

  it('at the edge of the rush hour, picks the safer (longer) time', async () => {
    // Rush hour: leaving before 06:20 takes 40 minutes, later 50.
    const calls: number[] = [];
    const est = async (dep: number) => {
      calls.push(dep);
      return dep < Date.parse('2026-12-03T06:20:00Z') ? 2400 : 3000;
    };
    const r = await leaveBy(arrive, 1800, est);
    expect(r.traffic).toBe(true);
    expect(r.durationS).toBe(3000);
    expect(new Date(r.departMs).toISOString()).toBe('2026-12-03T06:10:00.000Z');
    expect(calls.length).toBeLessThanOrEqual(3);
  });

  it('falls back to the usual time when traffic does not answer', async () => {
    const r = await leaveBy(arrive, 1200, async () => null);
    expect(r).toMatchObject({ durationS: 1200, traffic: false });
  });
});
