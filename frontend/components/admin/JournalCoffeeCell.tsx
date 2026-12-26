"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  Ban,
  Banknote,
  Check,
  Coffee,
  Loader2,
  Minus,
  PackageX,
  Plus,
  ShoppingCart,
  Receipt,
  Repeat,
  Search,
  Store,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  mobileApi,
  orderUnitPrice,
  productsApi,
  promotionsApi,
  type DailyProduct,
  type Product,
} from "@/lib/api/resources";
import { useRealtime } from "@/lib/realtime/RealtimeProvider";
import { useOpenRequest } from "@/lib/use-open-request";
import { cn } from "@/lib/utils";
import { CommandesBoard } from "@/components/admin/CommandesBoard";
import { useUnpaidOrders } from "@/components/admin/JournalCommandesRail";
import { JournalTile } from "@/components/admin/JournalTile";

/** Someone who can get a café today: the counter ("passant") or a present visitor. */
export type CafePerson = {
  key: string;
  memberId: string | null;
  /** Visit the orders belong to; null = counter sale. */
  journalId: string | null;
  name: string;
  /** Their non-cancelled orders for the journal day. */
  orders: DailyProduct[];
  /** Products of their last café day before today ("Comme d'habitude"). */
  habit?: string[];
};

type Props = {
  memberId: string | null;
  memberName: string;
  /** Visit the orders belong to; null with `anonymous` = counter sale (no visit). */
  journalId: string | null;
  /** Allow adding without a member (anonymous visit or counter sale). */
  anonymous?: boolean;
  /** "bar" = the quick café of the Journal (a bar on phones, a tile on computers). */
  trigger?: "cell" | "bar";
  /** Local yyyy-MM-dd of the journal day (for "mark paid"). */
  dateKey: string;
  /** This member's non-cancelled orders for the journal day. */
  orders: DailyProduct[];
  /** productId → times ordered recently (most used first). */
  popularity: Map<string, number>;
  /** Everyone present today: chips to switch who the café is for. */
  people?: CafePerson[];
  /** Products of this person's last café day ("Comme d'habitude"). */
  habit?: string[];
  /** Stock item that makes this product unavailable (empty ingredient), if any. */
  missingItemOf?: (productId: string) => { id: string; name: string } | null;
  /** Open the quick purchase for a stock item. */
  onBuy?: (itemId: string) => void;
  /** Bumped by the phone « + » to open the counter sale */
  openRequest?: number;
};

type OrderAction = "pay" | "unpay" | "confirm" | "reject" | "cancel" | "qty";

/** Counter sales are paid on the spot; members keep the last choice made this session. */
let lastMemberPaid = false;
const paidDefault = (memberId: string | null, journalId: string | null) =>
  !memberId && !journalId ? true : lastMemberPaid;

function initialsOf(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

const lineAmount = (o: DailyProduct) => orderUnitPrice(o) * (o.quantite || 0);

/** Café column: today's count + a dialog to add / pay / refuse / cancel the member's orders. */
export function JournalCoffeeCell({
  memberId: selfMemberId,
  memberName,
  journalId: selfJournalId,
  anonymous = false,
  trigger = "cell",
  dateKey,
  orders: selfOrders,
  popularity,
  people,
  habit: selfHabit,
  missingItemOf,
  onBuy,
  openRequest = 0,
}: Props) {
  const queryClient = useQueryClient();
  const { connected } = useRealtime();
  const appOrders = useUnpaidOrders(dateKey, trigger === "bar");
  const selfKey = selfMemberId ?? (selfJournalId ? `v:${selfJournalId}` : "passant");
  const [open, setOpen] = useState(false);
  /** Bar panel on computers: sell a café, or the orders sent from the app. */
  const [view, setView] = useState<"sell" | "orders">("sell");
  const [whoKey, setWhoKey] = useState(selfKey);
  const [query, setQuery] = useState("");
  const [qty, setQty] = useState(1);
  const [paidNow, setPaidNow] = useState(() => paidDefault(selfMemberId, selfJournalId));
  const [flashId, setFlashId] = useState<string | null>(null);
  /** Pending order awaiting a second click to confirm refusal. */
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  /** Who the café is for right now: a chip picked in the bar / window, else this cell's own person. */
  const cur: CafePerson = people?.find((p) => p.key === whoKey) ?? {
    key: selfKey,
    memberId: selfMemberId,
    journalId: selfJournalId,
    name: memberName,
    orders: selfOrders,
    habit: selfHabit,
  };
  const { memberId, journalId, orders } = cur;
  const isCounter = !memberId && !journalId;
  const title = isCounter ? "Café comptoir (passant)" : cur.name;

  const { data: products = [] } = useQuery({
    queryKey: ["products"],
    queryFn: () => productsApi.list(),
    enabled: open || trigger === "bar",
    staleTime: 60_000,
  });

  /** Promo / gift prices for this member or visit (tarif gift, auto tier included) */
  const { data: cafePrices = [] } = useQuery({
    queryKey: ["cafe-prices", memberId, journalId],
    queryFn: () => promotionsApi.cafePrices({ memberId, journalId }),
    enabled: (open || trigger === "bar") && (!!memberId || !!journalId),
    staleTime: 15_000,
  });
  const dealOf = useMemo(() => new Map(cafePrices.map((c) => [c.productId, c])), [cafePrices]);
  /** What `qty` units cost: the gift covers the first one, else the café promo (mirrors the backend). */
  const priceFor = (p: { id: string; sellingPrice: number }, n: number) => {
    const d = dealOf.get(p.id);
    if (d?.giftPrice != null) return { total: d.giftPrice + (n - 1) * p.sellingPrice, tag: d.giftLabel, gift: true };
    if (d?.unitPrice != null) return { total: d.unitPrice * n, tag: d.label, gift: false };
    return { total: p.sellingPrice * n, tag: null, gift: false };
  };

  const sorted = useMemo(
    () =>
      [...products].sort(
        (a, b) =>
          (popularity.get(b.id) ?? 0) - (popularity.get(a.id) ?? 0) ||
          a.name.localeCompare(b.name, "fr")
      ),
    [products, popularity]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((p) => p.name.toLowerCase().includes(q));
  }, [sorted, query]);

  const ticket = useMemo(
    () =>
      [...orders].sort((a, b) =>
        (b.createdAt || "").localeCompare(a.createdAt || "")
      ),
    [orders]
  );

  const habitProducts = useMemo(
    () =>
      (cur.habit ?? [])
        .map((id) => products.find((p) => p.id === id))
        .filter((p): p is Product => !!p && p.stock > 0),
    [cur.habit, products]
  );

  const qtyTotal = orders.reduce((s, o) => s + (o.quantite || 0), 0);
  const total = orders.reduce((s, o) => s + lineAmount(o), 0);
  const unpaid = orders.filter((o) => !o.isPayed);
  const unpaidAmount = unpaid.reduce((s, o) => s + lineAmount(o), 0);
  const pendingCount = orders.filter((o) => o.status === "PENDING").length;
  const allPaid = qtyTotal > 0 && unpaid.length === 0;
  /** Slim bar: café still to collect from everyone today, and products out of stock. */
  const dayDue = (people ?? []).reduce(
    (s, p) => s + p.orders.filter((o) => !o.isPayed).reduce((t, o) => t + lineAmount(o), 0),
    0
  );
  const outCount = products.filter((p) => p.stock < 1).length;

  const pickWho = (p: CafePerson) => {
    setWhoKey(p.key);
    setPaidNow(paidDefault(p.memberId, p.journalId));
    setConfirmingId(null);
  };
  const changePaid = (next: boolean) => {
    setPaidNow(next);
    if (!isCounter) lastMemberPaid = next;
  };

  const toggle = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setQuery("");
      setQty(1);
      setConfirmingId(null);
      // The bar keeps its chosen person; a row cell goes back to its own.
      if (trigger !== "bar") setWhoKey(selfKey);
    } else {
      if (trigger !== "bar") {
        setWhoKey(selfKey);
        setPaidNow(paidDefault(selfMemberId, selfJournalId));
      }
      window.setTimeout(() => searchRef.current?.focus(), 80);
    }
  };
  useOpenRequest(openRequest, () => toggle(true));

  /** Change the day's orders in the cache so the ticket updates at once; the server refresh then confirms it. */
  const patchOrders = async (fn: (list: DailyProduct[]) => DailyProduct[]) => {
    await queryClient.cancelQueries({ queryKey: ["daily-products"] });
    queryClient.setQueriesData<DailyProduct[]>({ queryKey: ["daily-products"] }, (old) =>
      old ? fn(old) : old
    );
  };
  const patchStock = (productId: string, delta: number) =>
    queryClient.setQueriesData<Product[]>({ queryKey: ["products"] }, (old) =>
      old?.map((p) => (p.id === productId ? { ...p, stock: p.stock + delta } : p))
    );

  const refresh = (deals = false) => {
    if (deals) queryClient.invalidateQueries({ queryKey: ["cafe-prices"] });
    // The live connection already refreshes these once per change: reload here only without it.
    if (connected) return;
    for (const key of ["daily-products", "product-orders", "products", "caisse-summary", "visitor-day"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
  /** Server said no: show why and reload the truth over the instant change. */
  const fail = (e: Error) => {
    toast.error(e.message);
    queryClient.invalidateQueries({ queryKey: ["daily-products"] });
    queryClient.invalidateQueries({ queryKey: ["products"] });
  };

  type AddVars = {
    productId: string;
    quantity: number;
    isPayed: boolean;
    memberId: string | null;
    journalId: string | null;
    orders: DailyProduct[];
    firstName: string;
  };
  const add = useMutation({
    mutationFn: (vars: AddVars) =>
      mobileApi.adminCreateOrder({
        memberId: vars.memberId ?? undefined,
        productId: vars.productId,
        quantity: vars.quantity,
        isPayed: vars.isPayed,
        journalId: vars.journalId,
      }),
    onMutate: async ({ productId, quantity, isPayed, memberId, journalId, orders }) => {
      const p = products.find((x) => x.id === productId);
      if (!p) return;
      setFlashId(productId);
      window.setTimeout(() => setFlashId(null), 500);
      patchStock(productId, -quantity);
      // Mirrors the server: no deal + same product and payment state → one line with a bigger quantity
      const deal = dealOf.get(productId);
      const same = deal
        ? undefined
        : orders.find(
            (o) =>
              o.productId === productId &&
              o.status === "CONFIRMED" &&
              !!o.isPayed === isPayed &&
              o.unitPrice == null
          );
      const now = new Date().toISOString();
      await patchOrders((list) =>
        same
          ? list.map((o) => (o.id === same.id ? { ...o, quantite: o.quantite + quantity } : o))
          : [
              ...list,
              {
                id: `tmp-${Date.now()}-${Math.random()}`,
                productId,
                quantite: quantity,
                product: p,
                status: "CONFIRMED",
                isPayed,
                memberId,
                externalRef: memberId,
                journalId,
                date: null,
                createdAt: now,
                unitPrice: deal ? priceFor(p, quantity).total / quantity : null,
                promotionId: deal ? "tmp" : null,
              },
            ]
      );
    },
    onSuccess: (order, vars) => {
      toast.success(
        `+${vars.quantity} ${order.productName} · ${vars.firstName}${vars.isPayed ? " · payé" : ""}`,
        {
          action: {
            label: "Annuler",
            // Same line grew: shrink it back; new line: quantity 0 cancels it and restocks.
            onClick: () =>
              act.mutate({ id: order.id, action: "qty", quantity: order.quantity - vars.quantity }),
          },
        }
      );
      refresh(true);
    },
    onError: fail,
  });
  const addProduct = (productId: string, quantity = qty) =>
    add.mutate({
      productId,
      quantity,
      isPayed: paidNow,
      memberId,
      journalId,
      orders,
      firstName: isCounter ? "Passant" : cur.name.split(" ")[0],
    });

  const act = useMutation({
    mutationFn: ({
      id,
      action,
      quantity,
    }: {
      id: string;
      action: OrderAction;
      quantity?: number;
    }) => {
      switch (action) {
        case "qty":
          return mobileApi.setOrderQuantity(id, quantity ?? 1);
        case "pay":
          return mobileApi.payOrder(id, true);
        case "unpay":
          return mobileApi.payOrder(id, false);
        case "confirm":
          return mobileApi.confirmOrder(id);
        default:
          return mobileApi.rejectOrder(id);
      }
    },
    onMutate: async ({ id, action, quantity }) => {
      setConfirmingId(null);
      const o = orders.find((x) => x.id === id);
      if (!o) return;
      if (action === "qty") patchStock(o.productId, o.quantite - (quantity ?? 1));
      if (action === "reject" || action === "cancel") patchStock(o.productId, o.quantite);
      await patchOrders((list) =>
        list.map((x) =>
          x.id !== id
            ? x
            : action === "qty" && (quantity ?? 1) > 0
              ? { ...x, quantite: quantity ?? 1 }
              : action === "pay" || action === "unpay"
                ? { ...x, isPayed: action === "pay" }
                : action === "confirm"
                  ? { ...x, status: "CONFIRMED" }
                  : { ...x, status: "CANCELLED" }
        )
      );
    },
    onSuccess: (_res, { action, quantity }) => {
      if (action === "reject") toast.message("Commande refusée · stock rendu");
      refresh(action === "reject" || action === "cancel" || (action === "qty" && !quantity));
    },
    onError: fail,
  });

  /** Remove a confirmed line at once; the toast can put it back. */
  const removeLine = (o: DailyProduct) => {
    act.mutate({ id: o.id, action: "cancel" });
    toast.message(`${o.product?.name || "Produit"} retiré · stock rendu`, {
      action: {
        label: "Annuler",
        onClick: () =>
          add.mutate({
            productId: o.productId,
            quantity: o.quantite,
            isPayed: !!o.isPayed,
            memberId,
            journalId,
            orders: [],
            firstName: isCounter ? "Passant" : cur.name.split(" ")[0],
          }),
      },
    });
  };

  const payAll = useMutation({
    mutationFn: (vars: { isPayed: boolean; memberId: string | null; journalId: string | null; ids: string[] }) =>
      mobileApi.payMemberDayOrders(vars.memberId, vars.isPayed, dateKey, vars.journalId),
    onMutate: async ({ isPayed, ids }) => {
      const set = new Set(ids);
      await patchOrders((list) => list.map((o) => (set.has(o.id) ? { ...o, isPayed } : o)));
    },
    onSuccess: (_res, { isPayed }) => {
      toast.success(isPayed ? "Tout est payé" : "Paiements annulés");
      refresh();
    },
    onError: fail,
  });
  const payAllNow = (isPayed: boolean) =>
    payAll.mutate({ isPayed, memberId, journalId, ids: orders.map((o) => o.id) });

  // Bar only: "C" anywhere on the Journal opens the counter café.
  useEffect(() => {
    if (trigger !== "bar") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "c" || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (/INPUT|TEXTAREA|SELECT/.test(el.tagName) || el.isContentEditable)) return;
      if (document.querySelector("[role=dialog][data-state=open]")) return;
      e.preventDefault();
      const counter = people?.find((p) => p.key === "passant");
      if (counter) pickWho(counter);
      setView("sell");
      toggle(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const badge = qtyTotal ? (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs font-medium",
        allPaid ? "text-emerald-600" : "text-red-600"
      )}
      title={allPaid ? "Café / boutique payé" : "Café / boutique impayé"}
    >
      <Coffee className="h-3.5 w-3.5" />
      {qtyTotal}×
      {pendingCount ? (
        <span className="ml-0.5 h-1.5 w-1.5 rounded-full bg-amber-500" title="Commande en attente" />
      ) : null}
    </span>
  ) : (
    <span className="text-muted-foreground">—</span>
  );

  if (trigger === "cell" && !selfMemberId && !anonymous) return badge;

  const rowBusy = (id: string) =>
    id.startsWith("tmp-") || (act.isPending && act.variables?.id === id);

  // The bar always shows its chips (Passant at least); the window only when there is a choice.
  const chips = (people ?? []).length > (trigger === "bar" ? 0 : 1) ? (
    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
      {people!.map((p) => {
        const active = p.key === cur.key;
        const due = p.orders.filter((o) => !o.isPayed).reduce((s, o) => s + lineAmount(o), 0);
        const counter = !p.memberId && !p.journalId;
        return (
          <button
            key={p.key}
            type="button"
            aria-pressed={active}
            onClick={() => pickWho(p)}
            className={cn(
              "flex min-h-11 shrink-0 items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-sm transition-colors duration-200",
              active
                ? "border-primary bg-primary text-primary-foreground shadow-sm"
                : "bg-background hover:border-primary/40"
            )}
          >
            <span
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold",
                active
                  ? "bg-white/20"
                  : counter
                    ? "bg-amber-100 text-amber-700"
                    : "bg-primary/10 text-primary"
              )}
            >
              {counter ? <Store className="h-4 w-4" /> : initialsOf(p.name)}
            </span>
            <span className="max-w-[8rem] truncate font-semibold">
              {counter ? "Passant" : p.name.split(" ")[0]}
            </span>
            {due > 0 ? (
              <span
                className={cn(
                  "rounded-full px-1.5 text-[10px] font-bold tabular-nums",
                  active ? "bg-white/25" : "bg-red-100 text-red-700"
                )}
              >
                {due.toFixed(1)}
              </span>
            ) : p.orders.length ? (
              <Check className={cn("h-3.5 w-3.5", !active && "text-emerald-600")} />
            ) : null}
          </button>
        );
      })}
    </div>
  ) : null;

  // The bar opens a large side panel (Journal table stays visible); row cells open a centred window.
  const Title = trigger === "bar" ? SheetTitle : DialogTitle;
  const frame = (content: ReactNode) =>
    trigger === "bar" ? (
      <Sheet open={open} onOpenChange={toggle}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 overflow-hidden p-0 data-[state=open]:duration-300 sm:max-w-[min(900px,94vw)]"
        >
          <div className="grid shrink-0 grid-cols-2 gap-1 border-b bg-muted/30 py-2.5 pl-4 pr-14 max-sm:hidden">
            {(["sell", "orders"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={cn(
                  "h-9 rounded-full text-sm font-bold transition-colors duration-200 motion-reduce:transition-none",
                  view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"
                )}
              >
                {v === "sell" ? "Vendre" : `Commandes${appOrders ? ` · ${appOrders}` : ""}`}
              </button>
            ))}
          </div>
          {view === "orders" ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-5 animate-in fade-in-0 duration-200 motion-reduce:animate-none">
              <SheetTitle className="sr-only">Commandes café</SheetTitle>
              <CommandesBoard dateKey={dateKey} />
            </div>
          ) : (
            content
          )}
        </SheetContent>
      </Sheet>
    ) : (
      <Dialog open={open} onOpenChange={toggle}>
        <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
          {content}
        </DialogContent>
      </Dialog>
    );

  const paidSwitch = (
    <label className="flex shrink-0 items-center gap-1.5 rounded-lg border bg-background px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
      Payé
      <Switch checked={paidNow} onCheckedChange={changePaid} />
    </label>
  );

  return (
    <div className={cn(trigger === "bar" ? "block" : "flex items-center gap-1")}>
      {trigger === "bar" ? (
        <>
        <JournalTile
          icon={<Coffee />}
          iconClass="bg-primary/10 text-primary"
          title="Café"
          hotkey="C"
          sub={
            dayDue > 0 ? (
              <b className="text-red-600">{dayDue.toFixed(1)} DT à encaisser</b>
            ) : (
              "Rien à encaisser"
            )
          }
          onClick={() => {
            setView("sell");
            toggle(true);
          }}
        >
          {appOrders ? (
            <button
              type="button"
              onClick={() => {
                setView("orders");
                setOpen(true);
              }}
              className="shrink-0 rounded-full bg-red-600 px-2.5 py-1.5 text-[11px] font-bold leading-4 text-white transition-colors duration-200 animate-in fade-in-0 zoom-in-95 hover:bg-red-700 motion-reduce:animate-none"
            >
              {appOrders} commande{appOrders > 1 ? "s" : ""}
            </button>
          ) : null}
        </JournalTile>
        {/* Phones */}
        <button
          type="button"
          onClick={() => {
            setView("sell");
            toggle(true);
          }}
          className="flex w-full flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3 text-left shadow-sm transition-colors duration-200 hover:border-primary/40 sm:hidden"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Coffee className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-sm font-bold">
              Café rapide
              <kbd className="hidden rounded border bg-muted px-1.5 text-[10px] font-medium text-muted-foreground sm:inline">
                C
              </kbd>
            </span>
            <span className="block text-xs text-muted-foreground">
              {dayDue > 0 ? (
                <span className="font-semibold text-red-600">{dayDue.toFixed(1)} DT café à encaisser</span>
              ) : (
                "Rien à encaisser"
              )}
              {outCount ? ` · ${outCount} produit${outCount > 1 ? "s" : ""} en rupture` : ""}
            </span>
          </span>
          <span className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground">Ouvrir</span>
        </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => toggle(true)}
          aria-label={`Café de ${memberName}`}
          className={cn(
            "flex min-h-11 w-full min-w-[9rem] items-center gap-2 rounded-lg px-2 text-left text-xs font-semibold transition-colors duration-200 hover:bg-muted",
            !qtyTotal ? "text-muted-foreground" : allPaid ? "text-emerald-600" : "text-red-600"
          )}
        >
          <Coffee className="h-4 w-4 shrink-0" />
          <span className="tabular-nums">
            {qtyTotal
              ? `${qtyTotal}× · ${allPaid ? "payé" : `${unpaidAmount.toFixed(1)} DT à payer`}`
              : "Ajouter"}
          </span>
          {pendingCount ? (
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" title="Commande en attente" />
          ) : null}
          <Plus className="ml-auto h-3.5 w-3.5 text-muted-foreground" />
        </button>
      )}

      {frame(
        <>
          <div className="shrink-0 border-b bg-muted/30 px-5 py-4">
            <div className="flex items-center gap-3 pr-6">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
                {isCounter ? <Store className="h-5 w-5" /> : initialsOf(cur.name)}
              </span>
              <div className="min-w-0 flex-1 text-left">
                <Title className="truncate text-base">{title}</Title>
                <p className="text-xs text-muted-foreground">
                  Café / boutique · {qtyTotal} article{qtyTotal > 1 ? "s" : ""}
                  {pendingCount ? ` · ${pendingCount} en attente` : ""}
                </p>
              </div>
              {unpaidAmount > 0 ? (
                <Badge variant="destructive" className="shrink-0">
                  {unpaidAmount.toFixed(1)} DT à payer
                </Badge>
              ) : qtyTotal > 0 ? (
                <Badge className="shrink-0 bg-emerald-600 hover:bg-emerald-600">
                  Tout payé
                </Badge>
              ) : null}
            </div>
          </div>

          <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_340px] md:overflow-hidden">
            {/* Add products */}
            <section className="flex min-h-0 min-w-0 flex-col border-b md:border-b-0 md:border-r">
              {chips ? (
                <div className="shrink-0 border-b px-4 py-3">
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Pour qui ?
                  </p>
                  {chips}
                </div>
              ) : null}
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-3">
                <div className="relative min-w-[150px] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    ref={searchRef}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      const first = filtered.find((p) => p.stock >= qty);
                      if (e.key === "Enter" && query.trim() && first && !add.isPending) {
                        e.preventDefault();
                        addProduct(first.id);
                      }
                    }}
                    placeholder="Rechercher… (Entrée = 1er résultat)"
                    className="h-9 pl-8 text-sm"
                  />
                </div>
                <div className="flex shrink-0 items-center gap-0.5 rounded-lg border bg-background p-0.5">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    disabled={qty <= 1}
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </Button>
                  <span className="w-6 text-center text-sm font-bold tabular-nums">
                    {qty}
                  </span>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    onClick={() => setQty((q) => Math.min(20, q + 1))}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                </div>
                {paidSwitch}
              </div>

              <div className="min-h-[220px] flex-1 space-y-3 px-4 py-3 md:overflow-y-auto">
                {habitProducts.length ? (
                  <button
                    type="button"
                    disabled={add.isPending}
                    onClick={() => habitProducts.forEach((p) => addProduct(p.id, 1))}
                    className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 px-3 text-left transition-colors duration-200 hover:bg-primary/10"
                  >
                    <Repeat className="h-5 w-5 shrink-0 text-primary" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold">Comme d’habitude</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {habitProducts.map((p) => p.name).join(" + ")} ·{" "}
                        {habitProducts.reduce((s, p) => s + priceFor(p, 1).total, 0).toFixed(1)} DT
                      </span>
                    </span>
                  </button>
                ) : null}
                {filtered.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground">
                    <PackageX className="h-7 w-7 text-muted-foreground/60" />
                    {products.length === 0
                      ? "Aucun produit. Ajoutez-en dans Produits."
                      : "Aucun produit ne correspond à la recherche."}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
                    {filtered.map((p) => {
                      const out = p.stock < qty;
                      const dealPrice = priceFor(p, qty);
                      const missing = out && onBuy ? missingItemOf?.(p.id) : null;
                      if (missing) {
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => onBuy!(missing.id)}
                            className="flex min-h-[5.5rem] flex-col justify-center gap-1 rounded-xl border border-dashed border-red-300 bg-red-50/50 px-3 text-left transition-colors duration-200 hover:bg-red-50 dark:border-red-900 dark:bg-red-950/20"
                          >
                            <span className="truncate text-xs font-semibold text-muted-foreground">{p.name}</span>
                            <span className="flex items-center gap-1 text-[11px] font-semibold text-red-600">
                              <ShoppingCart className="h-3 w-3 shrink-0" />
                              Manque {missing.name} · Acheter
                            </span>
                          </button>
                        );
                      }
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={out}
                          onClick={() => addProduct(p.id)}
                          className={cn(
                            "group relative flex flex-col overflow-hidden rounded-xl border text-left transition disabled:cursor-not-allowed disabled:opacity-50",
                            "hover:-translate-y-0.5 hover:border-primary hover:shadow-sm active:translate-y-0 active:shadow-none motion-reduce:transform-none",
                            flashId === p.id &&
                              "border-emerald-400 ring-2 ring-emerald-200"
                          )}
                        >
                          <div className="relative flex h-16 items-center justify-center bg-muted/60">
                            {p.img ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={p.img}
                                alt=""
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <Coffee className="h-6 w-6 text-muted-foreground/50" />
                            )}
                            {flashId === p.id ? (
                              <div className="absolute inset-0 flex items-center justify-center bg-emerald-500/80 animate-in fade-in-0 zoom-in-95 duration-150 motion-reduce:animate-none">
                                <Check className="h-5 w-5 text-white" />
                              </div>
                            ) : null}
                            {dealPrice.tag ? (
                              <span
                                className={cn(
                                  "absolute left-1 top-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold leading-none text-white shadow animate-in fade-in-0 zoom-in-95 duration-200 motion-reduce:animate-none",
                                  dealPrice.gift ? "bg-gradient-to-r from-amber-500 to-rose-500" : "bg-emerald-600"
                                )}
                              >
                                {dealPrice.tag}
                              </span>
                            ) : null}
                            {p.stock <= 5 ? (
                              <Badge
                                variant={out ? "destructive" : "secondary"}
                                className="absolute right-1 top-1 h-4 px-1.5 text-[9px] leading-none"
                              >
                                {out ? "Rupture" : `${p.stock} restants`}
                              </Badge>
                            ) : null}
                          </div>
                          <div className="px-2 py-1.5">
                            <p className="truncate text-xs font-semibold leading-tight">
                              {p.name}
                            </p>
                            {dealPrice.tag ? (
                              <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                <s className="mr-1 font-normal text-muted-foreground">
                                  {(p.sellingPrice * qty).toFixed(1)}
                                </s>
                                {dealPrice.total.toFixed(1)} DT
                              </p>
                            ) : (
                              <p className="text-[11px] font-medium text-primary">
                                {(p.sellingPrice * qty).toFixed(1)} DT
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* Day ticket */}
            <section className="flex min-h-0 flex-col bg-muted/20">
              <div className="flex shrink-0 items-center gap-2 border-b px-4 py-3">
                <Receipt className="h-4 w-4 text-muted-foreground" />
                <p className="text-sm font-semibold">Ticket du jour</p>
              </div>

              <div className="min-h-[160px] flex-1 space-y-2 px-3 py-3 md:overflow-y-auto">
                {ticket.length === 0 ? (
                  <p className="py-10 text-center text-xs text-muted-foreground">
                    Aucune commande aujourd’hui.
                    <br />
                    Touchez un produit pour l’ajouter.
                  </p>
                ) : (
                  ticket.map((o) => {
                    const busy = rowBusy(o.id);
                    const isPending = o.status === "PENDING";
                    const confirming = confirmingId === o.id;
                    return (
                      <div
                        key={o.id}
                        className={cn(
                          "rounded-xl border bg-background p-2.5 shadow-sm transition",
                          o.id.startsWith("tmp-") &&
                            "animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none",
                          isPending && "border-amber-300",
                          busy && "opacity-60"
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold leading-tight">
                              {o.product?.name || "Produit"}
                            </p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {o.isGift ? (
                                <span className="font-semibold text-amber-700 dark:text-amber-300">
                                  🎁 cadeau
                                </span>
                              ) : o.promotionId && o.product?.sellingPrice != null ? (
                                <>
                                  <s className="mr-1">
                                    {(o.product.sellingPrice * (o.quantite || 0)).toFixed(1)}
                                  </s>
                                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                    {lineAmount(o).toFixed(1)} DT · promo
                                  </span>
                                </>
                              ) : (
                                <>{lineAmount(o).toFixed(1)} DT</>
                              )}
                              {o.createdAt
                                ? ` · ${format(new Date(o.createdAt), "HH:mm")}`
                                : ""}
                              {isPending ? (
                                <span className="ml-1 font-medium text-amber-600">
                                  · En attente
                                </span>
                              ) : null}
                            </p>
                          </div>
                          <div className="flex items-center rounded-md border bg-background">
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8"
                              disabled={busy}
                              title={o.quantite <= 1 ? "Retirer" : "Un de moins"}
                              onClick={() =>
                                o.quantite > 1
                                  ? act.mutate({ id: o.id, action: "qty", quantity: o.quantite - 1 })
                                  : isPending
                                    ? setConfirmingId(o.id)
                                    : removeLine(o)
                              }
                            >
                              <Minus className="h-3 w-3" />
                            </Button>
                            <span className="w-6 text-center text-xs font-bold tabular-nums">
                              {o.quantite}
                            </span>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8"
                              disabled={busy || (o.product?.stock ?? 1) < 1}
                              title="Un de plus"
                              onClick={() =>
                                act.mutate({ id: o.id, action: "qty", quantity: o.quantite + 1 })
                              }
                            >
                              <Plus className="h-3 w-3" />
                            </Button>
                          </div>
                        </div>

                        <div className="mt-2 flex items-center gap-1.5">
                          {confirming ? (
                            <>
                              <span className="flex-1 text-[11px] font-medium text-red-600">
                                Refuser et rendre le stock ?
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-8 px-2 text-[11px]"
                                onClick={() => setConfirmingId(null)}
                              >
                                Non
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="destructive"
                                className="h-8 px-2 text-[11px]"
                                disabled={busy}
                                onClick={() => act.mutate({ id: o.id, action: "reject" })}
                              >
                                Oui
                              </Button>
                            </>
                          ) : (
                            <>
                              {isPending ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-8 px-2 text-[11px]"
                                  disabled={busy}
                                  onClick={() => act.mutate({ id: o.id, action: "confirm" })}
                                >
                                  <Check className="mr-1 h-3 w-3" />
                                  Valider
                                </Button>
                              ) : null}
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  act.mutate({ id: o.id, action: o.isPayed ? "unpay" : "pay" })
                                }
                                title={o.isPayed ? "Marquer non payé" : "Marquer payé"}
                                className={cn(
                                  "inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition-colors duration-200",
                                  o.isPayed
                                    ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-400"
                                    : "border border-emerald-600 text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
                                )}
                              >
                                {busy && act.variables?.action.endsWith("pay") ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : o.isPayed ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <Banknote className="h-3.5 w-3.5" />
                                )}
                                {o.isPayed ? "Payé" : `Encaisser ${lineAmount(o).toFixed(1)} DT`}
                              </button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-8 px-2 text-[11px] text-red-600 hover:bg-red-50 hover:text-red-700"
                                disabled={busy}
                                onClick={() => (isPending ? setConfirmingId(o.id) : removeLine(o))}
                              >
                                {isPending ? (
                                  <Ban className="mr-1 h-3 w-3" />
                                ) : (
                                  <X className="mr-1 h-3 w-3" />
                                )}
                                {isPending ? "Refuser" : "Retirer"}
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>

          {/* Pay bar: always visible, also on a phone where the ticket sits below the products */}
          <div className="flex shrink-0 items-center gap-3 border-t bg-background px-4 py-3">
            <div className="min-w-0 flex-1 text-xs tabular-nums">
              <span className="text-muted-foreground">
                Total {total.toFixed(1)} DT · Payé {(total - unpaidAmount).toFixed(1)} DT
              </span>
              <p
                className={cn(
                  "text-base font-extrabold",
                  unpaidAmount > 0 ? "text-red-600" : "text-emerald-600"
                )}
              >
                Reste {unpaidAmount.toFixed(1)} DT
              </p>
            </div>
            {ticket.length > 0 ? (
              unpaidAmount > 0 ? (
                <Button
                  type="button"
                  className="h-11 bg-emerald-600 px-5 hover:bg-emerald-700"
                  disabled={payAll.isPending}
                  onClick={() => payAllNow(true)}
                >
                  {payAll.isPending ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  ) : (
                    <Check className="mr-1.5 h-4 w-4" />
                  )}
                  Encaisser tout
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  disabled={payAll.isPending}
                  onClick={() => payAllNow(false)}
                >
                  Annuler le paiement de tout
                </Button>
              )
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
