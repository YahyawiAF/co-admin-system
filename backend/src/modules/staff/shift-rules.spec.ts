import { authorize, normalizePermissions } from './permissions';
import { autoEndAt, dayOpen, shiftMinutes, shiftPay, tunisDbDay, tunisWeekMonthStart, withinRest } from './shift-rules';

/** A Tunis wall-clock time (UTC+1), whatever the machine's time zone. */
const tn = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(Date.UTC(y, mo, d, h - 1, mi));

describe('shift rules', () => {
  const monday = tn(2026, 11, 21, 10);
  const sunday = tn(2026, 11, 20, 10);

  it('weekly days, with one-day exceptions on top', () => {
    const monToSat = [1, 2, 3, 4, 5, 6];
    expect(dayOpen(monToSat, null, monday)).toBe(true);
    expect(dayOpen(monToSat, null, sunday)).toBe(false);
    expect(dayOpen(monToSat, true, sunday)).toBe(true);
    expect(dayOpen(monToSat, false, monday)).toBe(false);
    // freeStart opens any day, but « Fermer » still wins
    expect(dayOpen(monToSat, null, sunday, true)).toBe(true);
    expect(dayOpen(monToSat, false, sunday, true)).toBe(false);
  });

  it('hours from start to end', () => {
    const start = tn(2026, 11, 21, 9, 2);
    const end = tn(2026, 11, 21, 17, 32);
    expect(shiftMinutes(start, end)).toBe(510);
    expect(shiftMinutes(end, start)).toBe(0);
  });

  it('pay per hour or per shift', () => {
    expect(shiftPay('HOUR', 4, 450)).toBe(30);
    expect(shiftPay('HOUR', 4, 222)).toBe(14.8);
    expect(shiftPay('SHIFT', 25, 600)).toBe(25);
  });

  it('Tunis day on a UTC server', () => {
    // 00:30 Tunis on Tuesday 22 = 23:30 UTC on Monday 21
    const lateNight = tn(2026, 11, 22, 0, 30);
    expect(dayOpen([2], null, lateNight)).toBe(true);
    expect(tunisDbDay(lateNight)).toEqual(new Date(Date.UTC(2026, 11, 22)));
    const { week, month } = tunisWeekMonthStart(tn(2026, 11, 20, 10));
    expect(week).toEqual(tn(2026, 11, 14));
    expect(month).toEqual(tn(2026, 11, 1));
  });

  it('auto end at closing time, after midnight too', () => {
    const hours = { closeHour: 25, alwaysOpen: false };
    expect(autoEndAt(tn(2026, 11, 21, 9), hours)).toEqual(tn(2026, 11, 22, 1));
    expect(autoEndAt(tn(2026, 11, 22, 0, 30), hours)).toEqual(tn(2026, 11, 22, 1));
    expect(autoEndAt(tn(2026, 11, 21, 9), { closeHour: 22, alwaysOpen: false })).toEqual(
      tn(2026, 11, 21, 22),
    );
    expect(autoEndAt(tn(2026, 11, 21, 9), { closeHour: 22, alwaysOpen: true })).toBeNull();
  });
});

it('any staff may send the space address, but not change the Wi-Fi mode', () => {
  const none = normalizePermissions({});
  expect(authorize(none, 'POST', '/organizations/space-wifi/beat').allowed).toBe(true);
  expect(authorize(none, 'PATCH', '/organizations/space-wifi').allowed).toBe(false);
});

describe('withinRest', () => {
  const ended = new Date('2027-01-01T18:20:00Z'); // 19:20 in Tunis
  it('a tab left open does not start a shift at midnight', () => {
    expect(withinRest(ended, new Date('2027-01-01T23:20:00Z'))).toBe(true);
  });
  it('the next morning starts normally, even after an end at 1:00', () => {
    expect(withinRest(ended, new Date('2027-01-02T06:30:00Z'))).toBe(false);
    expect(withinRest(new Date('2027-01-02T00:00:00Z'), new Date('2027-01-02T06:30:00Z'))).toBe(false);
  });
});
