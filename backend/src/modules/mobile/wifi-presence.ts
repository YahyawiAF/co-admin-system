/**
 * App pointage only on the space Wi-Fi (owner, 20 Dec 2026).
 * A phone can't tell a web app its Wi-Fi name, so we compare public IPs: all the
 * space's networks go out through one box, whose IP the admin screens in the space report.
 */
export const WIFI_CHECKS = ['OFF', 'NOTE', 'BLOCK'] as const;
export type WifiCheck = (typeof WIFI_CHECKS)[number];

/** Admin screens beat every 2 min; an older IP may be stale (box changes it) → never tag or block */
export const SPACE_IP_FRESH_MS = 10 * 60_000;

export type WifiVerdict = 'ok' | 'tag' | 'block';

export function wifiVerdict(o: {
  mode: string;
  spaceIp?: string | null;
  seenAt?: Date | null;
  ip?: string | null;
  now?: Date;
}): WifiVerdict {
  if (o.mode === 'OFF' || !o.spaceIp || !o.seenAt || !o.ip) return 'ok';
  const age = (o.now ?? new Date()).getTime() - o.seenAt.getTime();
  if (age > SPACE_IP_FRESH_MS) return 'ok';
  if (o.ip === o.spaceIp) return 'ok';
  return o.mode === 'BLOCK' ? 'block' : 'tag';
}

/** nginx sets X-Real-IP to the socket address; X-Forwarded-For's first entry can be faked by the client */
export function requestIp(req: {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
}): string | null {
  const real = req.headers['x-real-ip'];
  const ip = (Array.isArray(real) ? real[0] : real) || req.ip || '';
  return ip.replace(/^::ffff:/, '') || null;
}
