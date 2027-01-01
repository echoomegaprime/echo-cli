import { describe, expect, it } from 'vitest';
import { BotsError, parseBotCreate, parseBotSchedule, parseBotUpdate } from '../src/prime/bots.js';

const base = { at: '09:00', tz: 'UTC' };
const badRequest = expect.objectContaining({ status: 400 });
const create = (schedule: unknown) =>
  parseBotCreate({ name: 'Reminder', agent: 'calendar', schedule }, 0);

const impossible = [
  { monthdays: [30], months: [2] },
  { monthdays: [30, 31], months: [2] },
  { monthdays: [31], months: [4] },
  { monthdays: [31], months: [4, 6, 9, 11] },
  { monthdays: [31], months: [2, 4] },
];

const possible = [
  { monthdays: [31], months: [2, 3] },
  { monthdays: [31, 15], months: [2] },
  { monthdays: [29], months: [2] },
  { monthdays: [30], months: [11, 2] },
  { monthdays: [30], months: [4, 6, 9, 11] },
  { monthdays: [31], months: [1, 3, 5, 7, 8, 10, 12] },
];

describe('calendar bot schedule dates', () => {
  it.each(impossible)('refuses days $monthdays in months $months', (dates) => {
    const schedule = { ...base, ...dates };
    expect(() => parseBotSchedule(schedule)).toThrow(BotsError);
    expect(() => parseBotSchedule(schedule)).toThrow(badRequest);
    expect(() => create(schedule)).toThrow(badRequest);
    expect(() => parseBotUpdate({ schedule })).toThrow(badRequest);
  });

  it.each(possible)('accepts days $monthdays in months $months unchanged', (dates) => {
    const schedule = { ...base, ...dates };
    const accepted = { ...schedule, missed: 'skip' };
    expect(parseBotSchedule(schedule)).toEqual(accepted);
    expect(create(schedule).schedule).toEqual(accepted);
    expect(parseBotUpdate({ schedule }).schedule).toEqual(accepted);
  });

  it('accepts every month day when no months are given', () => {
    for (let day = 1; day <= 31; day++) {
      const schedule = { ...base, monthdays: [day] };
      expect(parseBotSchedule(schedule)).toEqual({ ...schedule, missed: 'skip' });
    }
  });

  it('keeps an explicit missed policy', () => {
    const schedule = { ...base, monthdays: [29], months: [2], missed: 'once' };
    expect(parseBotSchedule(schedule)).toEqual(schedule);
  });

  it('still refuses days and months outside their ranges', () => {
    for (const dates of [
      { monthdays: [0] },
      { monthdays: [32] },
      { monthdays: [1], months: [0] },
      { monthdays: [1], months: [13] },
    ]) {
      expect(() => parseBotSchedule({ ...base, ...dates })).toThrow(badRequest);
    }
  });

  it('leaves the other schedule kinds alone', () => {
    for (const schedule of [
      { cron: '0 9 30 2 *', tz: 'UTC', missed: 'skip' },
      { ...base, weekdays: [1, 5], missed: 'skip' },
      { every_s: 3600 },
      { once_at: '2028-02-29T10:00', tz: 'UTC', missed: 'skip' },
    ]) {
      expect(parseBotSchedule(schedule)).toEqual(schedule);
    }
  });
});
