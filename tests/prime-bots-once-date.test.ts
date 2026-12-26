import { describe, expect, it } from 'vitest';
import { BotsError, parseBotCreate, parseBotSchedule, parseBotUpdate } from '../src/prime/bots.js';

const invalidDates = ['2026-02-30T10:00', '2027-02-29T10:00', '2026-04-31T10:00', '2026-11-31T23:59'];

describe('one-time bot schedule dates', () => {
  it('rejects dates whose day does not exist in the specified month and year', () => {
    for (const once_at of invalidDates) {
      expect(() => parseBotSchedule({ once_at, tz: 'UTC' })).toThrow(BotsError);
      expect(() => parseBotSchedule({ once_at, tz: 'UTC' })).toThrow(expect.objectContaining({ status: 400 }));
    }
  });

  it('rejects impossible one-time dates in create and update requests', () => {
    for (const once_at of invalidDates) {
      const schedule = { once_at, tz: 'America/Chicago' };
      expect(() => parseBotCreate({ name: 'Reminder', agent: 'calendar', schedule }, 0)).toThrow(expect.objectContaining({ status: 400 }));
      expect(() => parseBotUpdate({ schedule })).toThrow(expect.objectContaining({ status: 400 }));
    }
  });

  it('accepts real dates exactly and defaults missed to skip', () => {
    for (const once_at of ['2028-02-29T10:00', '2026-04-30T00:00', '2026-12-31T23:59']) {
      expect(parseBotSchedule({ once_at, tz: 'Pacific/Kiritimati' })).toEqual({ once_at, tz: 'Pacific/Kiritimati', missed: 'skip' });
    }
    expect(parseBotSchedule({ once_at: '2028-02-29T10:00', tz: 'UTC', missed: 'once' })).toEqual({ once_at: '2028-02-29T10:00', tz: 'UTC', missed: 'once' });
  });
});
