import React, { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { formatRuleValue, translateRuleKey } from "../../i18n/technicalLabels";
import { DateField } from "../../components/DateField";
import { formatDate } from "../../utils/format";
import { DataTable } from "../../components/DataTable";
import { ImpactSummary, SubmitReason } from "../../components/SharedComponents";
import { LtrBdi } from "../../components/ui/Bdi";
import { StatusIcon } from "../../components/ui/AlertIcon";

const RATE_KEYS = new Set([
  "zakat_rate",
  "grant_rate_staff",
  "grant_rate_charity",
  "grant_rate_sadaqa",
  "reconciliation_threshold",
]);
const MONTH_DAY_KEYS = new Set(["withdraw_deadline", "fiscal_year_start"]);

const RESET_CONFIRMATION_TEXT = "إعادة ضبط النظام";

const RESET_RECORD_LABELS: Record<string, string> = {
  capital_operations: "عمليات رأس المال",
  capital_movements: "حركات رأس المال",
  allocation_movements: "حركات التخصيص",
  assets: "الأصول",
  asset_valuations: "تقييمات الأصول السوقية",
  depreciation_entries: "قيود الاهتلاك",
  loans: "السلف بين الشركات",
  loan_repayments: "سدادات السلف",
  budgets: "الميزانيات",
  company_results: "نتائج الشركات",
  distributions: "التوزيعات",
  entitlements: "الاستحقاقات",
  payments: "المدفوعات",
  zakat_calculations: "حسابات الزكاة",
  zakat_advances: "تسبيقات الزكاة",
  import_batches: "دفعات الاستيراد",
  audit_logs: "سجلات التدقيق",
  subsidiaries: "الشركات الفرعية",
  company_splits: "حصص الشركات",
  persons: "الأشخاص",
  participations: "المشاركات",
  effort_assignments: "نسب الجهد",
  fiscal_years: "السنوات المالية",
  rules: "إصدارات القواعد",
  effort_partner_users: "حسابات شركاء الجهد",
  parent_company: "الشركة الأم",
  budget_items: "بنود الميزانية المرجعية",
  admin_users: "حساب المدير",
  default_rules_restored: "الإعدادات الافتراضية المستعادة",
};

function downloadJsonFile(payload: unknown, filename: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface AdminSettingsScreenProps {
  guard: SubmitGuard;
  token: string | null;
  settingsList: any[];
  setSettingsList: React.Dispatch<React.SetStateAction<any[]>>;
  ruleKey: string;
  setRuleKey: React.Dispatch<React.SetStateAction<string>>;
  ruleVal: string;
  setRuleVal: React.Dispatch<React.SetStateAction<string>>;
  ruleDate: string;
  setRuleDate: React.Dispatch<React.SetStateAction<string>>;
  clearMessages: () => void;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  onSystemReset?: () => Promise<void> | void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export const AdminSettingsScreen: React.FC<AdminSettingsScreenProps> = ({
  guard,
  token,
  settingsList,
  setSettingsList,
  ruleKey,
  setRuleKey,
  ruleVal,
  setRuleVal,
  ruleDate,
  setRuleDate,
  clearMessages,
  setSuccessMsg,
  setErrorMsg,
  onSystemReset,
  loading = false,
  error = null,
  onRetry,
}) => {
  const [pctInput, setPctInput] = useState("");
  const [mdMonth, setMdMonth] = useState("1");
  const [mdDay, setMdDay] = useState("1");

  const [resetMode, setResetMode] = useState<"operational" | "factory">("operational");
  const [resetPreview, setResetPreview] = useState<any | null>(null);
  const [resetPreviewLoading, setResetPreviewLoading] = useState(false);
  const [resetPreviewError, setResetPreviewError] = useState("");
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetPassword, setResetPassword] = useState("");
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState("");
  const [resetReason, setResetReason] = useState("");

  const loadResetPreview = async (mode: "operational" | "factory") => {
    if (!token) return;
    setResetPreviewLoading(true);
    setResetPreviewError("");
    try {
      const data = await apiFetch(
        `/api/admin/reset/preview/?mode=${mode}`,
        {},
        token
      );
      setResetPreview(data);
    } catch (err: any) {
      setResetPreview(null);
      setResetPreviewError(err?.message || "تعذر تحميل معاينة إعادة الضبط.");
    } finally {
      setResetPreviewLoading(false);
    }
  };

  useEffect(() => {
    void loadResetPreview(resetMode);
  }, [resetMode, token]);

  const activeRule = settingsList.find((s) => s.key === ruleKey);
  const isRate = RATE_KEYS.has(ruleKey);
  const isMonthDay = MONTH_DAY_KEYS.has(ruleKey);
  const isGraceDays = ruleKey === "withdraw_grace_days";

  useEffect(() => {
    setPctInput("");
    if (isMonthDay && activeRule?.value && typeof activeRule.value === "object") {
      setMdMonth(String(activeRule.value.month ?? 1));
      setMdDay(String(activeRule.value.day ?? 1));
    } else if (isMonthDay) {
      setMdMonth("1");
      setMdDay("1");
    }
  }, [ruleKey]);

  const resolvedPayloadValue = (): unknown => {
    if (isMonthDay) {
      return { month: Number(mdMonth || 1), day: Number(mdDay || 1) };
    }
    if (isGraceDays) {
      const n = Number(ruleVal);
      return Number.isFinite(n) && ruleVal.trim() !== "" ? Math.trunc(n) : ruleVal;
    }
    return ruleVal;
  };

  const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const parsedMonth = Number(mdMonth);
  const parsedDay = Number(mdDay);
  const maxDayForMonth =
    Number.isInteger(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12
      ? DAYS_IN_MONTH[parsedMonth - 1]
      : 31;

  const hasValidValue = isMonthDay
    ? Number.isInteger(parsedMonth) &&
      parsedMonth >= 1 &&
      parsedMonth <= 12 &&
      Number.isInteger(parsedDay) &&
      parsedDay >= 1 &&
      parsedDay <= maxDayForMonth
    : isRate
      ? pctInput.trim() !== "" &&
        !Number.isNaN(Number(pctInput)) &&
        Number(pctInput) >= 0 &&
        Number(pctInput) <= 100
      : isGraceDays
        ? ruleVal.trim() !== "" && Number.isInteger(Number(ruleVal)) && Number(ruleVal) >= 0
        : ruleVal.trim() !== "";

  const reasons = [
    ...(hasValidValue ? [] : ["أدخل قيمة صالحة للإعداد."]),
    ...(ruleDate ? [] : ["أدخل تاريخ السريان."]),
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">الإعدادات وإصدارات القواعد</h1>
          <p className="page-subtitle">
            إدارة محددات ومعاملات الحسابات المعتمدة وصلاحيات النظام (سجل إلحاقي بتواريخ سريان 🔒)
          </p>
        </div>
      </div>

      <div className="panel">
        <h2 className="profits-panel-heading">إصدار قاعدة جديدة (إلحاقي 🔒)</h2>
        {activeRule && (
          <div className="alert-info admin-alert-flex">
            <StatusIcon tone="info" />
            <div>
              <strong>القيمة السارية حالياً لـ «{translateRuleKey(ruleKey)}»: </strong>
              <span className="num-tabular">{formatRuleValue(activeRule.value, ruleKey)}</span>
              <span className="muted admin-rule-meta">
                (الإصدار <LtrBdi>{activeRule.version}</LtrBdi> · منذ{" "}
                <LtrBdi>{formatDate(activeRule.effective_from)}</LtrBdi>)
              </span>
            </div>
          </div>
        )}
        <ImpactSummary
          summaryText={`سيُسجَّل إصدار جديد لـ «${translateRuleKey(ruleKey)}» بقيمة ${
            isMonthDay
              ? `${mdDay}/${mdMonth}`
              : isRate
                ? `${pctInput || "0"}% (تُرسل للخادم: ${ruleVal || "—"})`
                : ruleVal || "—"
          } يسري اعتباراً من ${ruleDate || "—"}.`}
        />
        <div className="admin-rule-grid">
          <div className="form-field">
            <label htmlFor="rule-key">الإعداد</label>
            <select
              id="rule-key"
              value={ruleKey}
              onChange={(e) => {
                setRuleKey(e.target.value);
                setRuleVal("");
              }}
            >
              <option value="nisab">نصاب الزكاة للسنة</option>
              <option value="zakat_rate">نسبة الزكاة الشرعية</option>
              <option value="grant_rate_staff">نسبة منح الموظفين</option>
              <option value="grant_rate_charity">نسبة المشاريع الخيرية</option>
              <option value="grant_rate_sadaqa">نسبة صدقة جارية</option>
              <option value="withdraw_deadline">آخر موعد لسحب الأرباح (شهر-يوم)</option>
              <option value="withdraw_grace_days">مهلة السحب بعد الاعتماد المتأخر (أيام)</option>
              <option value="reconciliation_threshold">
                حد تنبيه مطابقة النتيجة مع السنة السابقة
              </option>
              <option value="fiscal_year_start">بداية السنة التجارية (شهر-يوم)</option>
            </select>
          </div>

          {isMonthDay ? (
            <>
              <div className="form-field">
                <label htmlFor="rule-month">الشهر (1–12)</label>
                <input
                  id="rule-month"
                  type="number"
                  dir="ltr"
                  min="1"
                  max="12"
                  value={mdMonth}
                  onChange={(e) => setMdMonth(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="rule-day">اليوم (1–31)</label>
                <input
                  id="rule-day"
                  type="number"
                  dir="ltr"
                  min="1"
                  max="31"
                  value={mdDay}
                  onChange={(e) => setMdDay(e.target.value)}
                />
              </div>
            </>
          ) : isRate ? (
            <div className="form-field">
              <label htmlFor="rule-val">النسبة الجديدة (%)</label>
              <input
                id="rule-val"
                type="number"
                dir="ltr"
                step="0.01"
                min="0"
                max="100"
                placeholder="مثال: 2.6"
                value={pctInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setPctInput(raw);
                  if (raw.trim() === "" || Number.isNaN(Number(raw))) {
                    setRuleVal("");
                  } else {
                    setRuleVal(Number((Number(raw) / 100).toFixed(8)).toString());
                  }
                }}
              />
            </div>
          ) : (
            <div className="form-field">
              <label htmlFor="rule-val">القيمة الجديدة</label>
              <input
                id="rule-val"
                type={ruleKey === "nisab" || isGraceDays ? "number" : "text"}
                dir={ruleKey === "nisab" || isGraceDays ? "ltr" : undefined}
                step={isGraceDays ? "1" : "0.01"}
                min="0"
                value={ruleVal}
                onChange={(e) => setRuleVal(e.target.value)}
              />
            </div>
          )}

          <DateField
            id="rule-date"
            label="تاريخ السريان"
            value={ruleDate}
            onChange={setRuleDate}
          />
          <button
            type="button"
            className="btn admin-rule-submit"
            disabled={!ruleDate || !hasValidValue || guard.isBusy("settings-create")}
            aria-describedby="settings-save-reason"
            onClick={() =>
              guard.run("settings-create", async () => {
                clearMessages();
                try {
                  await apiFetch(
                    "/api/settings/",
                    {
                      method: "POST",
                      body: JSON.stringify({
                        key: ruleKey,
                        value: resolvedPayloadValue(),
                        effective_from: ruleDate,
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم حفظ الإصدار الجديد للإعداد بنجاح.");
                  setSettingsList(await apiFetch("/api/settings/", {}, token));
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
          >
            إصدار جديد
          </button>
        </div>
        <SubmitReason id="settings-save-reason" reasons={reasons} />
      </div>

      <div className="panel admin-table-panel">
        <h2 className="profits-panel-heading">سجل إصدارات الإعدادات</h2>
        <DataTable
          caption="إصدارات قواعد الإعدادات"
          loading={loading}
          error={error}
          onRetry={onRetry}
          isEmpty={settingsList.length === 0}
          emptyMessage="لا توجد إصدارات قواعد مسجلة بعد."
          head={
            <>
              <th>المفتاح</th>
              <th>القيمة</th>
              <th>الإصدار</th>
              <th>تاريخ السريان</th>
            </>
          }
          colSpan={4}
        >
          {settingsList.map((s) => (
            <tr key={s.id}>
              <td data-label="المفتاح">
                <strong>{translateRuleKey(s.key)}</strong>
              </td>
              <td data-label="القيمة" className="num-tabular">
                {formatRuleValue(s.value, s.key)}
              </td>
              <td data-label="الإصدار">
                <LtrBdi>{s.version}</LtrBdi>
              </td>
              <td data-label="تاريخ السريان">
                <LtrBdi>{formatDate(s.effective_from)}</LtrBdi>
              </td>
            </tr>
          ))}
        </DataTable>
      </div>

      <div className="panel admin-danger-panel">
        <h2 className="profits-panel-heading admin-danger-heading">
          <StatusIcon tone="error" />
          <span>منطقة الخطر — إعادة ضبط بيانات النظام</span>
        </h2>
        <p className="page-subtitle">
          تتيح هذه الأداة تصفير البيانات التشغيلية أو إعادة ضبط المصنع مع أخذ نسخة
          احتياطية JSON تلقائياً قبل التنفيذ.
        </p>

        {resetPreview && resetPreview.allowed === false && (
          <div className="alert-error admin-alert-flex" role="alert">
            <StatusIcon tone="error" />
            <span>إعادة ضبط البيانات معطّلة في هذه البيئة (ALLOW_SYSTEM_RESET=false).</span>
          </div>
        )}

        {resetPreviewError && (
          <div className="alert-error admin-alert-row" role="alert">
            <span className="admin-alert-inline">
              <StatusIcon tone="error" />
              <span>{resetPreviewError}</span>
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => void loadResetPreview(resetMode)}
            >
              إعادة المحاولة
            </button>
          </div>
        )}

        <div className="admin-danger-controls">
          <div className="form-field admin-reset-mode-field">
            <label htmlFor="reset-mode">نمط إعادة الضبط</label>
            <select
              id="reset-mode"
              value={resetMode}
              onChange={(e) => {
                setResetMode(e.target.value as "operational" | "factory");
                setShowResetConfirm(false);
                setShowResetPassword(false);
              }}
            >
              <option value="operational">
                تصفير العمليات المالية فقط (مع الإبقاء على الشركات والشركاء والمستخدمين)
              </option>
              <option value="factory">
                إعادة ضبط المصنع (مع الإبقاء على الشركة الأم وحساب المدير وبنود الميزانية)
              </option>
            </select>
          </div>

          <button
            type="button"
            className="btn btn-secondary"
            disabled={guard.isBusy("system-backup")}
            onClick={() =>
              guard.run("system-backup", async () => {
                clearMessages();
                try {
                  const payload = await apiFetch("/api/admin/reset/backup/", {}, token);
                  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
                  downloadJsonFile(payload, `kds-backup-${stamp}.json`);
                  setSuccessMsg("تم تحميل النسخة الاحتياطية (JSON) بنجاح.");
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
          >
            تحميل نسخة احتياطية JSON
          </button>

          <button
            type="button"
            className="btn btn-danger"
            disabled={
              resetPreview?.allowed === false ||
              resetPreviewLoading ||
              Boolean(resetPreviewError) ||
              guard.isBusy("system-reset")
            }
            onClick={() => {
              clearMessages();
              setShowResetPassword(false);
              setShowResetConfirm((prev) => !prev);
            }}
          >
            {showResetConfirm ? "إلغاء إعادة الضبط" : "بدء إعادة الضبط"}
          </button>
        </div>

        {resetPreviewLoading ? (
          <div className="admin-reset-loading" role="status" aria-live="polite">
            جارٍ تحميل معاينة السجلات المتأثرة...
          </div>
        ) : resetPreview &&
          (resetPreview.total_records_to_delete != null ||
            Object.keys(resetPreview.will_delete || {}).length > 0 ||
            Object.keys(resetPreview.will_preserve || {}).length > 0) ? (
          <div className="admin-reset-preview-grid">
            <div className="card admin-reset-preview-card">
              <strong>
                {resetPreview.total_records_to_delete != null
                  ? `سيتم حذفه (${resetPreview.total_records_to_delete} سجل):`
                  : "سيتم حذفه:"}
              </strong>
              {Object.keys(resetPreview.will_delete || {}).length === 0 ? (
                <p className="muted admin-reset-empty">لا توجد سجلات للحذف في هذا النمط.</p>
              ) : (
                <ul className="admin-reset-list">
                  {Object.entries(resetPreview.will_delete || {}).map(([k, v]) => (
                    <li key={k}>
                      {RESET_RECORD_LABELS[k] || k}:{" "}
                      <strong><LtrBdi>{String(v)}</LtrBdi></strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="card admin-reset-preview-card">
              <strong>سيبقى محفوظاً:</strong>
              {Object.keys(resetPreview.will_preserve || {}).length === 0 ? (
                <p className="muted admin-reset-empty">لا توجد تفاصيل معاينة متاحة.</p>
              ) : (
                <ul className="admin-reset-list">
                  {Object.entries(resetPreview.will_preserve || {}).map(([k, v]) => (
                    <li key={k}>
                      {RESET_RECORD_LABELS[k] || k}:{" "}
                      <strong><LtrBdi>{String(v)}</LtrBdi></strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}

        {showResetConfirm && resetPreview?.allowed !== false && (
          <div className="admin-danger-confirm">
            <p className="admin-danger-confirm-lead">
              <StatusIcon tone="error" />
              <span>
                تحذير: هذه العملية غير قابلة للتراجع. سيتم تنزيل نسخة احتياطية JSON تلقائياً
                قبل تنفيذ المسح.
              </span>
            </p>
            <div className="admin-danger-confirm-grid">
              <div className="form-field">
                <label htmlFor="reset-reason">سبب إعادة الضبط (للتوثيق)</label>
                <input
                  id="reset-reason"
                  type="text"
                  value={resetReason}
                  onChange={(e) => setResetReason(e.target.value)}
                  placeholder="مثال: تصفير بيانات التجربة"
                />
              </div>
              <div className="form-field">
                <label htmlFor="reset-password">كلمة مرور المدير</label>
                <div className="password-input-wrap">
                  <input
                    id="reset-password"
                    type={showResetPassword ? "text" : "password"}
                    dir="ltr"
                    spellCheck={false}
                    autoComplete="current-password"
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    aria-pressed={showResetPassword}
                    aria-label={showResetPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                    onClick={() => setShowResetPassword((v) => !v)}
                  >
                    {showResetPassword ? "إخفاء" : "إظهار"}
                  </button>
                </div>
              </div>
              <div className="form-field">
                <label htmlFor="reset-confirm-text">
                  اكتب عبارة التأكيد: <strong>{RESET_CONFIRMATION_TEXT}</strong>
                </label>
                <input
                  id="reset-confirm-text"
                  type="text"
                  value={resetConfirmText}
                  onChange={(e) => setResetConfirmText(e.target.value)}
                  placeholder={RESET_CONFIRMATION_TEXT}
                />
              </div>
              <button
                type="button"
                className="btn btn-danger admin-danger-exec-btn"
                disabled={
                  !resetReason.trim() ||
                  !resetPassword ||
                  resetConfirmText.trim() !== RESET_CONFIRMATION_TEXT ||
                  guard.isBusy("system-reset")
                }
                onClick={() =>
                  guard.run("system-reset", async () => {
                    clearMessages();
                    try {
                      const backupPayload = await apiFetch(
                        "/api/admin/reset/backup/",
                        {},
                        token
                      );
                      const stamp = new Date()
                        .toISOString()
                        .slice(0, 19)
                        .replace(/[:T]/g, "-");
                      downloadJsonFile(
                        backupPayload,
                        `kds-pre-reset-${resetMode}-${stamp}.json`
                      );

                      await apiFetch(
                        "/api/admin/reset/",
                        {
                          method: "POST",
                          body: JSON.stringify({
                            mode: resetMode,
                            password: resetPassword,
                            confirmation_text: resetConfirmText,
                            reason: resetReason,
                          }),
                        },
                        token
                      );

                      setShowResetConfirm(false);
                      setShowResetPassword(false);
                      setResetPassword("");
                      setResetConfirmText("");
                      setResetReason("");
                      setSettingsList(await apiFetch("/api/settings/", {}, token));
                      await loadResetPreview(resetMode);
                      if (onSystemReset) {
                        await onSystemReset();
                      }
                      setSuccessMsg(
                        resetMode === "factory"
                          ? "تمت إعادة ضبط المصنع بنجاح مع الإبقاء على الشركة الأم والمدير."
                          : "تم تصفير العمليات المالية بنجاح مع الإبقاء على الشركات والشركاء."
                      );
                    } catch (err: any) {
                      setErrorMsg(err.message);
                    }
                  })
                }
              >
                تأكيد وتنفيذ إعادة الضبط
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
