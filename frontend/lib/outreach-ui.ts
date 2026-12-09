import { BellRing, Camera, MessageCircle, Phone, UserRound, Users, X } from "lucide-react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import type { OutreachChannel, UnpaidLine } from "@/lib/types";
import { formatDt } from "@/lib/session-pricing";

/** How a member was reached: label for lists, short verb for buttons, icon. */
export const CHANNEL_UI: Record<OutreachChannel, { label: string; button: string; icon: typeof Phone }> = {
  WHATSAPP: { label: "WhatsApp", button: "WhatsApp", icon: MessageCircle },
  PERSON: { label: "en personne", button: "Dit en personne", icon: UserRound },
  CALL: { label: "appel", button: "J'ai appelé", icon: Phone },
  INSTAGRAM: { label: "Instagram", button: "Instagram DM", icon: Camera },
  GROUP: { label: "groupe / statut", button: "Groupe / statut WhatsApp", icon: Users },
  PUSH: { label: "notification", button: "Notification app", icon: BellRing },
  SKIP: { label: "ignoré", button: "Ignorer", icon: X },
};

/** Ways the staff can say "I contacted them" (WhatsApp and push also have their own send buttons). */
export const MANUAL_CHANNELS: OutreachChannel[] = ["PERSON", "CALL", "WHATSAPP", "INSTAGRAM", "GROUP"];

export const channelLabel = (c: string) => CHANNEL_UI[c as OutreachChannel]?.label ?? c;

/** Unpaid line: « 2h · 3.500 DT » and « lun 7 déc · 14:05 → 15:50 ». */
export function unpaidLineText(l: UnpaidLine) {
  const d = new Date(l.date);
  const hours = l.source === "VISIT" ? ` · ${format(d, "HH:mm")}${l.leaveTime ? ` → ${format(new Date(l.leaveTime), "HH:mm")}` : ""}` : "";
  return {
    pass: l.listPrice != null ? `${l.label} · ${formatDt(l.listPrice)}` : l.label,
    when: `${format(d, "EEE d MMM", { locale: fr })}${hours}`,
  };
}
