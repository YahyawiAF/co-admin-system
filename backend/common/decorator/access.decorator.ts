import { SetMetadata } from '@nestjs/common';

/**
 * Every route needs an admin or a permitted STAFF login (StaffAccessGuard).
 * These two decorators are the only exceptions; access-routes.spec.ts lists them all.
 */
export const ACCESS_KEY = 'access';
export type RouteAccess = 'public' | 'any-login';

/** No admin login needed: visitor app, sign-in, photos. */
export const Public = () => SetMetadata(ACCESS_KEY, 'public' satisfies RouteAccess);

/** The route's own JwtAuthGuard decides: any account, e.g. its own profile. */
export const AnyLogin = () => SetMetadata(ACCESS_KEY, 'any-login' satisfies RouteAccess);
