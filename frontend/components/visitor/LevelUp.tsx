"use client";

import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePlayer } from "@/lib/hooks/use-player";
import { useModalGate } from "@/lib/modal-gate";
import { useVisitorSession } from "@/lib/visitor-session";
import { LevelPill } from "@/components/visitor/LevelChip";

const seenKey = (memberId: string) => `level-seen:${memberId}`;

/**
 * « Niveau N ! » chip once the level goes up (a session paid and closed).
 * The payment can be confirmed at the desk after checkout, so the level is re-read every minute.
 */
export function LevelUpWatcher() {
  const { memberId, onboarded } = useVisitorSession();
  const qc = useQueryClient();
  const { player } = usePlayer(onboarded ? memberId : null);
  const blocked = useModalGate();
  const [shown, setShown] = useState<{ from: number; to: number } | null>(null);

  useEffect(() => {
    if (!memberId || !onboarded) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void qc.invalidateQueries({ queryKey: ["member-points", memberId] });
      }
    }, 60_000);
    return () => window.clearInterval(t);
  }, [memberId, onboarded, qc]);

  const level = player?.level?.number;
  useEffect(() => {
    if (!memberId || !level || shown) return;
    let seen: number | null = null;
    try {
      const raw = localStorage.getItem(seenKey(memberId));
      seen = raw ? Number(raw) : null;
    } catch {
      return;
    }
    if (seen == null || !Number.isFinite(seen)) {
      // First time on this phone: no party for levels earned before.
      try {
        localStorage.setItem(seenKey(memberId), String(level));
      } catch {
        /* ignore */
      }
      return;
    }
    if (level > seen) setShown({ from: seen, to: level });
  }, [memberId, level, shown]);

  const shownTo = shown?.to;
  const close = useCallback(() => {
    if (memberId && shownTo) {
      try {
        localStorage.setItem(seenKey(memberId), String(shownTo));
      } catch {
        /* ignore */
      }
    }
    setShown(null);
  }, [memberId, shownTo]);

  if (!shown || blocked) return null;
  return <LevelUpPill to={shown.to} onClose={close} />;
}

/** « Niveau N ! » chip in the new level's look, 4 s, no full-screen popup. */
function LevelUpPill({ to, onClose }: { to: number; onClose: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onClose, 4000);
    return () => window.clearTimeout(t);
  }, [onClose]);
  return <LevelPill level={to} pct={0} title={`Niveau ${to} !`} open onToggle={onClose} />;
}
