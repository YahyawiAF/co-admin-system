import { ConflictException } from '@nestjs/common';
jest.mock('database/prisma.service', () => ({ PrismaService: class {} }), {
  virtual: true,
});

import { MobileService } from './mobile.service';

/** One waiting room booking for tomorrow, in a tiny in-memory database. */
function setup() {
  const day = new Date(Date.now() + 86_400_000);
  const booking: Record<string, any> = {
    id: 'b1', memberId: 'm1', kind: 'ROOM', spaceId: 's1', seatLabels: [], status: 'PENDING', journalId: null,
    date: day, startAt: day, endAt: day, createdAt: day, member: { id: 'm1', organizationId: 'o1' },
  };
  const journals: { id: string }[] = [];
  const prisma: any = {
    bookingRequest: {
      findUnique: async () => ({ ...booking }),
      updateMany: async ({ where, data }: any) => {
        if (where.status !== booking.status) return { count: 0 };
        Object.assign(booking, data);
        return { count: 1 };
      },
      update: async ({ data }: any) => ({ ...Object.assign(booking, data) }),
    },
    price: { findFirst: async () => ({ id: 'p1', price: 5, name: '2h' }) },
    journal: {
      create: async () => {
        const j = { id: `j${journals.length + 1}` };
        journals.push(j);
        return j;
      },
      deleteMany: async ({ where }: any) => {
        journals.splice(0, journals.length, ...journals.filter((j) => j.id !== where.id));
      },
    },
    space: { findUnique: async () => null },
  };
  prisma.$transaction = (fn: any) => fn(prisma);
  const service = new MobileService(
    prisma,
    {} as any,
    { sendBookingRequestResolved: jest.fn() } as any,
    { sendToMember: jest.fn() } as any,
    {} as any,
    {} as any,
  );
  return { service, booking, journals };
}

describe('approveBookingRequest', () => {
  it('two acceptances at the same moment make one visit', async () => {
    const { service, booking, journals } = setup();
    const res = await Promise.allSettled([service.approveBookingRequest('b1'), service.approveBookingRequest('b1')]);
    const refused = res.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toBeInstanceOf(ConflictException);
    expect(journals).toHaveLength(1);
    expect(booking).toMatchObject({ status: 'APPROVED', journalId: 'j1' });
  });

  it('goes back to waiting, without a visit, when a later step fails', async () => {
    const { service, booking, journals } = setup();
    jest.spyOn(service as any, 'attachSpaceSnapshotToJournal').mockRejectedValue(new Error('place prise'));
    await expect(service.approveBookingRequest('b1')).rejects.toThrow('place prise');
    expect(journals).toHaveLength(0);
    expect(booking).toMatchObject({ status: 'PENDING', journalId: null });
  });
});
