"use client";

import { useDeferredValue, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, MessageSquare, Search, Send, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAdminOrg } from "@/lib/admin-org-context";
import { VisitorAvatar } from "@/components/visitor/MobileHeader";
import { mobileApi } from "@/lib/api/resources";
import { memberLabel } from "@/lib/member-label";
import { useArrivalPopupsHeld } from "@/lib/arrival-screen";
import { useRealtime } from "@/lib/realtime/RealtimeProvider";
import type { StaffMessage } from "@/lib/types";
import { useOpenRequest } from "@/lib/use-open-request";
import { cn } from "@/lib/utils";
import { format, isToday } from "date-fns";
import { fr } from "date-fns/locale";

export function StaffInboxBell({ openRequest = 0 }: { openRequest?: number }) {
  const queryClient = useQueryClient();
  const { socket } = useRealtime();
  const { ref: heldRef } = useArrivalPopupsHeld();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<StaffMessage | null>(null);
  const [reply, setReply] = useState("");
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const { organizationId } = useAdminOrg();

  // New messages arrive live (socket below); the poll is only a safety net
  const { data: inbox = [] } = useQuery({
    queryKey: ["staff-inbox", organizationId],
    queryFn: () => mobileApi.staffInbox({ organizationId }),
    refetchInterval: 60_000,
  });
  const { data: found = [], isFetching: searching } = useQuery({
    queryKey: ["staff-inbox", organizationId, "search", q],
    queryFn: () => mobileApi.staffInbox({ organizationId, q }),
    enabled: open && q.length >= 2,
    staleTime: 30_000,
  });
  const list = q.length >= 2 ? found : inbox;

  const memberId = active?.memberId || "";
  const { data: thread = [] } = useQuery({
    queryKey: ["staff-thread-admin", memberId],
    queryFn: () => mobileApi.staffMessages(memberId, false),
    enabled: !!memberId && open,
    refetchInterval: open ? 4000 : false,
  });

  const unreadCount = inbox.filter((m) => m.unread).length;

  useEffect(() => {
    if (!socket) return;
    const onMsg = (payload: StaffMessage & { direction?: string }) => {
      if (payload.direction !== "TO_STAFF") return;
      const who = payload.memberName || "Visiteur";
      toast.message("Nouveau message", {
        description:
          payload.text?.length > 80
            ? `${who} · ${payload.text.slice(0, 80)}…`
            : `${who} · ${payload.text || "Message reçu"}`,
      });
      queryClient.invalidateQueries({ queryKey: ["staff-inbox"] });
      // The counter and the toast are enough while someone is being scanned in
      if (heldRef.current) return;
      setActive(payload);
      setOpen(true);
    };
    socket.on("staff_message", onMsg);
    return () => {
      socket.off("staff_message", onMsg);
    };
  }, [socket, queryClient]);

  useEffect(() => {
    if (!memberId || !open) return;
    void mobileApi.markStaffThreadRead(memberId, "staff").then(() => {
      queryClient.invalidateQueries({ queryKey: ["staff-inbox"] });
    });
  }, [memberId, open, thread.length, queryClient]);

  const send = useMutation({
    mutationFn: () =>
      mobileApi.sendStaffMessage({ memberId, text: reply }),
    onSuccess: () => {
      setReply("");
      queryClient.invalidateQueries({
        queryKey: ["staff-thread-admin", memberId],
      });
      toast.success("Réponse envoyée");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const name = (m: StaffMessage) => memberLabel(m);

  const openInbox = () => {
    // Computer: first conversation open beside the list. Phone: the list first.
    setSearch("");
    setActive(window.matchMedia("(min-width: 768px)").matches ? inbox[0] || null : null);
    setOpen(true);
  };
  useOpenRequest(openRequest, openInbox);

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="relative"
        title="Messages"
        aria-label="Messages"
        onClick={openInbox}
      >
        <MessageSquare className="h-5 w-5" />
        {unreadCount ? (
          <Badge className="absolute -right-1 -top-1 h-5 min-w-5 justify-center rounded-full border-2 border-card bg-rose-600 px-1 text-[10px] text-white hover:bg-rose-600">
            {unreadCount > 99 ? "99+" : unreadCount}
          </Badge>
        ) : null}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent phoneSheet className="flex flex-col gap-0 overflow-hidden p-0 max-sm:h-[85dvh] sm:max-w-2xl md:h-[70vh]">
          <DialogHeader className="flex-row items-center gap-2 space-y-0 border-b px-4 py-3 pr-12 text-left">
            {active ? (
              <button
                type="button"
                onClick={() => setActive(null)}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted transition-colors hover:bg-muted/70 md:hidden"
                aria-label="Retour aux conversations"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            ) : null}
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              Messages
              {unreadCount ? (
                <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold tabular-nums text-white">
                  {unreadCount}
                </span>
              ) : null}
            </DialogTitle>
          </DialogHeader>

          <div className="grid min-h-0 flex-1 md:grid-cols-[220px_minmax(0,1fr)]">
            {/* Phones: list OR conversation; computer: both side by side */}
            <aside className={cn("min-h-0 overflow-y-auto bg-muted/30 p-2 md:border-r", active && "max-md:hidden")}>
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Chercher un membre"
                  aria-label="Chercher un membre (nom, téléphone ou #)"
                  className="h-10 rounded-full bg-background pl-9 pr-9 text-base sm:text-sm"
                />
                {search ? (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-muted"
                    aria-label="Effacer la recherche"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              {list.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                  <MessageSquare className="h-8 w-8 text-muted-foreground/40" />
                  <p className="text-sm font-semibold text-muted-foreground">
                    {q.length >= 2 ? (searching ? "Recherche…" : "Personne trouvé") : "Personne présent"}
                  </p>
                </div>
              ) : (
                <ul className="space-y-1">
                  {list.map((m, i) => {
                    const selected = m.memberId === memberId;
                    return (
                      <li
                        key={m.id}
                        style={{ animationDelay: `${Math.min(i, 10) * 25}ms` }}
                        className="animate-in fade-in-0 slide-in-from-left-1 fill-mode-both duration-200 motion-reduce:animate-none"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setActive(m);
                            setReply("");
                          }}
                          className={cn(
                            "flex min-h-14 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors duration-150",
                            selected ? "bg-background shadow-sm ring-1 ring-border" : "hover:bg-background/70"
                          )}
                        >
                          <VisitorAvatar name={m.memberName} src={m.avatarUrl} className="h-10 w-10 shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className={cn("truncate text-sm", m.unread ? "font-bold" : "font-medium")}>{name(m)}</span>
                              {m.present ? (
                                <span className="shrink-0 rounded-full bg-emerald-100 px-1.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                                  Présent
                                </span>
                              ) : null}
                              {m.text ? (
                                <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">
                                  {format(new Date(m.createdAt), isToday(new Date(m.createdAt)) ? "HH:mm" : "d MMM", { locale: fr })}
                                </span>
                              ) : null}
                            </span>
                            <span className="flex items-center gap-2">
                              <span className={cn("min-w-0 flex-1 truncate text-xs", m.unread ? "font-semibold text-foreground" : "text-muted-foreground")}>
                                {m.text || "Écrire un message"}
                              </span>
                              {m.unread ? <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-rose-600" aria-label="Non lu" /> : null}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </aside>

            <div className={cn("flex min-h-0 flex-col", !active && "max-md:hidden")}>
              {active ? (
                <>
                  <div className="flex items-center gap-3 border-b px-4 py-2.5">
                    <VisitorAvatar name={active.memberName} src={active.avatarUrl} className="h-10 w-10" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold">
                        {name(active)}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">{active.phone || "Sans téléphone"}</p>
                    </div>
                  </div>

                  <div
                    key={memberId}
                    className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-muted/30 px-4 py-3 animate-in fade-in-0 duration-200 motion-reduce:animate-none"
                  >
                    {thread.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">Démarrez la conversation</p>
                    ) : (
                      thread.map((m) => {
                        const fromStaff = m.direction !== "TO_STAFF";
                        return (
                          <div key={m.id} className={cn("flex", fromStaff ? "justify-end" : "justify-start")}>
                            <div
                              className={cn(
                                "max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed shadow-sm",
                                fromStaff
                                  ? "rounded-br-md bg-gradient-to-br from-indigo-600 to-violet-600 text-white"
                                  : "rounded-bl-md border bg-background text-foreground"
                              )}
                            >
                              <p className="whitespace-pre-wrap">{m.text}</p>
                              <p className={cn("mt-0.5 text-right text-[11px] tabular-nums", fromStaff ? "text-white/75" : "text-muted-foreground")}>
                                {format(new Date(m.createdAt), "HH:mm", { locale: fr })}
                              </p>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <form
                    className="flex items-end gap-2 border-t bg-background p-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (reply.trim() && !send.isPending) send.mutate();
                    }}
                  >
                    <Textarea
                      rows={1}
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      placeholder="Votre réponse…"
                      aria-label="Votre réponse"
                      className="max-h-32 min-h-11 resize-none rounded-2xl text-base sm:text-sm"
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                          e.preventDefault();
                          if (reply.trim() && !send.isPending) send.mutate();
                        }
                      }}
                    />
                    <Button
                      type="submit"
                      size="icon"
                      className="h-11 w-11 shrink-0 rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-white transition-transform duration-150 hover:opacity-90 active:scale-95 motion-reduce:transition-none"
                      disabled={!reply.trim() || send.isPending}
                      aria-label="Envoyer"
                      title="Envoyer (Ctrl+Entrée)"
                    >
                      <Send className="h-4 w-4" />
                    </Button>
                  </form>
                </>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                  <MessageSquare className="h-8 w-8 text-muted-foreground/40" />
                  <p className="text-sm font-semibold text-muted-foreground">Choisissez une conversation</p>
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
