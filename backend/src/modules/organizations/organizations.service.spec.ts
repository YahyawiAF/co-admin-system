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
  return new OrganizationsService(prisma as never, {} as never);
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

describe('OrganizationsService.spaceWifiBeat', () => {
  const staff = { userId: 'u1', role: Role.STAFF };
  function beat(wifiCheck = 'BLOCK') {
    const org = { wifiCheck, spaceIp: '1.1.1.1', spaceIpSeenAt: null as Date | null };
    const events: { meta: { by: string; yes: boolean } }[] = [];
    const prisma = {
      organization: {
        findUnique: async () => ({ ...org }),
        update: async ({ data }: { data: object }) => Object.assign(org, data),
      },
      organizationMembership: { findFirst: async () => ({ organizationId: 'org1' }) },
      user: { findUnique: async () => ({ fullname: 'Mahdi' }) },
      opsEvent: { create: async ({ data }: { data: never }) => events.push(data) },
    };
    const push = { sendToOrgAdmins: jest.fn(async () => undefined) };
    return { org, events, push, s: new OrganizationsService(prisma as never, push as never) };
  }

  it('keeps the known address fresh without asking', async () => {
    const { org, events, s } = beat();
    await expect(s.spaceWifiBeat(staff, '1.1.1.1')).resolves.toEqual({ ask: null });
    expect(org.spaceIpSeenAt).toBeInstanceOf(Date);
    expect(events).toHaveLength(0);
  });

  it('never saves another address without a tap (laptop at home)', async () => {
    const { org, s } = beat();
    await expect(s.spaceWifiBeat(staff, '2.2.2.2')).resolves.toEqual({ ask: '2.2.2.2' });
    expect(org).toMatchObject({ spaceIp: '1.1.1.1', spaceIpSeenAt: null });
  });

  it('saves the confirmed address with who said yes', async () => {
    const { org, events, push, s } = beat();
    await expect(s.spaceWifiBeat(staff, '2.2.2.2', { confirmIp: '2.2.2.2' })).resolves.toEqual({ ask: null });
    expect(org.spaceIp).toBe('2.2.2.2');
    expect(events[0].meta).toMatchObject({ by: 'Mahdi', yes: true });
    // Owners only, minus the person who tapped
    expect(push.sendToOrgAdmins).toHaveBeenCalledWith('org1', expect.anything(), 'u1');
  });

  it('a worker « Non » changes nothing but tells the owner; the owner’s own does not', async () => {
    const { org, events, push, s } = beat();
    await s.spaceWifiBeat({ userId: 'u9', role: Role.SUPER_ADMIN }, '2.2.2.2', { refuseIp: '2.2.2.2' });
    expect(push.sendToOrgAdmins).not.toHaveBeenCalled();
    await s.spaceWifiBeat(staff, '2.2.2.2', { refuseIp: '2.2.2.2' });
    expect(org.spaceIp).toBe('1.1.1.1');
    expect(events).toHaveLength(1);
    expect(events[0].meta.yes).toBe(false);
    expect(push.sendToOrgAdmins).toHaveBeenCalledTimes(1);
  });

  it('asks again when the Wi-Fi changed between the question and the tap', async () => {
    const { org, s } = beat();
    await expect(s.spaceWifiBeat(staff, '3.3.3.3', { confirmIp: '2.2.2.2' })).resolves.toEqual({ ask: '3.3.3.3' });
    expect(org.spaceIp).toBe('1.1.1.1');
  });

  it('does not ask when the Wi-Fi check is off', async () => {
    await expect(beat('OFF').s.spaceWifiBeat(staff, '2.2.2.2')).resolves.toEqual({ ask: null });
  });
});
