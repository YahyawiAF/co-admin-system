"use client";

import { useEffect, useState } from "react";
import { levelProgress, usePlayer } from "@/lib/hooks/use-player";
import { levelLook } from "@/lib/level-look";
import { cn } from "@/lib/utils";

const OPEN_MS = 4000;

/** Corner chip in the level's look; `title` replaces the progress (level up). */
export function LevelPill({
  level,
  pct,
  title,
  open,
  onToggle,
  place = "fixed right-3 top-[calc(env(safe-area-inset-top)+4.25rem)] z-40",
}: {
  level: number;
  pct: number;
  title?: string;
  open: boolean;
  onToggle?: () => void;
  /** Position classes; the session card shows it inline */
  place?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={title ?? `Niveau ${level}, ${pct} % vers le ${level + 1}`}
      className={cn(
        "lvl-card flex h-9 items-center gap-2 overflow-hidden rounded-full p-1 text-white shadow-lg transition-[max-width,padding] duration-300 ease-out motion-reduce:transition-none",
        place,
        `lvl-${levelLook(level)}`,
        open ? "max-w-[260px] pr-3" : "max-w-9"
      )}
    >
      <span className="lvl-badge flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-1 text-xs font-black tabular-nums">
        {level}
      </span>
      {title ? (
        <span className="v-pop whitespace-nowrap text-xs font-black">{title}</span>
      ) : (
        <>
          <span className="whitespace-nowrap text-xs font-extrabold">→ {level + 1}</span>
          <span className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-white/20">
            <span
              className="block h-full rounded-full bg-gradient-to-r from-amber-200 to-amber-500"
              style={{ width: `${pct}%` }}
            />
          </span>
          <span className="whitespace-nowrap text-[11px] font-bold tabular-nums text-white/80">{pct} %</span>
        </>
      )}
    </button>
  );
}

/** In the session: level progress shows for 4 s, then stays as a small badge (tap = show again). */
export function LevelChip({ memberId, place }: { memberId: string; place?: string }) {
  const { player } = usePlayer(memberId);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => setOpen(false), OPEN_MS);
    return () => window.clearTimeout(t);
  }, [open]);

  if (!player?.level?.number) return null;
  return (
    <LevelPill
      level={player.level.number}
      pct={Math.round(levelProgress(player).pct)}
      open={open}
      onToggle={() => setOpen((o) => !o)}
      place={place}
    />
  );
}
