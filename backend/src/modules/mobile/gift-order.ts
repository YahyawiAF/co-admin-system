/**
 * Price fields of a counter order line. A gift (« cadeau », e.g. 2nd visit) is
 * free and already settled: 0 DT, no promotion, nothing owed — but still flagged
 * so gifts can be counted against members who came back.
 */
export function counterOrderLine(
  gift: boolean,
  isPayed: boolean,
  deal: { unitPrice: number; promotionId: string } | null,
) {
  if (gift) return { isGift: true, isPayed: true, unitPrice: 0, promotionId: null };
  return {
    isGift: false,
    isPayed,
    unitPrice: deal?.unitPrice ?? null,
    promotionId: deal?.promotionId ?? null,
  };
}
