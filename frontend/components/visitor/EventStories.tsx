"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useMutation } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { ChevronRight, Loader2, Send, X } from "lucide-react";
import { toast } from "sonner";
import { mobileApi } from "@/lib/api/resources";
import { useOrg } from "@/lib/org";
import { useVisitorSession } from "@/lib/visitor-session";
import { cn } from "@/lib/utils";
import type { SpaceEvent } from "@/lib/types";
import { Poster } from "@/components/visitor/EventSpotlight";
import { EVENT_KIND_LABEL, eventSpots, useMyEventStatuses } from "@/components/visitor/EventCard";
import { markEventSeen } from "@/components/visitor/VisitorSpotlight";

/**
 * Full-screen event stories (home bubbles): bars on top, tap left/right to move,
 * « Voir l'événement » to open it, and a message box straight to the accueil.
 */
export function EventStoryViewer({
  events,
  start,
  onClose,
}: {
  events: SpaceEvent[];
  start: number;
  onClose: () => void;
}) {
  const { href } = useOrg();
  const { memberId } = useVisitorSession();
  const statuses = useMyEventStatuses();
  const [i, setI] = useState(start);
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  const [holding, setHolding] = useState(false);
  const paused = typing || holding || !!text;
  const event = events[i];

  const go = (n: number) => {
    if (n < 0) return setI(0);
    if (n >= events.length) return onClose();
    setI(n);
  };

  useEffect(() => {
    if (event) markEventSeen(event.id);
  }, [event]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (typing) return;
      if (e.key === "ArrowRight") go(i + 1);
      if (e.key === "ArrowLeft") go(i - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const send = useMutation({
    mutationFn: () =>
      mobileApi.sendVisitorStaffMessage({
        memberId: memberId!,
        text: `À propos de « ${event.title} » : ${text.trim()}`,
      }),
    onSuccess: () => {
      setText("");
      toast.success("Message envoyé à l’accueil");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!event || typeof document === "undefined") return null;
  const start_ = new Date(event.startAt);
  const day = format(start_, "EEE d MMM · HH:mm", { locale: fr });
  const spots = eventSpots(event, statuses.get(event.id));

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={event.title}
      className="v-fade-in fixed inset-0 z-[90] mx-auto flex max-w-[480px] flex-col overflow-hidden bg-slate-950 text-white [animation-duration:.25s]"
    >
      <Poster key={event.id} event={event} paused={paused} />

      {/* progress bars */}
      <div className="relative z-[2] flex gap-1 px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {events.map((e, k) => (
          <span key={e.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30">
            {k < i ? (
              <span className="block h-full w-full bg-white" />
            ) : k === i ? (
              <span
                key={e.id}
                className="v-story block h-full bg-white motion-reduce:w-full"
                style={{ animationPlayState: paused ? "paused" : "running" }}
                onAnimationEnd={() => go(i + 1)}
              />
            ) : null}
          </span>
        ))}
      </div>

      <div className="relative z-[2] flex items-center gap-2 px-3 pt-3">
        <span className="rounded-lg bg-white/20 px-2 py-0.5 text-[11px] font-extrabold ring-1 ring-inset ring-white/35">
          {EVENT_KIND_LABEL[event.kind] || "Événement"}
        </span>
        <span className="flex-1 text-xs font-semibold capitalize text-white/85">{day}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 transition-colors duration-150 hover:bg-white/25"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* tap zones: left = back, right = next; hold = pause */}
      <div
        className="relative z-[1] flex flex-1"
        onPointerDown={() => setHolding(true)}
        onPointerUp={() => setHolding(false)}
        onPointerLeave={() => setHolding(false)}
      >
        <button type="button" aria-label="Précédent" className="w-1/3" onClick={() => go(i - 1)} />
        <button type="button" aria-label="Suivant" className="flex-1" onClick={() => go(i + 1)} />
      </div>

      <div
        key={`d-${event.id}`}
        className="v-rise relative z-[2] space-y-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <div>
          <p className="line-clamp-3 text-2xl font-black leading-tight">{event.title}</p>
          {event.location || spots ? (
            <p className="mt-1 truncate text-sm text-white/80">
              {[event.location, spots?.label].filter(Boolean).join(" · ")}
            </p>
          ) : null}
        </div>
        <Link
          href={href(`/events/${event.id}`)}
          onClick={onClose}
          className="flex h-12 items-center justify-center gap-1 rounded-full bg-white text-[15px] font-extrabold text-indigo-700 transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none"
        >
          Voir l’événement
          <ChevronRight className="h-5 w-5" />
        </Link>
        {memberId ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim() && !send.isPending) send.mutate();
            }}
          >
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onFocus={() => setTyping(true)}
              onBlur={() => setTyping(false)}
              maxLength={500}
              placeholder="Message à l’accueil…"
              aria-label="Message à l’accueil"
              className="h-11 min-w-0 flex-1 rounded-full border border-white/40 bg-white/10 px-4 text-sm text-white placeholder:text-white/65 focus:border-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={!text.trim() || send.isPending}
              aria-label="Envoyer"
              className={cn(
                "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 transition-[opacity,transform] duration-150 active:scale-95 motion-reduce:transition-none",
                !text.trim() && "opacity-50"
              )}
            >
              {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>
        ) : null}
      </div>
    </div>,
    document.body
  );
}
