import { isOnSpaceWifi, requestIp, wifiVerdict } from './wifi-presence';

describe('isOnSpaceWifi', () => {
  const now = new Date('2026-12-20T10:00:00Z');
  const seenAt = new Date('2026-12-20T09:58:00Z');
  const base = { spaceIp: '41.225.109.196', seenAt, now };

  it('says yes only for the space address', () => {
    expect(isOnSpaceWifi({ ...base, ip: '41.225.109.196' })).toBe(true);
    expect(isOnSpaceWifi({ ...base, ip: '197.22.74.208' })).toBe(false);
  });

  it('says no when the address is old', () => {
    const old = new Date('2026-12-20T09:49:59Z');
    expect(isOnSpaceWifi({ ...base, seenAt: old, ip: '41.225.109.196' })).toBe(false);
  });

  it('says no when anything is unknown', () => {
    expect(isOnSpaceWifi({ ...base, ip: null })).toBe(false);
    expect(isOnSpaceWifi({ ...base, spaceIp: null, ip: '41.225.109.196' })).toBe(false);
    expect(isOnSpaceWifi({ ...base, seenAt: null, ip: '41.225.109.196' })).toBe(false);
    expect(isOnSpaceWifi({ now })).toBe(false);
  });
});

describe('wifiVerdict', () => {
  const now = new Date('2026-12-20T10:00:00Z');
  const seenAt = new Date('2026-12-20T09:58:00Z');
  const base = { spaceIp: '41.225.109.196', seenAt, now };

  it('lets the space IP through and tags or blocks the others', () => {
    expect(wifiVerdict({ ...base, mode: 'BLOCK', ip: '41.225.109.196' })).toBe('ok');
    expect(wifiVerdict({ ...base, mode: 'NOTE', ip: '197.22.74.208' })).toBe('tag');
    expect(wifiVerdict({ ...base, mode: 'BLOCK', ip: '197.22.74.208' })).toBe('block');
    expect(wifiVerdict({ ...base, mode: 'OFF', ip: '197.22.74.208' })).toBe('ok');
  });

  it('never blocks when the reception PC has not reported lately', () => {
    const stale = new Date('2026-12-20T09:40:00Z');
    expect(wifiVerdict({ ...base, seenAt: stale, mode: 'BLOCK', ip: '1.2.3.4' })).toBe('ok');
    expect(wifiVerdict({ mode: 'BLOCK', ip: '1.2.3.4', now })).toBe('ok');
  });

  it('reads X-Real-IP, not the client-controlled X-Forwarded-For', () => {
    expect(
      requestIp({ headers: { 'x-real-ip': '41.225.109.196', 'x-forwarded-for': '9.9.9.9' } }),
    ).toBe('41.225.109.196');
    expect(requestIp({ headers: {}, ip: '::ffff:127.0.0.1' })).toBe('127.0.0.1');
  });
});
