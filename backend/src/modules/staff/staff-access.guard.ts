import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import { PrismaService } from 'database/prisma.service';
import { ACCESS_KEY, RouteAccess } from 'common/decorator/access.decorator';
import { RequestContext } from 'common/request-context';
import { authorize, normalizePath, normalizePermissions, StaffPermissions } from './permissions';
import { dayOpen, tunisDbDay } from './shift-rules';

export const ADMIN_ROLES: Role[] = [Role.SUPER_ADMIN, Role.ADMIN, Role.ORG_ADMIN, Role.FACILITY_ADMIN];

export const DAY_CLOSED = "Accès fermé aujourd'hui. Demande au gérant d'ouvrir ta journée.";

type CachedStaff = {
  at: number;
  user: { id: string; role: Role; isActive: boolean; deletedAt: Date | null; accessToken: string | null; signedIn: boolean };
  memberships: Array<{ organizationId: string; permissions: StaffPermissions; openToday: boolean }>;
};

const CACHE_MS = 5_000;

/**
 * Global guard, closed by default: a route without @Public() or @AnyLogin()
 * needs an admin login, or a STAFF login whose per-module permissions for the
 * organization they are working in allow it.
 */
@Injectable()
export class StaffAccessGuard implements CanActivate {
  private cache = new Map<string, CachedStaff>();

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  /** Drop cached permissions after the admin changes them. */
  invalidate(userId: string) {
    this.cache.delete(userId);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest();
    const access = this.reflector.getAllAndOverride<RouteAccess | undefined>(ACCESS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    /** No usable admin or staff login: fine on an open route, 401 anywhere else */
    const noSession = () => {
      if (access) return true;
      throw new UnauthorizedException('Connexion requise');
    };
    const [type, token] = String(req.headers?.authorization || '').split(' ');
    if (type !== 'Bearer' || !token) return noSession();

    let payload: { userId?: string; role?: string };
    try {
      payload = this.jwt.verify(token, { secret: process.env.JWT_ACCESS_SECRET });
    } catch {
      return noSession(); // expired, or not an access token (refresh token…)
    }
    // Visitor tokens have no userId, password-reset tokens have no role
    if (!payload?.userId || !payload.role) return noSession();

    const staff = await this.load(payload.userId);
    if (!staff) return noSession();
    const setSession = () => {
      req.user = { ...payload, role: staff.user.role };
      req.sessionChecked = true;
      return true;
    };
    if (ADMIN_ROLES.includes(staff.user.role)) {
      // Any valid token, not only the last one: the owner uses a phone and a computer.
      // Signing out clears the refresh token, which ends every device.
      return staff.user.signedIn && !staff.user.deletedAt ? setSession() : noSession();
    }
    if (staff.user.role !== Role.STAFF) {
      if (access) return true;
      throw new ForbiddenException('Accès réservé à l’administrateur.');
    }

    if (!staff.user.isActive || staff.user.deletedAt || staff.user.accessToken !== token) {
      throw new UnauthorizedException('Session expirée ou compte désactivé');
    }

    const requestedOrg =
      (typeof req.query?.organizationId === 'string' && req.query.organizationId) ||
      (typeof req.headers?.['x-organization-id'] === 'string' && req.headers['x-organization-id']) ||
      null;
    const membership = requestedOrg
      ? staff.memberships.find((m) => m.organizationId === requestedOrg)
      : staff.memberships[0];
    if (!membership) {
      throw new ForbiddenException("Vous n'avez pas accès à cette organisation");
    }
    if (!membership.openToday) throw new ForbiddenException(DAY_CLOSED);

    const path = normalizePath(req.originalUrl || req.url);
    const hint = typeof req.headers?.['x-app-module'] === 'string' ? req.headers['x-app-module'] : null;
    const decision = authorize(membership.permissions, req.method, path, hint);
    if (decision.allowed === false) throw new ForbiddenException(decision.reason);

    const store = RequestContext.get();
    const info = {
      isStaff: true,
      userId: staff.user.id,
      organizationId: membership.organizationId,
      module: decision.module,
      deleteMode: decision.deleteMode,
      path,
    };
    if (store) Object.assign(store, info);
    req.staff = info;
    return setSession();
  }

  /** Login check: a staff account needs at least one organization open today. */
  async closedToday(userId: string) {
    const staff = await this.load(userId);
    return !!staff && staff.user.role === Role.STAFF && !staff.memberships.some((m) => m.openToday);
  }

  private async load(userId: string): Promise<CachedStaff | null> {
    const hit = this.cache.get(userId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        isActive: true,
        deletedAt: true,
        accessToken: true,
        refreshToken: true,
        organizationMemberships: {
          select: { organizationId: true, permissions: true, workDays: true, freeStart: true },
          orderBy: { createdAt: 'asc' },
        },
        // A shift can pass midnight: the worker must still be able to count and finish
        staffShifts: {
          where: { endedAt: null, startedAt: { gte: new Date(Date.now() - 24 * 3_600_000) } },
          select: { organizationId: true },
        },
        staffDayAccess: { where: { day: tunisDbDay() }, select: { organizationId: true, open: true } },
      },
    });
    if (!user) return null;
    const now = new Date();
    const { refreshToken, ...rest } = user;
    const entry: CachedStaff = {
      at: Date.now(),
      user: { ...rest, signedIn: !!refreshToken },
      memberships: user.organizationMemberships.map((m) => ({
        organizationId: m.organizationId,
        permissions: normalizePermissions(m.permissions),
        openToday: dayOpen(
          m.workDays,
          user.staffDayAccess.find((d) => d.organizationId === m.organizationId)?.open,
          now,
          m.freeStart || user.staffShifts.some((s) => s.organizationId === m.organizationId),
        ),
      })),
    };
    this.cache.set(userId, entry);
    return entry;
  }
}
