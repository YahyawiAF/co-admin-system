jest.mock('database/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('@/exceptions', () => ({ ErrorCode: {}, GeneralException: class extends Error {} }), { virtual: true });
jest.mock('common/dtos/PaginatedOutputDto', () => ({}), { virtual: true });
jest.mock('../erp-sync/sync-outbox.service', () => ({ SyncOutboxService: class {} }));
jest.mock('./first-visit', () => ({ firstVisitTodayIds: async () => new Set(), newClientsTodayCount: async () => 0 }));

import { MemberService } from './member.service';

function setup(hit: any = null) {
  const asked: any = {};
  const prisma: any = {
    member: {
      count: async () => 2,
      findMany: async (args: any) => {
        asked.where = args.where;
        return [{ id: 'other', ref: 'BBBB' }, ...(hit ? [hit] : [])];
      },
      findFirst: async (args: any) => {
        asked.first = args.where;
        return hit;
      },
    },
    journal: { findMany: async () => [] },
  };
  const service = new MemberService(prisma, {} as any);
  return { service, asked };
}
const or = (asked: any) => JSON.stringify(asked.where.OR);

describe('member search', () => {
  it('finds the reference in lower case and puts it first', async () => {
    const { service, asked } = setup({ id: 'sami', ref: '12AF' });
    const res = await service.findMany({ search: '12af', organizationId: 'o1' });
    expect(or(asked)).toContain('"ref":"12AF"');
    expect(asked.first.AND[0].organizationId).toBe('o1');
    expect(res.data.map((m) => m.id)).toEqual(['sami', 'other']);
  });

  it('a number is still the member number, a name still a name', async () => {
    const { service, asked } = setup();
    await service.findMany({ search: '42' });
    expect(or(asked)).toContain('"visitorNumber":42');
    expect(or(asked)).not.toContain('"ref"');
    await service.findMany({ search: 'Sami' });
    expect(or(asked)).not.toContain('"ref"');
    expect(or(asked)).not.toContain('visitorNumber');
  });

  it('a reference that reads as a power of ten is not a number', async () => {
    const { service, asked } = setup();
    await service.findMany({ search: '12E4' });
    expect(or(asked)).toContain('"ref":"12E4"');
    expect(or(asked)).not.toContain('visitorNumber');
  });
});
