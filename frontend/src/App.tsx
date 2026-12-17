/**
 * GROUP KDS RTL Arabic Application — Unified Interactive Prototype UI (S01 through S17).
 * Strictly aligned with spec.md, UI.md, GLOSSARY.md, and النموذج التفاعلي.html design system.
 * Zero visible English UI labels (100% Arabic RTL).
 */
import React, { useEffect, useRef, useState } from "react";
import {
  apiFetch,
  AuthUser,
  getAccessToken,
  logoutSession,
  restoreSession,
  setAccessToken,
  subscribeAccessToken,
} from "./api";
import { useSubmitGuard } from "./hooks/useSubmitGuard";
import {
  BalanceCheck,
  DecisionRef,
  formatDzd,
  formatRatioPercent,
  ImpactSummary,
  MoneyInput,
  PercentInput,
  ReasonDialog,
  StatusBadge,
  Timeline,
} from "./components/SharedComponents";
import { NotificationsPopover } from "./components/layout/NotificationsPopover";
import { GlobalSearchModal } from "./components/GlobalSearchModal";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { FiltersProvider } from "./context/FiltersContext";
import { SessionExpiryDialog } from "./components/SessionExpiryDialog";
import { ChangePasswordModal } from "./components/ChangePasswordModal";
import { Toast } from "./components/ui/Toast";
import { StatusIcon } from "./components/ui/AlertIcon";
import { Sidebar } from "./components/layout/Sidebar";
import { TopBar } from "./components/layout/TopBar";
import { buildHashForRoute, parseHashRoute } from "./utils/hashRouter";
import { LoginScreen } from "./screens/auth/LoginScreen";
import { BudgetDetailScreen } from "./screens/budgets/BudgetDetailScreen";
import { BudgetsScreen } from "./screens/budgets/BudgetsScreen";
import { CapitalScreen } from "./screens/capital/CapitalScreen";
import { CompaniesScreen } from "./screens/companies/CompaniesScreen";
import { DashboardScreen } from "./screens/dashboard/DashboardScreen";
import { ParticipantsScreen } from "./screens/participants/ParticipantsScreen";
import { DistributionsScreen } from "./screens/profits/DistributionsScreen";
import { EntitlementsScreen } from "./screens/profits/EntitlementsScreen";

const LoansScreen = React.lazy(() =>
  import("./screens/loans/LoansScreen").then((m) => ({ default: m.LoansScreen }))
);
const AssetsScreen = React.lazy(() =>
  import("./screens/assets/AssetsScreen").then((m) => ({ default: m.AssetsScreen }))
);
const ReportsScreen = React.lazy(() =>
  import("./screens/reports/ReportsScreen").then((m) => ({ default: m.ReportsScreen }))
);
const AuditLogScreen = React.lazy(() =>
  import("./screens/audit/AuditLogScreen").then((m) => ({ default: m.AuditLogScreen }))
);
const AdminUsersScreen = React.lazy(() =>
  import("./screens/admin/AdminUsersScreen").then((m) => ({ default: m.AdminUsersScreen }))
);
const AdminImportScreen = React.lazy(() =>
  import("./screens/admin/AdminImportScreen").then((m) => ({ default: m.AdminImportScreen }))
);
const AdminSettingsScreen = React.lazy(() =>
  import("./screens/admin/AdminSettingsScreen").then((m) => ({ default: m.AdminSettingsScreen }))
);
const ZakatScreen = React.lazy(() =>
  import("./screens/zakat/ZakatScreen").then((m) => ({ default: m.ZakatScreen }))
);
import { NAV_GROUPS, NavGroup, ScreenKey } from "./types";
import {
  currentFiscalYearLabel,
  fiscalRefDefault,
  fiscalYearFromLabel,
  nextFiscalYear,
  yearFromDate,
  FiscalDateField,
  FiscalRefField,
} from "./utils/fiscalDefaults";

export type { ScreenKey, NavGroup };


export const App: React.FC<{
  initialUser?: AuthUser | null;
  initialToken?: string | null;
  initialScreen?: ScreenKey;
}> = ({ initialUser = null, initialToken = null, initialScreen }) => {
  const hashRoutingEnabled = initialScreen === undefined;
  const initialHashRoute = React.useMemo(
    () => (hashRoutingEnabled ? parseHashRoute(window.location.hash) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [user, setUser] = useState<AuthUser | null>(initialUser);
  const userRef = useRef<AuthUser | null>(initialUser);
  useEffect(() => {
    userRef.current = user;
  }, [user]);
  const [token, setToken] = useState<string | null>(initialToken);
  // D3 — the session may end while a long form is open: the page stays mounted
  // and a sign-in dialog is shown above it.
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const [screen, setScreen] = useState<ScreenKey>(
    initialScreen ?? initialHashRoute?.screen ?? "S02"
  );
  const pendingHashBudgetIdRef = useRef<number | null>(
    initialHashRoute?.budgetId ?? null
  );
  const [errorMsg, setErrorMsg] = useState<string>("");
  // A4 — one loading flag for the data screen currently being fetched.
  const [screenLoading, setScreenLoading] = useState<boolean>(false);
  const [screenError, setScreenError] = useState<string | null>(null);
  const [screenReloadKey, setScreenReloadKey] = useState<number>(0);
  const [commonDataReady, setCommonDataReady] = useState<boolean>(false);
  const [successMsg, setSuccessMsg] = useState<string>("");
  const submitGuard = useSubmitGuard();
  const retryScreen = () => {
    setScreenError(null);
    setErrorMsg("");
    setScreenReloadKey((k) => k + 1);
  };

  // Top Bar global filters & Maker-Checker notifications popover
  const [globalFyLabel, setGlobalFyLabel] = useState<string>("");
  const fiscalYear = fiscalYearFromLabel(globalFyLabel);
  const [globalSubId, setGlobalSubId] = useState<string>("all");
  const [showNotifPanel, setShowNotifPanel] = useState<boolean>(false);
  const [showGlobalSearch, setShowGlobalSearch] = useState<boolean>(false);
  const [showChangePassword, setShowChangePassword] = useState<boolean>(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowGlobalSearch((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Login state (S01)
  const [usernameInput, setUsernameInput] = useState<string>("");
  const [passwordInput, setPasswordInput] = useState<string>("");

  // Data state
  const [dashboard, setDashboard] = useState<any>(null);
  const [companies, setCompanies] = useState<any[]>([]);
  const [participants, setParticipants] = useState<any[]>([]);
  const [fiscalYears, setFiscalYears] = useState<any[]>([]);
  const [capitalOverview, setCapitalOverview] = useState<any>(null);
  const [budgets, setBudgets] = useState<any[]>([]);
  const [selectedBudget, setSelectedBudget] = useState<any>(null);
  const [budgetDraftLines, setBudgetDraftLines] = useState<Record<string, string>>({});
  const [isBusyBudget, setIsBusyBudget] = useState<boolean>(false);
  const [reversePaymentTarget, setReversePaymentTarget] = useState<any>(null);
  const [reversePaymentReason, setReversePaymentReason] = useState<string>("");
  const [budgetFilterSubId, setBudgetFilterSubId] = useState<string>("");
  const [budgetFilterFy, setBudgetFilterFy] = useState<string>("");
  const [budgetFilterStatus, setBudgetFilterStatus] = useState<string>("");
  const [auditFilterObject, setAuditFilterObject] = useState<string>("");
  const [auditFilterActor, setAuditFilterActor] = useState<string>("");
  const [auditFilterDateFrom, setAuditFilterDateFrom] = useState<string>("");
  const [auditFilterDateTo, setAuditFilterDateTo] = useState<string>("");
  const [auditPage, setAuditPage] = useState<number>(1);
  const [auditServerTotal, setAuditServerTotal] = useState<number | undefined>(undefined);
  const [auditObjectTypes, setAuditObjectTypes] = useState<string[] | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [showConsistencyDetails, setShowConsistencyDetails] = useState<boolean>(false);
  const [profitsSectionTab, setProfitsSectionTab] = useState<"distributions" | "entitlements">("distributions");
  const [adminSectionTab, setAdminSectionTab] = useState<"settings" | "years" | "users" | "import">("settings");
  const [appUsers, setAppUsers] = useState<any[]>([]);
  const [newUserUsername, setNewUserUsername] = useState<string>("");
  const [newUserPassword, setNewUserPassword] = useState<string>("");
  const [newUserPersonId, setNewUserPersonId] = useState<string>("");
  const [distributions, setDistributions] = useState<any[]>([]);
  const [entitlements, setEntitlements] = useState<any[]>([]);
  const [loans, setLoans] = useState<any[]>([]);
  const [assets, setAssets] = useState<any[]>([]);
  const [selectedAssetSchedule, setSelectedAssetSchedule] = useState<any | null>(null);
  const [zakatList, setZakatList] = useState<any[]>([]);
  const [selectedZakatCard, setSelectedZakatCard] = useState<any | null>(null);
  const [reportData, setReportData] = useState<any>(null);
  const [selectedReportType, setSelectedReportType] = useState<string>("companies");
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [selectedAuditDiff, setSelectedAuditDiff] = useState<any | null>(null);
  const [settingsList, setSettingsList] = useState<any[]>([]);

  // Sub-tabs matching النموذج التفاعلي.html
  const [stakeholderTab, setStakeholderTab] = useState<"capital" | "sweat">("capital");
  const [reportsHubTab, setReportsHubTab] = useState<"reports" | "statement">("reports");
  const [capitalActionTab, setCapitalActionTab] = useState<"add" | "withdraw" | "reallocate">(
    "add"
  );
  const [pnlTab, setPnlTab] = useState<"all" | "profit" | "loss">("all");
  const [interCompanyTab, setInterCompanyTab] = useState<"loans" | "reallocate">("loans");

  // Per-screen Arabic document.title (UI polish — does not touch routing or session)
  useEffect(() => {
    const BRAND = "GROUP KDS";
    if (!user) {
      document.title = `تسجيل الدخول — ${BRAND}`;
      return;
    }
    const titles: Record<ScreenKey, string> = {
      S02: "لوحة المتابعة والمهام",
      S03: "الشركات والهيكل",
      S04: "المشاركون ونسب الجهد",
      S05: "رأس المال والحركات الرأسمالية",
      S06: selectedBudget ? "تفصيل ومطابقة الميزانية" : "الميزانيات الختامية",
      S09: profitsSectionTab === "entitlements" ? "الاستحقاقات والمدفوعات" : "النتائج والتوزيعات",
      S10: profitsSectionTab === "distributions" ? "النتائج والتوزيعات" : "الاستحقاقات والمدفوعات",
      S11: "السلف بين الشركات",
      S12: "الأصول والاهتلاكات",
      S13: "وحدة الزكاة",
      S14: reportsHubTab === "statement" ? "كشف حساب الشريك" : "التقارير والتصدير",
      S15: "سجل التدقيق",
      S16:
        adminSectionTab === "users"
          ? "حسابات شركاء الجهد"
          : adminSectionTab === "years"
            ? "السنوات التجارية"
            : adminSectionTab === "import"
              ? "الاستيراد والترحيل"
              : "الإعدادات وإصدارات القواعد",
      S17:
        adminSectionTab === "users"
          ? "حسابات شركاء الجهد"
          : adminSectionTab === "settings"
            ? "الإعدادات وإصدارات القواعد"
            : "الاستيراد والترحيل",
    };
    document.title = `${titles[screen] ?? "النظام المالي المجمّع"} — ${BRAND}`;
  }, [user, screen, selectedBudget, profitsSectionTab, reportsHubTab, adminSectionTab]);

  // Form states — S03 Companies & Company Split
  const [compName, setCompName] = useState<string>("");
  const [compSector, setCompSector] = useState<string>("");
  const [compFounded, setCompFounded] = useState<string>("");
  const [compType, setCompType] = useState<string>("subsidiary");
  const [splitSubId, setSplitSubId] = useState<string>("");
  const [splitEffort, setSplitEffort] = useState<string>("0.65000000");
  const [splitMoney, setSplitMoney] = useState<string>("0.35000000");
  const [splitDate, setSplitDate] = useState<string>("");
  const [splitRef, setSplitRef] = useState<string>(() =>
    fiscalRefDefault(fiscalYear, "splitRef")
  );

  // Form states — S04 Participants & Effort Rebalance
  const [partName, setPartName] = useState<string>("");
  const [partKind, setPartKind] = useState<string>("money_only");
  const [partStart, setPartStart] = useState<string>("");
  const [rebalanceSubId, setRebalanceSubId] = useState<string>("");
  const [rebalanceRows, setRebalanceRows] = useState<
    { participation_id: string; effort_ratio: string }[]
  >([{ participation_id: "", effort_ratio: "1.00000000" }]);
  const [rebalanceDate, setRebalanceDate] = useState<string>("");
  const [rebalanceRef, setRebalanceRef] = useState<string>(() =>
    fiscalRefDefault(fiscalYear, "rebalanceRef")
  );

  // Form states — S05 Capital addition / withdrawal / reallocation / allocation modal
  const [capPartId, setCapPartId] = useState<string>("");
  const [capAmount, setCapAmount] = useState<string>("");
  const [capAllocSubId, setCapAllocSubId] = useState<string>("");
  const [capAllocAmount, setCapAllocAmount] = useState<string>("");
  const [capDate, setCapDate] = useState<string>("");
  const [capRef, setCapRef] = useState<string>(() =>
    fiscalRefDefault(fiscalYear, "capRef")
  );
  const [showAllocModal, setShowAllocModal] = useState<boolean>(false);
  const [allocModalPartId, setAllocModalPartId] = useState<string>("");
  const [allocModalPartName, setAllocModalPartName] = useState<string>("");
  const [allocModalSourceCmId, setAllocModalSourceCmId] = useState<number | null>(null);
  const [allocModalAvail, setAllocModalAvail] = useState<number>(0);
  const [allocModalMinDate, setAllocModalMinDate] = useState<string>("");
  const [allocModalDate, setAllocModalDate] = useState<string>("");
  const [allocModalRef, setAllocModalRef] = useState<string>(() =>
    fiscalRefDefault(fiscalYear, "allocModalRef")
  );
  const [allocModalRows, setAllocModalRows] = useState<
    { subsidiary_id: string; amount: string }[]
  >([]);
  const [reallocFromSubId, setReallocFromSubId] = useState<string>("");
  const [reallocToSubId, setReallocToSubId] = useState<string>("");
  const [reallocAmount, setReallocAmount] = useState<string>("");
  const [reallocDate, setReallocDate] = useState<string>("");
  const [reallocRef, setReallocRef] = useState<string>(() =>
    fiscalRefDefault(fiscalYear, "reallocRef")
  );

  // Form states — S06/S07/S08 Budget creation & correction
  const [newBudgetSubId, setNewBudgetSubId] = useState<string>("");
  const [newBudgetFyId, setNewBudgetFyId] = useState<string>("");
  const [showCorrectionDialog, setShowCorrectionDialog] = useState<boolean>(false);
  const [correctionReason, setCorrectionReason] = useState<string>("");

  // Form states — S10 Payment & Entitlement Choice (Withdraw / Reinvest)
  const [payEntId, setPayEntId] = useState<string>("");
  const [entitlementFilterDistId, setEntitlementFilterDistId] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState<string>("");
  const [payDate, setPayDate] = useState<string>("");
  const [choiceEntId, setChoiceEntId] = useState<string>("");
  const [choiceWithdraw, setChoiceWithdraw] = useState<string>("0.00");
  const [choiceReinvest, setChoiceReinvest] = useState<string>("0.00");

  // Form states — S11 Loan & Loan Repayment
  const [loanLenderId, setLoanLenderId] = useState<string>("");
  const [loanBorrowerId, setLoanBorrowerId] = useState<string>("");
  const [loanAmount, setLoanAmount] = useState<string>("");
  const [loanReason, setLoanReason] = useState<string>("تمويل تشغيلي");
  const [loanDate, setLoanDate] = useState<string>("");
  const [repayLoanId, setRepayLoanId] = useState<string>("");
  const [repayAmount, setRepayAmount] = useState<string>("");
  const [repayDate, setRepayDate] = useState<string>("");

  // Form states — S12 Asset
  const [assetSubId, setAssetSubId] = useState<string>("");
  const [assetCat, setAssetCat] = useState<string>("معدات النقل");
  const [assetName, setAssetName] = useState<string>("");
  const [assetValue, setAssetValue] = useState<string>("");
  const [assetDate, setAssetDate] = useState<string>("");
  const [assetLife, setAssetLife] = useState<string>("5");

  // Form states — S13 Zakat & Zakat Advance
  const [zakatFyId, setZakatFyId] = useState<string>("");
  const [zakatAdvSubId, setZakatAdvSubId] = useState<string>("");
  const [zakatAdvAmount, setZakatAdvAmount] = useState<string>("");
  const [zakatAdvDate, setZakatAdvDate] = useState<string>("");

  // Form states — S14 Reports 6 Filters
  const [repFilterCompany, setRepFilterCompany] = useState<string>("");
  const [repFilterParticipant, setRepFilterParticipant] = useState<string>("");
  const [repFilterMonth, setRepFilterMonth] = useState<string>("");
  const [repFilterFy, setRepFilterFy] = useState<string>("");
  const [repFilterKind, setRepFilterKind] = useState<string>("");
  const [repFilterStatus, setRepFilterStatus] = useState<string>("");

  // Form states — S15 Audit Filters
  const [auditFilterSearch, setAuditFilterSearch] = useState<string>("");

  // Form states — S16 Settings
  const [ruleKey, setRuleKey] = useState<string>("nisab");
  const [ruleVal, setRuleVal] = useState<string>("");
  const [ruleDate, setRuleDate] = useState<string>("");

  // Form states — S17 Fiscal Years & Import
  const [newFyYear, setNewFyYear] = useState<string>(() =>
    nextFiscalYear(fiscalYear)
  );
  const [importJsonText, setImportJsonText] = useState<string>("");

  // A ref stops following dates/fiscal years once the user edits it by hand.
  const [manualRefs, setManualRefs] = useState<Record<FiscalRefField, boolean>>({
    splitRef: false,
    rebalanceRef: false,
    capRef: false,
    allocModalRef: false,
    reallocRef: false,
  });

  const dateValues: Record<FiscalDateField, string> = {
    compFounded,
    splitDate,
    partStart,
    rebalanceDate,
    capDate,
    allocModalDate,
    reallocDate,
    payDate,
    loanDate,
    repayDate,
    assetDate,
    zakatAdvDate,
    ruleDate,
  };
  const setDateByField: Record<
    FiscalDateField,
    React.Dispatch<React.SetStateAction<string>>
  > = {
    compFounded: setCompFounded,
    splitDate: setSplitDate,
    partStart: setPartStart,
    rebalanceDate: setRebalanceDate,
    capDate: setCapDate,
    allocModalDate: setAllocModalDate,
    reallocDate: setReallocDate,
    payDate: setPayDate,
    loanDate: setLoanDate,
    repayDate: setRepayDate,
    assetDate: setAssetDate,
    zakatAdvDate: setZakatAdvDate,
    ruleDate: setRuleDate,
  };
  const refValues: Record<FiscalRefField, string> = {
    splitRef,
    rebalanceRef,
    capRef,
    allocModalRef,
    reallocRef,
  };
  const setRefByField: Record<
    FiscalRefField,
    React.Dispatch<React.SetStateAction<string>>
  > = {
    splitRef: setSplitRef,
    rebalanceRef: setRebalanceRef,
    capRef: setCapRef,
    allocModalRef: setAllocModalRef,
    reallocRef: setReallocRef,
  };
  const dateRefFields: Partial<Record<FiscalDateField, FiscalRefField>> = {
    splitDate: "splitRef",
    rebalanceDate: "rebalanceRef",
    capDate: "capRef",
    allocModalDate: "allocModalRef",
    reallocDate: "reallocRef",
  };

  const updateDate = (
    field: FiscalDateField,
    value: React.SetStateAction<string>
  ) => {
    const nextValue = typeof value === "function" ? value(dateValues[field]) : value;
    setDateByField[field](nextValue);
    const refField = dateRefFields[field];
    if (refField && !manualRefs[refField]) {
      setRefByField[refField](
        fiscalRefDefault(yearFromDate(nextValue) || fiscalYear, refField)
      );
    }
  };

  const markRefManual =
    (field: FiscalRefField) => (value: React.SetStateAction<string>) => {
      setManualRefs((current) => ({ ...current, [field]: true }));
      setRefByField[field](value);
    };

  // Dates are never prefilled. Only the new-fiscal-year helper keeps its old
  // untouched-default behavior; automatic refs follow typed dates or the year.
  const previousFiscalYearRef = useRef(fiscalYear);
  useEffect(() => {
    const previousYear = previousFiscalYearRef.current;
    if (previousYear === fiscalYear) return;
    setNewFyYear((current) =>
      current === nextFiscalYear(previousYear)
        ? nextFiscalYear(fiscalYear)
        : current
    );
    previousFiscalYearRef.current = fiscalYear;
  }, [fiscalYear]);

  useEffect(() => {
    const syncRef = (field: FiscalRefField, date: string) => {
      if (manualRefs[field]) return;
      const nextRef = fiscalRefDefault(yearFromDate(date) || fiscalYear, field);
      if (refValues[field] !== nextRef) setRefByField[field](nextRef);
    };
    syncRef("splitRef", splitDate);
    syncRef("rebalanceRef", rebalanceDate);
    syncRef("capRef", capDate);
    syncRef("allocModalRef", allocModalDate);
    syncRef("reallocRef", reallocDate);
  }, [
    fiscalYear,
    splitDate,
    rebalanceDate,
    capDate,
    allocModalDate,
    reallocDate,
    manualRefs,
  ]);

  // Switching the capital operation clears only that screen's amount/date/ref;
  // navigation and the allocation modal keep their state.
  const switchCapitalActionTab = (
    nextTab: "add" | "withdraw" | "reallocate"
  ) => {
    if (nextTab === capitalActionTab) return;
    setCapitalActionTab(nextTab);
    setCapAmount("");
    setReallocAmount("");
    setManualRefs((current) => ({ ...current, capRef: false, reallocRef: false }));
    setCapDate("");
    setCapRef(fiscalRefDefault(fiscalYear, "capRef"));
    setReallocDate("");
    setReallocRef(fiscalRefDefault(fiscalYear, "reallocRef"));
  };

  const clearMessages = () => {
    setErrorMsg("");
    setSuccessMsg("");
  };

  const loadCommonData = async (activeToken: string | null, signal?: AbortSignal) => {
    try {
      const opts: RequestInit = signal ? { signal } : {};
      const [comps, parts, fys] = await Promise.all([
        apiFetch<any[]>("/api/companies/", opts, activeToken),
        apiFetch<any[]>("/api/participants/", opts, activeToken),
        apiFetch<any[]>("/api/fiscal-years/", opts, activeToken),
      ]);
      if (signal?.aborted) return;
      setCompanies(comps);
      setParticipants(parts);
      setFiscalYears(fys);
      const subs = comps.filter((c) => c.type === "subsidiary" && c.is_active !== false);
      if (subs.length > 0) {
        const firstSubId = String(subs[0].id);
        setCapAllocSubId((prev) => prev || firstSubId);
        setNewBudgetSubId((prev) => prev || firstSubId);
        setAssetSubId((prev) => prev || firstSubId);
        setRebalanceSubId((prev) => prev || firstSubId);
        setLoanLenderId((prev) => prev || firstSubId);
        setSplitSubId((prev) => prev || firstSubId);
        setReallocFromSubId((prev) => prev || firstSubId);
        setZakatAdvSubId((prev) => prev || firstSubId);
        if (subs.length > 1) {
          setReallocToSubId((prev) => prev || String(subs[1].id));
        }
      }
      if (parts.length > 0) {
        setCapPartId((prev) => prev || String(parts[0].id));
      }
      if (fys.length > 0) {
        setNewBudgetFyId((prev) => prev || String(fys[0].id));
        setZakatFyId((prev) => prev || String(fys[0].id));
      }
      const currentYearLabel = currentFiscalYearLabel(fys);
      if (currentYearLabel) {
        setGlobalFyLabel((prev) => prev || currentYearLabel);
      }
    } catch {
      // Ignore initial load errors when unauthenticated
    } finally {
      if (!signal?.aborted) {
        setCommonDataReady(true);
      }
    }
  };

  useEffect(() => {
    let cancelled = false;
    setAccessToken(initialToken);
    const unsubscribe = subscribeAccessToken((nextToken) => setToken(nextToken));

    const boot = async () => {
      if (!initialUser && !initialToken) {
        const restored = await restoreSession();
        if (!cancelled && restored) {
          setUser(restored);
          setScreen("S02");
        }
      }
    };
    void boot();

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const clearWorkspace = () => {
    // Everything typed or loaded for the previous user is dropped here; nothing
    // was ever written to the device, so this is the whole copy of it.
    setScreen("S02");
    setDashboard(null);
    setCompanies([]);
    setParticipants([]);
    setFiscalYears([]);
    setCapitalOverview(null);
    setBudgets([]);
    setSelectedBudget(null);
    setBudgetDraftLines({});
    setReversePaymentTarget(null);
    setReversePaymentReason("");
    setBudgetFilterSubId("");
    setBudgetFilterFy("");
    setBudgetFilterStatus("");
    setAuditFilterObject("");
    setAuditPage(1);
    setMobileMenuOpen(false);
    setShowConsistencyDetails(false);
    setProfitsSectionTab("distributions");
    setAdminSectionTab("settings");
    setAppUsers([]);
    setNewUserUsername("");
    setNewUserPassword("");
    setNewUserPersonId("");
    setDistributions([]);
    setEntitlements([]);
    setLoans([]);
    setAssets([]);
    setSelectedAssetSchedule(null);
    setZakatList([]);
    setSelectedZakatCard(null);
    setReportData(null);
    setSelectedReportType("companies");
    setAuditLogs([]);
    setSelectedAuditDiff(null);
    setAuditServerTotal(undefined);
    setAuditObjectTypes(undefined);
    setAuditFilterActor("");
    setAuditFilterDateFrom("");
    setAuditFilterDateTo("");
    setShowChangePassword(false);
    setSettingsList([]);
    setStakeholderTab("capital");
    setCapitalActionTab("add");
    setPnlTab("all");
    setInterCompanyTab("loans");
    setCompName("");
    setCompSector("");
    setCompFounded("");
    setCompType("subsidiary");
    setSplitSubId("");
    setSplitEffort("0.65000000");
    setSplitMoney("0.35000000");
    setSplitDate("");
    setSplitRef("");
    setPartName("");
    setPartKind("money_only");
    setPartStart("");
    setRebalanceSubId("");
    setRebalanceRows([{ participation_id: "", effort_ratio: "1.00000000" }]);
    setRebalanceDate("");
    setRebalanceRef("");
    setCapPartId("");
    setCapAmount("");
    setCapAllocSubId("");
    setCapAllocAmount("");
    setCapDate("");
    setCapRef("");
    setShowAllocModal(false);
    setAllocModalPartId("");
    setAllocModalPartName("");
    setAllocModalSourceCmId(null);
    setAllocModalAvail(0);
    setAllocModalMinDate("");
    setAllocModalDate("");
    setAllocModalRef("");
    setAllocModalRows([]);
    setReallocFromSubId("");
    setReallocToSubId("");
    setReallocAmount("");
    setReallocDate("");
    setReallocRef("");
    setNewBudgetSubId("");
    setNewBudgetFyId("");
    setShowCorrectionDialog(false);
    setCorrectionReason("");
    setPayEntId("");
    setPayAmount("");
    setPayDate("");
    setChoiceEntId("");
    setChoiceWithdraw("0.00");
    setChoiceReinvest("0.00");
    setLoanLenderId("");
    setLoanBorrowerId("");
    setLoanAmount("");
    setLoanReason("تمويل تشغيلي");
    setLoanDate("");
    setRepayLoanId("");
    setRepayAmount("");
    setRepayDate("");
    setAssetSubId("");
    setAssetCat("معدات النقل");
    setAssetName("");
    setAssetValue("");
    setAssetDate("");
    setAssetLife("5");
    setZakatFyId("");
    setZakatAdvSubId("");
    setZakatAdvAmount("");
    setZakatAdvDate("");
    setRepFilterCompany("");
    setRepFilterParticipant("");
    setRepFilterMonth("");
    setRepFilterFy("");
    setRepFilterKind("");
    setRepFilterStatus("");
    setAuditFilterSearch("");
    setRuleKey("nisab");
    setRuleVal("");
    setRuleDate("");
    setNewFyYear("");
    setImportJsonText("");
    setManualRefs({
      splitRef: false,
      rebalanceRef: false,
      capRef: false,
      allocModalRef: false,
      reallocRef: false,
    });
    setGlobalFyLabel("");
    setGlobalSubId("all");
    setShowNotifPanel(false);
    clearMessages();
  };

  useEffect(() => {
    const onExpired = () => {
      setAccessToken(null);
      setToken(null);
      setSessionExpired(true);
      // Show who was signed in; another user may overwrite it.
      setUsernameInput((current) => current || userRef.current?.username || "");
      setPasswordInput("");
      setErrorMsg("");
      setShowNotifPanel(false);
    };
    window.addEventListener("kds-auth-expired", onExpired);
    return () => window.removeEventListener("kds-auth-expired", onExpired);
  }, []);

  // Signing in again while the page is still open: same user keeps everything,
  // a different user starts from a clean page.
  const handleReauth = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!usernameInput.trim() || !passwordInput) return;
    await submitGuard.run("re-login", async () => {
      setErrorMsg("");
      try {
        const res = await apiFetch<{ access: string; user: AuthUser }>("/api/auth/login/", {
          method: "POST",
          body: JSON.stringify({ username: usernameInput, password: passwordInput }),
        });
        setAccessToken(res.access);
        setToken(res.access);
        setPasswordInput("");
        setSessionExpired(false);
        if (!user || res.user.id !== user.id) {
          clearWorkspace();
          setUser(res.user);
          setScreen("S02");
          setSuccessMsg("تم الدخول بمستخدم مختلف؛ بدأت الصفحة فارغة.");
        }
      } catch (err: any) {
        setErrorMsg(err.message || "فشل تسجيل الدخول.");
      }
    });
  };

  const handleLogout = async () => {
    await logoutSession();
    setUser(null);
    setToken(null);
    setSessionExpired(false);
    setPasswordInput("");
    setUsernameInput("");
    setShowNotifPanel(false);
    clearWorkspace();
  };

  useEffect(() => {
    if (!user) {
      setCommonDataReady(false);
      return;
    }
    const controller = new AbortController();
    setCommonDataReady(false);
    void loadCommonData(token ?? getAccessToken(), controller.signal);
    return () => controller.abort();
  }, [user?.id]);

  const buildReportQuery = (reportKey: string, exportFmt?: string) => {
    const params = new URLSearchParams();
    if (repFilterCompany) params.set("company_id", repFilterCompany);
    if (repFilterParticipant) params.set("participation_id", repFilterParticipant);
    if (repFilterMonth) params.set("month", repFilterMonth);
    if (repFilterFy) params.set("fiscal_year_id", repFilterFy);
    if (repFilterKind) params.set("movement_kind", repFilterKind);
    if (repFilterStatus) params.set("approval_status", repFilterStatus);
    if (exportFmt) params.set("export", exportFmt);
    const qs = params.toString();
    return `/api/reports/${reportKey}/${qs ? `?${qs}` : ""}`;
  };

  const buildGlobalFilterQuery = (opts: { includeFy?: boolean; includeCompany?: boolean } = {}) => {
    const params = new URLSearchParams();
    if (opts.includeFy !== false && globalFyLabel) params.set("fiscal_year", globalFyLabel);
    if (opts.includeCompany !== false && globalSubId && globalSubId !== "all") {
      params.set("company_id", globalSubId);
    }
    const qs = params.toString();
    return qs ? `?${qs}` : "";
  };

  const waitingForCommonData = screen === "S02" && !commonDataReady;

  useEffect(() => {
    if (!user || sessionExpired || waitingForCommonData || screen === "S15") return;
    const controller = new AbortController();
    const fetchOpts: RequestInit = { signal: controller.signal };
    const fetchScreenData = async () => {
      setScreenLoading(true);
      setScreenError(null);
      try {
        if (screen === "S02") {
          const qs = buildGlobalFilterQuery();
          const [dashData, budgetRows] = await Promise.all([
            apiFetch(`/api/dashboard/${qs}`, fetchOpts, token),
            apiFetch<any[]>(`/api/budgets/${qs}`, fetchOpts, token).catch(() => null),
          ]);
          if (controller.signal.aborted) return;
          setDashboard(dashData);
          if (Array.isArray(budgetRows)) {
            setBudgets(budgetRows);
          }
        } else if (screen === "S05") {
          const capQs = buildGlobalFilterQuery({ includeCompany: false });
          setCapitalOverview(await apiFetch(`/api/capital/${capQs}`, fetchOpts, token));
          setBudgets(await apiFetch(`/api/budgets/${buildGlobalFilterQuery()}`, fetchOpts, token));
        } else if (screen === "S06") {
          setBudgets(await apiFetch(`/api/budgets/${buildGlobalFilterQuery()}`, fetchOpts, token));
        } else if (screen === "S09" || screen === "S10") {
          const qs = buildGlobalFilterQuery();
          setDistributions(await apiFetch(`/api/distributions/${qs}`, fetchOpts, token));
          setBudgets(await apiFetch(`/api/budgets/${qs}`, fetchOpts, token));
          const ents = await apiFetch<any[]>(`/api/entitlements/${qs}`, fetchOpts, token);
          if (controller.signal.aborted) return;
          setEntitlements(ents);
          if (ents.length > 0) {
            setPayEntId((prev) => prev || String(ents[0].id));
            setChoiceEntId((prev) => prev || String(ents[0].id));
          }
          if (screen === "S10") setProfitsSectionTab("entitlements");
        } else if (screen === "S11") {
          const lns = await apiFetch<any[]>(`/api/loans/${buildGlobalFilterQuery()}`, fetchOpts, token);
          if (controller.signal.aborted) return;
          setLoans(lns);
          if (lns.length > 0) {
            setRepayLoanId((prev) => prev || String(lns[0].id));
          }
        } else if (screen === "S12") {
          setAssets(await apiFetch(`/api/assets/${buildGlobalFilterQuery()}`, fetchOpts, token));
        } else if (screen === "S13") {
          const [zList, bList] = await Promise.all([
            apiFetch<any[]>("/api/zakat/", fetchOpts, token),
            apiFetch<any[]>("/api/budgets/", fetchOpts, token).catch(() => []),
          ]);
          if (controller.signal.aborted) return;
          setZakatList(zList);
          if (Array.isArray(bList)) {
            setBudgets(bList);
          }
          if (zList.length > 0) {
            setSelectedZakatCard(zList[0]);
          }
        } else if (screen === "S14") {
          setReportData(
            await apiFetch(buildReportQuery(selectedReportType), fetchOpts, token)
          );
        } else if (screen === "S16" || screen === "S17") {
          setSettingsList(await apiFetch("/api/settings/", fetchOpts, token));
          if (isAdmin) {
            setAppUsers(await apiFetch("/api/users/", fetchOpts, token));
          }
          if (screen === "S17") setAdminSectionTab("import");
        }
      } catch (err: any) {
        if (controller.signal.aborted) return;
        const msg = err?.message || "تعذر تحميل بيانات الشاشة.";
        setScreenError(msg);
        setErrorMsg(msg);
      } finally {
        if (!controller.signal.aborted) {
          setScreenLoading(false);
        }
      }
    };
    void fetchScreenData();
    return () => controller.abort();
  }, [
    screen,
    screenReloadKey,
    user,
    token,
    sessionExpired,
    waitingForCommonData,
    globalFyLabel,
    globalSubId,
    selectedReportType,
    repFilterCompany,
    repFilterParticipant,
    repFilterMonth,
    repFilterFy,
    repFilterKind,
    repFilterStatus,
  ]);

  // Dedicated server-side paginated fetch for S15 Audit Log (ISS-38)
  useEffect(() => {
    if (!user || sessionExpired || screen !== "S15") return;
    const controller = new AbortController();
    const fetchOpts: RequestInit = { signal: controller.signal };
    const loadAudit = async () => {
      setScreenLoading(true);
      setScreenError(null);
      try {
        const params = new URLSearchParams();
        params.set("paginated", "1");
        params.set("page", String(auditPage));
        params.set("page_size", "25");
        if (auditFilterSearch.trim()) params.set("search", auditFilterSearch.trim());
        if (auditFilterObject) params.set("object_type", auditFilterObject);
        if (auditFilterActor.trim()) params.set("actor", auditFilterActor.trim());
        if (auditFilterDateFrom) params.set("date_from", auditFilterDateFrom);
        if (auditFilterDateTo) params.set("date_to", auditFilterDateTo);

        const resp = await apiFetch<any>(`/api/audit-logs/?${params.toString()}`, fetchOpts, token);
        if (controller.signal.aborted) return;
        if (Array.isArray(resp)) {
          setAuditLogs(resp);
          setAuditServerTotal(undefined);
          setAuditObjectTypes(undefined);
        } else {
          setAuditLogs(Array.isArray(resp?.results) ? resp.results : []);
          setAuditServerTotal(typeof resp?.count === "number" ? resp.count : undefined);
          setAuditObjectTypes(Array.isArray(resp?.object_types) ? resp.object_types : undefined);
        }
        setSelectedAuditDiff(null);
      } catch (err: any) {
        if (controller.signal.aborted) return;
        const msg = err?.message || "تعذر تحميل سجل التدقيق.";
        setScreenError(msg);
        setErrorMsg(msg);
      } finally {
        if (!controller.signal.aborted) {
          setScreenLoading(false);
        }
      }
    };
    const timer = window.setTimeout(() => {
      void loadAudit();
    }, auditFilterSearch || auditFilterActor ? 180 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    screen,
    screenReloadKey,
    user,
    token,
    sessionExpired,
    auditPage,
    auditFilterSearch,
    auditFilterObject,
    auditFilterActor,
    auditFilterDateFrom,
    auditFilterDateTo,
  ]);

  const hasUnsavedBudgetChanges =
    Boolean(selectedBudget) &&
    selectedBudget.status === "draft" &&
    (selectedBudget.lines || []).some(
      (l: any) => !l.is_derived && (budgetDraftLines[l.code] ?? String(l.amount)) !== String(l.amount)
    );

  const confirmLeaveUnsavedBudget = (): boolean => {
    if (!hasUnsavedBudgetChanges) return true;
    return window.confirm("لديك تغييرات غير محفوظة في الميزانية. هل تريد المغادرة دون حفظ؟");
  };

  useEffect(() => {
    if (!hasUnsavedBudgetChanges) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedBudgetChanges]);

  // Lightweight Hash URL Routing (ISS-25) — active in production and when initialScreen is omitted
  useEffect(() => {
    if (!hashRoutingEnabled || !user) return;
    const targetHash = buildHashForRoute(screen, screen === "S06" ? selectedBudget?.id : null);
    if (window.location.hash !== targetHash) {
      window.history.replaceState(null, "", targetHash);
    }
  }, [hashRoutingEnabled, user, screen, selectedBudget?.id]);

  useEffect(() => {
    if (!hashRoutingEnabled || !user) return;
    const pendingId = pendingHashBudgetIdRef.current;
    if (pendingId && screen === "S06" && !selectedBudget) {
      pendingHashBudgetIdRef.current = null;
      void (async () => {
        try {
          const detail: any = await apiFetch(`/api/budgets/${pendingId}/`, {}, token);
          setSelectedBudget(detail);
          const initialLines: Record<string, string> = {};
          for (const l of detail?.lines || []) {
            if (!l.is_derived) {
              initialLines[l.code] = String(l.amount ?? "0.00");
            }
          }
          setBudgetDraftLines(initialLines);
        } catch (err: any) {
          setErrorMsg(err?.message || "تعذر فتح الميزانية المطلوبة.");
        }
      })();
    }
  }, [hashRoutingEnabled, user, screen, selectedBudget, token]);

  useEffect(() => {
    if (!hashRoutingEnabled || !user) return;
    const onHashChange = () => {
      const parsed = parseHashRoute(window.location.hash);
      if (!parsed) return;
      if (parsed.screen !== screen && !confirmLeaveUnsavedBudget()) {
        const currentHash = buildHashForRoute(screen, screen === "S06" ? selectedBudget?.id : null);
        window.history.replaceState(null, "", currentHash);
        return;
      }
      setScreen(parsed.screen);
      if (parsed.screen === "S06" && parsed.budgetId) {
        if (selectedBudget?.id !== parsed.budgetId) {
          pendingHashBudgetIdRef.current = parsed.budgetId;
          setSelectedBudget(null);
        }
      } else {
        setSelectedBudget(null);
      }
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [hashRoutingEnabled, user, screen, selectedBudget?.id, hasUnsavedBudgetChanges]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitGuard.run("login", async () => {
      clearMessages();
      try {
        const res = await apiFetch<{ access: string; user: AuthUser }>("/api/auth/login/", {
          method: "POST",
          body: JSON.stringify({ username: usernameInput, password: passwordInput }),
        });
        setAccessToken(res.access);
        setToken(res.access);
        setUser(res.user);
        setPasswordInput("");
        setScreen("S02");
      } catch (err: any) {
        setErrorMsg(err.message || "فشل تسجيل الدخول.");
      }
    });
  };

  // S01 Login Screen — Institutional Navy Theme
  if (!user) {
    return (
      <LoginScreen
        guard={submitGuard}
        errorMsg={errorMsg}
        handleLogin={handleLogin}
        usernameInput={usernameInput}
        setUsernameInput={setUsernameInput}
        passwordInput={passwordInput}
        setPasswordInput={setPasswordInput}
      />
    );
  }

  const isAdmin = user.is_admin;
  const parentCompany = companies.find((c) => c.type === "parent");
  const subsidiaries = companies.filter((c) => c.type === "subsidiary");
  const activeSubsidiaries = companies.filter((c) => c.type === "subsidiary" && c.is_active !== false);

  const openBudgetDetail = async (budgetId: number, keepMessages = false) => {
    if (!keepMessages) {
      clearMessages();
    }
    try {
      const detail: any = await apiFetch(`/api/budgets/${budgetId}/`, {}, token);
      setSelectedBudget(detail);
      const initialLines: Record<string, string> = {};
      for (const l of detail?.lines || []) {
        if (!l.is_derived) {
          initialLines[l.code] = String(l.amount ?? "0.00");
        }
      }
      setBudgetDraftLines(initialLines);
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  // Effort ratios sum check (S04)
  const effortSum = rebalanceRows.reduce((acc, r) => acc + Number(r.effort_ratio || 0), 0);
  const isEffortSum100 = Math.abs(effortSum - 1) < 0.000001;

  // Capital addition balance check (S05)
  const currentPoolNum = Number(capitalOverview?.pool_balance || 0);
  const currentAllocNum = Number(capitalOverview?.allocated_balance || 0);
  const currentUnallocNum = Number(
    capitalOverview?.unallocated_balance ?? Math.max(0, currentPoolNum - currentAllocNum)
  );
  const newPoolNum = currentPoolNum + Number(capAmount || 0);
  const newAllocNum = currentAllocNum;
  const allocModalSum = allocModalRows.reduce((acc, r) => acc + Number(r.amount || 0), 0);
  const allocModalRemaining = Math.max(0, allocModalAvail - allocModalSum);

  const openAllocationModal = (opts: {
    participationId: number | string;
    participantName: string;
    availableAmount: number | string;
    defaultDate: string;
    minDate?: string | null;
    sourceCmId?: number | null;
  }) => {
    const firstSub = subsidiaries.length > 0 ? String(subsidiaries[0].id) : "";
    setAllocModalPartId(String(opts.participationId));
    setAllocModalPartName(opts.participantName);
    setAllocModalAvail(Number(opts.availableAmount || 0));
    const modalDate = opts.defaultDate || "";
    setAllocModalDate(modalDate);
    setAllocModalMinDate(opts.minDate || "");
    setAllocModalSourceCmId(opts.sourceCmId ?? null);
    setManualRefs((current) => ({ ...current, allocModalRef: false }));
    setAllocModalRef(
      fiscalRefDefault(yearFromDate(modalDate) || fiscalYear, "allocModalRef")
    );
    setAllocModalRows([
      {
        subsidiary_id: firstSub,
        amount: String(opts.availableAmount || "0.00"),
      },
    ]);
    setShowAllocModal(true);
  };

  // Pending approvals for Top Bar notification popover
  const pendingApprovals: any[] = dashboard?.pending_approvals ?? [];
  const pendingCount =
    dashboard?.cards?.pending_approvals_count ?? pendingApprovals.length;

  // S09: a budget with an approved distribution must not offer approval again.
  const approvableBudgets = budgets.filter(
    (b) =>
      b.status === "approved" &&
      !distributions.some(
        (d) => (d.budget_id ?? d.budget) === b.id && d.status === "approved"
      )
  );

  return (
    <FiltersProvider
      value={{
        globalFyLabel,
        setGlobalFyLabel,
        globalSubId,
        setGlobalSubId,
        fiscalYears,
        subsidiaries,
      }}
    >
    <div className="app-shell" dir="rtl">
      <a className="skip-link" href="#main-content">
        تخطي إلى المحتوى الرئيسي
      </a>
      {mobileMenuOpen && (
        <div
          className="sidebar-backdrop mobile-open"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}
      {/* Inline-start sticky navigation sidebar */}
      <Sidebar
        mobileMenuOpen={mobileMenuOpen}
        setMobileMenuOpen={setMobileMenuOpen}
        isAdmin={isAdmin}
        screen={screen}
        setScreen={setScreen}
        clearMessages={clearMessages}
        setSelectedBudget={setSelectedBudget}
        setShowNotifPanel={setShowNotifPanel}
        onLogout={handleLogout}
        confirmNavigate={confirmLeaveUnsavedBudget}
      />

      {/* Main Column: Top Bar + Page Content */}
      <div className="app-main-col">
        {/* Top Bar matching النموذج التفاعلي.html */}
        <TopBar
          setMobileMenuOpen={setMobileMenuOpen}
          mobileMenuOpen={mobileMenuOpen}
          globalFyLabel={globalFyLabel}
          setGlobalFyLabel={setGlobalFyLabel}
          fiscalYears={fiscalYears}
          globalSubId={globalSubId}
          setGlobalSubId={setGlobalSubId}
          subsidiaries={subsidiaries}
          showNotifPanel={showNotifPanel}
          setShowNotifPanel={setShowNotifPanel}
          pendingCount={pendingCount}
          user={user}
          isAdmin={isAdmin}
          onOpenSearch={() => setShowGlobalSearch(true)}
          onOpenChangePassword={() => {
            clearMessages();
            setShowChangePassword(true);
          }}
        />

        <GlobalSearchModal
          open={showGlobalSearch}
          onClose={() => setShowGlobalSearch(false)}
          setScreen={(next) => {
            if (!confirmLeaveUnsavedBudget()) return;
            clearMessages();
            setSelectedBudget(null);
            if (next === "S09") setProfitsSectionTab("distributions");
            if (next === "S10") setProfitsSectionTab("entitlements");
            setScreen(next);
          }}
          isAdmin={isAdmin}
          companies={companies}
          participants={participants}
          budgets={budgets}
          onOpenStatement={(participantId?: number | string) => {
            if (!confirmLeaveUnsavedBudget()) return;
            clearMessages();
            if (participantId !== undefined) {
              setRepFilterParticipant(String(participantId));
            }
            setReportsHubTab("statement");
            setScreen("S14");
          }}
          onOpenBudget={(budgetId) => {
            if (!confirmLeaveUnsavedBudget()) return;
            clearMessages();
            setScreen("S06");
            void openBudgetDetail(budgetId);
          }}
        />

        {/* Maker-Checker Notifications Popover */}
        {isAdmin && (
          <NotificationsPopover
            showNotifPanel={showNotifPanel}
            setShowNotifPanel={setShowNotifPanel}
            pendingCount={pendingCount}
            pendingApprovals={pendingApprovals}
            setScreen={setScreen}
            onSelectApproval={(pa) => {
              if (!confirmLeaveUnsavedBudget()) return;
              clearMessages();
              if (pa.kind === "budget" && pa.id) {
                setScreen("S06");
                void openBudgetDetail(pa.id);
              } else {
                setScreen(
                  pa.kind === "loan" ? "S11" : pa.kind === "asset" ? "S12" : "S06"
                );
              }
            }}
          />
        )}

        <main id="main-content" className="main-content">
          {errorMsg && (
            <div className="alert-error alert-with-icon" role="alert">
              <StatusIcon tone="error" />
              <div className="alert-with-icon-body">{errorMsg}</div>
            </div>
          )}
          {successMsg && (
            <Toast
              message={successMsg}
              tone="success"
              onDismiss={() => setSuccessMsg("")}
            />
          )}

          {globalSubId !== "all" && (screen === "S03" || screen === "S04" || screen === "S15" || screen === "S16" || screen === "S17") && (
            <div className="global-scope-note" role="note">
              <span className="alert-with-icon">
                <StatusIcon tone="info" size={16} />
                <span>
                  نطاق العرض: هذه الشاشة تعرض بيانات المجموعة بالكامل بغض النظر عن فلتر الشركة المختار في الشريط العلوي.
                </span>
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => setGlobalSubId("all")}
              >
                عرض كل الشركات
              </button>
            </div>
          )}

          {(() => {
            const hubGroups: { keys: ScreenKey[]; tabs: { key: ScreenKey; label: string }[] }[] = [
              {
                keys: ["S06", "S09", "S10"],
                tabs: [
                  { key: "S06", label: "1. الميزانيات" },
                  { key: "S09", label: "2. التوزيعات" },
                  { key: "S10", label: "3. الاستحقاقات والمدفوعات" },
                ],
              },
              {
                keys: ["S12", "S11"],
                tabs: [
                  { key: "S12", label: "الأصول والاهتلاك" },
                  { key: "S11", label: "السلف بين الشركات" },
                ],
              },
              {
                keys: ["S03", "S04"],
                tabs: [
                  { key: "S03", label: "الشركات" },
                  { key: "S04", label: "المشاركون ونسب الجهد" },
                ],
              },
            ];
            const activeHub = hubGroups.find((g) => g.keys.includes(screen));
            if (!activeHub) return null;
            return (
              <div className="hub-tabs-bar" role="navigation" aria-label="تبويبات القسم">
                {activeHub.tabs.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    aria-current={screen === tab.key ? "page" : undefined}
                    className={`btn ${screen === tab.key ? "" : "btn-secondary"}`}
                    onClick={() => {
                      if (!confirmLeaveUnsavedBudget()) return;
                      clearMessages();
                      setSelectedBudget(null);
                      if (tab.key === "S09") setProfitsSectionTab("distributions");
                      if (tab.key === "S10") setProfitsSectionTab("entitlements");
                      setScreen(tab.key);
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            );
          })()}

          <ErrorBoundary key={screen} onRetry={retryScreen}>
          <React.Suspense
            fallback={
              <div className="panel" aria-live="polite">
                جارٍ تحميل الشاشة…
              </div>
            }
          >

          {/* ===================================================================
              S02. لوحة المتابعة التنفيذية
          =================================================================== */}
          {screen === "S02" && (
            <DashboardScreen
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              isAdmin={isAdmin}
              partnerSubsidiaryIds={user.subsidiary_ids}
              parentCompanyName={parentCompany?.name}
              globalFyLabel={globalFyLabel}
              globalSubId={globalSubId}
              dashboard={dashboard}
              subsidiaries={subsidiaries}
              budgets={budgets}
              openBudgetDetail={openBudgetDetail}
              setNewBudgetSubId={setNewBudgetSubId}
              setScreen={setScreen}
              showConsistencyDetails={showConsistencyDetails}
              setShowConsistencyDetails={setShowConsistencyDetails}
            />
          )}

          {/* ===================================================================
              S03 + S04. الهيكل والشركاء (تبويب الشركات | تبويب المشاركون ونسب الجهد)
          =================================================================== */}
          {screen === "S03" && (
            <CompaniesScreen
              guard={submitGuard}
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              parentCompany={parentCompany}
              participants={participants}
              isAdmin={isAdmin}
              compName={compName}
              setCompName={setCompName}
              compType={compType}
              setCompType={setCompType}
              compSector={compSector}
              setCompSector={setCompSector}
              compFounded={compFounded}
              setCompFounded={(value) => updateDate("compFounded", value)}
              clearMessages={clearMessages}
              setErrorMsg={setErrorMsg}
              setSuccessMsg={setSuccessMsg}
              token={token}
              loadCommonData={loadCommonData}
              subsidiaries={activeSubsidiaries}
              splitSubId={splitSubId}
              setSplitSubId={setSplitSubId}
              splitEffort={splitEffort}
              setSplitEffort={setSplitEffort}
              splitMoney={splitMoney}
              setSplitMoney={setSplitMoney}
              splitDate={splitDate}
              setSplitDate={(value) => updateDate("splitDate", value)}
              splitRef={splitRef}
              setSplitRef={markRefManual("splitRef")}
              companies={companies}
              setScreen={setScreen}
            />
          )}

          {/* ===================================================================
              S04. المشاركون (المستثمرون وشركاء الجهد ومؤشر توازن 100%)
          =================================================================== */}
          {screen === "S04" && (
            <ParticipantsScreen
              guard={submitGuard}
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              subsidiaries={activeSubsidiaries}
              isAdmin={isAdmin}
              partName={partName}
              setPartName={setPartName}
              partKind={partKind}
              setPartKind={setPartKind}
              partStart={partStart}
              setPartStart={(value) => updateDate("partStart", value)}
              clearMessages={clearMessages}
              setErrorMsg={setErrorMsg}
              setSuccessMsg={setSuccessMsg}
              token={token}
              loadCommonData={loadCommonData}
              isEffortSum100={isEffortSum100}
              effortSum={effortSum}
              rebalanceSubId={rebalanceSubId}
              setRebalanceSubId={setRebalanceSubId}
              rebalanceDate={rebalanceDate}
              setRebalanceDate={(value) => updateDate("rebalanceDate", value)}
              rebalanceRef={rebalanceRef}
              setRebalanceRef={markRefManual("rebalanceRef")}
              rebalanceRows={rebalanceRows}
              setRebalanceRows={setRebalanceRows}
              participants={participants}
              stakeholderTab={stakeholderTab}
              setStakeholderTab={setStakeholderTab}
            />
          )}

          {/* ===================================================================
              S05. رأس المال والحركات الرأسمالية والوزن الزمني
          =================================================================== */}
          {screen === "S05" && (
            <CapitalScreen
              guard={submitGuard}
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              isAdmin={isAdmin}
              capitalActionTab={capitalActionTab}
              setCapitalActionTab={switchCapitalActionTab}
              currentPoolNum={currentPoolNum}
              currentAllocNum={currentAllocNum}
              currentUnallocNum={currentUnallocNum}
              showAllocModal={showAllocModal}
              allocModalPartName={allocModalPartName}
              setShowAllocModal={setShowAllocModal}
              allocModalAvail={allocModalAvail}
              allocModalSum={allocModalSum}
              allocModalMinDate={allocModalMinDate}
              allocModalDate={allocModalDate}
              setAllocModalDate={(value) => updateDate("allocModalDate", value)}
              allocModalRef={allocModalRef}
              setAllocModalRef={markRefManual("allocModalRef")}
              allocModalRows={allocModalRows}
              setAllocModalRows={setAllocModalRows}
              subsidiaries={subsidiaries}
              activeSubsidiaries={activeSubsidiaries}
              budgets={budgets}
              fiscalYears={fiscalYears}
              clearMessages={clearMessages}
              allocModalPartId={allocModalPartId}
              allocModalSourceCmId={allocModalSourceCmId}
              token={token}
              setSuccessMsg={setSuccessMsg}
              allocModalRemaining={allocModalRemaining}
              setCapitalOverview={setCapitalOverview}
              globalFyLabel={globalFyLabel}
              loadCommonData={loadCommonData}
              setErrorMsg={setErrorMsg}
              capAmount={capAmount}
              setCapAmount={setCapAmount}
              newPoolNum={newPoolNum}
              capPartId={capPartId}
              setCapPartId={setCapPartId}
              participants={participants}
              capDate={capDate}
              setCapDate={(value) => updateDate("capDate", value)}
              capRef={capRef}
              setCapRef={markRefManual("capRef")}
              openAllocationModal={openAllocationModal}
              capAllocSubId={capAllocSubId}
              setCapAllocSubId={setCapAllocSubId}
              reallocFromSubId={reallocFromSubId}
              setReallocFromSubId={setReallocFromSubId}
              reallocToSubId={reallocToSubId}
              setReallocToSubId={setReallocToSubId}
              reallocAmount={reallocAmount}
              setReallocAmount={setReallocAmount}
              reallocDate={reallocDate}
              setReallocDate={(value) => updateDate("reallocDate", value)}
              reallocRef={reallocRef}
              setReallocRef={markRefManual("reallocRef")}
              capitalOverview={capitalOverview}
            />
          )}

          {/* ===================================================================
              S06 & S07 & S08. الميزانيات الختامية (محرر العمودين المتوازيين + شاشة المطابقة)
          =================================================================== */}
          {screen === "S06" && (
            <div className="screen-stack">
              <div className="page-header">
                <div>
                  <h1>الميزانيات الختامية</h1>
                  <p className="page-subtitle">
                    إعداد ومطابقة واعتماد الميزانيات الختامية للشركات الفرعية (الشركة الأم ليس لها
                    ميزانية)
                  </p>
                </div>
              </div>

              {!selectedBudget ? (
                <BudgetsScreen
                  loading={screenLoading}
                  error={screenError}
                  onRetry={retryScreen}
                  isAdmin={isAdmin}
                  allowedSubsidiaryIds={user.subsidiary_ids}
                  guard={submitGuard}
                  newBudgetSubId={newBudgetSubId}
                  setNewBudgetSubId={setNewBudgetSubId}
                  subsidiaries={activeSubsidiaries}
                  newBudgetFyId={newBudgetFyId}
                  setNewBudgetFyId={setNewBudgetFyId}
                  fiscalYears={fiscalYears}
                  clearMessages={clearMessages}
                  token={token}
                  setBudgets={setBudgets}
                  openBudgetDetail={openBudgetDetail}
                  setErrorMsg={setErrorMsg}
                  budgetFilterSubId={budgetFilterSubId}
                  setBudgetFilterSubId={setBudgetFilterSubId}
                  budgetFilterFy={budgetFilterFy}
                  setBudgetFilterFy={setBudgetFilterFy}
                  budgetFilterStatus={budgetFilterStatus}
                  setBudgetFilterStatus={setBudgetFilterStatus}
                  budgets={budgets}
                />
              ) : (
                <BudgetDetailScreen
                  guard={submitGuard}
                  selectedBudget={selectedBudget}
                  setSelectedBudget={setSelectedBudget}
                  isBusyBudget={isBusyBudget}
                  setIsBusyBudget={setIsBusyBudget}
                  clearMessages={clearMessages}
                  budgetDraftLines={budgetDraftLines}
                  setBudgetDraftLines={setBudgetDraftLines}
                  token={token}
                  openBudgetDetail={openBudgetDetail}
                  setSuccessMsg={setSuccessMsg}
                  setErrorMsg={setErrorMsg}
                  setDashboard={setDashboard}
                  setBudgets={setBudgets}
                  isAdmin={isAdmin}
                  allowedSubsidiaryIds={user.subsidiary_ids}
                  showCorrectionDialog={showCorrectionDialog}
                  setShowCorrectionDialog={setShowCorrectionDialog}
                  correctionReason={correctionReason}
                  setCorrectionReason={setCorrectionReason}
                  fiscalYears={fiscalYears}
                  hasUnsavedChanges={hasUnsavedBudgetChanges}
                  confirmLeaveUnsaved={confirmLeaveUnsavedBudget}
                  onGoToDistributionPreview={() => {
                    if (!confirmLeaveUnsavedBudget()) return;
                    clearMessages();
                    setSelectedBudget(null);
                    setProfitsSectionTab("distributions");
                    setScreen("S09");
                  }}
                />
              )}
            </div>
          )}

          {/* ===================================================================
              S09 + S10. الأرباح والاستحقاقات (النتائج والتوزيعات + الاستحقاقات والمدفوعات)
          =================================================================== */}
          {(screen === "S09" || screen === "S10") && profitsSectionTab === "distributions" && (
            <DistributionsScreen
              guard={submitGuard}
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              pnlTab={pnlTab}
              setPnlTab={setPnlTab}
              isAdmin={isAdmin}
              budgets={approvableBudgets}
              clearMessages={clearMessages}
              token={token}
              setSuccessMsg={setSuccessMsg}
              setDistributions={setDistributions}
              setEntitlements={setEntitlements}
              setPayEntId={setPayEntId}
              setChoiceEntId={setChoiceEntId}
              setErrorMsg={setErrorMsg}
              distributions={distributions}
              onOpenEntitlements={(distributionId) => {
                setEntitlementFilterDistId(String(distributionId));
                setProfitsSectionTab("entitlements");
                setScreen("S10");
              }}
              onOpenCapital={() => setScreen("S05")}
            />
          )}

          {/* ===================================================================
              S10. الاستحقاقات والمدفوعات (توجيه السحب / إعادة الضخ + تسجيل الدفعات)
          =================================================================== */}
          {(screen === "S09" || screen === "S10") && profitsSectionTab === "entitlements" && (
            <EntitlementsScreen
              guard={submitGuard}
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              isAdmin={isAdmin}
              entitlements={entitlements}
              filterDistributionId={entitlementFilterDistId}
              onClearDistributionFilter={() => setEntitlementFilterDistId(null)}
              choiceEntId={choiceEntId}
              setChoiceEntId={setChoiceEntId}
              choiceWithdraw={choiceWithdraw}
              setChoiceWithdraw={setChoiceWithdraw}
              choiceReinvest={choiceReinvest}
              setChoiceReinvest={setChoiceReinvest}
              clearMessages={clearMessages}
              token={token}
              setSuccessMsg={setSuccessMsg}
              setEntitlements={setEntitlements}
              setErrorMsg={setErrorMsg}
              payAmount={payAmount}
              setPayAmount={setPayAmount}
              payDate={payDate}
              setPayDate={(value) => updateDate("payDate", value)}
              payEntId={payEntId}
              setPayEntId={setPayEntId}
              reversePaymentTarget={reversePaymentTarget}
              setReversePaymentTarget={setReversePaymentTarget}
              reversePaymentReason={reversePaymentReason}
              setReversePaymentReason={setReversePaymentReason}
            />
          )}

          {/* ===================================================================
              S11. العمليات والسلف بين الشركات الفرعية (تبويب السلف + تبويب إعادة التخصيص)
          =================================================================== */}
          {screen === "S11" && (
            <LoansScreen
              guard={submitGuard}
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              allowedSubsidiaryIds={user.subsidiary_ids}
              interCompanyTab={interCompanyTab}
              setInterCompanyTab={setInterCompanyTab}
              isAdmin={isAdmin}
              loanLenderId={loanLenderId}
              setLoanLenderId={setLoanLenderId}
              subsidiaries={activeSubsidiaries}
              loanBorrowerId={loanBorrowerId}
              setLoanBorrowerId={setLoanBorrowerId}
              loanAmount={loanAmount}
              setLoanAmount={setLoanAmount}
              loanReason={loanReason}
              setLoanReason={setLoanReason}
              loanDate={loanDate}
              setLoanDate={(value) => updateDate("loanDate", value)}
              clearMessages={clearMessages}
              token={token}
              setSuccessMsg={setSuccessMsg}
              setLoans={setLoans}
              setErrorMsg={setErrorMsg}
              loadCommonData={loadCommonData}
              loans={loans}
              repayLoanId={repayLoanId}
              setRepayLoanId={setRepayLoanId}
              repayAmount={repayAmount}
              setRepayAmount={setRepayAmount}
              repayDate={repayDate}
              setRepayDate={(value) => updateDate("repayDate", value)}
              reallocFromSubId={reallocFromSubId}
              setReallocFromSubId={setReallocFromSubId}
              reallocToSubId={reallocToSubId}
              setReallocToSubId={setReallocToSubId}
              reallocAmount={reallocAmount}
              setReallocAmount={setReallocAmount}
              reallocDate={reallocDate}
              setReallocDate={(value) => updateDate("reallocDate", value)}
              reallocRef={reallocRef}
              setReallocRef={markRefManual("reallocRef")}
            />
          )}

          {/* ===================================================================
              S12. الأصول والاهتلاكات (بطاقات الملخص + جدول الأصول + جدول الإهلاك السنوي)
          =================================================================== */}
          {screen === "S12" && (
            <AssetsScreen
              guard={submitGuard}
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              allowedSubsidiaryIds={user.subsidiary_ids}
              assets={assets}
              setAssets={setAssets}
              assetSubId={assetSubId}
              setAssetSubId={setAssetSubId}
              assetCat={assetCat}
              setAssetCat={setAssetCat}
              assetName={assetName}
              setAssetName={setAssetName}
              assetValue={assetValue}
              setAssetValue={setAssetValue}
              assetDate={assetDate}
              setAssetDate={(value) => updateDate("assetDate", value)}
              assetLife={assetLife}
              setAssetLife={setAssetLife}
              subsidiaries={activeSubsidiaries}
              fiscalYears={fiscalYears}
              globalFyLabel={globalFyLabel}
              clearMessages={clearMessages}
              token={token}
              setSuccessMsg={setSuccessMsg}
              setErrorMsg={setErrorMsg}
              selectedAssetSchedule={selectedAssetSchedule}
              setSelectedAssetSchedule={setSelectedAssetSchedule}
              isAdmin={isAdmin}
            />
          )}

          {/* ===================================================================
              S13. الزكاة (بطاقة تفصيل وعاء الشريك + تسبيقات الزكاة + جدول الزكاة السنوي)
          =================================================================== */}
          {screen === "S13" && (
            <ZakatScreen
              guard={submitGuard}
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              isAdmin={isAdmin}
              token={token}
              fiscalYears={fiscalYears}
              subsidiaries={subsidiaries}
              budgets={budgets}
              onOpenBudgets={() => setScreen("S06")}
              zakatFyId={zakatFyId}
              setZakatFyId={setZakatFyId}
              zakatAdvSubId={zakatAdvSubId}
              setZakatAdvSubId={setZakatAdvSubId}
              zakatAdvAmount={zakatAdvAmount}
              setZakatAdvAmount={setZakatAdvAmount}
              zakatAdvDate={zakatAdvDate}
              setZakatAdvDate={(value) => updateDate("zakatAdvDate", value)}
              clearMessages={clearMessages}
              setSuccessMsg={setSuccessMsg}
              setErrorMsg={setErrorMsg}
              zakatList={zakatList}
              setZakatList={setZakatList}
              selectedZakatCard={selectedZakatCard}
              setSelectedZakatCard={setSelectedZakatCard}
            />
          )}

          {/* ===================================================================
              S14 + S15. التقارير والتدقيق (التقارير الجاهزة | كشف الشريك A4 | سجل التدقيق)
          =================================================================== */}
          {(screen === "S14" || screen === "S15") && (
            <div className="tabs-bar" role="tablist" aria-label="التقارير والتدقيق" style={{ marginBottom: "1rem" }}>
              <button
                type="button"
                role="tab"
                aria-selected={screen === "S14" && reportsHubTab === "reports"}
                className={`tab-btn ${screen === "S14" && reportsHubTab === "reports" ? "active" : ""}`}
                onClick={() => {
                  setReportsHubTab("reports");
                  setScreen("S14");
                }}
              >
                التقارير الجاهزة
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={screen === "S14" && reportsHubTab === "statement"}
                className={`tab-btn ${screen === "S14" && reportsHubTab === "statement" ? "active" : ""}`}
                onClick={() => {
                  setReportsHubTab("statement");
                  setScreen("S14");
                }}
              >
                كشف حساب الشريك (A4)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={screen === "S15"}
                className={`tab-btn ${screen === "S15" ? "active" : ""}`}
                onClick={() => setScreen("S15")}
              >
                سجل التدقيق
              </button>
            </div>
          )}

          {screen === "S14" && (
            <ReportsScreen
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              buildReportQuery={buildReportQuery}
              selectedReportType={selectedReportType}
              setSelectedReportType={setSelectedReportType}
              repFilterCompany={repFilterCompany}
              setRepFilterCompany={setRepFilterCompany}
              repFilterParticipant={repFilterParticipant}
              setRepFilterParticipant={setRepFilterParticipant}
              repFilterMonth={repFilterMonth}
              setRepFilterMonth={setRepFilterMonth}
              repFilterFy={repFilterFy}
              setRepFilterFy={setRepFilterFy}
              repFilterKind={repFilterKind}
              setRepFilterKind={setRepFilterKind}
              repFilterStatus={repFilterStatus}
              setRepFilterStatus={setRepFilterStatus}
              companies={companies}
              participants={participants}
              fiscalYears={fiscalYears}
              reportData={reportData}
              token={token}
              capitalOverview={capitalOverview}
              entitlements={entitlements}
              activeTab={reportsHubTab}
            />
          )}

          {/* ===================================================================
              S15. سجل التدقيق (جدول التدقيق الإلحاقي + عارض المقارنة جنباً إلى جنب)
          =================================================================== */}
          {screen === "S15" && (
            <AuditLogScreen
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              auditFilterSearch={auditFilterSearch}
              setAuditFilterSearch={(v) => {
                setAuditFilterSearch(v);
                setAuditPage(1);
              }}
              auditFilterObject={auditFilterObject}
              setAuditFilterObject={(v) => {
                setAuditFilterObject(v);
                setAuditPage(1);
              }}
              auditFilterActor={auditFilterActor}
              setAuditFilterActor={(v) => {
                setAuditFilterActor(v);
                setAuditPage(1);
              }}
              auditFilterDateFrom={auditFilterDateFrom}
              setAuditFilterDateFrom={(v) => {
                setAuditFilterDateFrom(v);
                setAuditPage(1);
              }}
              auditFilterDateTo={auditFilterDateTo}
              setAuditFilterDateTo={(v) => {
                setAuditFilterDateTo(v);
                setAuditPage(1);
              }}
              auditLogs={auditLogs}
              serverTotalCount={auditServerTotal}
              serverObjectTypes={auditObjectTypes}
              selectedAuditDiff={selectedAuditDiff}
              setSelectedAuditDiff={setSelectedAuditDiff}
              auditPage={auditPage}
              setAuditPage={setAuditPage}
            />
          )}

          {/* ===================================================================
              S16 + S17 + P3-03. إدارة النظام (الإعدادات + السنوات والاستيراد + حسابات شركاء الجهد)
          =================================================================== */}
          {(screen === "S16" || screen === "S17") && !isAdmin && (
            <div className="screen-error-panel" role="alert">
              <div className="screen-error-title">صلاحية غير متاحة</div>
              <p className="screen-error-desc">
                شاشة إدارة النظام مخصصة لمدير النظام فقط.
              </p>
              <button type="button" className="btn btn-secondary" onClick={() => setScreen("S02")}>
                العودة إلى لوحة المتابعة
              </button>
            </div>
          )}

          {(screen === "S16" || screen === "S17") && isAdmin && (
            <div className="tabs-bar" aria-label="إدارة النظام" style={{ marginBottom: "1rem" }}>
              <button
                type="button"
                aria-pressed={adminSectionTab === "settings"}
                className={`tab-btn ${adminSectionTab === "settings" ? "active" : ""}`}
                onClick={() => setAdminSectionTab("settings")}
              >
                أ. قواعد الإعدادات
              </button>
              <button
                type="button"
                aria-pressed={adminSectionTab === "years"}
                className={`tab-btn ${adminSectionTab === "years" ? "active" : ""}`}
                onClick={() => setAdminSectionTab("years")}
              >
                ب. السنوات التجارية
              </button>
              <button
                type="button"
                aria-pressed={adminSectionTab === "users"}
                className={`tab-btn ${adminSectionTab === "users" ? "active" : ""}`}
                onClick={() => setAdminSectionTab("users")}
              >
                ج. حسابات شركاء الجهد
              </button>
              <button
                type="button"
                aria-pressed={adminSectionTab === "import"}
                className={`tab-btn ${adminSectionTab === "import" ? "active" : ""}`}
                onClick={() => setAdminSectionTab("import")}
              >
                د. الاستيراد والترحيل
              </button>
            </div>
          )}

          {(screen === "S16" || screen === "S17") && isAdmin && adminSectionTab === "settings" && (
            <AdminSettingsScreen
              guard={submitGuard}
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              token={token}
              settingsList={settingsList}
              setSettingsList={setSettingsList}
              ruleKey={ruleKey}
              setRuleKey={setRuleKey}
              ruleVal={ruleVal}
              setRuleVal={setRuleVal}
              ruleDate={ruleDate}
              setRuleDate={(value) => updateDate("ruleDate", value)}
              clearMessages={clearMessages}
              setSuccessMsg={setSuccessMsg}
              setErrorMsg={setErrorMsg}
              onSystemReset={async () => {
                setDashboard(null);
                setCapitalOverview(null);
                setBudgets([]);
                setSelectedBudget(null);
                setDistributions([]);
                setEntitlements([]);
                setLoans([]);
                setAssets([]);
                setZakatList([]);
                setSelectedZakatCard(null);
                setReportData(null);
                setAuditLogs([]);
                await loadCommonData(token ?? getAccessToken());
              }}
            />
          )}

          {/* ===================================================================
              S17. السنوات التجارية والاستيراد والترحيل من 2025
          =================================================================== */}
          {(screen === "S16" || screen === "S17") && isAdmin && (adminSectionTab === "years" || adminSectionTab === "import") && (
            <AdminImportScreen
              mode={adminSectionTab}
              guard={submitGuard}
              token={token}
              fiscalYears={fiscalYears}
              newFyYear={newFyYear}
              setNewFyYear={setNewFyYear}
              importJsonText={importJsonText}
              setImportJsonText={setImportJsonText}
              clearMessages={clearMessages}
              setSuccessMsg={setSuccessMsg}
              setErrorMsg={setErrorMsg}
              loadCommonData={loadCommonData}
            />
          )}

          {(screen === "S16" || screen === "S17") && isAdmin && adminSectionTab === "users" && (
            <AdminUsersScreen
              guard={submitGuard}
              loading={screenLoading}
              error={screenError}
              onRetry={retryScreen}
              token={token}
              participants={participants}
              appUsers={appUsers}
              setAppUsers={setAppUsers}
              newUserPersonId={newUserPersonId}
              setNewUserPersonId={setNewUserPersonId}
              newUserUsername={newUserUsername}
              setNewUserUsername={setNewUserUsername}
              newUserPassword={newUserPassword}
              setNewUserPassword={setNewUserPassword}
              clearMessages={clearMessages}
              setSuccessMsg={setSuccessMsg}
              setErrorMsg={setErrorMsg}
            />
          )}
          </React.Suspense>
          </ErrorBoundary>
        </main>
      </div>

      <ChangePasswordModal
        open={showChangePassword || Boolean(user.must_change_password)}
        mandatory={Boolean(user.must_change_password)}
        token={token}
        onClose={() => setShowChangePassword(false)}
        onSuccess={() => {
          setShowChangePassword(false);
          setUser((prev) => (prev ? { ...prev, must_change_password: false } : prev));
          setSuccessMsg("تم تغيير كلمة المرور بنجاح.");
        }}
      />

      {sessionExpired && (
        <SessionExpiryDialog
          guard={submitGuard}
          usernameInput={usernameInput}
          setUsernameInput={setUsernameInput}
          passwordInput={passwordInput}
          setPasswordInput={setPasswordInput}
          onSubmit={handleReauth}
          errorMsg={errorMsg}
          onLogout={handleLogout}
        />
      )}
    </div>
    </FiltersProvider>
  );
};

export default App;
