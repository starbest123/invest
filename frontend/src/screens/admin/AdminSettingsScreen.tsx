import React, { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { formatRuleValue, translateRuleKey } from "../../i18n/technicalLabels";
import { DateField } from "../../components/DateField";
import { formatDate } from "../../utils/format";
import { DataTable } from "../../components/DataTable";
import { ImpactSummary, SubmitReason } from "../../components/SharedComponents";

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
          <h2>الإعدادات وإصدارات القواعد</h2>
          <p className="page-subtitle">
            إدارة محددات ومعاملات الحسابات المعتمدة وصلاحيات النظام (سجل إلحاقي بتواريخ سريان 🔒)
          </p>
        </div>
      </div>

      <div className="panel">
        <h3>إصدار قاعدة جديدة (إلحاقي 🔒)</h3>
        {activeRule && (
          <div className="alert-info" style={{ marginBottom: "0.75rem" }}>
            <strong>القيمة السارية حالياً لـ «{translateRuleKey(ruleKey)}»: </strong>
            <span>{formatRuleValue(activeRule.value, ruleKey)}</span>
            <span className="muted" style={{ marginInlineStart: "0.5rem" }}>
              (الإصدار {activeRule.version} · منذ {formatDate(activeRule.effective_from)})
            </span>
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
        <div className="form-row">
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
            className="btn"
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

      <div className="panel mobile-cards-panel">
        <h3>سجل إصدارات الإعدادات</h3>
        <DataTable
          caption="إصدارات قواعد الإعدادات"
          loading={loading}
          error={error}
          onRetry={onRetry}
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
              <td data-label="القيمة">{formatRuleValue(s.value, s.key)}</td>
              <td data-label="الإصدار">{s.version}</td>
              <td data-label="تاريخ السريان">{formatDate(s.effective_from)}</td>
            </tr>
          ))}
        </DataTable>
      </div>

      <div
        className="panel"
        style={{
          marginTop: "1.5rem",
          borderColor: "var(--color-danger)",
          borderWidth: "1px",
          borderStyle: "solid",
        }}
      >
        <h3 style={{ color: "var(--color-danger)" }}>
          منطقة الخطر — إعادة ضبط بيانات النظام
        </h3>
        <p className="page-subtitle">
          تتيح هذه الأداة تصفير البيانات التشغيلية أو إعادة ضبط المصنع مع أخذ نسخة
          احتياطية JSON تلقائياً قبل التنفيذ.
        </p>

        {resetPreview && resetPreview.allowed === false && (
          <div className="alert-error" role="alert" style={{ marginBottom: "1rem" }}>
            إعادة ضبط البيانات معطّلة في هذه البيئة (ALLOW_SYSTEM_RESET=false).
          </div>
        )}

        {resetPreviewError && (
          <div className="alert-error" role="alert" style={{ marginBottom: "1rem", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
            <span>{resetPreviewError}</span>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => void loadResetPreview(resetMode)}
            >
              إعادة المحاولة
            </button>
          </div>
        )}

        <div className="form-row">
          <div className="form-field">
            <label htmlFor="reset-mode">نمط إعادة الضبط</label>
            <select
              id="reset-mode"
              value={resetMode}
              onChange={(e) => {
                setResetMode(e.target.value as "operational" | "factory");
                setShowResetConfirm(false);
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
              setShowResetConfirm((prev) => !prev);
            }}
          >
            {showResetConfirm ? "إلغاء إعادة الضبط" : "بدء إعادة الضبط"}
          </button>
        </div>

        {resetPreview && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: "1rem",
              marginTop: "1rem",
            }}
          >
            <div className="card" style={{ padding: "0.85rem" }}>
              <strong>سيتم حذفه ({resetPreview.total_records_to_delete} سجل):</strong>
              <ul style={{ marginTop: "0.5rem", paddingInlineStart: "1.2rem" }}>
                {Object.entries(resetPreview.will_delete || {}).map(([k, v]) => (
                  <li key={k}>
                    {RESET_RECORD_LABELS[k] || k}: <strong>{String(v)}</strong>
                  </li>
                ))}
              </ul>
            </div>
            <div className="card" style={{ padding: "0.85rem" }}>
              <strong>سيبقى محفوظاً:</strong>
              <ul style={{ marginTop: "0.5rem", paddingInlineStart: "1.2rem" }}>
                {Object.entries(resetPreview.will_preserve || {}).map(([k, v]) => (
                  <li key={k}>
                    {RESET_RECORD_LABELS[k] || k}: <strong>{String(v)}</strong>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {showResetConfirm && resetPreview?.allowed !== false && (
          <div
            style={{
              marginTop: "1rem",
              padding: "1rem",
              borderRadius: "8px",
              background: "rgba(220, 38, 38, 0.06)",
              border: "1px solid rgba(220, 38, 38, 0.3)",
            }}
          >
            <p style={{ marginBottom: "0.75rem", fontWeight: 600 }}>
              تحذير: هذه العملية غير قابلة للتراجع. سيتم تنزيل نسخة احتياطية JSON تلقائياً
              قبل تنفيذ المسح.
            </p>
            <div className="form-row">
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
                <input
                  id="reset-password"
                  type="password"
                  dir="ltr"
                  autoComplete="current-password"
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                />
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
                className="btn btn-danger"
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
