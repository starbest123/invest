import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { formatDzd, StatusBadge, SubmitReason } from "../../components/SharedComponents";
import { BudgetAmountInput } from "../../components/BudgetAmountInput";
import { DateField } from "../../components/DateField";
import { DataTable } from "../../components/DataTable";
import { formatDate } from "../../utils/format";

export interface ZakatScreenProps {
  guard: SubmitGuard;
  isAdmin: boolean;
  token: string | null;
  fiscalYears: any[];
  subsidiaries: any[];
  budgets?: any[];
  zakatFyId: string;
  setZakatFyId: React.Dispatch<React.SetStateAction<string>>;
  zakatAdvSubId: string;
  setZakatAdvSubId: React.Dispatch<React.SetStateAction<string>>;
  zakatAdvAmount: string;
  setZakatAdvAmount: React.Dispatch<React.SetStateAction<string>>;
  zakatAdvDate: string;
  setZakatAdvDate: React.Dispatch<React.SetStateAction<string>>;
  clearMessages: () => void;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  zakatList: any[];
  setZakatList: React.Dispatch<React.SetStateAction<any[]>>;
  selectedZakatCard: any | null;
  setSelectedZakatCard: React.Dispatch<React.SetStateAction<any | null>>;
}

export const ZakatScreen: React.FC<ZakatScreenProps> = ({
  guard,
  isAdmin,
  token,
  fiscalYears,
  subsidiaries,
  budgets = [],
  zakatFyId,
  setZakatFyId,
  zakatAdvSubId,
  setZakatAdvSubId,
  zakatAdvAmount,
  setZakatAdvAmount,
  zakatAdvDate,
  setZakatAdvDate,
  clearMessages,
  setSuccessMsg,
  setErrorMsg,
  zakatList,
  setZakatList,
  selectedZakatCard,
  setSelectedZakatCard,
}) => {
  const noFiscalYears = fiscalYears.length === 0;
  const [zakatArchiveWarning, setZakatArchiveWarning] = React.useState("");
  const [zakatAdvances, setZakatAdvances] = React.useState<any[]>([]);
  const [advAmountErr, setAdvAmountErr] = React.useState("");
  const selectedFy = fiscalYears.find((fy) => String(fy.id) === zakatFyId);

  const loadAdvances = React.useCallback(async () => {
    if (!token) return;
    try {
      const rows = await apiFetch<any[]>("/api/zakat/advances/", {}, token);
      if (Array.isArray(rows)) setZakatAdvances(rows);
    } catch {
      // Optional log fetch failure does not block main zakat screen
    }
  }, [token]);

  React.useEffect(() => {
    void loadAdvances();
  }, [loadAdvances]);

  const fyBudgets = selectedFy
    ? budgets.filter((b) => b.fiscal_year === selectedFy.label)
    : [];
  const fyApprovedBudgets = fyBudgets.filter((b) => b.status === "approved").length;
  const activeSubsCount = subsidiaries.filter((s) => s.is_active !== false).length;
  const zakatRowsForFy = selectedFy
    ? zakatList.filter((z) => z.fiscal_year === selectedFy.label)
    : [];
  const calcReasons = noFiscalYears
    ? ["لا توجد سنة تجارية معرّفة؛ أنشئها من «الاستيراد والترحيل»."]
    : zakatFyId
      ? []
      : ["اختر السنة التجارية."];
  const approveReasons = [
    ...calcReasons,
    ...(!noFiscalYears && zakatFyId && zakatRowsForFy.length === 0
      ? ["لا توجد حسابات زكاة لهذه السنة؛ احسب الزكاة أولاً."]
      : []),
    ...(zakatRowsForFy.some((z) => z.status === "draft_incomplete")
      ? ["أكمل حسابات الزكاة (مسودة غير مكتملة) قبل الاعتماد."]
      : []),
  ];
  const selectedAdvSub = subsidiaries.find((s) => String(s.id) === zakatAdvSubId);
  const isAdvSubArchived = selectedAdvSub?.is_active === false;
  const advanceReasons = [
    ...(zakatAdvDate ? [] : ["أدخل تاريخ الدفع."]),
    ...(isAdvSubArchived ? ["الشركة مؤرشفة — ألغِ الأرشفة أولاً."] : []),
  ];
  return (
            <div>
              <div className="page-header">
                <div>
                  <h2>وحدة الزكاة</h2>
                  <p className="page-subtitle">
                    حساب وتوزيع التزامات الزكاة لكل مساهم سنوياً ومتابعة التسبيقات وترحيل الفوائض
                  </p>
                </div>
              </div>

              {/* Readiness Bar */}
              <div className="panel" role="region" aria-label="شريط جاهزية الزكاة">
                <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <strong>جاهزية السنة {selectedFy?.label || "—"}:</strong>{" "}
                    <span>الميزانيات المعتمدة: {fyApprovedBudgets} / {activeSubsCount || fyBudgets.length}</span>
                  </div>
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                    {zakatRowsForFy.length === 0 ? (
                      <span className="badge badge-draft">لم تُحسب الزكاة بعد</span>
                    ) : zakatRowsForFy.some((z) => z.status === "draft_incomplete") ? (
                      <span className="badge badge-incomplete">بانتظار اكتمال الميزانيات والنصاب</span>
                    ) : zakatRowsForFy.every((z) => z.status === "approved") ? (
                      <span className="badge badge-approved">معتمدة</span>
                    ) : (
                      <span className="badge badge-submitted">محسوبة وجاهزة للاعتماد</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Shariah Alert */}
              <div className="alert-info" role="note">
                <strong>تنبيه شرعي:</strong> تُحسب الزكاة بنسبة 2.5% على صافي الوعاء الزكوي (رأس المال + حصة النتيجة) بعد خصم الأصول غير الزكوية (الاستثمارات الصافية وتسبيقات الإيجار) إذا بلغ الوعاء النصاب الشرعي، وتُسوى التسبيقات والفوائض المرحلة تلقائياً.
              </div>

              {isAdmin && (
                <div className="panel">
                  <h3>حساب واعتماد الزكاة وتسجيل تسبيقات الزكاة</h3>
                  <div className="form-row">
                    <div className="form-field">
                      <label htmlFor="zakat-fy">السنة التجارية</label>
                      <select
                        id="zakat-fy"
                        value={zakatFyId}
                        onChange={(e) => setZakatFyId(e.target.value)}
                      >
                        {fiscalYears.map((fy) => (
                          <option key={fy.id} value={fy.id}>
                            {fy.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      disabled={calcReasons.length > 0 || guard.isBusy("zakat-calculate")}
                      aria-describedby="zakat-calc-reason"
                      onClick={() =>
                        guard.run("zakat-calculate", async () => {
                        clearMessages();
                        try {
                          setZakatArchiveWarning("");
                          const calcResp = await apiFetch<any>(
                            "/api/zakat/",
                            {
                              method: "POST",
                              body: JSON.stringify({ fiscal_year_id: Number(zakatFyId) }),
                            },
                            token
                          );
                          setSuccessMsg("تم حساب الزكاة للسنة المحددة.");
                          if (calcResp?.warning) setZakatArchiveWarning(calcResp.warning);
                          const updated = await apiFetch<any[]>("/api/zakat/", {}, token);
                          setZakatList(updated);
                          if (updated.length > 0) setSelectedZakatCard(updated[0]);
                        } catch (err: any) {
                          setErrorMsg(err.message);
                        }
                        })
                      }
                    >
                      حساب الزكاة
                    </button>
                    <button
                      type="button"
                      className="btn btn-success"
                      disabled={approveReasons.length > 0 || guard.isBusy("zakat-approve")}
                      aria-describedby="zakat-approve-reason"
                      onClick={() =>
                        guard.run("zakat-approve", async () => {
                        clearMessages();
                        try {
                          await apiFetch(
                            "/api/zakat/approve/",
                            {
                              method: "POST",
                              body: JSON.stringify({ fiscal_year_id: Number(zakatFyId) }),
                            },
                            token
                          );
                          setSuccessMsg("تم اعتماد حساب الزكاة وتسوية التسبيقات.");
                          const updated = await apiFetch<any[]>("/api/zakat/", {}, token);
                          setZakatList(updated);
                          if (updated.length > 0) setSelectedZakatCard(updated[0]);
                        } catch (err: any) {
                          setErrorMsg(err.message);
                        }
                        })
                      }
                    >
                      اعتماد الزكاة
                    </button>
                  </div>
                  <SubmitReason id="zakat-calc-reason" reasons={calcReasons} />
                  <SubmitReason id="zakat-approve-reason" reasons={approveReasons} />
                {zakatArchiveWarning && (
                  <div className="alert-warning" role="status" style={{ marginTop: "0.75rem", marginBottom: 0 }}>
                    {zakatArchiveWarning}
                  </div>
                )}

                  {/* Mid-year Zakat Advance Registration */}
                  <div
                    className="form-row"
                    style={{
                      marginTop: "1rem",
                      paddingTop: "0.85rem",
                      borderTop: "1px solid var(--color-outline-variant)",
                    }}
                  >
                    <div className="form-field">
                      <label htmlFor="z-adv-sub">الشركة الفرعية الدافعة لتسبيق الزكاة</label>
                      <select
                        id="z-adv-sub"
                        value={zakatAdvSubId}
                        onChange={(e) => setZakatAdvSubId(e.target.value)}
                      >
                        {subsidiaries.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-field">
                      <label htmlFor="z-adv-amt">مبلغ تسبيق الزكاة (د.ج)</label>
                      <BudgetAmountInput
                        id="z-adv-amt"
                        ariaLabel="مبلغ تسبيق الزكاة"
                        value={zakatAdvAmount}
                        error={advAmountErr}
                        onChangeCanonical={(canonical, parseErr) => {
                          if (parseErr) {
                            setAdvAmountErr(parseErr);
                            return;
                          }
                          if (canonical.startsWith("-")) {
                            setZakatAdvAmount(canonical);
                            setAdvAmountErr("قيمة المبلغ لا يجوز أن تكون سالبة.");
                            return;
                          }
                          setZakatAdvAmount(canonical);
                          setAdvAmountErr("");
                        }}
                      />
                      {advAmountErr && <div className="field-error" role="alert">{advAmountErr}</div>}
                    </div>
                    <DateField
                      id="z-adv-date"
                      label="تاريخ الدفع"
                      value={zakatAdvDate}
                      onChange={setZakatAdvDate}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={!zakatAdvDate || isAdvSubArchived || Boolean(advAmountErr) || guard.isBusy("zakat-advance")}
                      aria-describedby="zakat-advance-reason"
                      onClick={() =>
                        guard.run("zakat-advance", async () => {
                        clearMessages();
                        try {
                          await apiFetch(
                            "/api/zakat/advances/",
                            {
                              method: "POST",
                              body: JSON.stringify({
                                fiscal_year_id: Number(zakatFyId),
                                payer_subsidiary_id: Number(zakatAdvSubId),
                                amount: zakatAdvAmount,
                                paid_on: zakatAdvDate,
                              }),
                            },
                            token
                          );
                          setSuccessMsg("تم تسجيل تسبيق الزكاة وتحديث بند تسبيقات الزكاة.");
                          const updated = await apiFetch<any[]>("/api/zakat/", {}, token);
                          setZakatList(updated);
                          if (updated.length > 0) setSelectedZakatCard(updated[0]);
                          await loadAdvances();
                        } catch (err: any) {
                          setErrorMsg(err.message);
                        }
                        })
                      }
                    >
                      تسجيل تسبيق زكاة
                    </button>
                  </div>
                  <SubmitReason id="zakat-advance-reason" reasons={advanceReasons} />
                </div>
              )}

              {/* Partner Zakat Breakdown Card matching النموذج التفاعلي.html */}
              {selectedZakatCard && (
                <div className="panel">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      borderBottom: "1px solid var(--color-outline-variant)",
                      paddingBottom: "0.65rem",
                      marginBottom: "1rem",
                      flexWrap: "wrap",
                    }}
                  >
                    <h3 style={{ margin: 0 }}>
                      بطاقة حساب الزكاة السنوية — الشريك: {selectedZakatCard.person_name} — السنة:{" "}
                      {selectedZakatCard.fiscal_year} (الإصدار {selectedZakatCard.version})
                    </h3>
                    <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                      <span
                        className={`badge ${
                          selectedZakatCard.status === "draft_incomplete"
                            ? "badge-incomplete"
                            : Number(selectedZakatCard.due || 0) > 0
                              ? "badge-approved"
                              : "badge-submitted"
                        }`}
                      >
                        {selectedZakatCard.status === "draft_incomplete"
                          ? "بانتظار اكتمال الميزانيات والنصاب"
                          : Number(selectedZakatCard.due || 0) > 0
                            ? "بلغ النصاب الشرعي"
                            : "دون النصاب"}
                      </span>
                      <StatusBadge status={selectedZakatCard.status} />
                    </div>
                  </div>

                  <div className="diff-grid">
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                      <div className="card">
                        <div className="card-title">
                          1. الأموال الخاصة للشريك (رأس المال + حصة النتيجة)
                        </div>
                        <div className="card-value">{formatDzd(selectedZakatCard.own_funds)}</div>
                      </div>
                      <div className="card">
                        <div className="card-title">
                          2. يُخصم: الحصة التناسبية من الأموال غير الزكوية (الاستثمارات الصافية +
                          تسبيق الكراء)
                        </div>
                        <div className="card-value" style={{ color: "#c53030" }}>
                          {formatDzd(-Number(selectedZakatCard.non_zakat_share || 0))}
                        </div>
                      </div>
                      <div className="card card-derived">
                        <div className="card-title">
                          🔒 صافي وعاء الزكاة للشريك (النصاب المرجعي:{" "}
                          {selectedZakatCard.nisab ? formatDzd(selectedZakatCard.nisab) : "غير محدد"})
                        </div>
                        <div className="card-value">{formatDzd(selectedZakatCard.base)}</div>
                      </div>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                      <div className="card">
                        <div className="card-title">إجمالي الزكاة المستحقة</div>
                        <div className="card-value">{formatDzd(selectedZakatCard.due)}</div>
                      </div>
                      <div className="card">
                        <div className="card-title">
                          يُخصم: نصيب الشريك من تسبيقات الزكاة والرصيد المرحّل
                        </div>
                        <div className="card-value">
                          {formatDzd(
                            Number(selectedZakatCard.advances_share || 0) +
                              Number(selectedZakatCard.carried_in || 0)
                          )}
                        </div>
                      </div>
                      <div
                        className="card"
                        style={{
                          background: "#c0ffd6",
                          borderColor: "var(--color-success)",
                          color: "#002111",
                        }}
                      >
                        <div className="card-title" style={{ color: "#002111" }}>
                          صافي الزكاة المتبقية على الشريك (أو الفائض المرحّل:{" "}
                          {formatDzd(selectedZakatCard.carried_out)})
                        </div>
                        <div className="card-value" style={{ color: "#002111" }}>
                          {formatDzd(selectedZakatCard.remaining)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="panel mobile-cards-panel">
                <h3>سجل تسبيقات الزكاة</h3>
                <DataTable
                  caption="تسبيقات الزكاة"
                  colSpan={4}
                  isEmpty={zakatAdvances.length === 0}
                  emptyMessage="لا توجد تسبيقات زكاة مسجلة بعد."
                  head={
                    <>
                      <th>الشركة الدافعة</th>
                      <th>السنة التجارية</th>
                      <th>المبلغ</th>
                      <th>تاريخ الدفع</th>
                    </>
                  }
                >
                  {zakatAdvances.map((adv) => (
                    <tr key={adv.id}>
                      <td data-label="الشركة الدافعة">
                        <strong>{adv.payer_subsidiary_name}</strong>
                      </td>
                      <td data-label="السنة التجارية">{adv.fiscal_year}</td>
                      <td data-label="المبلغ">{formatDzd(adv.amount)}</td>
                      <td data-label="تاريخ الدفع">{formatDate(adv.paid_on)}</td>
                    </tr>
                  ))}
                </DataTable>
              </div>

              <div className="panel mobile-cards-panel">
                <h3>سجل حسابات الزكاة للشركاء (انقر على أي سطر لعرض بطاقة تفصيل الوعاء)</h3>
                <DataTable caption="سجلات الزكاة" head={<>
                      <th>الشريك</th>
                      <th>السنة</th>
                      <th>الحالة</th>
                      <th>الأموال الخاصة</th>
                      <th>غير الزكوية</th>
                      <th>وعاء الزكاة</th>
                      <th>الزكاة المستحقة</th>
                      <th>التسبيقات</th>
                      <th>المتبقي (للعرض)</th>
                      <th>المرحَّل</th>

                  </>} colSpan={10}>
                    {zakatList.map((z) => (
                      <tr
                        key={z.id}
                        style={{ cursor: "pointer" }}
                        onClick={() => setSelectedZakatCard(z)}
                      >
                        <td data-label="الشريك">
                          <strong>{z.person_name}</strong>
                        </td>
                        <td data-label="السنة">{z.fiscal_year}</td>
                        <td data-label="الحالة">
                          <StatusBadge status={z.status} />
                        </td>
                        <td data-label="الأموال الخاصة">{formatDzd(z.own_funds)}</td>
                        <td data-label="غير الزكوية">{formatDzd(z.non_zakat_share)}</td>
                        <td data-label="وعاء الزكاة">{formatDzd(z.base)}</td>
                        <td data-label="الزكاة المستحقة">{formatDzd(z.due)}</td>
                        <td data-label="التسبيقات">{formatDzd(z.advances_share)}</td>
                        <td data-label="المتبقي">{formatDzd(z.remaining)}</td>
                        <td data-label="المرحَّل">{formatDzd(z.carried_out)}</td>
                      </tr>
                    ))}

                </DataTable>
              </div>
            </div>
  );
};
