jest.mock('database/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { createMember, newMemberRef, parseMemberRef } from './member-ref';
import { realName } from './member-name';

type Row = { id: string; organizationId: string; ref: string };

/** Members in memory, with the same unique index as the database. */
function fakeDb(rows: Row[] = [], retired: { organizationId: string; ref: string }[] = []) {
  const db: any = {
    member: {
      findFirst: async ({ where }: any) =>
        rows.find((r) => r.organizationId === where.organizationId && r.ref === where.ref) ?? null,
      create: async ({ data }: any) => {
        if (rows.some((r) => r.organizationId === data.organizationId && r.ref === data.ref)) {
          throw Object.assign(new Error('unique'), { code: 'P2002', meta: { target: ['organizationId', 'ref'] } });
        }
        const row = { id: `m${rows.length + 1}`, ...data };
        rows.push(row);
        return row;
      },
    },
    retiredMemberRef: {
      findUnique: async ({ where: { organizationId_ref: k } }: any) =>
        retired.find((r) => r.organizationId === k.organizationId && r.ref === k.ref) ?? null,
    },
  };
  return { db, rows };
}
const draws = (...refs: string[]) => () => refs.shift()!;
const data = (organizationId = 'o1') => ({ data: { organizationId, firstName: 'Sami' } });

describe('member reference', () => {
  it('is 4 hex characters with at least one letter', () => {
    for (let i = 0; i < 3000; i++) expect(newMemberRef()).toMatch(/^(?=.*[A-F])[0-9A-F]{4}$/);
  });

  it('draws again when the number has no letter (it would look like the member number)', () => {
    const numbers = [0x1234, 0x0042, 0x12af];
    expect(newMemberRef(() => numbers.shift()!)).toBe('12AF');
  });

  it('reads upper or lower case, never a member number nor a session code', () => {
    expect(parseMemberRef(' 12af ')).toBe('12AF');
    expect(parseMemberRef('#12AF')).toBe('12AF');
    for (const no of ['1234', '12A', '12AFB', 'ABC123', '12AG', '', null]) expect(parseMemberRef(no)).toBeNull();
  });

  it('draws again when the reference is used, retired, or taken at the same moment', async () => {
    const { db } = fakeDb([{ id: 'm0', organizationId: 'o1', ref: '12AF' }], [{ organizationId: 'o1', ref: 'AAAA' }]);
    await expect(createMember(db, data(), draws('12AF', 'AAAA', 'BBBB'))).resolves.toMatchObject({ ref: 'BBBB' });

    db.member.findFirst = async () => null; // both creations checked before either wrote
    await expect(createMember(db, data(), draws('BBBB', 'CCCC'))).resolves.toMatchObject({ ref: 'CCCC' });
  });

  it('can be the same in another organization, and other errors are not hidden', async () => {
    const { db } = fakeDb([{ id: 'm0', organizationId: 'o1', ref: '12AF' }]);
    await expect(createMember(db, data('o2'), draws('12AF'))).resolves.toMatchObject({ ref: '12AF' });
    db.member.create = async () => {
      throw Object.assign(new Error('phone'), { code: 'P2002', meta: { target: ['organizationId', 'phone'] } });
    };
    await expect(createMember(db, data(), draws('EEEE'))).rejects.toThrow('phone');
  });

  it('every way to create a member goes through createMember', () => {
    const src = join(__dirname, '../..');
    const files = (readdirSync(src, { recursive: true }) as string[]).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.spec.ts') && !f.endsWith('member-ref.ts'),
    );
    const direct = files.filter((f) => /\bmember\.(create|createMany|upsert)\(/.test(readFileSync(join(src, f), 'utf8')));
    expect(direct).toEqual([]);
  });
});

describe('realName', () => {
  it('invented labels are not names', () => {
    for (const label of ['Visite 12/11/2026', 'Visiteur 42', 'Visiteur', 'Anonyme 3', '', null]) {
      expect(realName(label)).toBeNull();
    }
    expect(realName(' Sami ')).toBe('Sami');
    expect(realName('Visiteuse Leïla')).toBe('Visiteuse Leïla');
  });
});
