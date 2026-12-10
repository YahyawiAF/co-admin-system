import { ForbiddenException } from '@nestjs/common';

// Jest here has no `database/*` path alias; the service only needs the type.
jest.mock('database/prisma.service', () => ({ PrismaService: class {} }), {
  virtual: true,
});

import { Role } from '@prisma/client';
import { OrganizationsService } from './organizations.service';

function service(membership: { organizationId: string } | null = null) {
  const prisma = {
    organization: {
      findFirst: async () => ({ id: 'org1' }),
      findUnique: async () => ({ adminGateEnabled: false, adminGateKey: 'code123' }),
    },
    organizationMembership: { findFirst: async () => membership },
  };
  return new OrganizationsService(prisma as never);
}

describe('OrganizationsService.adminGate', () => {
  it('accepts the access-token user shape ({ userId, role }) for an owner', async () => {
    await expect(
      service().adminGate({ userId: 'u1', role: Role.SUPER_ADMIN }),
    ).resolves.toEqual({ enabled: false, key: 'code123' });
  });

  it('refuses staff without an admin membership', async () => {
    await expect(
      service(null).adminGate({ userId: 'u2', role: Role.STAFF }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a request without a user id', async () => {
    await expect(service().adminGate({ role: Role.SUPER_ADMIN })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
