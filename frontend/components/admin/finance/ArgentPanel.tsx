"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ListPager, usePaged } from "@/components/ui/list-pager";
import { cn } from "@/lib/utils";
import { caisseApi } from "@/lib/api/resources";
import { dt, managerApi, type MoneyPlan } from "@/lib/api/manager";
import { InfoButton } from "./InfoModal";
import { Answer, plural } from "./finance-ui";
import { MONEY_KEY, QUESTIONS_KEY } from "./MoneyQuestions";

type Line = MoneyPlan["lines"][number];
type EditKey = "bank" | "taxes" | "promised" | "payroll" | "reserve" | "safe";

const pill = "inline-block rounded-full px-2 py-0.5 text-xs font-semibold";

/** Where a number comes from, in the words of the page. */
function sourceOf(l: Line | undefined) {
  if (!l) return { text: "manque", cls: "bg-rose-100 text-rose-700", stale: false };
  const at = l.source.at ?? "";
  const stale = at.includes("à revoir");
  switch (l.source.kind) {
    case "APP":
      return { text: at ? `app · ${at}` : "app", cls: "bg-emerald-50 text-emerald-800", stale: false };
    case "APP_UNCONFIRMED":
      return { text: "app · non confirmé", cls: "bg-amber-100 text-amber-800", stale: true };
    case "ANSWER":
      return stale
        ? { text: `votre réponse · ${at}`, cls: "bg-amber-100 text-amber-800", stale: true }
        : { text: at ? `votre réponse · ${at}` : "votre réponse", cls: "bg-sky-100 text-sky-800", stale: false };
    case "DEFAULT":
      return { text: "à confirmer", cls: "bg-amber-100 text-amber-800", stale: true };
    case "UNKNOWN":
      return { text: "à vérifier", cls: "bg-amber-100 text-amber-800", stale: true };
    case "CALC":
      return { text: "calcul", cls: "bg-muted text-muted-foreground", stale: false };
    default:
      return { text: "manque", cls: "bg-rose-100 text-rose-700", stale: true };
  }
}

const EDIT: Record<EditKey, { title: string; ask: string; note: string; unit?: string }> = {
  bank: { title: "Banque", ask: "Solde du compte aujourd’hui (DT)", note: "Regardez votre appli bancaire. On vous le redemande dans 7 jours." },
  taxes: { title: "Impôts / TVA", ask: "À mettre de côté pour les 3 prochains mois (DT)", note: "Ce que vous devrez payer bientôt." },
  promised: { title: "Déjà promis", ask: "Argent réservé à un achat ou une personne (DT)", note: "Ex. matériel commandé, avance promise. 0 si rien." },
  payroll: { title: "Salaires + CNSS", ask: "Par mois (DT)", note: "0 si personne n’est payé." },
  reserve: { title: "Réserve", ask: "Combien de mois de charges garder ?", note: "3 mois = 3 × les charges du mois.", unit: "mois" },
  safe: { title: "Corriger le coffre", ask: "Combien il y a dans le coffre, compté (DT)", note: "L’app ajoute un mouvement « correction » de l’écart. L’historique ne change pas." },
};

type Row = { label: string; value: number | null; /** Shown while there is no value */ none?: string; line?: Line; how: string; acts: Array<[string, () => void]> };

/** One number: what it is, how much, where it comes from, and the button that changes it. */
function MoneyRow({ r }: { r: Row }) {
  const s = sourceOf(r.line);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-medium">{r.label}</div>
        <div className="text-[13px] text-muted-foreground">{r.how}</div>
      </div>
      <div className="shrink-0 text-right">
        <div className={cn("text-lg font-bold tabular-nums", r.value == null && "text-sm font-semibold", r.value == null && (r.none ? "text-muted-foreground" : "text-amber-800 dark:text-amber-300"))}>{r.value == null ? r.none ?? "à renseigner" : dt(r.value)}</div>
        {s.stale && r.value != null ? <span className={cn(pill, s.cls)}>{s.text}</span> : <div className="text-xs text-muted-foreground">{r.value == null ? "" : s.text}</div>}
      </div>
      <div className="flex w-full flex-wrap gap-x-4 sm:w-[190px] sm:flex-col sm:items-end">
        {r.acts.map(([text, go]) => (
          <button key={text} type="button" onClick={go} className="min-h-8 text-sm font-medium text-primary hover:underline">{text}</button>
        ))}
      </div>
    </div>
  );
}

function MoneyList({ title, info, rows, total, totalLabel }: { title: string; info?: ReactNode; rows: Row[]; total: string; totalLabel: string }) {
  return (
    <Card className="shadow-none">
      <CardContent className="p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{title}</h2>
          {info}
        </div>
        <div className="mt-1 divide-y">{rows.map((r) => <MoneyRow key={r.label} r={r} />)}</div>
        <div className="flex items-baseline justify-between gap-3 border-t-2 pt-3 text-[15px] font-semibold">
          <span>{totalLabel}</span>
          <span className={cn("tabular-nums", /\d/.test(total) ? "text-xl font-bold" : "text-sm text-muted-foreground")}>{total}</span>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Finance › Disponible: how much can be used. Two lists, what there is and what
 * to keep: every number says where it comes from and how to change it.
 */
export function ArgentPanel({ plan, toAsk, onAsk, onGoTab }: { plan: MoneyPlan; toAsk: number; onAsk: () => void; onGoTab?: (tab: string) => void }) {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<EditKey | null>(null);
  const [draft, setDraft] = useState("");
  const [moves, setMoves] = useState(false);
  const line = (k: string) => plan.lines.find((l) => l.key === k);
  const amt = (k: string) => line(k)?.amount ?? null;
  const show = (n: number | null) => (n == null ? "?" : dt(n));
  /** Caisse + coffre + banque, as far as it is known */
  const known = (amt("cash") ?? 0) + (amt("safe") ?? 0) + (amt("bank") ?? 0);

  const save = useMutation({
    mutationFn: async ({ key, value }: { key: EditKey; value: number }) => {
      if (key === "safe") {
        const diff = Math.round((value - (amt("safe") ?? 0)) * 100) / 100;
        if (Math.abs(diff) < 0.01) return null;
        await caisseApi.addCoffre({ type: diff > 0 ? "IN" : "OUT", amount: Math.abs(diff), label: "Correction après comptage" });
        return null;
      }
      return managerApi.answer(key, { value, label: key === "reserve" ? `${value} mois` : `${value} DT` });
    },
    onSuccess: (res) => {
      if (res) qc.setQueryData(QUESTIONS_KEY, res);
      qc.invalidateQueries({ queryKey: MONEY_KEY });
      qc.invalidateQueries({ queryKey: ["coffre"] });
      toast.success("Enregistré, la page est recalculée");
      setEdit(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const open = (k: EditKey) => {
    const now = k === "reserve" ? plan.reserveMonths : k === "payroll" ? null : amt(k);
    setDraft(now == null ? "" : String(now));
    setEdit(k);
    setMoves(false);
  };

  // « Ce que ça change », computed here before saving
  const preview = useMemo(() => {
    if (!edit) return null;
    const v = Number(draft);
    if (draft === "" || !Number.isFinite(v)) return null;
    const liquid = known;
    const keep = plan.keep ?? 0;
    const costs = plan.monthlyCosts ?? 0;
    let l2 = liquid;
    let k2 = keep;
    if (edit === "bank" || edit === "safe") l2 = liquid - (amt(edit) ?? 0) + v;
    if (edit === "taxes" || edit === "promised") k2 = keep - (amt(edit) ?? 0) + v;
    if (edit === "reserve") k2 = keep + (v - plan.reserveMonths) * costs;
    // An answer still missing: the total stays unknown, never counted as 0
    return {
      liquid: amt("bank") == null && edit !== "bank" ? null : l2,
      keep: plan.keep == null ? null : k2,
      invest: plan.keep == null ? null : Math.max(0, l2 - k2),
    };
  }, [edit, draft, plan]); // eslint-disable-line react-hooks/exhaustive-deps

  const noPayroll = plan.missing.includes("Salaires + CNSS");
  const noCharges = plan.missing.includes("Charges fixes");
  const bankStale = amt("bank") != null && sourceOf(line("bank")).stale;
  const have: Row[] = [
    { label: "Caisse", value: amt("cash"), line: line("cash"), how: line("cash")?.detail || "ouverture + espèces du jour − dépenses de la caisse", acts: [["Voir la caisse", () => onGoTab?.("caisse")]] },
    { label: "Coffre", value: amt("safe"), line: line("safe"), how: "les clôtures, moins ce qui en sort", acts: [["Voir ou corriger", () => setMoves(true)]] },
    { label: "Banque", value: amt("bank"), line: line("bank"), how: bankStale ? "ancienne réponse : si le solde a changé, le total est faux" : "le solde du compte, saisi par vous", acts: [[amt("bank") == null ? "Saisir la banque" : "Mettre à jour", () => open("bank")]] },
  ];
  const toKeep: Row[] = [
    {
      label: "Charges et salaires du mois",
      value: amt("bills"),
      line: line("bills"),
      how: noPayroll || noCharges ? `il manque ${[noCharges ? "les charges" : "", noPayroll ? "les salaires" : ""].filter(Boolean).join(" et ")}` : "les charges de Dépenses + les salaires",
      acts: [["Voir les charges", () => onGoTab?.("depenses")], [noPayroll ? "Saisir les salaires" : "Modifier les salaires", () => open("payroll")]],
    },
    { label: "Impôts / TVA", value: amt("taxes"), line: line("taxes"), how: "pour les 3 prochains mois", acts: [[amt("taxes") == null ? "Saisir" : "Modifier", () => open("taxes")]] },
    { label: "Déjà promis", value: amt("promised"), line: line("promised"), how: "réservé à un achat ou une personne", acts: [[amt("promised") == null ? "Saisir" : "Modifier", () => open("promised")]] },
    { label: `Réserve de ${plan.reserveMonths} mois`, value: amt("reserve"), none: "pas encore connu", line: line("reserve"), how: amt("reserve") == null ? "se calcule avec les charges et les salaires" : `${plan.reserveMonths} fois les charges et salaires du mois`, acts: [["Changer le nombre de mois", () => open("reserve")]] },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Answer
        sub={toAsk ? `Il manque ${plural(toAsk, "réponse")} pour savoir combien vous pouvez utiliser. Une question à la fois.` : undefined}
        action={toAsk ? <Button size="lg" className="max-sm:w-full" onClick={onAsk}>Répondre</Button> : null}
      >
        {plan.liquid == null ? (
          <>Vous avez au moins <b>{dt(known)}</b>, sans compter la banque.</>
        ) : plan.invest == null || plan.keep == null ? (
          <>Vous avez <b>{dt(plan.liquid)}</b>.</>
        ) : plan.invest > 0 ? (
          <>Vous pouvez utiliser <b className="text-emerald-700 dark:text-emerald-400">{dt(plan.invest)}</b>. Vous avez {dt(plan.liquid)}, il faut en garder {dt(plan.keep)}.</>
        ) : (
          <>Gardez tout pour l’instant. Vous avez <b>{dt(plan.liquid)}</b>, il faut en garder {dt(plan.keep)}{plan.verdict.kind === "NO" ? <> : il manque <b>{dt(plan.verdict.shortfall)}</b></> : null}.</>
        )}
      </Answer>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <MoneyList
          title="Ce que vous avez"
          rows={have}
          totalLabel={plan.liquid == null ? "Au moins" : "Total"}
          total={dt(known)}
          info={
            <InfoButton title="Comment l’argent est calculé">
              <p><b>Vous avez</b> = caisse + coffre + banque.</p>
              <p><b>À garder</b> = charges du mois + salaires + impôts + déjà promis + réserve (mois × charges et salaires).</p>
              <p><b>Vous pouvez utiliser</b> = ce que vous avez − à garder, jamais moins de 0.</p>
              <ul className="list-disc space-y-1.5 pl-5">
                <li><b>Caisse</b> : ouverture + espèces encaissées − dépenses payées de la caisse.</li>
                <li><b>Coffre</b> : la somme de ses mouvements. Chaque clôture y met « compté − gardé », chaque dépense « payée depuis le coffre » en sort. « Corriger » ajoute un mouvement de l’écart.</li>
                <li><b>Banque, impôts, promis, salaires, réserve</b> : vos réponses. La banque passe « à revoir » après 7 jours.</li>
                <li>L’argent que les clients vous doivent n’est compté qu’une fois payé.</li>
              </ul>
              <p>« app » = calculé par l’app. « votre réponse » = saisi par vous, modifiable.</p>
            </InfoButton>
          }
        />
        <MoneyList title="Ce qu’il faut garder" rows={toKeep} totalLabel="Total à garder" total={plan.keep == null ? "pas encore connu" : dt(plan.keep)} />
      </div>

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent phoneSheet className="fin sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{edit ? (edit === "safe" ? EDIT.safe.title : `Modifier : ${EDIT[edit].title}`) : ""}</DialogTitle>
          </DialogHeader>
          {edit ? (
            <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_220px]">
              <div className="space-y-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium">{EDIT[edit].ask}</span>
                  <Input type="number" inputMode="decimal" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} className="h-14 text-2xl font-bold" />
                </label>
                <p className="text-sm text-muted-foreground">{EDIT[edit].note}</p>
              </div>
              <div className="flex flex-col gap-2 rounded-xl bg-muted/60 p-3 text-sm">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ce que ça change</span>
                <span>Disponible : <b className="tabular-nums">{show(preview ? preview.liquid : plan.liquid)}</b></span>
                <span>À garder : <b className="tabular-nums">{show(preview ? preview.keep : plan.keep)}</b></span>
                <span>Libre : <b className="tabular-nums">{show(preview ? preview.invest : plan.invest)}</b></span>
                <Button
                  className="mt-auto"
                  disabled={save.isPending || draft === "" || !Number.isFinite(Number(draft)) || Number(draft) < 0}
                  onClick={() => save.mutate({ key: edit, value: Number(draft) })}
                >
                  {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Enregistrer
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <CoffreMoves open={moves} onOpenChange={setMoves} onCorrect={() => open("safe")} />
    </div>
  );
}

const KIND: Record<string, string> = { CLOTURE: "clôture", DEPENSE: "dépense", CAISSE: "caisse", MANUEL: "à la main" };

/** Every coffre movement, newest first, with the balance after each one. */
function CoffreMoves({ open, onOpenChange, onCorrect }: { open: boolean; onOpenChange: (o: boolean) => void; onCorrect: () => void }) {
  const q = useQuery({ queryKey: ["coffre"], queryFn: () => caisseApi.coffre(), enabled: open });
  const rows = useMemo(() => {
    const list = [...(q.data?.entries ?? [])].sort((a, b) => (a.dateKey + a.createdAt).localeCompare(b.dateKey + b.createdAt));
    let run = 0;
    return list.map((e) => ({ ...e, run: (run += e.type === "IN" ? e.amount : -e.amount) })).reverse();
  }, [q.data]);
  const paged = usePaged(rows, 20);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent phoneSheet className="fin max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Mouvements du coffre</DialogTitle>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{rows.length} mouvements · solde {q.data ? dt(q.data.balance) : "…"} · les plus récents d’abord</span>
          <Button size="sm" variant="outline" onClick={onCorrect}>Corriger le solde</Button>
        </div>
        {q.isLoading ? (
          <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <div className="text-sm">
            <div className="grid grid-cols-[44px_46px_minmax(0,1fr)_minmax(0,1fr)] gap-2 sm:grid-cols-[70px_70px_90px_100px_minmax(0,1fr)] border-b pb-2 text-xs font-semibold uppercase text-muted-foreground sm:grid-cols-[80px_80px_100px_110px_110px_minmax(0,1fr)]">
              <span>Date</span>
              <span>Sens</span>
              <span className="hidden sm:block">Sorte</span>
              <span>Montant</span>
              <span>Solde après</span>
              <span className="max-sm:hidden">Libellé</span>
            </div>
            {paged.pageItems.map((e) => (
              <div key={e.id} className="grid grid-cols-[44px_46px_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[70px_70px_90px_100px_minmax(0,1fr)] border-b py-2 tabular-nums animate-in fade-in-0 duration-200 motion-reduce:animate-none sm:grid-cols-[80px_80px_100px_110px_110px_minmax(0,1fr)]">
                <span>{format(new Date(`${e.dateKey}T12:00:00`), "dd/MM", { locale: fr })}</span>
                <span className={cn(pill, "justify-self-start", e.type === "IN" ? "bg-emerald-50 text-emerald-800" : "bg-rose-100 text-rose-700")}>{e.type === "IN" ? "entre" : "sort"}</span>
                <span className="hidden text-muted-foreground sm:block">{KIND[e.kind] ?? e.kind}</span>
                <span className={cn("font-semibold", e.type === "IN" ? "text-emerald-700" : "text-rose-700")}>
                  {e.type === "IN" ? "+ " : "− "}
                  {dt(e.amount)}
                </span>
                <span>{dt(e.run)}</span>
                <span className="truncate max-sm:col-span-4 max-sm:text-muted-foreground">{e.label || "—"}</span>
              </div>
            ))}
            <ListPager page={paged.page} lastPage={paged.lastPage} total={paged.total} onPage={paged.setPage} className="px-0" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

