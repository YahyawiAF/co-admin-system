import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from 'database/prisma.service';

/** Pop-ups after a check-in, in their default order. */
export const POPUP_IDS = ['tarif', 'reward', 'source', 'install', 'profile'] as const;
export type PopupId = (typeof POPUP_IDS)[number];
export const MAX_POPUPS_PER_VISIT = 5;

export type PopupSettings = {
  /** « Tu es arrivé ? » when the app opens: outside the order and the maximum */
  arrival: boolean;
  /** Pop-ups after one check-in, 0 to 5 */
  maxPerVisit: number;
  /** The admin's order, every id once */
  items: { id: PopupId; on: boolean }[];
};

const DEFAULT_ON: Record<PopupId, boolean> = {
  tarif: true,
  reward: true,
  source: false,
  install: false,
  profile: true,
};

export const DEFAULT_POPUPS: PopupSettings = {
  arrival: true,
  maxPerVisit: 2,
  items: POPUP_IDS.map((id) => ({ id, on: DEFAULT_ON[id] })),
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const isPopupId = (v: unknown): v is PopupId => (POPUP_IDS as readonly unknown[]).includes(v);
const isMax = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_POPUPS_PER_VISIT;

/** Saved JSON → complete settings: anything missing or wrong falls back to its default. */
export function parsePopupSettings(raw: unknown): PopupSettings {
  const saved = isObject(raw) ? raw : {};
  const items: PopupSettings['items'] = [];
  for (const row of Array.isArray(saved.items) ? saved.items : []) {
    if (!isObject(row) || !isPopupId(row.id) || items.some((i) => i.id === row.id)) continue;
    items.push({ id: row.id, on: typeof row.on === 'boolean' ? row.on : DEFAULT_ON[row.id] });
  }
  for (const id of POPUP_IDS) {
    if (!items.some((i) => i.id === id)) items.push({ id, on: DEFAULT_ON[id] });
  }
  return {
    arrival: typeof saved.arrival === 'boolean' ? saved.arrival : DEFAULT_POPUPS.arrival,
    maxPerVisit: isMax(saved.maxPerVisit) ? saved.maxPerVisit : DEFAULT_POPUPS.maxPerVisit,
    items,
  };
}

/** Admin update: what is sent must be right, what is not sent stays. */
export function mergePopupSettings(current: PopupSettings, body: unknown): PopupSettings {
  if (!isObject(body)) throw new BadRequestException('Réglages invalides');
  const next = { ...current };
  if (body.arrival !== undefined) {
    if (typeof body.arrival !== 'boolean') throw new BadRequestException('Réglage « arrivée » invalide');
    next.arrival = body.arrival;
  }
  if (body.maxPerVisit !== undefined) {
    if (!isMax(body.maxPerVisit)) {
      throw new BadRequestException(`Max par visite : de 0 à ${MAX_POPUPS_PER_VISIT}`);
    }
    next.maxPerVisit = body.maxPerVisit;
  }
  if (body.items !== undefined) {
    const rows = Array.isArray(body.items) ? body.items : [];
    const valid =
      rows.length === POPUP_IDS.length &&
      rows.every((r) => isObject(r) && isPopupId(r.id) && typeof r.on === 'boolean') &&
      new Set(rows.map((r) => r.id)).size === POPUP_IDS.length;
    if (!valid) throw new BadRequestException('Liste des pop-ups invalide');
    next.items = rows.map((r) => ({ id: r.id, on: r.on }));
  }
  return next;
}

/** Member app: the settings of the member's own space. */
export async function popupSettingsForMember(prisma: PrismaService, memberId: string) {
  const member = await prisma.member.findUnique({
    where: { id: memberId },
    select: { organizationId: true },
  });
  if (!member) throw new NotFoundException('Membre introuvable');
  const f = await prisma.facility.findFirst({
    where: { organizationId: member.organizationId },
    orderBy: { createdAt: 'asc' },
    select: { popupSettings: true },
  });
  return parsePopupSettings(f?.popupSettings);
}

/** Admin side. */
export async function popupSettings(prisma: PrismaService, facilityId: string) {
  const f = await prisma.facility.findUniqueOrThrow({
    where: { id: facilityId },
    select: { popupSettings: true },
  });
  return parsePopupSettings(f.popupSettings);
}

export async function updatePopupSettings(prisma: PrismaService, facilityId: string, body: unknown) {
  const next = mergePopupSettings(await popupSettings(prisma, facilityId), body);
  await prisma.facility.update({
    where: { id: facilityId },
    data: { popupSettings: next as unknown as Prisma.InputJsonValue },
    select: { id: true },
  });
  return next;
}
