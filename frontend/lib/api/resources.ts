import { http, API_BASE_URL } from "./httpClient";
import type {
  LearningSession,
  LinkPresetKey,
  PublicSurvey,
  SurveyDashboard,
  SurveyDetail,
  SurveyFilters,
  SurveyLink,
  SurveyQuestion,
  SurveyResponseRow,
  SurveySettings,
  SurveyStatus,
  SurveySummary,
  SurveyVolunteer,
} from "@/lib/surveys";
import type {
  AwayReason,
  HeardFrom,
  NewcomersOverview,
  NewcomersListResponse,
  MemberOffer,
  MemberProfileType,
  OnboardingStatus,
  HouseRulesSettings,
  HouseRulesReaders,
  MemberHouseRules,
  ClientsList,
  ClientFile,
  ClientRules,
  ClientSegment,
} from "@/lib/types";
import { withOrgQuery, getAdminOrganizationId } from "@/lib/admin-org";
import type { PricingRules, PricingTier } from "@/lib/session-pricing";
import type { PopupSettings } from "@/lib/popups";
import type {
  AdaptedSolution,
  AdvisorHealth,
  HealthAreaId,
  ToolDraft,
  ToolKind,
  StaffActionRow,
  StaffMember,
  StaffPermissions,
  AdvisorCategory,
  AdvisorFact,
  AdvisorLocation,
  AdvisorMissing,
  AdvisorNearbyPlace,
  AdvisorPrompt,
  AdvisorQuestion,
  AdvisorReport,
  AdvisorReportSummary,
  AdvisorSettings,
  BusinessInitiative,
  AdviceMetric,
  InitiativeChannel,
  InitiativeNote,
  InitiativeObjective,
  InitiativeStep,
  InitiativeVerdict,
  AdvisorDataIssue,
  LinkedKind,
  TargetKind,
  CampaignInput,
  CampaignCandidate,
  CampaignSegment,
  OutreachCampaign,
  OutreachCampaignDetail,
  Promotion,
  PromotionInput,
  PromotionVoucher,
  Journal,
  Member,
  PaginatedResponse,
  Price,
  VisitRequest,
  Facility,
  Abonnement,
  Space,
  SpaceTable,
  SpaceSeat,
  SpaceWall,
  SpaceFixture,
  OccupancyStats,
  CaisseSession,
  ProductOrder,
  DayFinanceSummary,
  SeatAssignmentInfo,
  MobileSeatSettings,
  MobileSeatMode,
  MemberInsights,
  StaffMessage,
  CoffreSummary,
  MonthFinanceSummary,
  PriceHistoryEntry,
  FinanceYearMonthRow,
  FinanceMonthDayRow,
  ServiceDemandRow,
  ProductsPerformance,
  SpaceUsageRow,
  AnalyticsClientRow,
  MemberGroup,
  SeatOccupant,
  Organization,
  SpaceEvent,
  EventAttendee,
  EventKind,
  EventStatus,
  MemberLedgerSummary,
  MemberLedgerEntry,
  LedgerKind,
  BookingRequest,
  OpenBookingFees,
  TodayBooking,
  DebtorMember,
  AwayArrivalsResponse,
  SeatHistoryDay,
  AppInstallPromo,
  PromoValueKind,
  AppInstallGlobalPromo,
  MemberAvailability,
  RegularMemberRow,
  TopPointsMember,
  WeeklyTrafficDay,
  DayTrafficCompare,
  DayTrafficResponse,
  LateBillingMode,
  PerformanceSettings,
  PerformanceOverview,
  ForecastAccuracy,
  ForecastScores,
  MonthForecast,
  UnusualDays,
  SchoolYear,
  CafeMonth,
  AdvisorDismissal,
  PerformanceChange,
  LeverMap,
  PerformanceInsight,
  MonthlyTarget,
  AbonnementOffer,
  OutreachList,
  OutreachReason,
  OutreachChannel,
  OutreachItem,
  OutreachHistory,
  OutreachOutcome,
  SuiviList,
} from "@/lib/types";
import { format } from "date-fns";

export type Product = {
  id: string;
  name: string;
  description?: string;
  /** Boisson, Gâteau, Désodorisant… (free text) */
  category?: string | null;
  purchasePrice: number;
  sellingPrice: number;
  stock: number;
  img?: string | null;
  organizationId?: string | null;
};

/** Recurring monthly charge template (loyer, internet…). */
export type Expense = {
  id: string;
  name: string;
  description?: string | null;
  amount: number;
  type: "MENSUEL" | "JOURNALIER";
  dueDay?: number | null;
};

export type SeatBooking = {
  id: string;
  eventKey: string;
  seatId: string;
  spaceId?: string;
  isBooked: boolean;
  isPermanent?: boolean;
  bookedAt?: string | null;
  memberId?: string | null;
};

export type DailyProduct = {
  id: string;
  productId: string;
  date?: string | null;
  quantite: number;
  product?: Product;
  status?: ProductOrder["status"];
  isPayed?: boolean;
  memberId?: string | null;
  externalRef?: string | null;
  journalId?: string | null;
  createdAt?: string;
  /** Price charged per unit when a promotion applied (else product.sellingPrice) */
  unitPrice?: number | null;
  promotionId?: string | null;
  /** Free « cadeau » from staff (2nd visit): 0 DT */
  isGift?: boolean;
};

/** Price charged per unit on a café order (promotion price when one applied). */
export const orderUnitPrice = (o: {
  unitPrice?: number | null;
  product?: { sellingPrice?: number | null } | null;
}) => o.unitPrice ?? o.product?.sellingPrice ?? 0;

export type ExpenseSource = "CAISSE" | "COFFRE" | "AUTRE";

/** One spent amount: quick expense (no template) or a paid charge. */
export type DailyExpense = {
  id: string;
  expenseId?: string | null;
  date?: string | null;
  amount: number;
  label: string;
  kind: "MENSUEL" | "JOURNALIER";
  source: ExpenseSource;
  Summary?: string | null;
  createdAt: string;
  expense?: Expense | null;
  /** yyyy-MM it is for (null = month of the date) */
  forMonth?: string | null;
  spreadMonths?: number;
  /** null = à classer */
  category?: ExpenseCategory | null;
  categoryLabel?: string | null;
  /** The category shown is the app's guess from the label */
  categoryGuessed?: boolean;
  /** Months it counts in (yyyy-MM) */
  months?: string[];
  /** Paid in a month, counted in another */
  otherMonth?: boolean;
  /** Declared after the cash was counted (contrôle du mois) */
  afterCount?: boolean;
  /** Perso : sort de la caisse, hors bénéfice business */
  isPersonal?: boolean;
  /** Worker who added it during their shift (null = owner) */
  createdBy?: { fullname: string | null } | null;
  /** In a month overview: the part of the expense that counts in this month */
  share?: number;
  /** In a month overview: the full amount paid */
  paidAmount?: number;
};

/** ExpenseCategoryDef.key */
export type ExpenseCategory = string;

/** Expense category the owner can rename, add, reorder (Finance › Dépenses › Gérer). */
export type ExpenseCategoryDef = {
  id: string;
  key: string;
  name: string;
  emoji: string;
  color: string;
  sortOrder: number;
  /** Comma-separated words used to guess the category from a label */
  keywords: string;
  /** Perso: leaves the cash, not counted in the bénéfice */
  excludeFromProfit: boolean;
  defaultSource: ExpenseSource;
  archived: boolean;
};

export type ExpenseSuggestion = {
  label: string;
  lastAmount: number;
  lastSource: ExpenseSource;
  /** null = à classer */
  category: ExpenseCategory | null;
  count: number;
};

export type ExpenseMonthOverview = {
  year: number;
  month: number;
  recurring: Array<{
    id: string;
    name: string;
    description?: string | null;
    amount: number;
    dueDay?: number | null;
    dueDate?: string | null;
    status: "paid" | "late" | "soon" | "todo";
    paid: number;
    payments: DailyExpense[];
  }>;
  oneOff: DailyExpense[];
  daily: {
    total: number;
    count: number;
    byLabel: Array<{ label: string; total: number; count: number }>;
    byDay: Array<{ date: string; total: number; count: number }>;
    rows: DailyExpense[];
  };
  totals: {
    spent: number;
    daily: number;
    chargesPaid: number;
    chargesRemaining: number;
    chargesPlanned: number;
    /** Money that left the caisse / coffre / bank this month (whatever month it is for) */
    bySource: Record<ExpenseSource, number>;
    byCategory?: Array<{ category: ExpenseCategory | null; label: string; total: number; count: number }>;
    /** Paid this month for another month */
    paidForOtherMonths?: number;
    /** Perso du mois (hors bénéfice business) */
    personal?: number;
  };
  paidForOther?: Array<{ id: string; label: string; amount: number; share: number; months: string[]; date: string; source: ExpenseSource }>;
};

export const journalApi = {
  list(params: {
    perPage?: number;
    page?: number;
    journalDate: Date | string;
  }) {
    const journalDate =
      typeof params.journalDate === "string"
        ? params.journalDate
        : format(params.journalDate, "yyyy-MM-dd");
    const q = new URLSearchParams({
      perPage: String(params.perPage ?? 50),
      page: String(params.page ?? 1),
      journalDate,
    });
    return http.get<PaginatedResponse<Journal>>(
      withOrgQuery(`/journal?${q}`),
    );
  },
  create(data: Partial<Journal>) {
    return http.post<Journal>("/journal", data);
  },
  update(id: string, data: Partial<Journal>) {
    return http.patch<Journal>(`/journal/${id}`, data);
  },
  remove(id: string) {
    return http.delete<void>(`/journal/${id}`);
  },
  byCheckInCode(code: string) {
    return http.get<Journal>(
      withOrgQuery(`/journal/check-in/${encodeURIComponent(code)}`),
    );
  },
  linkMember(id: string, memberId: string) {
    return http.post<Journal>(`/journal/${id}/link-member`, { memberId });
  },
  promoteMember(
    id: string,
    data: { firstName?: string; phone?: string; lastName?: string },
  ) {
    return http.post<Journal>(`/journal/${id}/promote-member`, data);
  },
};

export const membersApi = {
  list() {
    return http.get<Member[]>(withOrgQuery("/members/all"));
  },
  listPage(params: {
    page?: number;
    perPage?: number;
    search?: string;
    groupId?: string;
    status?: string;
    memberIds?: string[];
    profileType?: string;
    returnStatus?: string;
    offer?: string;
  } = {}) {
    const q = new URLSearchParams();
    for (const k of ["profileType", "returnStatus", "offer"] as const) {
      const v = params[k];
      if (v && v !== "all") q.set(k, v);
    }
    q.set("page", String(params.page ?? 1));
    q.set("perPage", String(params.perPage ?? 20));
    if (params.search?.trim()) q.set("search", params.search.trim());
    if (params.groupId && params.groupId !== "all") {
      q.set("groupId", params.groupId);
    }
    if (params.status && params.status !== "all") {
      q.set("status", params.status);
    }
    if (params.memberIds?.length) {
      q.set("memberIds", params.memberIds.join(","));
    }
    return http.get<PaginatedResponse<Member>>(
      withOrgQuery(`/members?${q.toString()}`),
    );
  },
  stats() {
    return http.get<{
      total: number;
      activeAbonnements: number;
      presentNow: number;
      /** Members whose first visit ever is today. */
      newToday?: number;
    }>(withOrgQuery("/members/stats"));
  },
  create(data: Partial<Member> & { password?: string }) {
    return http.post<Member>("/members", {
      ...data,
      organizationId:
        data.organizationId || getAdminOrganizationId() || undefined,
    });
  },
  update(id: string, data: Partial<Member>) {
    return http.patch<Member>(`/members/${id}`, data);
  },
  remove(id: string) {
    return http.delete<void>(`/members/${id}`);
  },
  insights(id: string) {
    return http.get<MemberInsights>(`/members/${id}/insights`);
  },
  ledger(id: string) {
    return http.get<MemberLedgerSummary>(`/members/${id}/ledger`);
  },
  addLedger(
    id: string,
    data: {
      kind: LedgerKind;
      amount: number;
      note?: string;
      dueDate?: string;
      source?: string;
      journalId?: string;
      abonnementId?: string;
    }
  ) {
    return http.post<MemberLedgerEntry>(`/members/${id}/ledger`, data);
  },
  settleLedger(entryId: string, settled = true) {
    return http.patch<MemberLedgerEntry>(`/members/ledger/${entryId}/settle`, {
      settled,
    });
  },
  offerLedger(entryId: string, received = 0) {
    return http.patch<MemberLedgerEntry>(`/members/ledger/${entryId}/offer`, {
      received,
    });
  },
  removeLedger(entryId: string) {
    return http.delete<void>(`/members/ledger/${entryId}`);
  },
  merge(targetId: string, sourceMemberId: string) {
    return http.post<Member>(`/members/${targetId}/merge`, { sourceMemberId });
  },
  debtors(includeSettled = false) {
    const path = includeSettled
      ? "/members/debtors?includeSettled=1"
      : "/members/debtors";
    return http.get<{ members: DebtorMember[] }>(withOrgQuery(path));
  },
};

export const groupsApi = {
  list() {
    return http.get<MemberGroup[]>(withOrgQuery("/groups"));
  },
  create(data: Partial<MemberGroup>) {
    return http.post<MemberGroup>("/groups", {
      ...data,
      organizationId: getAdminOrganizationId() || undefined,
    });
  },
  update(id: string, data: Partial<MemberGroup>) {
    return http.patch<MemberGroup>(`/groups/${id}`, data);
  },
  remove(id: string) {
    return http.delete<void>(`/groups/${id}`);
  },
  addMember(id: string, memberId: string) {
    return http.post<MemberGroup>(`/groups/${id}/members`, { memberId });
  },
  removeMember(id: string, memberId: string) {
    return http.delete<MemberGroup>(`/groups/${id}/members/${memberId}`);
  },
};

export const pricesApi = {
  list() {
    return http.get<Price[]>(withOrgQuery("/prices"));
  },
  create(data: Partial<Price>) {
    return http.post<Price>("/prices", {
      ...data,
      organizationId: getAdminOrganizationId() || undefined,
    });
  },
  update(id: string, data: Partial<Price>) {
    return http.put<Price>(`/prices/${id}`, data);
  },
  remove(id: string) {
    return http.delete<void>(`/prices/${id}`);
  },
  history(id: string) {
    return http.get<PriceHistoryEntry[]>(`/prices/${id}/history`);
  },
};

export const analyticsApi = {
  /** Finance → Nouveaux: first visits and returns within 14 days */
  newcomers(weeks = 12) {
    return http.get<NewcomersOverview>(`/analytics/newcomers?weeks=${weeks}`);
  },
  /** Finance → Nouveaux list (NOT_BACK | NEW | BACK | ALL), paginated */
  newcomersList(params: { status: string; days: number; page: number; perPage?: number }) {
    const q = new URLSearchParams({
      status: params.status,
      days: String(params.days),
      page: String(params.page),
      perPage: String(params.perPage ?? 20),
    });
    return http.get<NewcomersListResponse>(`/analytics/newcomers/list?${q}`);
  },
  financeMonthly(year: number) {
    return http.get<{ year: number; months: FinanceYearMonthRow[] }>(
      `/analytics/finance/monthly?year=${year}`,
    );
  },
  financeMonthDays(year: number, month: number) {
    return http.get<{ year: number; month: number; days: FinanceMonthDayRow[] }>(
      `/analytics/finance/month-days?year=${year}&month=${month}`,
    );
  },
  productsPerformance(from: string, to: string) {
    return http.get<ProductsPerformance>(
      `/analytics/products/performance?from=${from}&to=${to}`,
    );
  },
  servicesDemand(from?: string, to?: string) {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    const qs = q.toString();
    return http.get<{
      from: string;
      to: string;
      services: ServiceDemandRow[];
    }>(`/analytics/services/demand${qs ? `?${qs}` : ""}`);
  },
  serviceClients(priceId: string, from?: string, to?: string) {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    const qs = q.toString();
    return http.get<{
      priceId: string;
      from: string;
      to: string;
      clients: AnalyticsClientRow[];
    }>(`/analytics/services/${priceId}/clients${qs ? `?${qs}` : ""}`);
  },
  spacesUsage(from?: string, to?: string) {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    const qs = q.toString();
    return http.get<{ from: string; to: string; spaces: SpaceUsageRow[] }>(
      `/analytics/spaces/usage${qs ? `?${qs}` : ""}`,
    );
  },
  spaceClients(spaceId: string, from?: string, to?: string) {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    const qs = q.toString();
    return http.get<{
      spaceId: string;
      from: string;
      to: string;
      clients: AnalyticsClientRow[];
    }>(`/analytics/spaces/${spaceId}/clients${qs ? `?${qs}` : ""}`);
  },
  members(opts: {
    topServiceId?: string;
    topSpaceId?: string;
    from?: string;
    to?: string;
  }) {
    const q = new URLSearchParams();
    if (opts.topServiceId) q.set("topServiceId", opts.topServiceId);
    if (opts.topSpaceId) q.set("topSpaceId", opts.topSpaceId);
    if (opts.from) q.set("from", opts.from);
    if (opts.to) q.set("to", opts.to);
    return http.get<{
      memberIds: string[];
      topServiceId?: string;
      topSpaceId?: string;
      from: string;
      to: string;
    }>(`/analytics/members?${q.toString()}`);
  },
  regulars(opts: { from?: string; to?: string; limit?: number } = {}) {
    const q = new URLSearchParams();
    if (opts.from) q.set("from", opts.from);
    if (opts.to) q.set("to", opts.to);
    if (opts.limit) q.set("limit", String(opts.limit));
    return http.get<{ from: string; to: string; regulars: RegularMemberRow[] }>(
      withOrgQuery(`/analytics/attendance/regulars?${q.toString()}`),
    );
  },
  topPoints(limit = 10) {
    return http.get<{ members: TopPointsMember[] }>(
      withOrgQuery(`/analytics/members/top-points?limit=${limit}`),
    );
  },
  trafficWeekly(opts: { from?: string; to?: string } = {}) {
    const q = new URLSearchParams();
    if (opts.from) q.set("from", opts.from);
    if (opts.to) q.set("to", opts.to);
    return http.get<{ from: string; to: string; days: WeeklyTrafficDay[] }>(
      withOrgQuery(`/analytics/traffic/weekly?${q.toString()}`),
    );
  },
  trafficDay(opts: { date: string; compare: DayTrafficCompare; count: number }) {
    const q = new URLSearchParams({
      date: opts.date,
      compare: opts.compare,
      count: String(opts.count),
    });
    return http.get<DayTrafficResponse>(
      withOrgQuery(`/analytics/traffic/day?${q.toString()}`),
    );
  },
  houseRules(facilityId?: string) {
    const q = facilityId ? `?facilityId=${facilityId}` : "";
    return http.get<HouseRulesSettings>(`/analytics/house-rules${q}`);
  },
  updateHouseRules(
    facilityId: string | undefined,
    data: Partial<Omit<HouseRulesSettings, "facilityId" | "version">>,
  ) {
    const q = facilityId ? `?facilityId=${facilityId}` : "";
    return http.patch<HouseRulesSettings>(`/analytics/house-rules${q}`, data);
  },
  popupSettings(facilityId?: string) {
    const q = facilityId ? `?facilityId=${facilityId}` : "";
    return http.get<PopupSettings>(`/analytics/popups${q}`);
  },
  updatePopupSettings(facilityId: string | undefined, data: Partial<PopupSettings>) {
    const q = facilityId ? `?facilityId=${facilityId}` : "";
    return http.patch<PopupSettings>(`/analytics/popups${q}`, data);
  },
  houseRulesReaders(opts: { page: number; filter: "all" | "read" | "unread"; facilityId?: string }) {
    const q = new URLSearchParams({ page: String(opts.page), filter: opts.filter });
    if (opts.facilityId) q.set("facilityId", opts.facilityId);
    return http.get<HouseRulesReaders>(`/analytics/house-rules/readers?${q.toString()}`);
  },
  performanceSettings(facilityId?: string) {
    const q = facilityId ? `?facilityId=${facilityId}` : "";
    return http.get<PerformanceSettings>(`/analytics/performance/settings${q}`);
  },
  updatePerformanceSettings(
    facilityId: string | undefined,
    data: Partial<Omit<PerformanceSettings, "facilityId">>,
  ) {
    const q = facilityId ? `?facilityId=${facilityId}` : "";
    return http.patch<PerformanceSettings>(
      `/analytics/performance/settings${q}`,
      data,
    );
  },
  performanceTargets(year: number, facilityId?: string) {
    const q = new URLSearchParams({ year: String(year) });
    if (facilityId) q.set("facilityId", facilityId);
    return http.get<{ facilityId: string; year: number; targets: MonthlyTarget[] }>(
      `/analytics/performance/targets?${q.toString()}`,
    );
  },
  setPerformanceTarget(data: {
    facilityId?: string;
    year: number;
    month: number;
    revenue: number | null;
    netRevenue?: number | null;
    occupancyPct?: number | null;
  }) {
    return http.put<MonthlyTarget | null>("/analytics/performance/targets", data);
  },
  performanceOverview(year: number, month: number, facilityId?: string) {
    const q = new URLSearchParams({ year: String(year), month: String(month) });
    if (facilityId) q.set("facilityId", facilityId);
    return http.get<PerformanceOverview>(
      `/analytics/performance/overview?${q.toString()}`,
    );
  },
  performanceForecast(year: number, month: number, facilityId?: string) {
    const q = new URLSearchParams({ year: String(year), month: String(month) });
    if (facilityId) q.set("facilityId", facilityId);
    return http.get<MonthForecast>(`/analytics/performance/forecast?${q.toString()}`);
  },
  /** The forecast and every number behind it, saved as a file (needs the auth header, so fetched as a blob). */
  async downloadForecast(year: number, month: number, format: "csv" | "json", facilityId?: string) {
    const q = new URLSearchParams({ year: String(year), month: String(month), format });
    if (facilityId) q.set("facilityId", facilityId);
    const token = typeof window !== "undefined" ? localStorage.getItem("accessToken") : null;
    const org = getAdminOrganizationId();
    const res = await fetch(`${API_BASE_URL}/analytics/performance/forecast/export?${q.toString()}`, {
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(org && { "X-Organization-Id": org }),
      },
    });
    if (!res.ok) throw new Error("Export impossible");
    const name =
      /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] ||
      `prevision-${year}-${String(month).padStart(2, "0")}${format === "csv" ? "-jours.csv" : ".json"}`;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  performanceForecastScores() {
    return http.get<ForecastScores>("/analytics/performance/forecast/scores");
  },
  performanceForecastAccuracy(facilityId?: string) {
    const q = facilityId ? `?facilityId=${encodeURIComponent(facilityId)}` : "";
    return http.get<ForecastAccuracy>(`/analytics/performance/forecast/accuracy${q}`);
  },
  performanceChanges(facilityId?: string) {
    const q = facilityId ? `?facilityId=${encodeURIComponent(facilityId)}` : "";
    return http.get<{ changes: PerformanceChange[] }>(`/analytics/performance/changes${q}`);
  },
  answerPerformanceChange(data: { metric: string; direction: string; from: string; to: string; cause: string; note?: string }) {
    return http.post<{ ok: boolean; key: string; noteId: string | null }>(
      "/analytics/performance/changes/answer",
      data,
    );
  },
  unusualDays(facilityId?: string) {
    const q = facilityId ? `?facilityId=${encodeURIComponent(facilityId)}` : "";
    return http.get<UnusualDays>(`/analytics/performance/unusual-days${q}`);
  },
  answerUnusualDay(data: { day: string; reason: string; note?: string }) {
    return http.post<{ ok: boolean }>("/analytics/performance/unusual-days/answer", data);
  },
  /** Add a label to a day, or change one (`id`). Same entry as in Directeur › Mon contexte. */
  saveDayLabel(data: { day: string; code: string; until?: string | null; text?: string | null; id?: string | null }) {
    return http.post<{ ok: boolean; id: string }>("/analytics/performance/day-labels", data);
  },
  removeDayLabel(id: string) {
    return http.delete<{ ok: boolean }>(`/analytics/performance/day-labels/${encodeURIComponent(id)}`);
  },
  schoolYear(facilityId?: string) {
    const q = facilityId ? `?facilityId=${encodeURIComponent(facilityId)}` : "";
    return http.get<SchoolYear>(`/analytics/performance/school-year${q}`);
  },
  cafe(year: number, month: number, facilityId?: string) {
    const q = new URLSearchParams({ year: String(year), month: String(month) });
    if (facilityId) q.set("facilityId", facilityId);
    return http.get<CafeMonth>(`/analytics/performance/cafe?${q.toString()}`);
  },
  performanceLevers(facilityId?: string) {
    const q = facilityId ? `?facilityId=${encodeURIComponent(facilityId)}` : "";
    return http.get<LeverMap>(`/analytics/performance/levers${q}`);
  },
  performanceInsights(facilityId?: string) {
    const q = facilityId ? `?facilityId=${facilityId}` : "";
    return http.get<{ generatedAt: string; insights: PerformanceInsight[] }>(
      `/analytics/performance/insights${q}`,
    );
  },
  offers(memberIds: string[]) {
    return http.get<Record<string, AbonnementOffer>>(
      `/analytics/performance/offers?memberIds=${encodeURIComponent(memberIds.join(","))}`,
    );
  },
};

/** Finance › Clients: groups, list, client file, rules */
export const clientsApi = {
  list(params: { segment?: string; abo?: string; todo?: string; q?: string; page: number; perPage?: number }) {
    const q = new URLSearchParams({ page: String(params.page), perPage: String(params.perPage ?? 20) });
    for (const k of ["segment", "abo", "todo", "q"] as const) if (params[k]) q.set(k, params[k]!);
    return http.get<ClientsList>(`/analytics/clients?${q}`);
  },
  get(memberId: string) {
    return http.get<ClientFile>(`/analytics/clients/${memberId}`);
  },
  update(memberId: string, data: { doNotContact?: boolean; staffNote?: string | null }) {
    return http.patch<{ ok: true }>(`/analytics/clients/${memberId}`, data);
  },
  draft(memberId: string, data: { reason?: OutreachReason; promotionId?: string | null; previous?: string | null }) {
    return http.post<{ message: string }>(`/analytics/clients/${memberId}/draft`, data);
  },
  rules() {
    return http.get<{ rules: ClientRules; labels: Record<ClientSegment, string>; describe: Record<ClientSegment, string> }>(
      "/analytics/clients/rules",
    );
  },
  updateRules(data: Partial<ClientRules>) {
    return http.patch<{ rules: ClientRules; describe: Record<ClientSegment, string> }>("/analytics/clients/rules", data);
  },
};

export const outreachApi = {
  list() {
    return http.get<OutreachList>("/analytics/outreach");
  },
  log(data: {
    memberId: string;
    reason: OutreachReason;
    channel: OutreachChannel;
    message?: string;
    /** "Relance passée": yyyy-MM-dd of the real contact */
    contactedAt?: string;
  }) {
    return http.post("/analytics/outreach/log", data);
  },
  push(data: { memberId: string; reason: OutreachReason; message: string }) {
    return http.post("/analytics/outreach/push", data);
  },
  /** Mark a relance as contacted: the member's answer, a note, the day to call back (yyyy-MM-dd) */
  answer(data: {
    memberId: string;
    reason: OutreachReason;
    outreachId?: string;
    outcome: OutreachOutcome;
    note?: string | null;
    followUpAt?: string | null;
    /** Given = a new contact made this way (e.g. PERSON at check-in) */
    channel?: OutreachChannel;
  }) {
    return http.post("/analytics/outreach/answer", data);
  },
  /** Several people reached the same way (WhatsApp group, at the desk…) */
  logMany(data: { items: Array<{ memberId: string; reason: OutreachReason }>; channel: OutreachChannel; message?: string }) {
    return http.post<{ count: number }>("/analytics/outreach/log-many", data);
  },
  /** Check-in: the relance to do with this member, if any */
  forMember(memberId: string) {
    return http.get<{ items: OutreachItem[] }>(`/analytics/outreach/member/${memberId}`);
  },
  /** Relances modal: member, contacts with answers, last visit, abonnement */
  history(memberId: string) {
    return http.get<OutreachHistory>(`/analytics/outreach/member/${memberId}/history`);
  },
  suivi(params: { status: "OPEN" | "CLOSED"; page: number; perPage?: number }) {
    return http.get<SuiviList>(
      `/analytics/outreach/suivi?status=${params.status}&page=${params.page}${params.perPage ? `&perPage=${params.perPage}` : ""}`,
    );
  },
  close(id: string, result: "WON" | "LOST") {
    return http.post(`/analytics/outreach/${id}/close`, { result });
  },
  /** Undo a hand-made Converti / Non converti */
  reopen(id: string) {
    return http.post(`/analytics/outreach/${id}/reopen`);
  },
  /** Why the member stopped coming; "révise à la maison" schedules a recall before exams */
  awayReason(data: { memberId: string; reason: AwayReason | null; recallAt?: string | null }) {
    return http.post<{ memberId: string; awayReason: AwayReason | null; recallAt: string | null }>(
      "/analytics/outreach/away-reason",
      data,
    );
  },
  campaigns() {
    return http.get<OutreachCampaign[]>("/analytics/outreach/campaigns");
  },
  campaign(id: string) {
    return http.get<OutreachCampaignDetail>(`/analytics/outreach/campaigns/${id}`);
  },
  segments(groupId?: string | null) {
    return http.get<Record<CampaignSegment, number>>(
      `/analytics/outreach/segments${groupId ? `?groupId=${encodeURIComponent(groupId)}` : ""}`
    );
  },
  createCampaign(data: CampaignInput) {
    return http.post<OutreachCampaign>("/analytics/outreach/campaigns", data);
  },
  updateCampaign(id: string, data: { title?: string; message?: string; status?: "ACTIVE" | "DONE" }) {
    return http.patch<OutreachCampaign>(`/analytics/outreach/campaigns/${id}`, data);
  },
  deleteCampaign(id: string) {
    return http.delete(`/analytics/outreach/campaigns/${id}`);
  },
  logCampaign(id: string, data: { memberId: string; channel: OutreachChannel; message?: string }) {
    return http.post(`/analytics/outreach/campaigns/${id}/log`, data);
  },
  /** The member's answer inside a campaign (same answers as Relances) */
  answerCampaign(
    id: string,
    data: { memberId: string; outcome: OutreachOutcome | null; note?: string | null; followUpAt?: string | null },
  ) {
    return http.post(`/analytics/outreach/campaigns/${id}/answer`, data);
  },
  campaignMembers(id: string, data: { add?: string[]; remove?: string[] }) {
    return http.post<{ total: number; added: number }>(`/analytics/outreach/campaigns/${id}/members`, data);
  },
  /** People of a list, to tick one by one */
  candidates(segment: CampaignSegment, groupId?: string | null) {
    const q = new URLSearchParams({ segment });
    if (groupId) q.set("groupId", groupId);
    return http.get<CampaignCandidate[]>(`/analytics/outreach/candidates?${q}`);
  },
  /** "Relance passée": abonnement taken since that day? */
  pastCheck(memberId: string, date: string) {
    return http.get<{ abonnement: { name: string; at: string; amount: number } | null }>(
      `/analytics/outreach/past-check?memberId=${encodeURIComponent(memberId)}&date=${encodeURIComponent(date)}`,
    );
  },
};

export const facilityApi = {
  list() {
    return http.get<Facility[]>("/facilities");
  },
  update(id: string, data: Partial<Facility>) {
    return http.put<Facility>(`/facilities/${id}`, data);
  },
  create() {
    return http.post<Facility>("/facilities");
  },
  layout(facilityId?: string) {
    const q = facilityId ? `?facilityId=${facilityId}` : "";
    return http.get<{ facility: Facility | null; spaces: Space[] }>(
      `/facilities/layout${q}`,
    );
  },
  occupancy() {
    return http.get<OccupancyStats>("/facilities/occupancy");
  },
  clearSpaceSeats(spaceId: string, data?: { includePermanent?: boolean }) {
    return http.post<{
      spaceId: string;
      spaceName: string;
      cleared: number;
      seats: string[];
      memberIds: string[];
    }>(`/facilities/spaces/${spaceId}/clear-seats`, data || {});
  },
  awayArrivals(id: string) {
    return http.get<AwayArrivalsResponse>(`/facilities/${id}/away-arrivals`);
  },
  listPromos(facilityId: string) {
    return http.get<AppInstallPromo[]>(`/facilities/${facilityId}/promos`);
  },
  createPromo(
    facilityId: string,
    data: {
      priceId: string;
      valueKind: PromoValueKind;
      value: number;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    return http.post<AppInstallPromo>(
      `/facilities/${facilityId}/promos`,
      data,
    );
  },
  updatePromo(
    promoId: string,
    data: Partial<{
      priceId: string;
      valueKind: PromoValueKind;
      value: number;
      sortOrder: number;
      isActive: boolean;
    }>,
  ) {
    return http.patch<AppInstallPromo>(
      `/facilities/promos/${promoId}`,
      data,
    );
  },
  deletePromo(promoId: string) {
    return http.delete<{ ok: boolean }>(`/facilities/promos/${promoId}`);
  },
  createSpace(data: {
    facilityId: string;
    name: string;
    floorPlanUrl?: string;
    category?: string;
    categories?: string[];
  }) {
    return http.post<Space>("/facilities/spaces", data);
  },
  updateSpace(id: string, data: Partial<Space>) {
    return http.patch<Space>(`/facilities/spaces/${id}`, data);
  },
  deleteSpace(id: string) {
    return http.delete(`/facilities/spaces/${id}`);
  },
  createTable(data: {
    spaceId: string;
    name: string;
    imageUrl?: string;
    galleryUrls?: string[];
    x?: number;
    y?: number;
    seatCount?: number;
    overflowCount?: number;
  }) {
    return http.post<SpaceTable & { seats: SpaceSeat[] }>(
      "/facilities/tables",
      data,
    );
  },
  updateTable(id: string, data: Partial<SpaceTable>) {
    return http.patch<SpaceTable>(`/facilities/tables/${id}`, data);
  },
  deleteTable(id: string) {
    return http.delete(`/facilities/tables/${id}`);
  },
  createSeat(data: {
    spaceId: string;
    tableId?: string;
    label: string;
    offsetX?: number;
    offsetY?: number;
    isOverflow?: boolean;
  }) {
    return http.post<SpaceSeat>("/facilities/seats", data);
  },
  updateSeat(id: string, data: Partial<SpaceSeat>) {
    return http.patch<SpaceSeat>(`/facilities/seats/${id}`, data);
  },
  deleteSeat(id: string) {
    return http.delete(`/facilities/seats/${id}`);
  },
  createWall(data: {
    spaceId: string;
    label?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    rotation?: number;
  }) {
    return http.post<SpaceWall>("/facilities/walls", data);
  },
  updateWall(id: string, data: Partial<SpaceWall>) {
    return http.patch<SpaceWall>(`/facilities/walls/${id}`, data);
  },
  deleteWall(id: string) {
    return http.delete(`/facilities/walls/${id}`);
  },
  createFixture(data: {
    spaceId: string;
    kind: string;
    label?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    rotation?: number;
  }) {
    return http.post<SpaceFixture>("/facilities/fixtures", data);
  },
  updateFixture(id: string, data: Partial<SpaceFixture>) {
    return http.patch<SpaceFixture>(`/facilities/fixtures/${id}`, data);
  },
  deleteFixture(id: string) {
    return http.delete(`/facilities/fixtures/${id}`);
  },
};

export type MoneyGapKind = "DEPENSE" | "BANQUE" | "RETRAIT" | "PERTE";

/** Finance › Argent « contrôle du mois »: revenu brut − argent gardé = argent sorti, and how much of it has a record */
export type MoneyCheckMonth = {
  key: string;
  label: string;
  running: boolean;
  /** At least one caisse closing this month */
  checkable: boolean;
  brut: number;
  otherIn: number;
  keptStart: number;
  keptEnd: number;
  kept: number;
  safeEnd: number;
  drawerEnd: number;
  out: number;
  expenses: number;
  expensesLate: number;
  expensesCount: number;
  notedOut: { label: string; amount: number; date: string; from: "CAISSE" | "COFFRE" }[];
  noted: number;
  bank: number;
  withdrawals: number;
  losses: number;
  explained: number;
  gap: number;
  explainedPct: number;
  lastCountDate: string | null;
  closingGaps: { sessionId: string; date: string; amount: number; note: string | null }[];
  unclosedDays: string[];
  lines: {
    id: string;
    kind: MoneyGapKind;
    amount: number;
    date: string;
    note: string | null;
    fromSafe: boolean;
    caisseSessionId: string | null;
    dailyExpenseId: string | null;
  }[];
};

export const moneyCheckApi = {
  months: (count = 6) => http.get<{ months: MoneyCheckMonth[] }>(`/caisse/money-check?months=${count}`),
  addLine: (body: {
    month: string;
    kind: MoneyGapKind;
    amount: number;
    date: string;
    note?: string;
    category?: ExpenseCategory;
    fromSafe?: boolean;
    caisseSessionId?: string;
  }) => http.post<MoneyCheckMonth>("/caisse/money-check/lines", body),
  removeLine: (id: string) => http.delete<MoneyCheckMonth>(`/caisse/money-check/lines/${id}`),
};

/** Journal « À faire »: today's desk jobs (built by the backend) and their ticks. */
export type DeskTask = {
  key: string;
  group: "money" | "abo" | "gift" | "stock" | "boss";
  label: string;
  sub: string;
  amount: number | null;
  action: "pay" | "caisse" | "gift" | "buy" | "fill" | null;
  ref: string | null;
  done: { at: string; by: string | null; auto: boolean } | null;
};

export const deskTasksApi = {
  today() {
    return http.get<{ day: string; tasks: DeskTask[] }>(withOrgQuery("/desk-tasks"));
  },
  tick(data: { key: string; label: string; done: boolean; auto?: boolean }) {
    return http.put("/desk-tasks/tick", data);
  },
};

export const caisseApi = {
  summary(date: Date | string) {
    const d = typeof date === "string" ? date : format(date, "yyyy-MM-dd");
    return http.get<DayFinanceSummary>(`/caisse/summary?date=${d}`);
  },
  open(date: Date | string, openingFloat = 0) {
    const d = typeof date === "string" ? date : format(date, "yyyy-MM-dd");
    return http.post<CaisseSession>("/caisse/open", { date: d, openingFloat });
  },
  close(
    date: Date | string,
    data: { countedClose: number; keptFloat?: number; notes?: string },
  ) {
    const d = typeof date === "string" ? date : format(date, "yyyy-MM-dd");
    return http.post<CaisseSession>("/caisse/close", { date: d, ...data });
  },
  reopen(date: string) {
    return http.post<DayFinanceSummary>("/caisse/reopen", { date });
  },
  setOpeningFloat(date: string, openingFloat: number) {
    return http.post<DayFinanceSummary>("/caisse/opening-float", {
      date,
      openingFloat,
    });
  },
  /** coffre: OUT = drawer → coffre, IN = coffre → drawer */
  addMovement(data: {
    date: string;
    type: "IN" | "OUT";
    amount: number;
    label?: string;
    coffre?: boolean;
  }) {
    return http.post<DayFinanceSummary>("/caisse/movements", data);
  },
  removeMovement(id: string) {
    return http.delete(`/caisse/movements/${id}`);
  },
  removeCoffre(id: string) {
    return http.delete<CoffreSummary>(`/caisse/coffre/${id}`);
  },
  month(year: number, month: number) {
    return http.get<MonthFinanceSummary>(
      `/caisse/month?year=${year}&month=${month}`,
    );
  },
  coffre() {
    return http.get<CoffreSummary>("/caisse/coffre");
  },
  addCoffre(data: {
    type: "IN" | "OUT";
    amount: number;
    label?: string;
    date?: string;
  }) {
    return http.post<CoffreSummary>("/caisse/coffre", data);
  },
  erpPayloadPreview(date: Date | string) {
    const d = typeof date === "string" ? date : format(date, "yyyy-MM-dd");
    return http.get(`/caisse/erp-payload-preview?date=${d}`);
  },
};

export const dailyProductsApi = {
  /** `from`/`to`: ISO dates (to exclusive). Products come without their photo. */
  list(range: { from?: string; to?: string } = {}) {
    const q = new URLSearchParams();
    if (range.from) q.set("from", range.from);
    if (range.to) q.set("to", range.to);
    const qs = q.toString();
    return http.get<DailyProduct[]>(`/products/daily/all${qs ? `?${qs}` : ""}`);
  },
  create(data: { productId: string; quantite: number; date?: string }) {
    return http.post<DailyProduct>("/products/daily", data);
  },
  remove(id: string) {
    return http.delete(`/products/daily/${id}`);
  },
};

export type DailyExpenseInput = {
  amount?: number;
  label?: string;
  date?: string;
  source?: ExpenseSource;
  kind?: "MENSUEL" | "JOURNALIER";
  /** Paying a recurring charge */
  expenseId?: string;
  Summary?: string;
  /** yyyy-MM the expense is for (null = month of the date) */
  forMonth?: string | null;
  spreadMonths?: number;
  category?: ExpenseCategory | null;
  /** Perso : sort de la caisse, hors bénéfice business */
  isPersonal?: boolean;
};

export type DueBill = {
  id: string;
  name: string;
  amount: number;
  dueDate: string;
  /** yyyy-MM the charge is for */
  forMonth: string;
  /** Days until due: negative = late, 0 = today */
  days: number;
};

export const dailyExpensesApi = {
  list(from: string, to = from) {
    return http.get<DailyExpense[]>(`/expenses/daily?from=${from}&to=${to}`);
  },
  create(data: DailyExpenseInput) {
    return http.post<DailyExpense>("/expenses/daily", data);
  },
  update(id: string, data: DailyExpenseInput) {
    return http.patch<DailyExpense>(`/expenses/daily/${id}`, data);
  },
  remove(id: string) {
    return http.delete(`/expenses/daily/${id}`);
  },
  suggestions() {
    return http.get<ExpenseSuggestion[]>("/expenses/daily/suggestions");
  },
  /** Monthly charges late or due within 3 days (Journal « Rappels ») */
  due() {
    return http.get<DueBill[]>("/expenses/due");
  },
  categories() {
    return http.get<ExpenseCategoryDef[]>("/expenses/categories");
  },
  createCategory(data: Partial<ExpenseCategoryDef>) {
    return http.post<ExpenseCategoryDef>("/expenses/categories", data);
  },
  updateCategory(id: string, data: Partial<Omit<ExpenseCategoryDef, "id" | "key">>) {
    return http.patch<ExpenseCategoryDef>(`/expenses/categories/${id}`, data);
  },
  month(year: number, month: number) {
    return http.get<ExpenseMonthOverview>(
      `/expenses/month?year=${year}&month=${month}`,
    );
  },
};

export const abonnementsApi = {
  list() {
    return http.get<Abonnement[] | PaginatedResponse<Abonnement>>(
      "/abonnements?perPage=1000",
    );
  },
  create(data: Partial<Abonnement>) {
    return http.post<Abonnement>("/abonnements", data);
  },
  update(id: string, data: Partial<Abonnement>) {
    return http.patch<Abonnement>(`/abonnements/${id}`, data);
  },
  remove(id: string) {
    return http.delete<void>(`/abonnements/${id}`);
  },
  /** Move one payment to the day the money was really collected. */
  updatePaymentDate(id: string, paymentId: string, paidAt: string) {
    return http.patch<Abonnement>(`/abonnements/${id}/payments/${paymentId}`, { paidAt });
  },
};

export const productsApi = {
  list() {
    return http.get<Product[]>(withOrgQuery("/products"));
  },
  create(data: Partial<Product>) {
    return http.post<Product>("/products", {
      ...data,
      organizationId:
        data.organizationId || getAdminOrganizationId() || undefined,
    });
  },
  update(id: string, data: Partial<Product>) {
    return http.patch<Product>(`/products/${id}`, data);
  },
  remove(id: string) {
    return http.delete<void>(`/products/${id}`);
  },
};

/** g | ml | pc — quantities are stored in this base unit */
export type StockUnit = "g" | "ml" | "pc";
export type StockItemKind = "INGREDIENT" | "UNIT";
export type StockLotStatus = "OPEN" | "RESERVE" | "DONE";
export type StockItemRow = {
  id: string;
  name: string;
  unit: StockUnit;
  kind: StockItemKind;
  left: number;
  unitCost: number;
  dailyUse: number;
  daysLeft: number | null;
  uncovered: number;
  reserve: number;
  hasLots: boolean;
  currentLot: { id: string; quantity: number; left: number; price: number; purchaseDate: string } | null;
  usedBy: string[];
};
export type StockRecipeLine = {
  stockItemId: string;
  quantity: number;
  itemName: string;
  unit: StockUnit;
  kind: StockItemKind;
  cost: number;
};
export type StockProductRow = {
  id: string;
  name: string;
  description?: string | null;
  category?: string | null;
  img?: string | null;
  sellingPrice: number;
  purchasePrice: number;
  stock: number;
  /** Stock computed from ingredients */
  tracked: boolean;
  unitCost: number;
  possible: number;
  limitedBy: string | null;
  soldSinceFirstPurchase: number;
  recipe: StockRecipeLine[];
};
export type StockLotRow = {
  id: string;
  stockItemId: string;
  itemName: string;
  unit: StockUnit;
  quantity: number;
  price: number;
  used: number;
  left: number;
  recovered: number;
  result: number;
  status: StockLotStatus;
  finishedAt: string | null;
  /** Days from purchase to the end (or today) */
  days?: number;
  /** Products made with this lot */
  gave?: Array<{ productId: string; name: string; units: number; quantity: number; recovered: number }>;
  /** Used by sales / lost in counts (base unit) */
  sold?: number;
  lost?: number;
  /** Open lot: day it should run out */
  endsAround?: string | null;
};
export type StockProductMonth = { qty: number; revenue: number; cost: number; estimated: boolean };
export type StockSales = {
  months: string[];
  products: Array<{ id: string; name: string; sellingPrice: number; unitCost: number; tracked: boolean; months: Record<string, StockProductMonth> }>;
  purchasesByMonth: Record<string, number>;
};
export type StockPurchaseRow = {
  id: string;
  date: string;
  source: "CAISSE" | "COFFRE" | "AUTRE" | "NONE";
  note: string | null;
  supplier?: string | null;
  /** false = bought on credit, supplier not paid yet */
  paid?: boolean;
  /** Day the supplier was paid (purchases first recorded as « à payer ») */
  paidAt?: string | null;
  dailyExpenseId: string | null;
  invested: number;
  recovered: number;
  result: number;
  done: boolean;
  lots: StockLotRow[];
};
export type StockLossRow = {
  id: string;
  date: string;
  stockItemId: string;
  itemName: string;
  unit: StockUnit;
  quantity: number;
  amount: number;
  reason?: StockCountReason | null;
  note: string | null;
};
export type StockCountReason = "CASSE" | "VENTE_OUBLIEE" | "ERREUR" | "AUTRE";

/** One change of an item's stock (GET /stock/moves, newest first) */
export type StockMove = {
  id: string;
  itemId: string;
  date: string;
  type: "ACHAT" | "VENTE" | "CORRECTION" | "PERTE";
  /** + added, − taken out (base unit) */
  delta: number;
  /** Left of the item after this change */
  after: number;
  note: string;
  refId?: string;
  /** ACHAT: purchase line and price paid for it */
  lotId?: string;
  price?: number;
  /** CORRECTION / PERTE */
  reason?: StockCountReason | null;
  /** CORRECTION / PERTE: what was really counted (null = only the gap is known) */
  counted?: number | null;
};
export type StockOverview = {
  sales?: StockSales;
  totals: {
    invested: number;
    recovered: number;
    result: number;
    stockValue: number;
    losses: number;
    purchases: number;
    firstPurchaseDate: string | null;
    /** Bought on credit, not paid yet */
    due?: number;
    dueCount?: number;
  };
  items: StockItemRow[];
  products: StockProductRow[];
  purchases: StockPurchaseRow[];
  losses: StockLossRow[];
};
export type StockPurchaseInput = {
  date?: string;
  source: StockPurchaseRow["source"];
  note?: string;
  supplier?: string;
  /** false = « pas encore payé » */
  paid?: boolean;
  lines: { stockItemId: string; quantity: number; price: number }[];
};

export const stockApi = {
  overview() {
    return http.get<StockOverview>(withOrgQuery("/stock/overview"));
  },
  createItem(data: { name: string; unit: StockUnit; kind?: StockItemKind }) {
    return http.post<{ id: string }>("/stock/items", {
      ...data,
      organizationId: getAdminOrganizationId() || undefined,
    });
  },
  updateItem(id: string, data: { name?: string; unit?: StockUnit }) {
    return http.patch(`/stock/items/${id}`, data);
  },
  removeItem(id: string) {
    return http.delete(`/stock/items/${id}`);
  },
  count(id: string, remaining: number, note?: string, reason?: StockCountReason) {
    return http.post<{ gap: number }>(withOrgQuery(`/stock/items/${id}/count`), { remaining, note, reason });
  },
  removeAdjustment(id: string) {
    return http.delete(`/stock/adjustments/${id}`);
  },
  /** Fix an old count: `counted` = what was really counted; `quantity` + `counted: null` = the gap itself (0 = cancelled) */
  updateAdjustment(id: string, data: { counted?: number | null; quantity?: number; reason?: StockCountReason | null; note?: string | null }) {
    return http.patch<{ id: string; quantity: number; counted: number | null; reason: StockCountReason | null }>(`/stock/adjustments/${id}`, data);
  },
  moves() {
    return http.get<StockMove[]>(withOrgQuery("/stock/moves"));
  },
  setRecipe(
    productId: string,
    data: { mode: "RECIPE" | "UNIT" | "NONE"; lines?: { stockItemId: string; quantity: number }[] }
  ) {
    return http.put(`/stock/recipes/${productId}`, data);
  },
  createPurchase(data: StockPurchaseInput) {
    return http.post<{ id: string; total: number; expenseId: string | null }>("/stock/purchases", {
      ...data,
      organizationId: getAdminOrganizationId() || undefined,
    });
  },
  removePurchase(id: string) {
    return http.delete(`/stock/purchases/${id}`);
  },
  updatePurchase(
    id: string,
    data: {
      date?: string;
      supplier?: string | null;
      note?: string | null;
      paid?: boolean;
      source?: StockPurchaseRow["source"];
      lines?: { lotId: string; quantity: number; price: number }[];
    }
  ) {
    return http.patch<{ ok: true; total: number }>(`/stock/purchases/${id}`, data);
  },
  /** Supplier paid for a purchase bought on credit */
  payPurchase(id: string, data: { source: "CAISSE" | "COFFRE" | "AUTRE"; date: string }) {
    return http.post(`/stock/purchases/${id}/pay`, data);
  },
};

/** One sale (café order) in Produits › Ventes */
export type SaleRow = {
  id: string;
  date: string;
  productId: string;
  productName: string;
  memberId: string | null;
  memberName: string | null;
  quantity: number;
  unitPrice: number;
  /** Price typed on the sale (null = product price) */
  customPrice: number | null;
  total: number;
  isPayed: boolean;
  /** Added or corrected later from Produits › Ventes */
  editedAt: string | null;
};
export type SalesPage = {
  page: number;
  pageSize: number;
  total: number;
  totals: { count: number; amount: number; unpaidCount: number; unpaidAmount: number };
  rows: SaleRow[];
};
export type SaleFilter = "all" | "unpaid" | "paid";

export const salesApi = {
  list(status: SaleFilter, page: number, pageSize = 20) {
    return http.get<SalesPage>(withOrgQuery(`/products/daily/list?status=${status}&page=${page}&pageSize=${pageSize}`));
  },
  /** Forgotten sale, recorded later (date = yyyy-MM-dd) */
  create(data: { productId: string; quantite: number; date: string; unitPrice: number | null; memberId?: string | null; isPayed: boolean }) {
    return http.post("/products/daily", { ...data, fromAdmin: true });
  },
  update(id: string, data: { productId?: string; quantite?: number; date?: string; unitPrice?: number | null }) {
    return http.patch(`/products/daily/${id}`, { ...data, fromAdmin: true });
  },
};

export const expensesApi = {
  list() {
    return http.get<Expense[]>("/expenses");
  },
  create(data: Partial<Expense>) {
    return http.post<Expense>("/expenses", data);
  },
  update(id: string, data: Partial<Expense>) {
    return http.patch<Expense>(`/expenses/${id}`, data);
  },
  remove(id: string) {
    return http.delete<void>(`/expenses/${id}`);
  },
};

export const opsEventsApi = {
  seatHistory(date: Date | string) {
    const d = typeof date === "string" ? date : format(date, "yyyy-MM-dd");
    return http.get<SeatHistoryDay>(`/ops-events/seat-history?date=${d}`);
  },
};

export const bookingApi = {
  list() {
    return http.get<SeatBooking[]>("/booking");
  },
  create(data: {
    eventKey: string;
    seats: string[];
    memberId: string;
    spaceId?: string;
  }) {
    return http.post<SeatBooking[]>("/booking", data);
  },
  remove(id: string) {
    return http.delete<void>(`/booking/${id}`);
  },
};

export const visitRequestsApi = {
  pending() {
    return http.get<VisitRequest[]>(
      "/mobile/admin/visit-requests?status=PENDING",
    );
  },
  arrivals() {
    return http.get<VisitRequest[]>("/mobile/admin/visit-arrivals");
  },
  acknowledgeArrivals(ids?: string[]) {
    return http.patch<{ acknowledged: number }>(
      "/mobile/admin/visit-arrivals/ack",
      ids?.length ? { ids } : {},
    );
  },
  approve(id: string, data?: { seatLabel?: string; spaceId?: string; occupyWhole?: boolean }) {
    return http.patch<{ request: VisitRequest; result: unknown }>(
      `/mobile/admin/visit-requests/${id}/approve`,
      data || {},
    );
  },
  reject(id: string) {
    return http.patch<VisitRequest>(
      `/mobile/admin/visit-requests/${id}/reject`,
    );
  },
};

export type MobileSession = Journal & {
  seat?: SeatAssignmentInfo | null;
  amountDue?: number;
  overtime?: boolean;
  remainingMs?: number | null;
  expectedLeaveTime?: string | null;
  /** Scan while a session is already running: the existing one is returned. */
  alreadyOpen?: boolean;
  /** Checked out < 59 min ago: the same visit was reopened. */
  resumed?: boolean;
  /** The member's very first check-in: the app plays its welcome. */
  firstVisit?: boolean;
};

export type PricingContextResponse = {
  rules: PricingRules;
  /** Default (JOURNEE) ladder used by AUTO sessions */
  ladder: PricingTier[];
  /** All day pack tiers, any category */
  allTiers: PricingTier[];
};

/** Light abonnement reference (ended / upcoming) on the status payload. */
export type MobileSubscriptionRef = {
  id: string;
  priceId: string;
  name: string;
  registredDate: string;
  leaveDate: string | null;
};

/** Tarif fields used by `TarifIcon` (history rows). */
export type MobileTarifVisual = Pick<
  Price,
  "category" | "categories" | "type" | "billingUnit" | "durationHours" | "periodDays"
>;

export type MobileVisitHistoryItem = {
  id: string;
  date: string;
  registredTime?: string;
  leaveTime?: string | null;
  durationMs?: number;
  durationLabel: string;
  payedAmount: number;
  /** Still owed (closed and unpaid), 0 otherwise */
  amountDue?: number;
  isPayed: boolean;
  isOpen: boolean;
  priceId?: string | null;
  priceName: string | null;
  price?: MobileTarifVisual | null;
};

export type MobileSubscriptionHistoryItem = {
  id: string;
  priceId: string;
  name: string;
  kind: "HOURS_POOL" | "SEMI_DAY" | "FULL_DAY" | string | null;
  registredDate: string;
  leaveDate: string | null;
  isPayed: boolean;
  payedAmount: number;
  amountDue: number;
  hoursQuota: number | null;
  hoursUsed: number;
  reservedSeatLabel: string | null;
  price: MobileTarifVisual | null;
};

export type MobileStatusResponse = {
  session: MobileSession | null;
  subscription: Abonnement | null;
  hasActiveSubscription: boolean;
  /** Most recent ended abonnement (only when none is active). */
  lastSubscription?: MobileSubscriptionRef | null;
  /** Next abonnement that has not started yet (only when none is active). */
  upcomingSubscription?: MobileSubscriptionRef | null;
  canChooseForfait?: boolean;
  mustScanToEnter?: boolean;
  dailyCreditRemainingHours?: number | null;
  pendingRequest: VisitRequest | null;
  hasOpenSession: boolean;
  seat?: SeatAssignmentInfo | null;
  seatSettings?: MobileSeatSettings;
  member?: Member | null;
  /** This phone is on the space Wi-Fi right now (false = elsewhere or unknown) */
  onSpaceWifi?: boolean;
  booking?: TodayBooking | null;
  /** Set by useMobileStatus: when the server was asked; never on a saved copy */
  checkedAt?: number;
};

/** What became of the staff QR the member scanned */
export type ScanOutcome = "linked" | "seat-taken" | "used" | "expired" | "unknown";

export type ScanPerson = Pick<Member, "id" | "firstName" | "lastName" | "ref" | "avatarUrl">;
type ScanSeat = { label: string; spaceId: string };

/** One QR of « Faire scanner » */
export type ScanCodeView = {
  id: string;
  code: string;
  state: "WAITING" | "USED" | "EXPIRED";
  seatLabel: string | null;
  seatSpaceId: string | null;
  /** The chosen place was taken before the scan */
  seatProblem: "TAKEN" | null;
  /** Other people who scanned the same QR: they came in without the place */
  extraScans: number;
  expiresAt: string;
  createdAt: string;
  usedAt: string | null;
  journalId: string | null;
  member: ScanPerson | null;
  seat: ScanSeat | null;
};

/** Result of « Scanner » */
export type ScanFound = {
  member: ScanPerson;
  journal: { id: string; registredTime: string } | null;
  seat: ScanSeat | null;
};

export const scanApi = {
  create(seat?: { label: string; spaceId: string } | null) {
    return http.post<ScanCodeView>("/mobile/admin/scan-codes", seat ? { seatLabel: seat.label, spaceId: seat.spaceId } : {});
  },
  recent() {
    return http.get<ScanCodeView[]>("/mobile/admin/scan-codes");
  },
  setSeat(id: string, seat: { label: string; spaceId: string } | null) {
    return http.patch<ScanCodeView & { seatSaved: boolean }>(`/mobile/admin/scan-codes/${id}/seat`, {
      seatLabel: seat?.label ?? null,
      spaceId: seat?.spaceId ?? null,
    });
  },
  lookup(code: string) {
    return http.post<ScanFound>("/mobile/admin/scan-lookup", { code });
  },
  checkIn(memberId: string) {
    return http.post<ScanFound>("/mobile/admin/scan-checkin", { memberId });
  },
};

export const mobileApi = {
  quickCheckIn(data: {
    /** Required unless `auto` */
    priceId?: string;
    /** Auto tarif: the price follows the time spent (pass ladder) */
    auto?: boolean;
    /** Real arrival time (ISO) when the visitor came earlier */
    startedAt?: string;
    memberId?: string;
    phone?: string;
    firstName?: string;
    lastName?: string;
    anonymous?: boolean;
    guestName?: string;
    spaceId?: string;
    tableId?: string;
    reserveKind?: "open" | "salle" | "all" | "none";
    hours?: number;
    seatLabel?: string;
    seatLabels?: string[];
    /** Space of those seats: labels repeat between spaces */
    seatSpaceId?: string;
    groupVisitId?: string;
    /** Gift-with-pass promos the client said yes to */
    bundleIds?: string[];
  }) {
    return http.post("/mobile/admin/quick-checkin", data);
  },
  clearSpaceToForfait(data: {
    spaceId: string;
    priceId: string;
    includePermanent?: boolean;
    convert?: boolean;
  }) {
    return http.post<{
      spaceId: string;
      spaceName: string;
      cleared: number;
      seats: string[];
      memberIds: string[];
      converted: { memberId: string; ok: boolean; error?: string }[];
    }>("/mobile/admin/clear-space-to-forfait", data);
  },
  bookSpace(data: {
    memberId: string;
    spaceId?: string;
    tableId?: string;
    kind?: "open" | "salle" | "all";
  }) {
    return http.post("/mobile/admin/book-space", data);
  },
  moveSeat(data: {
    memberId?: string;
    fromSeatLabel?: string;
    toSeatLabel: string;
    fromSpaceId?: string;
    toSpaceId?: string;
  }) {
    return http.post("/mobile/admin/move-seat", data);
  },
  checkout(
    id: string,
    opts?: { leaveAt?: string; isPayed?: boolean; offeredAmount?: number },
  ) {
    return http.patch<{
      id: string;
      payedAmount?: number;
      pointsAwarded?: number;
      newTrophies?: string[];
      memberPoints?: number;
    }>(`/mobile/session/${id}/checkout`, opts ?? {});
  },
  /** scanCode: the QR shown by staff (« Faire scanner »), see lib/scan-code.ts */
  startAutoSession(memberId: string, scanCode?: string | null) {
    return http.post<MobileSession & { scan?: ScanOutcome }>(
      "/mobile/session/start-auto",
      { memberId, ...(scanCode ? { scanCode } : {}) },
      { skipAuth: true },
    );
  },
  /** Reception: any pack on any open session. */
  fixSessionTariff(id: string, priceId: string, bundleIds?: string[]) {
    return http.patch<MobileSession>(`/mobile/session/${id}/fix-tariff`, {
      priceId,
      byAdmin: true,
      bundleIds,
    });
  },
  /** Member: packs still covering the elapsed time, unpaid session only. */
  fixMySessionTariff(id: string, priceId: string, memberId: string, bundleIds?: string[]) {
    return http.patch<MobileSession>(`/mobile/session/${id}/fix-tariff`, {
      priceId,
      memberId,
      bundleIds,
    });
  },
  getPricingContext(opts?: { orgSlug?: string; organizationId?: string | null }) {
    const params = new URLSearchParams();
    if (opts?.orgSlug) params.set("org", opts.orgSlug);
    if (opts?.organizationId) params.set("organizationId", opts.organizationId);
    const q = params.toString() ? `?${params}` : "";
    return http.get<PricingContextResponse>(`/mobile/pricing-context${q}`, {
      skipAuth: true,
    });
  },
  /** offeredAmount: part of the price given away ("Offert"), not a debt. */
  setPayment(
    id: string,
    isPayed: boolean,
    billing?: LateBillingMode,
    offeredAmount?: number,
    receivedAmount?: number,
  ) {
    return http.patch<{
      id: string;
      offeredAmount?: number | null;
      pointsAwarded?: number;
      newTrophies?: string[];
      memberPoints?: number;
    }>(`/mobile/session/${id}/payment`, {
      isPayed,
      billing,
      ...(offeredAmount ? { offeredAmount } : {}),
      ...(receivedAmount != null ? { receivedAmount } : {}),
    });
  },
  register(data: {
    phone: string;
    password?: string;
    firstName?: string;
    requirePassword: boolean;
  }) {
    return http.post<{ member: Member; accessToken: string }>(
      "/mobile/auth/register",
      data,
      { skipAuth: true },
    );
  },
  quickRegister(data: {
    orgSlug: string;
    firstName: string;
    lastName: string;
    phone: string;
  }) {
    return http.post<{ member: Member; accessToken: string }>(
      "/mobile/auth/quick-register",
      data,
      { skipAuth: true },
    );
  },
  login(data: { phone: string; password?: string; orgSlug?: string }) {
    return http.post<{ member: Member; accessToken: string }>(
      "/mobile/auth/login",
      data,
      { skipAuth: true },
    );
  },
  pinLogin(data: { phone: string; pin: string; orgSlug: string }) {
    return http.post<{ member: Member; accessToken: string }>(
      "/mobile/auth/pin-login",
      data,
      { skipAuth: true },
    );
  },
  setPin(data: { memberId: string; pin: string }) {
    return http.post<{ member: Member; accessToken: string }>(
      "/mobile/auth/set-pin",
      data,
      { skipAuth: true },
    );
  },
  renewToken(data: { memberId: string; phone?: string }) {
    return http.post<{ accessToken: string }>("/mobile/auth/renew", data, { skipAuth: true });
  },
  /** Reception: define or reset a visitor's PIN */
  adminSetPin(memberId: string, pin: string) {
    return http.post<{ member: Member }>(`/mobile/admin/members/${memberId}/pin`, { pin });
  },
  consumeMagicLogin(data: {
    token?: string;
    shortCode?: string;
    phone?: string;
    orgSlug?: string;
  }) {
    return http.post<{
      member: Member;
      accessToken: string;
      needsPin?: boolean;
    }>("/mobile/auth/magic-consume", data, { skipAuth: true });
  },
  createMemberLoginToken(memberId: string) {
    return http.post<{
      token: string;
      shortCode: string;
      expiresAt: string;
      member: Member;
    }>(`/mobile/admin/members/${memberId}/login-token`, {});
  },
  status(memberId: string) {
    return http.get<MobileStatusResponse>(`/mobile/status/${memberId}`, {
      skipAuth: true,
    });
  },
  seatSettings(org?: string) {
    const q = org ? `?org=${encodeURIComponent(org)}` : "";
    return http.get<MobileSeatSettings>(`/mobile/seat-settings${q}`, {
      skipAuth: true,
    });
  },
  floorPlan(org?: string, memberId?: string) {
    const q = new URLSearchParams();
    if (org) q.set("org", org);
    if (memberId) q.set("memberId", memberId);
    const qs = q.toString() ? `?${q}` : "";
    return http.get<{
      facility: {
        id: string;
        name: string;
        mobileSeatMode: MobileSeatMode;
        receptionAway: boolean;
        appInstallGlobalPromo?: AppInstallGlobalPromo | null;
        appInstallPromos?: AppInstallPromo[];
        appInstallPromoEligible?: boolean;
      } | null;
      spaces: Space[];
      bookings: SeatBooking[];
      seatSettings: MobileSeatSettings;
    }>(`/mobile/floor-plan${qs}`, { skipAuth: true });
  },
  claimSeat(memberId: string, seatLabel: string, spaceId?: string, org?: string) {
    return http.post<{ seat: SeatAssignmentInfo | null }>(
      "/mobile/session/claim-seat",
      { memberId, seatLabel, spaceId, orgSlug: org },
      { skipAuth: true },
    );
  },
  tarifs(orgSlug?: string) {
    const q = orgSlug ? `?org=${encodeURIComponent(orgSlug)}` : "";
    return http.get<Price[]>(`/mobile/tarifs${q}`, { skipAuth: true });
  },
  createVisitRequest(data: {
    memberId: string;
    priceId: string;
    type: "DAY" | "SUBSCRIPTION";
    seatLabel?: string;
    spaceId?: string;
    occupyWhole?: boolean;
    /** Gift-with-pass promos the client said yes to */
    bundleIds?: string[];
  }) {
    return http.post<
      VisitRequest & {
        autoApproved?: boolean;
        mobileSeatMode?: MobileSeatMode;
        receptionAway?: boolean;
      }
    >("/mobile/visit-request", data, {
      skipAuth: true,
    });
  },
  cancelVisitRequest(id: string, memberId: string) {
    return http.patch<VisitRequest>(
      `/mobile/visit-request/${id}/cancel`,
      { memberId },
      { skipAuth: true },
    );
  },
  getVisitRequest(id: string) {
    return http.get<VisitRequest>(`/mobile/visit-request/${id}`, {
      skipAuth: true,
    });
  },
  history(memberId: string, since?: string) {
    const q = since ? `?${new URLSearchParams({ since })}` : "";
    return http.get<MobileVisitHistoryItem[]>(`/mobile/history/${memberId}${q}`, {
      skipAuth: true,
    });
  },
  subscriptions(memberId: string) {
    return http.get<MobileSubscriptionHistoryItem[]>(
      `/mobile/subscriptions/${memberId}`,
      { skipAuth: true },
    );
  },
  updateProfile(data: {
    memberId: string;
    firstName?: string;
    lastName?: string;
    functionality?: string;
    bio?: string;
    avatarUrl?: string;
    skills?: string[];
    services?: string[];
    linkedinUrl?: string | null;
    openToCollaboration?: boolean;
    showInDirectory?: boolean;
    availability?: MemberAvailability | null;
    lookingFor?: string[];
    todayFocus?: string | null;
    shareAttendance?: boolean;
  }) {
    return http.patch<
      Member & {
        pointsAwarded?: number;
        points?: number;
        newTrophies?: string[];
        profileRewards?: { details: boolean; avatar: boolean };
      }
    >("/mobile/profile", data, { skipAuth: true });
  },
  community(memberId?: string) {
    const q = memberId ? `?memberId=${memberId}` : "";
    return http.get<Member[]>(`/mobile/community${q}`, { skipAuth: true });
  },
  communityFeed(memberId: string) {
    return http.get<import("@/lib/types").CommunityFeed>(
      `/mobile/community/feed?memberId=${encodeURIComponent(memberId)}`,
      { skipAuth: true },
    );
  },
  communityMember(id: string, viewerId?: string) {
    const q = viewerId ? `?viewerId=${encodeURIComponent(viewerId)}` : "";
    return http.get<{
      member: Member;
      events: Array<{
        id: string;
        title: string;
        kind: string;
        startAt: string;
        endAt: string;
        location?: string | null;
        coverImage?: string | null;
        registrationStatus: string;
      }>;
      trophies: Array<
        import("@/lib/points-catalog").TrophyDef & {
          unlocked: boolean;
          unlockedAt: string | null;
        }
      >;
      attendance: {
        streak: number;
        level: import("@/lib/points-catalog").MemberLevel;
        shared: boolean;
      } | null;
    }>(`/mobile/community/member/${id}${q}`, { skipAuth: true });
  },
  myEvents(memberId: string) {
    return http.get<
      Array<{
        id: string;
        title: string;
        kind: string;
        startAt: string;
        endAt: string;
        location?: string | null;
        coverImage?: string | null;
        status: string;
        registrationStatus: string;
      }>
    >(`/mobile/events/mine/${memberId}`, { skipAuth: true });
  },
  products(orgSlug?: string) {
    const q = orgSlug ? `?org=${encodeURIComponent(orgSlug)}` : "";
    return http.get<
      Array<{
        id: string;
        name: string;
        description?: string | null;
        sellingPrice: number;
        stock: number;
        img?: string | null;
      }>
    >(`/mobile/products${q}`, { skipAuth: true });
  },
  order(data: { memberId: string; productId: string; quantity?: number }) {
    return http.post<ProductOrder>("/mobile/order", data, { skipAuth: true });
  },
  updateOrder(id: string, data: { memberId: string; quantity: number }) {
    return http.patch<ProductOrder>(`/mobile/order/${id}`, data, {
      skipAuth: true,
    });
  },
  cancelOrder(id: string, memberId: string) {
    return http.patch<ProductOrder>(
      `/mobile/order/${id}/cancel`,
      { memberId },
      { skipAuth: true },
    );
  },
  orders(memberId: string) {
    return http.get<ProductOrder[]>(`/mobile/orders/${memberId}`, {
      skipAuth: true,
    });
  },
  pendingOrders() {
    return http.get<ProductOrder[]>("/mobile/admin/orders/pending");
  },
  /** Reception adds a product to a member's tab (confirmed immediately). */
  adminCreateOrder(data: {
    /** Omit for an anonymous order (anonymous visit via journalId, or counter sale). */
    memberId?: string | null;
    productId: string;
    quantity?: number;
    isPayed?: boolean;
    journalId?: string | null;
    /** Free « cadeau » line: 0 DT, settled */
    gift?: boolean;
  }) {
    return http.post<ProductOrder>("/mobile/admin/orders", data);
  },
  adminOrders(date?: string) {
    const q = date ? `?date=${date}` : "";
    return http.get<ProductOrder[]>(`/mobile/admin/orders${q}`);
  },
  confirmOrder(id: string) {
    return http.patch<ProductOrder>(`/mobile/admin/orders/${id}/confirm`, {});
  },
  rejectOrder(id: string) {
    return http.patch<ProductOrder>(`/mobile/admin/orders/${id}/reject`, {});
  },
  /** 0 cancels the line and restocks. */
  setOrderQuantity(id: string, quantity: number) {
    return http.patch<ProductOrder>(`/mobile/admin/orders/${id}/quantity`, {
      quantity,
    });
  },
  payOrder(id: string, isPayed: boolean) {
    return http.patch<ProductOrder>(`/mobile/admin/orders/${id}/pay`, {
      isPayed,
    });
  },
  /** `date` is a local yyyy-MM-dd day (defaults to today on the server). */
  payMemberDayOrders(
    memberId: string | null,
    isPayed: boolean,
    date?: string,
    journalId?: string | null,
  ) {
    return http.patch<ProductOrder[]>("/mobile/admin/orders/pay-member-day", {
      memberId,
      isPayed,
      date,
      anonymous: !memberId,
      journalId: memberId ? undefined : journalId ?? null,
    });
  },
  visitorDay(memberId: string) {
    return http.get<{
      seat: SeatAssignmentInfo | null;
      subscription: Abonnement | null;
      session: Journal | null;
      orders: ProductOrder[];
      totals: {
        pack: number;
        products: number;
        productsUnpaid: number;
        grand: number;
      };
    }>(`/mobile/admin/visitor-day/${memberId}`);
  },
  scanIn(memberId: string) {
    return http.post<MobileSession>(
      "/mobile/session/scan-in",
      { memberId },
      { skipAuth: true },
    );
  },
  /** Profile QR ("Mon QR"): signed payload for reception's scanner. */
  memberQr(memberId: string) {
    return http.get<{
      payload: string;
      expiresAt: string;
      checkInCode: string | null;
    }>(`/mobile/qr/${memberId}`, { skipAuth: true });
  },
  getPoints(memberId: string, isPwa: boolean) {
    return http.get<import("@/lib/points-catalog").MemberPointsSnapshot>(
      `/mobile/points/${memberId}?pwa=${isPwa ? "1" : "0"}`,
      { skipAuth: true },
    );
  },
  awardPoints(data: {
    memberId: string;
    event: import("@/lib/points-catalog").PointEvent;
    isPwa: boolean;
  }) {
    return http.post<import("@/lib/points-catalog").AwardPointsResult>(
      "/mobile/points/award",
      data,
      { skipAuth: true },
    );
  },
  claimPoints(memberId: string, isPwa: boolean) {
    return http.post<import("@/lib/points-catalog").ClaimPointsResult>(
      "/mobile/points/claim",
      { memberId, isPwa },
      { skipAuth: true },
    );
  },
  adjustPoints(data: { memberId: string; delta: number; note?: string }) {
    return http.post<{
      delta: number;
      points: number;
      message: string;
    }>("/mobile/admin/points/adjust", data);
  },
  redeemVisitPoints(data: {
    journalId: string;
    points: number;
    /** Amount due shown in the Régler dialog */
    dueDt?: number;
    /** false = only debit the points, the visit is marked paid separately */
    settle?: boolean;
  }) {
    return http.post<{
      journalId: string;
      pointsApplied: number;
      dtCovered: number;
      fullyCovered: boolean;
      isPayed: boolean;
      remainingDue: number;
      memberPoints: number;
    }>("/mobile/admin/points/redeem-visit", data);
  },
  inbox(memberId: string) {
    return http.get<
      Array<{
        peer: Member;
        lastMessage: string;
        lastAt: string;
        unreadHint: boolean;
      }>
    >(`/mobile/messages/${memberId}`, { skipAuth: true });
  },
  thread(memberId: string, peerId: string) {
    return http.get<
      Array<{
        id: string;
        fromMemberId: string;
        toMemberId: string;
        text: string;
        createdAt: string;
      }>
    >(`/mobile/messages/${memberId}/thread/${peerId}`, { skipAuth: true });
  },
  sendMessage(data: {
    fromMemberId: string;
    toMemberId: string;
    text: string;
  }) {
    return http.post("/mobile/messages", data, { skipAuth: true });
  },
  sendStaffMessage(data: {
    memberId: string;
    text: string;
    fromUserId?: string;
  }) {
    return http.post<StaffMessage>("/mobile/admin/staff-message", data);
  },
  sendVisitorStaffMessage(data: { memberId: string; text: string }) {
    return http.post<StaffMessage>("/mobile/staff-message", data, {
      skipAuth: true,
    });
  },
  staffMessages(memberId: string, unreadOnly = false) {
    return http.get<StaffMessage[]>(
      `/mobile/staff-messages/${memberId}${unreadOnly ? "?unread=1" : ""}`,
      { skipAuth: true },
    );
  },
  /** Present people + unread conversations; `q` searches every member (name, phone, #). */
  staffInbox(params: { q?: string; organizationId?: string | null } = {}) {
    const qs = new URLSearchParams();
    if (params.q) qs.set("q", params.q);
    if (params.organizationId) qs.set("organizationId", params.organizationId);
    return http.get<StaffMessage[]>(`/mobile/admin/staff-inbox${qs.size ? `?${qs}` : ""}`);
  },
  markStaffThreadRead(memberId: string, as: "member" | "staff" = "member") {
    return http.patch<{ ok: boolean }>(
      `/mobile/staff-thread/${memberId}/read`,
      { as },
      { skipAuth: as === "member" },
    );
  },
  markStaffMessageRead(id: string) {
    return http.patch<StaffMessage>(
      `/mobile/staff-messages/${id}/read`,
      {},
      { skipAuth: true },
    );
  },
  lookupPhone(phone: string, orgSlug: string) {
    return http.post<{ exists: boolean; hasPin: boolean; firstName?: string | null }>(
      "/mobile/auth/lookup-phone",
      { phone, orgSlug },
      { skipAuth: true },
    );
  },
  createBookingRequest(data: {
    memberId: string;
    kind: "ROOM" | "SEAT";
    spaceId?: string;
    seatLabel?: string;
    seatLabels?: string[];
    places?: number;
    seatSpaceId?: string;
    date: string;
    startTime: string;
    endTime: string;
    note?: string;
  }) {
    return http.post<BookingRequest>("/mobile/booking-request", data, {
      skipAuth: true,
    });
  },
  popupSettings(memberId: string) {
    return http.get<PopupSettings>(`/mobile/popups/${memberId}`, { skipAuth: true });
  },
  houseRules(memberId: string) {
    return http.get<MemberHouseRules>(`/mobile/house-rules/${memberId}`, {
      skipAuth: true,
    });
  },
  acceptHouseRules(memberId: string, version: number) {
    return http.post<{ acceptedAt: string; acceptedVersion: number }>(
      `/mobile/house-rules/${memberId}/accept`,
      { version },
      { skipAuth: true },
    );
  },
  reviewPrompt(memberId: string) {
    return http.get<{ show: boolean; url: string | null; visits: number }>(
      `/mobile/review/${memberId}`,
      { skipAuth: true },
    );
  },
  markReview(memberId: string, action: "click" | "dismiss") {
    return http.post<{ ok: boolean }>(`/mobile/review/${memberId}/${action}`, {}, {
      skipAuth: true,
    });
  },
  referral(memberId: string) {
    return http.get<{
      code: string;
      invited: number;
      rewarded: number;
      pointsEach: number;
      referred: boolean;
    }>(`/mobile/referral/${memberId}`, { skipAuth: true });
  },
  claimReferral(memberId: string, code: string) {
    return http.post<{ ok: boolean; already: boolean; sponsorFirstName?: string | null }>(
      "/mobile/referral/claim",
      { memberId, code },
      { skipAuth: true },
    );
  },
  publicBookingRequest(data: {
    orgSlug: string;
    firstName: string;
    lastName?: string;
    phone: string;
    kind: "ROOM" | "SEAT";
    spaceId?: string;
    seatLabel?: string;
    seatLabels?: string[];
    places?: number;
    seatSpaceId?: string;
    date: string;
    startTime: string;
    endTime: string;
    note?: string;
  }) {
    return http.post<{
      booking: BookingRequest;
      member: Member;
      accessToken: string;
    }>("/mobile/public/booking-request", data, { skipAuth: true });
  },
  /** Seats / rooms already requested on that date + time (occupied on the map). */
  bookingAvailability(org: string, date: string, start: string, end: string) {
    const q = new URLSearchParams({ org, date, start, end }).toString();
    return http.get<{
      /** by: another booking, or an abonnement's fixed seat */
      seats: { spaceId: string | null; label: string; by?: "booking" | "abonnement" }[];
      rooms: string[];
    }>(`/mobile/booking-availability?${q}`, { skipAuth: true });
  },
  myBookingRequests(memberId: string) {
    return http.get<BookingRequest[]>(`/mobile/booking-request/${memberId}`, {
      skipAuth: true,
    });
  },
  cancelBookingRequest(id: string, memberId: string) {
    return http.patch<BookingRequest>(
      `/mobile/booking-request/${id}/cancel`,
      { memberId },
      { skipAuth: true },
    );
  },
  /** Early: keep the slot, nothing starts */
  waitForBooking(id: string, memberId: string) {
    return http.patch<{ ok: true }>(`/mobile/booking-request/${id}/wait`, { memberId }, { skipAuth: true });
  },
  /** Reservation fees still owed */
  myBookingFees(memberId: string) {
    return http.get<OpenBookingFees>(`/mobile/member/${memberId}/booking-fees`, {
      skipAuth: true,
    });
  },
};

export const bookingRequestsApi = {
  /** Journal: this reservation line becomes the person's visit */
  arrive(journalId: string) {
    return http.post<Journal>(`/mobile/admin/journal/${journalId}/arrive`, {});
  },
  /** Journal: here early, the slot is kept */
  waitOnSite(journalId: string) {
    return http.post<{ ok: true }>(`/mobile/admin/journal/${journalId}/wait`, {});
  },
  list(status?: "PENDING" | "APPROVED" | "REJECTED", date?: string) {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (date) params.set("date", date);
    const q = params.toString() ? `?${params}` : "";
    return http.get<BookingRequest[]>(`/mobile/admin/booking-requests${q}`);
  },
  pending() {
    return http.get<BookingRequest[]>(
      "/mobile/admin/booking-requests?status=PENDING"
    );
  },
  /** Delete a request (also after acceptance: frees its places) */
  remove(id: string) {
    return http.delete<{ id: string; deleted: boolean }>(`/mobile/admin/booking-requests/${id}`);
  },
  /** On the day: mark the accepted places as taken on the plan */
  holdSeats(id: string) {
    return http.patch<BookingRequest>(`/mobile/admin/booking-requests/${id}/hold-seats`, {});
  },
  /** Seats this booking can't move to on its slot (other bookings, abonnement fixed seats) */
  takenSeats(id: string) {
    return http.get<{ spaceId: string | null; label: string; by: "booking" | "abonnement"; name: string | null }[]>(
      `/mobile/admin/booking-requests/${id}/taken-seats`
    );
  },
  /** « Plan du jour »: abonnés' fixed seats on that date / time range */
  abonnementSeats(date: string, start?: string, end?: string) {
    const q = new URLSearchParams({ date, ...(start ? { start } : {}), ...(end ? { end } : {}) }).toString();
    return http.get<{ spaceId: string | null; label: string; name: string | null }[]>(`/mobile/admin/abonnement-seats?${q}`);
  },
  /** Move a booking to other free seats (same number of places) */
  changeSeats(id: string, seatLabels: string[], seatSpaceId?: string) {
    return http.patch<BookingRequest>(`/mobile/admin/booking-requests/${id}/seats`, { seatLabels, seatSpaceId });
  },
  approve(id: string) {
    return http.patch<BookingRequest>(
      `/mobile/admin/booking-requests/${id}/approve`,
      {}
    );
  },
  reject(id: string) {
    return http.patch<BookingRequest>(
      `/mobile/admin/booking-requests/${id}/reject`,
      {}
    );
  },
  /** Cancel a pending or accepted booking; keepFee records the fee as the member's debt */
  cancel(id: string, keepFee: boolean) {
    return http.patch<BookingRequest>(
      `/mobile/admin/booking-requests/${id}/cancel`,
      { keepFee }
    );
  },
};

export const organizationsApi = {
  list() {
    return http.get<Organization[]>("/organizations", { skipAuth: true });
  },
  listCrm() {
    return http.get<Organization[]>("/organizations/crm");
  },
  bySlug(slug: string) {
    return http.get<Organization>(
      `/organizations/${encodeURIComponent(slug)}`,
      { skipAuth: true },
    );
  },
  create(data: {
    name: string;
    slug: string;
    logo?: string | null;
    facebookUrl?: string | null;
    instagramUrl?: string | null;
  }) {
    return http.post<Organization>("/organizations", data);
  },
  update(
    id: string,
    data: Partial<{
      name: string;
      slug: string;
      logo: string | null;
      facebookUrl: string | null;
      instagramUrl: string | null;
    }>,
  ) {
    return http.patch<Organization>(`/organizations/${id}`, data);
  },
  setActivation(
    id: string,
    data: { isActive: boolean; notes?: string | null },
  ) {
    return http.patch<Organization>(
      `/organizations/${id}/activation`,
      data,
    );
  },
  adminGate() {
    return http.get<AdminGate>(withOrgQuery("/organizations/admin-gate"));
  },
  updateAdminGate(data: { enabled?: boolean; key?: string; regenerate?: boolean }) {
    return http.patch<AdminGate>(withOrgQuery("/organizations/admin-gate"), data);
  },
  spaceWifi() {
    return http.get<SpaceWifi>(withOrgQuery("/organizations/space-wifi"));
  },
  updateSpaceWifi(mode: WifiCheck) {
    return http.patch<SpaceWifi>(withOrgQuery("/organizations/space-wifi"), { mode });
  },
  /** Keeps the space's address fresh; `ask` = this connection is new, answer with confirmIp / refuseIp */
  spaceWifiBeat(answer: { confirmIp?: string; refuseIp?: string } = {}) {
    return http.post<{ ask: string | null }>("/organizations/space-wifi/beat", answer);
  },
};

/** App pointage: OFF, NOTE (tag « 4G » in Journal) or BLOCK (space Wi-Fi only) */
export type WifiCheck = "OFF" | "NOTE" | "BLOCK";
export type SpaceWifi = {
  mode: WifiCheck;
  seenAt: string | null;
  offWifiToday: number;
  /** Last answer to « Ce PC est sur le Wi-Fi de l'espace ? » (yes = new address saved) */
  answer: { by: string | null; yes: boolean; at: string } | null;
};

/** Secret admin link: /<key>/admin unlocks a device; enabled = admin hidden for others */
export type AdminGate = { enabled: boolean; key: string };

export const eventsApi = {
  adminList() {
    return http.get<SpaceEvent[]>("/admin/events");
  },
  adminGet(id: string) {
    return http.get<
      SpaceEvent & {
        feedback: {
          count: number;
          average: number | null;
          comments: Array<{
            memberId: string;
            name: string;
            rating: number | null;
            comment: string | null;
            at: string | null;
          }>;
        };
        registrations: Array<{
          id: string;
          status: string;
          attendanceCode: string;
          checkedInAt?: string | null;
          createdAt: string;
          feedbackRating?: number | null;
          feedbackComment?: string | null;
          paidAmount?: number | null;
          paidAt?: string | null;
          /** Share link channel the member came from */
          sourceChannel?: InitiativeChannel | null;
          member: Member;
        }>;
      }
    >(`/admin/events/${id}`);
  },
  markPaid(id: string, registrationId: string, paid: boolean) {
    return http.patch(`/admin/events/${id}/registrations/${registrationId}/paid`, { paid });
  },
  /** Public: count a share link open and get where it points */
  openLink(code: string) {
    return http.post<{ kind: "EVENT"; targetId: string; code: string }>(`/mobile/links/${encodeURIComponent(code)}/open`, {});
  },
  create(data: {
    title: string;
    description?: string;
    kind?: EventKind;
    location?: string;
    startAt: string;
    endAt: string;
    capacity?: number | null;
    price?: number | null;
    status?: EventStatus;
    coverImage?: string;
  }) {
    return http.post<SpaceEvent>("/events", data);
  },
  update(
    id: string,
    data: {
      title?: string;
      description?: string;
      kind?: EventKind;
      location?: string;
      startAt?: string;
      endAt?: string;
      capacity?: number | null;
      price?: number | null;
      status?: EventStatus;
      coverImage?: string;
    },
  ) {
    return http.patch<SpaceEvent>(`/events/${id}`, data);
  },
  cancel(id: string) {
    return http.patch<SpaceEvent>(`/events/${id}/cancel`, {});
  },
  markAttendance(id: string, code: string) {
    return http.patch(`/admin/events/${id}/attendance`, { code });
  },
  list(org: string, when: "upcoming" | "past" = "upcoming") {
    return http.get<SpaceEvent[]>(
      `/mobile/events?org=${encodeURIComponent(org)}&when=${when}`,
      { skipAuth: true },
    );
  },
  get(id: string, memberId?: string) {
    const q = memberId ? `?memberId=${memberId}` : "";
    return http.get<SpaceEvent>(`/mobile/events/${id}${q}`, {
      skipAuth: true,
    });
  },
  register(id: string, memberId: string, sourceCode?: string) {
    return http.post(
      `/mobile/events/${id}/register`,
      { memberId, ...(sourceCode && { sourceCode }) },
      {
        skipAuth: true,
      },
    );
  },
  /** No account yet: first name + phone (light visitor found or created by phone) */
  registerGuest(
    id: string,
    data: { firstName: string; phone: string; sourceCode?: string; surveyResponseId?: string; visitorKey?: string }
  ) {
    return http.post<{ registration: { id: string; status: string; attendanceCode: string }; member: Member; accessToken: string }>(
      `/mobile/events/${id}/register-guest`,
      data,
      { skipAuth: true }
    );
  },
  unregister(id: string, memberId: string) {
    return http.delete(`/mobile/events/${id}/register?memberId=${memberId}`, {
      skipAuth: true,
    });
  },
  attendees(id: string, memberId?: string) {
    const q = memberId ? `?memberId=${memberId}` : "";
    return http.get<{
      total: number;
      hiddenCount: number;
      attendees: EventAttendee[];
    }>(`/mobile/events/${id}/attendees${q}`, { skipAuth: true });
  },
  feedback(
    id: string,
    data: { memberId: string; rating: number; comment?: string },
  ) {
    return http.post(`/mobile/events/${id}/feedback`, data, {
      skipAuth: true,
    });
  },
};

export const advisorApi = {
  settings() {
    return http.get<AdvisorSettings>("/advisor/settings");
  },
  saveSettings(data: { businessContext: string }) {
    return http.patch<AdvisorSettings>("/advisor/settings", data);
  },
  prompt(days: number) {
    return http.get<AdvisorPrompt>(`/advisor/prompt?days=${days}`);
  },
  importReport(days: number, result: string) {
    return http.post<AdvisorReportSummary>("/advisor/reports/import", { days, result });
  },
  dataCheck() {
    return http.get<AdvisorDataIssue[]>("/advisor/data-check");
  },
  missing() {
    return http.get<AdvisorMissing>("/advisor/missing");
  },
  location() {
    return http.get<AdvisorLocation>("/advisor/location");
  },
  setLocation(data: { input?: string; latitude?: number | null; longitude?: number | null }) {
    return http.patch<AdvisorLocation>("/advisor/location", data);
  },
  nearby(radius = 700) {
    return http.get<AdvisorNearbyPlace[]>(`/advisor/nearby?radius=${radius}`);
  },
  facts() {
    return http.get<AdvisorFact[]>("/advisor/facts");
  },
  createFact(data: Partial<Omit<AdvisorFact, "id">>) {
    return http.post<AdvisorFact>("/advisor/facts", data);
  },
  updateFact(id: string, data: Partial<Omit<AdvisorFact, "id" | "kind">>) {
    return http.patch<AdvisorFact>(`/advisor/facts/${id}`, data);
  },
  deleteFact(id: string) {
    return http.delete(`/advisor/facts/${id}`);
  },
  seedHolidays() {
    return http.post<{ added: number }>("/advisor/facts/holidays", {});
  },
  questions() {
    return http.get<AdvisorQuestion[]>("/advisor/questions");
  },
  answerQuestion(id: string, data: { answer?: string | null; status?: "DISMISSED" }) {
    return http.patch<AdvisorQuestion>(`/advisor/questions/${id}`, data);
  },
};

/** Café price for one member / visit: best café promo (every unit) and the tarif gift (first unit). */
export type CafePrice = {
  productId: string;
  unitPrice: number | null;
  label: string | null;
  giftPrice: number | null;
  giftLabel: string | null;
};

export const promotionsApi = {
  list() {
    return http.get<Promotion[]>("/promotions");
  },
  create(data: PromotionInput) {
    return http.post<Promotion>("/promotions", data);
  },
  update(id: string, data: PromotionInput) {
    return http.patch<Promotion>(`/promotions/${id}`, data);
  },
  remove(id: string) {
    return http.delete(`/promotions/${id}`);
  },
  /** Member app: live offers for this member */
  forMember(orgSlug: string, memberId?: string | null) {
    const q = new URLSearchParams({ orgSlug });
    if (memberId) q.set("memberId", memberId);
    return http.get<Promotion[]>(`/mobile/promotions?${q}`, { skipAuth: true });
  },
  track(id: string, kind: "view" | "click") {
    return http.post(`/mobile/promotions/${id}/track`, { kind }, { skipAuth: true });
  },
  /** Member app: gift-with-pass vouchers of the open visit */
  myVouchers(memberId: string) {
    return http.get<PromotionVoucher[]>(
      `/mobile/promotions/vouchers?memberId=${encodeURIComponent(memberId)}`,
      { skipAuth: true }
    );
  },
  /** Reception: café promo / tarif gift prices for one member or visit (only products with a deal) */
  cafePrices(opts: { memberId?: string | null; journalId?: string | null }) {
    const q = new URLSearchParams();
    if (opts.memberId) q.set("memberId", opts.memberId);
    if (opts.journalId) q.set("journalId", opts.journalId);
    return http.get<CafePrice[]>(`/promotions/cafe-prices?${q}`);
  },
  journalVouchers(journalId: string) {
    return http.get<PromotionVoucher[]>(
      `/promotions/vouchers?journalId=${encodeURIComponent(journalId)}`
    );
  },
};

/** Member app: check-in questions (profile, source) and « Mes offres ». */
export const memberOnboardingApi = {
  status(memberId: string) {
    return http.get<OnboardingStatus>(
      `/mobile/onboarding?memberId=${encodeURIComponent(memberId)}`,
      { skipAuth: true }
    );
  },
  save(data: {
    memberId: string;
    profileType?: MemberProfileType;
    heardFrom?: HeardFrom;
    skipSource?: boolean;
  }) {
    return http.post<OnboardingStatus>("/mobile/onboarding", data, { skipAuth: true });
  },
  offers(orgSlug: string, memberId: string) {
    const q = new URLSearchParams({ orgSlug, memberId });
    return http.get<MemberOffer[]>(`/mobile/offers?${q}`, { skipAuth: true });
  },
};

export const staffApi = {
  me() {
    return http.get<{
      isStaff: boolean;
      role: string;
      organizations: Array<{ organizationId: string; permissions: StaffPermissions }>;
    }>("/staff/me");
  },
  list() {
    return http.get<StaffMember[]>(withOrgQuery("/staff"));
  },
  create(data: {
    fullname: string;
    identifier: string;
    password: string;
    permissions: StaffPermissions;
  }) {
    return http.post<StaffMember>("/staff", {
      ...data,
      organizationId: getAdminOrganizationId(),
    });
  },
  update(
    id: string,
    data: Partial<{
      fullname: string;
      password: string;
      isActive: boolean;
      permissions: StaffPermissions;
    }>
  ) {
    return http.patch<StaffMember>(`/staff/${id}`, {
      ...data,
      organizationId: getAdminOrganizationId(),
    });
  },
  remove(id: string) {
    return http.delete<{ ok: boolean }>(withOrgQuery(`/staff/${id}`));
  },
  actions(params: { status?: string; userId?: string; module?: string; page?: number }) {
    const q = new URLSearchParams();
    if (params.status) q.set("status", params.status);
    if (params.userId) q.set("userId", params.userId);
    if (params.module) q.set("module", params.module);
    q.set("page", String(params.page || 1));
    q.set("perPage", "50");
    return http.get<{ total: number; page: number; perPage: number; data: StaffActionRow[] }>(
      withOrgQuery(`/staff/actions?${q.toString()}`)
    );
  },
  summary() {
    return http.get<{ pending: number; hidden: number }>(withOrgQuery("/staff/actions/summary"));
  },
  review(id: string, decision: "confirm" | "revert", note?: string) {
    return http.patch(`/staff/actions/${id}/${decision}`, { note });
  },
  confirmMany(ids?: string[]) {
    return http.post<{ confirmed: number; errors: string[] }>("/staff/actions/confirm-all", {
      organizationId: getAdminOrganizationId(),
      ids,
    });
  },
};

export type StaffShiftToday = {
  id: string;
  startedAt: string;
  endedAt: string | null;
  autoEnded: boolean;
  minutes: number;
  amount?: number;
};

export type StaffShiftBoardRow = {
  userId: string;
  fullname: string | null;
  workDays: number[];
  /** Starts any day without waiting; the owner accepts or closes */
  freeStart: boolean;
  override: boolean | null;
  openToday: boolean;
  shift: StaffShiftToday | null;
  /** The drawer this worker has now */
  caisse: {
    id: string;
    startedAt: string;
    startAmount: number;
    due: number;
    unpaidCafe: number;
    dayClosed: boolean;
    /** The shift ended without a count */
    forgotten: boolean;
  } | null;
  /** Working, nobody has the drawer, not counted yet */
  notCounted: boolean;
  /** Super admin only */
  payMode?: "HOUR" | "SHIFT";
  payRate?: number;
  unpaid?: { count: number; minutes: number; amount: number };
};

export type StaffShiftRow = {
  id: string;
  userId: string;
  fullname: string | null;
  startedAt: string;
  endedAt: string | null;
  autoEnded: boolean;
  minutes: number;
  paid: boolean;
  amount?: number | null;
};

export type MyShiftHours = {
  onWifi: boolean;
  today: { startedAt: string; endedAt: string | null; minutes: number } | null;
  weekMinutes: number;
  monthMinutes: number;
  /** Undefined while an older API answers (deploy window) */
  till?: MyTill;
};

/** The worker's own count: never what the drawer should hold, nor the gap. */
export type MyCount = { amount: number; status: CaisseCountStatus; note: string | null; at: string };
export type MyExpense = {
  id: string;
  label: string;
  amount: number;
  category: string | null;
  at: string;
  editable: boolean;
};
export type MyTill = {
  /** Shift running, nobody has the drawer, this shift has not counted it */
  mustCount: boolean;
  canTake: boolean;
  holds: boolean;
  /** Shift over, drawer not counted back */
  lateCount: boolean;
  countToEnd: boolean;
  /** Another worker has it */
  holder: string | null;
  start: MyCount | null;
  end: MyCount | null;
  recount: "START" | "END" | null;
  /** Clients still checked in */
  stillIn: number;
  expenses: MyExpense[];
};
export type MyExpenseInput = { id?: string; amount: number; label: string; category: string };

export type CaisseCountStatus = "PENDING" | "CONFIRMED" | "REFUSED" | "MISSING";

/** A count the owner has to answer (REFUSED = waiting for the recount). */
export type CaisseCountPending = {
  id: string;
  kind: "START" | "END";
  status: "PENDING" | "REFUSED";
  fullname: string | null;
  at: string;
  startedAt: string;
  endedAt: string | null;
  amount: number;
  expected: number;
  gap: number;
  unpaidCafe: number;
  note: string | null;
  /** Forgotten: counted by the next worker */
  countedBy: string | null;
  canRecount: boolean;
  /* End only */
  startAmount?: number;
  moneyIn?: number;
  spent?: number;
  moved?: number;
  expenses?: { id: string; label: string; amount: number; by: string | null; at: string }[];
  dayClosed?: boolean;
  /** Another worker has the drawer now */
  holder?: string | null;
};

export type CaisseCountRow = {
  id: string;
  kind: "START" | "END";
  status: CaisseCountStatus;
  fullname: string | null;
  at: string;
  amount: number | null;
  gap: number | null;
  note: string | null;
  countedBy: string | null;
};

export const staffShiftsApi = {
  beat() {
    return http.post<MyShiftHours>("/staff-shifts/beat", {});
  },
  countStart(amount: number) {
    return http.post<{ ok: true }>("/staff-shifts/my/count", { amount });
  },
  endMine(amount?: number) {
    return http.post<{ ok: true }>("/staff-shifts/my/end", { amount });
  },
  myExpenseCategories() {
    return http.get<{ key: string; name: string; emoji: string; color: string }[]>("/staff-shifts/my/expense-categories");
  },
  addMyExpense(data: MyExpenseInput) {
    return http.post<{ id: string }>("/staff-shifts/my/expenses", data);
  },
  updateMyExpense(id: string, data: MyExpenseInput) {
    return http.patch<{ id: string }>(`/staff-shifts/my/expenses/${id}`, data);
  },
  removeMyExpense(id: string) {
    return http.delete<{ id: string }>(`/staff-shifts/my/expenses/${id}`);
  },
  pendingCounts() {
    return http.get<CaisseCountPending[]>(withOrgQuery("/staff-shifts/caisse/pending"));
  },
  /** `kept` stays in the drawer, the rest goes to the coffre (end count) */
  confirmCount(id: string, kept?: number) {
    return http.post<{ toCoffre: number }>(`/staff-shifts/caisse/counts/${id}/confirm`, {
      organizationId: getAdminOrganizationId(),
      kept,
    });
  },
  refuseCount(id: string, note: string) {
    return http.post(`/staff-shifts/caisse/counts/${id}/refuse`, { organizationId: getAdminOrganizationId(), note });
  },
  ownCount(id: string, amount: number, kept?: number) {
    return http.post<{ toCoffre: number }>(`/staff-shifts/caisse/counts/${id}/own`, {
      organizationId: getAdminOrganizationId(),
      amount,
      kept,
    });
  },
  board() {
    return http.get<{ money: boolean; caisseTaken: boolean; staff: StaffShiftBoardRow[] }>(withOrgQuery("/staff-shifts/board"));
  },
  list(page: number) {
    return http.get<{ total: number; page: number; perPage: number; data: StaffShiftRow[] }>(
      withOrgQuery(`/staff-shifts?page=${page}`)
    );
  },
  end(id: string, endedAt?: string) {
    return http.post(`/staff-shifts/${id}/end`, { organizationId: getAdminOrganizationId(), endedAt });
  },
  schedule(userId: string, workDays: number[]) {
    return http.patch(`/staff-shifts/staff/${userId}/schedule`, { organizationId: getAdminOrganizationId(), workDays });
  },
  freeStart(userId: string, on: boolean) {
    return http.patch(`/staff-shifts/staff/${userId}/free-start`, { organizationId: getAdminOrganizationId(), on });
  },
  toReview() {
    return http.get<{ id: string; startedAt: string; fullname: string | null }[]>(withOrgQuery("/staff-shifts/to-review"));
  },
  review(id: string, accept: boolean) {
    return http.post(`/staff-shifts/${id}/review`, { organizationId: getAdminOrganizationId(), accept });
  },
  today(userId: string, open: boolean | null) {
    return http.patch(`/staff-shifts/staff/${userId}/today`, { organizationId: getAdminOrganizationId(), open });
  },
  payRate(userId: string, payMode: "HOUR" | "SHIFT", payRate: number) {
    return http.patch(`/staff-shifts/staff/${userId}/pay-rate`, {
      organizationId: getAdminOrganizationId(),
      payMode,
      payRate,
    });
  },
  giveCaisse(userId: string, amount: number) {
    return http.post(`/staff-shifts/staff/${userId}/caisse`, { organizationId: getAdminOrganizationId(), amount });
  },
  collectCaisse(id: string, counted: number, kept: number) {
    return http.post<{ due: number; counted: number; gap: number; toCoffre: number }>(
      `/staff-shifts/caisse/${id}/collect`,
      { organizationId: getAdminOrganizationId(), counted, kept }
    );
  },
  caisses(page: number) {
    return http.get<{ total: number; page: number; perPage: number; data: CaisseCountRow[] }>(
      withOrgQuery(`/staff-shifts/caisse?page=${page}`)
    );
  },
  pay(userId: string, source: string) {
    return http.post<{ amount: number; shifts: number }>(`/staff-shifts/staff/${userId}/pay`, {
      organizationId: getAdminOrganizationId(),
      source,
    });
  },
};

/* ───────────── Learn & Share surveys ───────────── */

function surveyQuery(f: SurveyFilters = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

export const surveysApi = {
  list() {
    return http.get<{ orgSlug: string; surveys: SurveySummary[] }>(withOrgQuery("/admin/surveys"));
  },
  create(data: { templateCode?: string; duplicateOf?: string; title?: string }) {
    return http.post<{ id: string }>(withOrgQuery("/admin/surveys"), data);
  },
  get(id: string) {
    return http.get<SurveyDetail>(`/admin/surveys/${id}`);
  },
  update(
    id: string,
    data: Partial<{
      title: string;
      slug: string;
      intro: string;
      closesAt: string | null;
      questions: SurveyQuestion[];
      settings: Partial<SurveySettings>;
    }>
  ) {
    return http.patch<SurveyDetail>(`/admin/surveys/${id}`, data);
  },
  setStatus(id: string, status: SurveyStatus) {
    return http.patch<SurveyDetail>(`/admin/surveys/${id}/status`, { status });
  },
  createLink(id: string, data: { preset: LinkPresetKey; label?: string; campaign?: string }) {
    return http.post<SurveyLink[]>(`/admin/surveys/${id}/links`, data);
  },
  deleteLink(id: string, linkId: string) {
    return http.delete<SurveyLink[]>(`/admin/surveys/${id}/links/${linkId}`);
  },
  /** Only an untouched draft can be deleted */
  remove(id: string) {
    return http.delete<{ ok: true }>(`/admin/surveys/${id}`);
  },
  templates() {
    return http.get<Array<{ code: string; name: string; title: string; questions: number }>>("/admin/surveys/templates");
  },
  dashboard(id: string, f: SurveyFilters) {
    return http.get<SurveyDashboard>(`/admin/surveys/${id}/dashboard${surveyQuery(f)}`);
  },
  responses(id: string, f: SurveyFilters) {
    return http.get<{ total: number; page: number; pageSize: number; rows: SurveyResponseRow[] }>(
      `/admin/surveys/${id}/responses${surveyQuery(f)}`
    );
  },
  /** CSV needs the auth header, so it is fetched as a blob and saved by the browser. */
  async downloadCsv(id: string, f: SurveyFilters) {
    const token = typeof window !== "undefined" ? localStorage.getItem("accessToken") : null;
    const org = getAdminOrganizationId();
    const res = await fetch(`${API_BASE_URL}/admin/surveys/${id}/responses.csv${surveyQuery(f)}`, {
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(org && { "X-Organization-Id": org }),
      },
    });
    if (!res.ok) throw new Error("Export impossible");
    const name =
      /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] ||
      "reponses.csv";
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  matches(id: string, responseId: string) {
    return http.get<
      Array<{
        id: string;
        firstName: string | null;
        lastName: string | null;
        phone: string | null;
        visitorNumber: number | null;
        ref?: string | null;
        createdAt: string;
      }>
    >(`/admin/surveys/${id}/responses/${responseId}/matches`);
  },
  linkMember(id: string, responseId: string, memberId: string) {
    return http.patch<{ ok: true }>(`/admin/surveys/${id}/responses/${responseId}/member`, { memberId });
  },
  unlinkMember(id: string, responseId: string) {
    return http.delete<{ ok: true }>(`/admin/surveys/${id}/responses/${responseId}/member`);
  },
  volunteers(id: string, subject?: string) {
    return http.get<SurveyVolunteer[]>(
      `/admin/surveys/${id}/volunteers${subject ? `?subject=${encodeURIComponent(subject)}` : ""}`
    );
  },
  sessions(id: string) {
    return http.get<LearningSession[]>(`/admin/surveys/${id}/sessions`);
  },
  createSession(
    id: string,
    data: {
      title: string;
      description?: string;
      subject?: string;
      startAt: string;
      endAt: string;
      location?: string;
      capacity?: number;
      hostResponseId?: string;
      status?: "DRAFT" | "PUBLISHED";
    }
  ) {
    return http.post<LearningSession>(`/admin/surveys/${id}/sessions`, data);
  },
  setReward(id: string, eventId: string, given: boolean, note?: string) {
    return http.patch<{ id: string; rewardGivenAt: string | null; rewardNote: string | null }>(
      `/admin/surveys/${id}/sessions/${eventId}/reward`,
      { given, note }
    );
  },

  /* public, no login */
  publicGet(org: string, slug: string) {
    return http.get<PublicSurvey>(`/mobile/surveys/${encodeURIComponent(org)}/${encodeURIComponent(slug)}`, {
      skipAuth: true,
    });
  },
  publicVisit(org: string, slug: string, data: Record<string, unknown>) {
    return http.post<{ open: boolean; counted?: boolean }>(
      `/mobile/surveys/${encodeURIComponent(org)}/${encodeURIComponent(slug)}/visit`,
      data,
      { skipAuth: true }
    );
  },
  publicStart(org: string, slug: string, visitorKey: string) {
    return http.post<{ ok: boolean }>(
      `/mobile/surveys/${encodeURIComponent(org)}/${encodeURIComponent(slug)}/start`,
      { visitorKey },
      { skipAuth: true }
    );
  },
  /** Keeps the per-question errors of a 400 so the form can point at them. */
  async publicSubmit(org: string, slug: string, data: Record<string, unknown>) {
    const res = await fetch(
      `${API_BASE_URL}/mobile/surveys/${encodeURIComponent(org)}/${encodeURIComponent(slug)}/responses`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = typeof body.message === "string" ? body.message : "Envoi impossible, réessayez";
      const err = new Error(msg) as Error & { errors?: Array<{ questionId: string; message: string }> };
      if (Array.isArray(body.errors)) err.errors = body.errors;
      throw err;
    }
    return body as { id: string; deduplicated: boolean; successMessage: string };
  },
};
