import { randomInt } from 'crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from 'database/prisma.service';

/**
 * Member reference shown everywhere (« 12AF »): 4 hex characters with at least one
 * letter, so it is never read as the sequential visitorNumber. A name tag, not a
 * password: it must never log anyone in, nor find a member on a public route.
 */
const REF = /^(?=.*[A-F])[0-9A-F]{4}$/;

/** « 12af », « #12AF » → « 12AF »; anything else → null */
export function parseMemberRef(raw: string | null | undefined): string | null {
  const ref = (raw || '').trim().replace(/^#/, '').toUpperCase();
  return REF.test(ref) ? ref : null;
}

export function newMemberRef(random: (max: number) => number = randomInt): string {
  for (;;) {
    const ref = random(0x10000).toString(16).toUpperCase().padStart(4, '0');
    if (REF.test(ref)) return ref;
  }
}

const isRefClash = (e: unknown) =>
  (e as { code?: string })?.code === 'P2002' &&
  String((e as { meta?: { target?: unknown } }).meta?.target ?? '').split(/[,_]/).includes('ref');

type Db = Pick<PrismaService, 'member' | 'retiredMemberRef'>;

/** The only way to create a member: gives the reference, and draws again when it is already used. */
export async function createMember<A extends Omit<Prisma.MemberCreateArgs, 'data'>>(
  db: Db,
  args: A & { data: Omit<Prisma.MemberUncheckedCreateInput, 'ref'> },
  draw: () => string = newMemberRef,
): Promise<Prisma.MemberGetPayload<A>> {
  const { organizationId } = args.data;
  for (let i = 0; i < 30; i++) {
    const ref = draw();
    const used =
      (await db.member.findFirst({ where: { organizationId, ref }, select: { id: true } })) ||
      (await db.retiredMemberRef.findUnique({ where: { organizationId_ref: { organizationId, ref } } }));
    if (used) continue;
    try {
      const data = { ...args.data, ref };
      return (await db.member.create({ ...args, data })) as unknown as Prisma.MemberGetPayload<A>;
    } catch (e) {
      // Someone else took it between the check and the write
      if (!isRefClash(e)) throw e;
    }
  }
  throw new ConflictException('Impossible de créer la référence du membre, réessayez');
}
