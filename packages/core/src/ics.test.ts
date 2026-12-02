import { describe, expect, it } from 'vitest';
import { icsEvent } from './ics.ts';

describe('calendar event', () => {
  it('writes an event with a reminder, escaped and folded', () => {
    const ics = icsEvent(
      { uid: 'leave-1@nadav-maps', title: 'לצאת לתל אביב, עכשיו\; בזמן', start: new Date('2026-12-03T06:20:00Z'), end: new Date('2026-12-03T07:00:00Z'), alarmMin: 10, location: 'רחוב הרצל 1, תל אביב' },
      new Date('2026-12-02T20:00:00Z'),
    );
    expect(ics).toContain('DTSTART:20261203T062000Z\r\n');
    expect(ics).toContain('TRIGGER:-PT10M');
    expect(ics.replace(/\r\n /g, '')).toContain('SUMMARY:לצאת לתל אביב\\, עכשיו\\; בזמן');
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});
