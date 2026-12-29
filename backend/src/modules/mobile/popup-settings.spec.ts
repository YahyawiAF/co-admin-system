// Jest here has no `database/*` path alias; the settings only need the type.
jest.mock('database/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });

import {
  DEFAULT_POPUPS,
  mergePopupSettings,
  parsePopupSettings,
  popupSettingsForMember,
  updatePopupSettings,
} from './popup-settings';

const ids = (s: { items: { id: string }[] }) => s.items.map((i) => i.id);

describe('parsePopupSettings', () => {
  it('gives the defaults when nothing usable is saved', () => {
    for (const raw of [null, undefined, 'x', 3, [], {}, { items: 'x' }]) {
      expect(parsePopupSettings(raw)).toEqual(DEFAULT_POPUPS);
    }
    expect(DEFAULT_POPUPS).toEqual({
      arrival: true,
      maxPerVisit: 2,
      items: [
        { id: 'tarif', on: true },
        { id: 'reward', on: true },
        { id: 'source', on: false },
        { id: 'install', on: false },
        { id: 'profile', on: true },
      ],
    });
  });

  it('keeps the saved order and drops unknown and double rows', () => {
    const s = parsePopupSettings({
      arrival: false,
      maxPerVisit: 0,
      items: [{ id: 'profile', on: false }, { id: 'hack', on: true }, null, { id: 'profile', on: true }, { id: 'source', on: true }],
    });
    expect(s.arrival).toBe(false);
    expect(s.maxPerVisit).toBe(0);
    expect(ids(s)).toEqual(['profile', 'source', 'tarif', 'reward', 'install']);
    expect(s.items[0].on).toBe(false);
    expect(s.items[1].on).toBe(true);
  });

  it('replaces wrong values by their default', () => {
    for (const maxPerVisit of [-1, 6, 1.5, '3', null]) {
      expect(parsePopupSettings({ maxPerVisit }).maxPerVisit).toBe(2);
    }
    expect(parsePopupSettings({ arrival: 'no' }).arrival).toBe(true);
    const s = parsePopupSettings({ items: [{ id: 'source', on: 'yes' }, { id: 'tarif' }] });
    expect(s.items.slice(0, 2)).toEqual([{ id: 'source', on: false }, { id: 'tarif', on: true }]);
  });
});

describe('mergePopupSettings', () => {
  it('changes only what is sent', () => {
    expect(mergePopupSettings(DEFAULT_POPUPS, { maxPerVisit: 5 })).toEqual({ ...DEFAULT_POPUPS, maxPerVisit: 5 });
    expect(mergePopupSettings(DEFAULT_POPUPS, { arrival: false }).arrival).toBe(false);
    const items = [...DEFAULT_POPUPS.items].reverse();
    expect(mergePopupSettings(DEFAULT_POPUPS, { items }).items).toEqual(items);
  });

  it('refuses wrong input', () => {
    const bad = [
      null,
      [],
      { arrival: 'yes' },
      { maxPerVisit: 6 },
      { maxPerVisit: -1 },
      { maxPerVisit: '2' },
      { items: [] },
      { items: DEFAULT_POPUPS.items.slice(1) },
      { items: DEFAULT_POPUPS.items.map(() => ({ id: 'tarif', on: true })) },
      { items: DEFAULT_POPUPS.items.map((i) => ({ id: i.id, on: 1 })) },
    ];
    for (const body of bad) expect(() => mergePopupSettings(DEFAULT_POPUPS, body)).toThrow();
  });
});

describe('popup settings storage', () => {
  it("reads the member's own space and saves for the admin's space", async () => {
    const saved: { popupSettings: unknown } = { popupSettings: null };
    const findFirst = jest.fn(async () => saved);
    const prisma = {
      member: { findUnique: async () => ({ organizationId: 'org1' }) },
      facility: {
        findFirst,
        findUniqueOrThrow: async () => saved,
        update: async ({ data }: { data: object }) => Object.assign(saved, data),
      },
    } as never;
    await updatePopupSettings(prisma, 'f1', { arrival: false });
    expect((await popupSettingsForMember(prisma, 'm1')).arrival).toBe(false);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org1' } }));
  });
});
