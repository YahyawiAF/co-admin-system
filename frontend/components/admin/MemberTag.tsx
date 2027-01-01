"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, UserPen } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { membersApi } from "@/lib/api/resources";
import { personName, type PersonLike } from "@/lib/member-label";
import { cn } from "@/lib/utils";

/** The 4-character reference, always drawn the same way. */
export function RefChip({ value, className }: { value?: string | null; className?: string }) {
  if (!value) return null;
  return (
    <span
      className={cn(
        "shrink-0 rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-xs font-bold tracking-wider text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200",
        className,
      )}
    >
      {value}
    </span>
  );
}

/** « Sami Trabelsi · 12AF », large; the reference never splits from its dot. */
export function BigName({ person }: { person: PersonLike | null | undefined }) {
  const name = personName(person);
  return (
    <>
      {name}{" "}
      <span className="whitespace-nowrap">
        {name && person?.ref ? "· " : null}
        {person?.ref ?? (name ? null : "Visiteur")}
      </span>
    </>
  );
}

/** Small mark: this visit started from the member's phone. */
export function AppMark({ className }: { className?: string }) {
  return (
    <span
      title="Arrivé avec l’app"
      className={cn(
        "shrink-0 rounded-md bg-violet-100 px-1.5 py-0.5 text-xs font-bold text-violet-800 dark:bg-violet-950 dark:text-violet-200",
        className,
      )}
    >
      App
    </span>
  );
}

/** Name + reference. Nobody gave a name: the reference, and one tap to add it. */
export function MemberTag({
  person,
  memberId,
  canName = false,
  className,
}: {
  person: PersonLike | null | undefined;
  /** Needed for « Ajouter le nom » */
  memberId?: string | null;
  canName?: boolean;
  className?: string;
}) {
  const name = personName(person);
  return (
    <span className={cn("inline-flex min-w-0 max-w-full items-center gap-1.5", className)}>
      {name ? <span className="truncate">{name}</span> : null}
      <RefChip value={person?.ref} />
      {!name && !person?.ref ? <span>Visiteur</span> : null}
      {!name && canName && memberId ? <AddNameButton memberId={memberId} refLabel={person?.ref} /> : null}
    </span>
  );
}

export function AddNameButton({ memberId, refLabel }: { memberId: string; refLabel?: string | null }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => {
      const [firstName, ...rest] = name.trim().split(/\s+/);
      return membersApi.update(memberId, { firstName, lastName: rest.join(" ") || null });
    },
    onSuccess: () => {
      toast.success("Nom ajouté");
      setOpen(false);
      setName("");
      void qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    // Rows are often buttons themselves: typing here must not open them
    <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-11 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-bold text-indigo-700 transition-colors duration-150 hover:bg-indigo-50 active:bg-indigo-100 dark:text-indigo-300"
      >
        <UserPen className="h-4 w-4" />
        Ajouter le nom
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent phoneSheet aria-describedby={undefined} className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Nom de {refLabel || "ce visiteur"}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim() && !save.isPending) save.mutate();
            }}
          >
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              placeholder="Prénom et nom"
              aria-label="Prénom et nom"
              className="h-14 w-full rounded-2xl border bg-background px-4 text-lg font-bold outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="submit"
              disabled={!name.trim() || save.isPending}
              className="grid h-14 w-full place-items-center rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-base font-extrabold text-white disabled:opacity-50"
            >
              {save.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : "Enregistrer"}
            </button>
          </form>
        </DialogContent>
      </Dialog>
    </span>
  );
}
