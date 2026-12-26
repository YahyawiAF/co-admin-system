// Jest here has no path aliases; these are not part of what is tested.
jest.mock('database/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('common/dtos/PaginatedOutputDto', () => ({}), { virtual: true });
jest.mock('@/exceptions', () => ({ ErrorCode: {}, GeneralException: class extends Error {} }), { virtual: true });
jest.mock('./entities/journal.entity', () => ({ JournalEntity: class {} }));

import { MobileService } from '../mobile/mobile.service';
import { JournalService } from './journal.service';

/** Guest « TEST A-10 » on G-2, other guests on A-1 and A-10, in a tiny in-memory database. */
async function setup() {
  let seats: Record<string, any>[] = [];
  const events: Record<string, any>[] = [];
  const journals: Record<string, any>[] = [
    { id: 'j1', memberID: null, isAnonymous: true, guestName: 'TEST A-10', leaveTime: null, registredTime: new Date() },
  ];
  const matches = (row: any, where: any) => Object.entries(where).every(([k, v]) => row[k] === v);
  const prisma: any = {
    seat: { findMany: async ({ where }: any) => [{ label: where.label, spaceId: 's1' }] },
    seatBooking: {
      findFirst: async ({ where }: any) => seats.find((s) => matches(s, where)) ?? null,
      findMany: async ({ where }: any) => seats.filter((s) => matches(s, where)),
      create: async ({ data }: any) => {
        seats.push({ isPermanent: false, ...data });
        return data;
      },
      updateMany: async ({ where, data }: any) =>
        seats.filter((s) => matches(s, where)).forEach((s) => Object.assign(s, data)),
      deleteMany: async ({ where }: any) => {
        const ids = where.id?.in;
        seats = seats.filter((s) => !(ids ? ids.includes(s.id) : matches(s, where)));
      },
    },
    opsEvent: {
      create: async ({ data }: any) => events.push(data),
      findFirst: async ({ where }: any) => events.find((e) => matches(e, where)) ?? null,
    },
    journal: {
      findUnique: async ({ where }: any) => {
        const row = journals.find((j) => j.id === where.id);
        return row ? { ...row } : null;
      },
      findFirst: async () => null,
      update: async ({ where, data }: any) => Object.assign(journals.find((j) => j.id === where.id)!, data),
      delete: async ({ where }: any) => journals.splice(journals.findIndex((j) => j.id === where.id), 1),
    },
    member: { findUnique: async () => ({ id: 'm1' }) },
  };
  prisma.$transaction = (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma));
  const gateway: any = { sendMemberStatusChanged: jest.fn(), sendTableUpdates: jest.fn() };
  const mobile = new MobileService(prisma, {} as any, gateway, {} as any, {} as any, {} as any);
  await mobile.bookAnonymousSeat('A-1', 'other1');
  await mobile.bookAnonymousSeat('A-10', 'other2');
  await mobile.bookAnonymousSeat('G-2', 'j1');
  return {
    service: new JournalService(prisma, gateway, { enqueue: jest.fn() } as any),
    seat: (label: string) => seats.find((s) => s.seatId === label)!,
    taken: () => seats.map((s) => s.seatId),
  };
}

describe('seat of a guest visit', () => {
  it('deleting the visit frees its seat and only its seat', async () => {
    const { service, taken } = await setup();
    await service.remove('j1');
    expect(taken()).toEqual(['A-1', 'A-10']);
  });

  it('follows the guest to another seat', async () => {
    const { service, seat, taken } = await setup();
    seat('G-2').seatId = 'G-3';
    await service.remove('j1');
    expect(taken()).toEqual(['A-1', 'A-10']);
  });

  it('keeps the seat when a member has taken it over', async () => {
    const { service, seat, taken } = await setup();
    seat('G-2').memberId = 'm2';
    await service.remove('j1');
    expect(taken()).toEqual(['A-1', 'A-10', 'G-2']);
  });

  it('is freed at departure', async () => {
    const { service, taken } = await setup();
    await service.update('j1', { leaveTime: new Date() } as any);
    expect(taken()).toEqual(['A-1', 'A-10']);
  });

  it('is freed at departure after the guest became a member', async () => {
    const { service, seat, taken } = await setup();
    await service.linkMember('j1', 'm1');
    expect(seat('G-2').memberId).toBe('m1');
    await service.update('j1', { leaveTime: new Date() } as any);
    expect(taken()).toEqual(['A-1', 'A-10']);
  });
});
