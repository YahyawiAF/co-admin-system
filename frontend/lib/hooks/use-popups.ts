"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { memberOnboardingApi, mobileApi } from "@/lib/api/resources";
import { useModalFree } from "@/lib/modal-gate";
import { DEFAULT_POPUPS, nextPopup, type PopupId } from "@/lib/popups";
import { isStandalonePwa } from "@/lib/visitor-notify";
import {
  checkinRewardIsFirstVisit,
  clearCheckinReward,
  clearTarifPrompt,
  hasCheckinReward,
  hasTarifPrompt,
  readVisitPopups,
  writeVisitPopups,
} from "@/lib/visitorCache";

/** A dead network can leave a request hanging: don't hold the pop-ups longer than this. */
const SETTINGS_WAIT_MS = 6_000;

/** The space's pop-up settings; the defaults when they can't be loaded. */
export function usePopupSettings(memberId: string | null | undefined, enabled = true) {
  const { data, isFetched, fetchStatus } = useQuery({
    queryKey: ["popup-settings", "member", memberId],
    queryFn: () => mobileApi.popupSettings(memberId!),
    enabled: !!memberId && enabled,
    staleTime: 60_000,
  });
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const t = window.setTimeout(() => setLate(true), SETTINGS_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [enabled]);
  return {
    settings: data ?? DEFAULT_POPUPS,
    settled: !!data || isFetched || fetchStatus === "paused" || late,
  };
}

type Visit = {
  id: string;
  /** Checked in just now from this app: only then do pop-ups open by themselves */
  fresh: boolean;
  firstVisit: boolean;
  /** « Je suis arrivé » tapped (a QR scan never asks for a tarif) */
  askTarif: boolean;
  /** Seen and closed during this visit, kept on the device: a reload does not start again */
  shown: PopupId[];
};

/**
 * Pop-ups after a fresh check-in: one at a time, in the admin's order, up to the admin's
 * maximum. Sheets the member opens by hand are not handled here: they never count.
 */
export function useVisitPopups({
  slug,
  memberId,
  sessionId,
  canAskTarif,
}: {
  slug: string;
  memberId: string;
  /** null while the session is not confirmed by the server */
  sessionId: string | null;
  /** The tarif can still be chosen; undefined while the prices load */
  canAskTarif: boolean | undefined;
}) {
  const [visit, setVisit] = useState<Visit | null>(null);
  const [current, setCurrent] = useState<PopupId | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    setCurrent(null);
    setVisit({
      id: sessionId,
      fresh: hasCheckinReward(slug),
      firstVisit: checkinRewardIsFirstVisit(slug),
      askTarif: hasTarifPrompt(slug),
      shown: readVisitPopups(slug, sessionId),
    });
  }, [slug, sessionId]);

  const fresh = !!visit?.fresh;
  const { settings, settled } = usePopupSettings(memberId, fresh);
  const isOn = (id: PopupId) => settings.items.some((i) => i.id === id && i.on);
  const needsStatus =
    fresh && settled && (isOn("source") || isOn("install") || isOn("profile"));
  const onboarding = useQuery({
    queryKey: ["member-onboarding", memberId],
    queryFn: () => memberOnboardingApi.status(memberId),
    enabled: needsStatus,
    staleTime: 60_000,
  });
  const status = onboarding.data;
  const statusFailed = onboarding.isError || onboarding.fetchStatus === "paused";

  const next = useMemo(() => {
    if (!visit?.fresh || !settled || current) return null;
    const unknown = statusFailed ? false : undefined;
    return nextPopup(settings, visit.shown, {
      tarif: visit.askTarif ? canAskTarif : false,
      // Its text names the tarif: wait for the prices too
      reward: canAskTarif === undefined ? undefined : true,
      source: status ? status.askSource : unknown,
      install: status ? status.firstVisit && !status.hasApp && !isStandalonePwa() : unknown,
      profile: status ? status.askProfile : unknown,
    });
  }, [visit, settled, current, settings, canAskTarif, status, statusFailed]);

  // Also leaves the time for the previous sheet to slide out
  const free = useModalFree(!!next && next !== "wait");
  useEffect(() => {
    if (free && next && next !== "wait") setCurrent(next);
  }, [free, next]);

  // Nothing left: the check-in is not "fresh" any more
  const done = fresh && settled && !current && next === null;
  useEffect(() => {
    if (!done) return;
    clearCheckinReward(slug);
    clearTarifPrompt(slug);
    setVisit((v) => (v ? { ...v, fresh: false } : v));
  }, [done, slug]);

  useEffect(() => {
    if (visit?.shown.length) writeVisitPopups(slug, visit.id, visit.shown);
  }, [slug, visit]);

  const close = useCallback((id: PopupId) => {
    setCurrent((c) => (c === id ? null : c));
    setVisit((v) => (v && !v.shown.includes(id) ? { ...v, shown: [...v.shown, id] } : v));
  }, []);

  // The tarif got fixed or paid at the desk while its sheet was open
  useEffect(() => {
    if (current === "tarif" && canAskTarif === false) close("tarif");
  }, [current, canAskTarif, close]);

  return { current, close, firstVisit: !!visit?.firstVisit, installOn: fresh && isOn("install") };
}
