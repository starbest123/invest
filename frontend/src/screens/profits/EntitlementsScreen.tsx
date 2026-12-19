import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  formatDzd,
  ReasonDialog,
  SubmitReason,
} from "../../components/SharedComponents";
import { BudgetAmountInput } from "../../components/BudgetAmountInput";
import { DateField } from "../../components/DateField";
import { formatDate } from "../../utils/format";
import { DataTable } from "../../components/DataTable";
import { useDialogA11y } from "../../hooks/useDialogA11y";
import { Amount, LtrBdi } from "../../components/ui/Bdi";
import { StatusIcon } from "../../components/ui/AlertIcon";

export interface EntitlementsScreenProps {
  guard: SubmitGuard;
  isAdmin: boolean;
  entitlements: any[];
  filterDistributionId?: string | null;
  onClearDistributionFilter?: () => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  choiceEntId: string;
  setChoiceEntId: React.Dispatch<React.SetStateAction<string>>;
  choiceWithdraw: string;
  setChoiceWithdraw: React.Dispatch<React.SetStateAction<string>>;
  choiceReinvest: string;
  setChoiceReinvest: React.Dispatch<React.SetStateAction<string>>;
  clearMessages: () => void;
  token: string | null;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setEntitlements: React.Dispatch<React.SetStateAction<any[]>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  payAmount: string;
  setPayAmount: React.Dispatch<React.SetStateAction<string>>;
  payDate: string;
  setPayDate: React.Dispatch<React.SetStateAction<string>>;
  payEntId: string;
  setPayEntId: React.Dispatch<React.SetStateAction<string>>;
  reversePaymentTarget: any;
  setReversePaymentTarget: React.Dispatch<React.SetStateAction<any>>;
  reversePaymentReason: string;
  setReversePaymentReason: React.Dispatch<React.SetStateAction<string>>;
}

export const EntitlementsScreen: React.FC<EntitlementsScreenProps> = ({
  guard,
  isAdmin,
  entitlements,
  clearMessages,
  token,
  setSuccessMsg,
  setEntitlements,
  setErrorMsg,
  payDate,
  reversePaymentTarget,
  setReversePaymentTarget,
  reversePaymentReason,
  setReversePaymentReason,
  filterDistributionId = null,
  onClearDistributionFilter,
  loading = false,
  error = null,
  onRetry,
}) => {
  const [choiceModalEnt, setChoiceModalEnt] = React.useState<any | null>(null);
  const [modalWithdraw, setModalWithdraw] = React.useState("");
  const [modalReinvest, setModalReinvest] = React.useState("");
  const [modalWithdrawErr, setModalWithdrawErr] = React.useState("");
  const [modalReinvestErr, setModalReinvestErr] = React.useState("");
  const [choiceApiErr, setChoiceApiErr] = React.useState("");

  const [payModalEnt, setPayModalEnt] = React.useState<any | null>(null);
  const [modalPayAmt, setModalPayAmt] = React.useState("");
  const [modalPayDate, setModalPayDate] = React.useState(payDate);
  const [modalPayMethod, setModalPayMethod] = React.useState("تحويل بنكي");
  const [modalPayErr, setModalPayErr] = React.useState("");
  const [payApiErr, setPayApiErr] = React.useState("");

  const choiceBusy = Boolean(
    choiceModalEnt && guard.isBusy(`entitlement-choice-${choiceModalEnt.id}`)
  );
  const payBusy = Boolean(
    payModalEnt && guard.isBusy(`payment-create-${payModalEnt.id}`)
  );
  const choiceDialogRef = useDialogA11y(
    Boolean(choiceModalEnt),
    () => setChoiceModalEnt(null),
    choiceBusy
  );
  const payDialogRef = useDialogA11y(
    Boolean(payModalEnt),
    () => setPayModalEnt(null),
    payBusy
  );

  const visibleEntitlements = filterDistributionId
    ? entitlements.filter((e) => String(e.distribution_id ?? "") === filterDistributionId)
    : entitlements;

  const summaryTotalEntitled = visibleEntitlements.reduce(
    (s, e) => s + Number(e.amount || 0),
    0
  );
  const summaryTotalPaid = visibleEntitlements.reduce(
    (s, e) => s + Number(e.paid || 0),
    0
  );
  const summaryTotalReinvested = visibleEntitlements.reduce(
    (s, e) => s + Number(e.reinvested || 0),
    0
  );
  const summaryTotalRemaining = visibleEntitlements.reduce(
    (s, e) => s + Number(e.remaining || 0),
    0
  );
  const summaryTotalDebts = visibleEntitlements.reduce(
    (s, e) => s + Number(e.partner_debt || 0),
    0
  );
  const hasNegativeOrDebt = visibleEntitlements.some(
    (e) => Number(e.amount || 0) < 0 || Number(e.partner_debt || 0) > 0
  );

  const modalWNum = Number(modalWithdraw || 0);
  const modalRNum = Number(modalReinvest || 0);
  const modalChoiceRem = Number(choiceModalEnt?.remaining || 0);
  const modalChoiceZeroBoth = modalWNum <= 0 && modalRNum <= 0;
  const modalChoiceExceeds = modalWNum + modalRNum > modalChoiceRem + 0.0001;

  const modalPayNum = Number(modalPayAmt || 0);
  const modalPayRem = Number(payModalEnt?.remaining || 0);
  const modalPayInvalidAmt = modalPayNum <= 0;
  const modalPayExceeds = modalPayNum > modalPayRem + 0.0001;

  const openChoiceModal = (e: any) => {
    clearMessages();
    setChoiceModalEnt(e);
    setModalWithdraw(String(e.remaining ?? "0"));
    setModalReinvest("");
    setModalWithdrawErr("");
    setModalReinvestErr("");
    setChoiceApiErr("");
  };

  const openPayModal = (e: any) => {
    clearMessages();
    setPayModalEnt(e);
    setModalPayAmt(String(e.remaining ?? "0"));
    setModalPayDate(payDate);
    setModalPayMethod("تحويل بنكي");
    setModalPayErr("");
    setPayApiErr("");
  };

  return (
    <div className="screen-stack">
      <div className="page-header">
        <div>
          <h1>الاستحقاقات والمدفوعات</h1>
          <p className="page-subtitle">
            توجيه استحقاقات الشركاء بين السحب النقدي وإعادة الضخ في رأس المال وتسجيل
            المدفوعات الفعلية
          </p>
        </div>
      </div>

      {filterDistributionId && (
        <div className="alert-info profits-inline-banner" role="status">
          <span className="profits-inline-banner-body">
            <StatusIcon tone="info" />
            <span>
              عرض استحقاقات التوزيع المحدد فقط ({visibleEntitlements.length} استحقاق).
            </span>
          </span>
          {onClearDistributionFilter && (
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={onClearDistributionFilter}
            >
              عرض كل الاستحقاقات
            </button>
          )}
        </div>
      )}

      <div className="panel entitlements-cards-panel ent-table-panel">
        <div className="ent-panel-head">
          <h2 className="profits-panel-heading" style={{ margin: 0 }}>
            جدول الاستحقاقات
          </h2>
          {visibleEntitlements.length > 0 && (
            <div className="ent-summary-strip">
              <span className="badge badge-draft ent-summary-chip">
                إجمالي المستحق: <Amount value={summaryTotalEntitled} />
              </span>
              <span className="badge badge-draft ent-summary-chip">
                المدفوع: <Amount value={summaryTotalPaid} />
              </span>
              <span className="badge badge-draft ent-summary-chip">
                المُعاد ضخه: <Amount value={summaryTotalReinvested} />
              </span>
              <span className="badge badge-approved ent-summary-chip">
                <StatusIcon tone="success" size={14} />
                <span>
                  المتبقي القابل للسحب: <Amount value={summaryTotalRemaining} />
                </span>
              </span>
              {summaryTotalDebts > 0 && (
                <span className="badge badge-loss ent-summary-chip">
                  <StatusIcon tone="error" size={14} />
                  <span>
                    ديون على الشركاء: <Amount value={summaryTotalDebts} />
                  </span>
                </span>
              )}
            </div>
          )}
        </div>

        {hasNegativeOrDebt && (
          <div className="alert-info dist-alert-row" role="note" style={{ marginBottom: "0.75rem" }}>
            <StatusIcon tone="info" />
            <span>
              تُجرى مقاصة الاستحقاقات السالبة (فروق النسخة التصحيحية وتسويات تسبيق الزكاة) ضمن
              نفس الشريك والشركة الفرعية والسنة التجارية؛ وما زاد على المتبقي القابل للسحب يبقى
              ديناً مستحقاً على الشريك.
            </span>
          </div>
        )}

        <DataTable
          caption="استحقاقات الشركاء"
          loading={loading}
          error={error}
          onRetry={onRetry}
          emptyMessage="لا توجد استحقاقات مسجلة حالياً ضمن نطاق العرض."
          head={
            <>
              <th>الشريك</th>
              <th>الشركة</th>
              <th>السنة</th>
              <th>المصدر</th>
              <th>النوع</th>
              <th>المستحق</th>
              <th>المدفوع</th>
              <th>المُعاد ضخه</th>
              <th>المتبقي</th>
              <th>موعد السحب</th>
              {isAdmin && <th>الإجراءات</th>}
            </>
          }
          colSpan={isAdmin ? 11 : 10}
        >
          {visibleEntitlements.map((e) => {
            const daysLeft = e.deadline
              ? Math.ceil(
                  (new Date(`${e.deadline}T00:00:00`).getTime() - Date.now()) /
                    86400000
                )
              : null;
            const remNum = Number(e.remaining || 0);
            const amtNum = Number(e.amount || 0);
            const debtNum = Number(e.partner_debt || 0);
            return (
              <tr key={e.id}>
                <td data-label="الشريك">
                  <strong>{e.participant_name}</strong>
                </td>
                <td data-label="الشركة">{e.subsidiary_name || "—"}</td>
                <td data-label="السنة">
                  <LtrBdi>{e.fiscal_year}</LtrBdi>
                </td>
                <td data-label="المصدر">
                  <span
                    className={`badge ${
                      e.component === "effort" ? "badge-submitted" : "badge-draft"
                    }`}
                  >
                    {e.component === "effort"
                      ? "جهد"
                      : e.component === "money"
                        ? "مال"
                        : "—"}
                  </span>
                </td>
                <td data-label="النوع">{e.kind_display}</td>
                <td data-label="المستحق">
                  <div className="ent-amount-cell">
                    <span className={amtNum < 0 ? "ent-amount-negative" : undefined}>
                      <Amount value={e.amount} />
                    </span>
                    {amtNum < 0 && debtNum > 0 && (
                      <span className="ent-subnote ent-subnote-error">
                        <StatusIcon tone="error" size={14} />
                        <span>استحقاق سالب — بقي منه دين على الشريك</span>
                      </span>
                    )}
                    {amtNum < 0 && debtNum === 0 && (
                      <span className="ent-subnote ent-subnote-info">
                        <StatusIcon tone="info" size={14} />
                        <span>استحقاق سالب — مُقاصّ ضمن نفس الشركة والسنة</span>
                      </span>
                    )}
                  </div>
                </td>
                <td data-label="المدفوع">
                  <Amount value={e.paid} />
                </td>
                <td data-label="المُعاد ضخه">
                  <Amount value={e.reinvested} />
                </td>
                <td data-label="المتبقي">
                  {debtNum > 0 ? (
                    <span className="badge badge-loss ent-badge-inline">
                      <StatusIcon tone="error" size={14} />
                      <span>
                        دين عليه: <Amount value={debtNum} />
                      </span>
                    </span>
                  ) : (
                    <strong>
                      <Amount value={e.remaining} />
                    </strong>
                  )}
                </td>
                <td data-label="موعد السحب">
                  <div className="ent-deadline-cell">
                    <LtrBdi>{formatDate(e.deadline)}</LtrBdi>
                    {daysLeft !== null && remNum > 0 && (
                      <span
                        className={`badge ent-badge-inline ${
                          daysLeft <= 0
                            ? "badge-incomplete"
                            : daysLeft <= 30
                              ? "badge-submitted"
                              : "badge-draft"
                        }`}
                      >
                        {daysLeft <= 0 && <StatusIcon tone="warning" size={14} />}
                        <span>
                          {daysLeft <= 0 ? "انتهت المهلة" : `متبقي ${daysLeft} يوماً`}
                        </span>
                      </span>
                    )}
                  </div>
                </td>
                {isAdmin && (
                  <td data-label="الإجراءات" data-export-ignore="true">
                    {remNum > 0 ? (
                      <div className="ent-action-row">
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => openChoiceModal(e)}
                        >
                          توجيه
                        </button>
                        <button
                          type="button"
                          className="btn btn-small"
                          onClick={() => openPayModal(e)}
                        >
                          دفع
                        </button>
                      </div>
                    ) : debtNum > 0 ? (
                      <div className="ent-status-stack">
                        <span className="badge badge-loss ent-badge-inline">
                          <StatusIcon tone="error" size={14} />
                          <span>دين على الشريك</span>
                        </span>
                        <span className="ent-status-caption">مستحق عليه</span>
                      </div>
                    ) : amtNum < 0 ? (
                      <div className="ent-status-stack">
                        <span className="badge badge-info-soft ent-badge-inline">
                          <StatusIcon tone="info" size={14} />
                          <span>مُقاصّ</span>
                        </span>
                        <span className="ent-status-caption">
                          خُصم من استحقاقات نفس الشركة والسنة
                        </span>
                      </div>
                    ) : (
                      <span className="muted">مسوّى</span>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </DataTable>
      </div>

      {/* Inline Choice Modal per Entitlement */}
      {choiceModalEnt && (
        <div
          className="detail-modal-backdrop"
          role="presentation"
          onClick={() => !choiceBusy && setChoiceModalEnt(null)}
        >
          <div
            ref={choiceDialogRef}
            className="detail-modal-card wizard-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="توجيه الاستحقاق"
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="detail-modal-header">
              <div>
                <h2 className="profits-panel-heading" style={{ margin: 0 }}>
                  توجيه استحقاق — {choiceModalEnt.participant_name} (
                  {choiceModalEnt.component === "effort"
                    ? "جهد"
                    : choiceModalEnt.component === "money"
                      ? "مال"
                      : choiceModalEnt.kind_display}
                  )
                </h2>
                <div className="muted">
                  سنة <LtrBdi>{choiceModalEnt.fiscal_year}</LtrBdi> — المتبقي:{" "}
                  <Amount value={choiceModalEnt.remaining} />
                </div>
              </div>
              <button
                type="button"
                className="filters-close-btn"
                disabled={choiceBusy}
                onClick={() => setChoiceModalEnt(null)}
                aria-label="إغلاق"
              >
                ✕
              </button>
            </div>
            {choiceApiErr && (
              <div className="alert-error modal-inline-error dist-alert-row" role="alert">
                <StatusIcon tone="error" />
                <span>{choiceApiErr}</span>
              </div>
            )}
            <div className="quick-choice-bar">
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => {
                  setModalWithdraw(String(choiceModalEnt.remaining ?? "0"));
                  setModalReinvest("0");
                  setModalWithdrawErr("");
                  setModalReinvestErr("");
                }}
              >
                سحب كامل المتبقي
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-small"
                disabled={choiceModalEnt.subsidiary_is_active === false}
                onClick={() => {
                  setModalWithdraw("0");
                  setModalReinvest(String(choiceModalEnt.remaining ?? "0"));
                  setModalWithdrawErr("");
                  setModalReinvestErr("");
                }}
              >
                إعادة ضخ كامل المتبقي
              </button>
            </div>
            <div className="form-row">
              <div className="form-field">
                <label htmlFor="modal-choice-withdraw">سحب نقدي (د.ج)</label>
                <BudgetAmountInput
                  id="modal-choice-withdraw"
                  ariaLabel="سحب نقدي"
                  value={modalWithdraw}
                  error={modalWithdrawErr}
                  onChangeCanonical={(canonical, parseErr) => {
                    if (parseErr) {
                      setModalWithdrawErr(parseErr);
                      return;
                    }
                    if (canonical.startsWith("-")) {
                      setModalWithdraw(canonical);
                      setModalWithdrawErr("قيمة المبلغ لا يجوز أن تكون سالبة.");
                      return;
                    }
                    setModalWithdraw(canonical);
                    setModalWithdrawErr("");
                  }}
                />
                {modalWithdrawErr && (
                  <div className="field-error" role="alert">
                    {modalWithdrawErr}
                  </div>
                )}
              </div>
              <div className="form-field">
                <label htmlFor="modal-choice-reinvest">إعادة ضخ في رأس المال (د.ج)</label>
                <BudgetAmountInput
                  id="modal-choice-reinvest"
                  ariaLabel="إعادة ضخ في رأس المال"
                  value={modalReinvest}
                  disabled={choiceModalEnt.subsidiary_is_active === false}
                  error={modalReinvestErr}
                  onChangeCanonical={(canonical, parseErr) => {
                    if (parseErr) {
                      setModalReinvestErr(parseErr);
                      return;
                    }
                    if (canonical.startsWith("-")) {
                      setModalReinvest(canonical);
                      setModalReinvestErr("قيمة المبلغ لا يجوز أن تكون سالبة.");
                      return;
                    }
                    setModalReinvest(canonical);
                    setModalReinvestErr("");
                  }}
                />
                {choiceModalEnt.subsidiary_is_active === false && (
                  <div className="ent-archived-note">
                    <StatusIcon tone="warning" size={14} />
                    <span>الشركة مؤرشفة — إعادة الضخ ممنوعة، السحب النقدي متاح فقط.</span>
                  </div>
                )}
                {modalReinvestErr && (
                  <div className="field-error" role="alert">
                    {modalReinvestErr}
                  </div>
                )}
              </div>
            </div>
            {(modalChoiceExceeds || modalChoiceZeroBoth) && (
              <div
                className="field-error dist-alert-row"
                role="alert"
                style={{ marginBottom: "0.75rem" }}
              >
                <StatusIcon tone="error" size={16} />
                <span>
                  {modalChoiceExceeds
                    ? `مجموع السحب وإعادة الضخ يتجاوز المتبقي (${formatDzd(choiceModalEnt.remaining)}).`
                    : "أدخل مبلغاً أكبر من الصفر للسحب أو لإعادة الضخ."}
                </span>
              </div>
            )}
            <div className="detail-modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={choiceBusy}
                onClick={() => setChoiceModalEnt(null)}
              >
                إلغاء
              </button>
              <button
                type="button"
                className="btn"
                disabled={
                  Boolean(modalWithdrawErr) ||
                  Boolean(modalReinvestErr) ||
                  modalChoiceZeroBoth ||
                  modalChoiceExceeds ||
                  choiceBusy
                }
                onClick={() =>
                  guard.run(`entitlement-choice-${choiceModalEnt.id}`, async () => {
                    clearMessages();
                    setChoiceApiErr("");
                    try {
                      await apiFetch(
                        `/api/entitlements/${choiceModalEnt.id}/choice/`,
                        {
                          method: "POST",
                          body: JSON.stringify({
                            withdraw_amount: modalWithdraw || "0",
                            reinvest_amount: modalReinvest || "0",
                          }),
                        },
                        token
                      );
                      setSuccessMsg("تم تسجيل اختيار الشريك (سحب / إعادة ضخ) بنجاح.");
                      setChoiceModalEnt(null);
                      setEntitlements(await apiFetch("/api/entitlements/", {}, token));
                    } catch (err: any) {
                      setChoiceApiErr(err?.message || "تعذر حفظ التوجيه.");
                    }
                  })
                }
              >
                {choiceBusy ? "جارٍ الحفظ..." : "تأكيد التوجيه"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Pay Modal per Entitlement */}
      {payModalEnt && (
        <div
          className="detail-modal-backdrop"
          role="presentation"
          onClick={() => !payBusy && setPayModalEnt(null)}
        >
          <div
            ref={payDialogRef}
            className="detail-modal-card wizard-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="دفع استحقاق"
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="detail-modal-header">
              <div>
                <h2 className="profits-panel-heading" style={{ margin: 0 }}>
                  دفع استحقاق — {payModalEnt.participant_name} (
                  {payModalEnt.component === "effort"
                    ? "جهد"
                    : payModalEnt.component === "money"
                      ? "مال"
                      : payModalEnt.kind_display}
                  )
                </h2>
                <div className="muted">
                  سنة <LtrBdi>{payModalEnt.fiscal_year}</LtrBdi> — المتبقي:{" "}
                  <Amount value={payModalEnt.remaining} />
                </div>
              </div>
              <button
                type="button"
                className="filters-close-btn"
                disabled={payBusy}
                onClick={() => setPayModalEnt(null)}
                aria-label="إغلاق"
              >
                ✕
              </button>
            </div>
            {payApiErr && (
              <div className="alert-error modal-inline-error dist-alert-row" role="alert">
                <StatusIcon tone="error" />
                <span>{payApiErr}</span>
              </div>
            )}
            <div className="form-row">
              <div className="form-field">
                <label htmlFor="modal-pay-amount">مبلغ الدفعة (د.ج)</label>
                <BudgetAmountInput
                  id="modal-pay-amount"
                  ariaLabel="مبلغ الدفعة في النافذة"
                  value={modalPayAmt}
                  error={modalPayErr}
                  onChangeCanonical={(canonical, parseErr) => {
                    if (parseErr) {
                      setModalPayErr(parseErr);
                      return;
                    }
                    if (canonical.startsWith("-")) {
                      setModalPayAmt(canonical);
                      setModalPayErr("قيمة المبلغ لا يجوز أن تكون سالبة.");
                      return;
                    }
                    setModalPayAmt(canonical);
                    setModalPayErr("");
                  }}
                />
                {modalPayErr && (
                  <div className="field-error" role="alert">
                    {modalPayErr}
                  </div>
                )}
              </div>
              <DateField
                id="modal-pay-date"
                label="تاريخ الدفع"
                value={modalPayDate}
                onChange={setModalPayDate}
              />
              <div className="form-field">
                <label htmlFor="modal-pay-method">طريقة الدفع</label>
                <select
                  id="modal-pay-method"
                  value={modalPayMethod}
                  onChange={(ev) => setModalPayMethod(ev.target.value)}
                >
                  <option value="تحويل بنكي">تحويل بنكي</option>
                  <option value="نقداً">نقداً</option>
                  <option value="شيك">شيك</option>
                  <option value="مقاصة داخلية">مقاصة داخلية</option>
                </select>
              </div>
            </div>
            {(modalPayExceeds || (modalPayInvalidAmt && !modalPayErr)) && (
              <div
                className="field-error dist-alert-row"
                role="alert"
                style={{ marginBottom: "0.75rem" }}
              >
                <StatusIcon tone="error" size={16} />
                <span>
                  {modalPayExceeds
                    ? `مبلغ الدفعة يتجاوز المتبقي (${formatDzd(payModalEnt.remaining)}).`
                    : "أدخل مبلغ دفعة أكبر من الصفر."}
                </span>
              </div>
            )}
            <div className="detail-modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={payBusy}
                onClick={() => setPayModalEnt(null)}
              >
                إلغاء
              </button>
              <button
                type="button"
                className="btn"
                aria-describedby="modal-payment-save-reason"
                disabled={
                  !modalPayDate ||
                  Boolean(modalPayErr) ||
                  modalPayInvalidAmt ||
                  modalPayExceeds ||
                  payBusy
                }
                onClick={() =>
                  guard.run(`payment-create-${payModalEnt.id}`, async () => {
                    clearMessages();
                    setPayApiErr("");
                    try {
                      await apiFetch(
                        "/api/payments/",
                        {
                          method: "POST",
                          body: JSON.stringify({
                            entitlement_id: Number(payModalEnt.id),
                            amount: modalPayAmt,
                            paid_on: modalPayDate,
                            method: modalPayMethod,
                          }),
                        },
                        token
                      );
                      setSuccessMsg("تم تسجيل الدفعة بنجاح.");
                      setPayModalEnt(null);
                      setEntitlements(await apiFetch("/api/entitlements/", {}, token));
                    } catch (err: any) {
                      setPayApiErr(err?.message || "تعذر تسجيل الدفعة.");
                    }
                  })
                }
              >
                {payBusy ? "جارٍ التسجيل..." : "تأكيد الدفع"}
              </button>
            </div>
            <SubmitReason
              id="modal-payment-save-reason"
              reasons={modalPayDate ? [] : ["أدخل تاريخ الدفع."]}
            />
          </div>
        </div>
      )}

      {reversePaymentTarget && (
        <ReasonDialog
          title={`عكس الدفعة #${reversePaymentTarget.id} (${formatDzd(reversePaymentTarget.amount)})`}
          reason={reversePaymentReason}
          onChangeReason={setReversePaymentReason}
          onCancel={() => {
            setReversePaymentTarget(null);
            setReversePaymentReason("");
          }}
          isBusy={guard.isBusy(`payment-reverse-${reversePaymentTarget.id}`)}
          onConfirm={() =>
            guard.run(`payment-reverse-${reversePaymentTarget.id}`, async () => {
              clearMessages();
              try {
                await apiFetch(
                  `/api/payments/${reversePaymentTarget.id}/reverse/`,
                  {
                    method: "POST",
                    body: JSON.stringify({ reason: reversePaymentReason }),
                  },
                  token
                );
                setSuccessMsg("تم عكس الدفعة بنجاح.");
                setReversePaymentTarget(null);
                setReversePaymentReason("");
                setEntitlements(await apiFetch("/api/entitlements/", {}, token));
              } catch (err: any) {
                setErrorMsg(err.message);
              }
            })
          }
        />
      )}

      <div className="panel entitlements-cards-panel ent-table-panel">
        <h2 className="profits-panel-heading">سجل الدفعات المسددة التفصيلي</h2>
        <DataTable
          caption="دفعات الاستحقاقات"
          loading={loading}
          error={error}
          onRetry={onRetry}
          emptyMessage="لا توجد دفعات مسجلة حتى الآن."
          head={
            <>
              <th>الشريك</th>
              <th>السنة</th>
              <th>المبلغ</th>
              <th>تاريخ الدفع</th>
              <th>الطريقة</th>
              <th>الحالة</th>
              {isAdmin && <th>الإجراء</th>}
            </>
          }
          colSpan={isAdmin ? 7 : 6}
        >
          {visibleEntitlements.flatMap((e) =>
            (e.payments || []).map((p: any) => {
              const pAmt = Number(p.amount || 0);
              return (
                <tr key={p.id}>
                  <td data-label="الشريك">
                    <strong>{e.participant_name}</strong>
                  </td>
                  <td data-label="السنة">
                    <LtrBdi>{e.fiscal_year}</LtrBdi>
                  </td>
                  <td data-label="المبلغ">
                    <span className={pAmt < 0 ? "ent-amount-negative" : undefined}>
                      <Amount value={p.amount} />
                    </span>
                  </td>
                  <td data-label="تاريخ الدفع">
                    <LtrBdi>{formatDate(p.paid_on)}</LtrBdi>
                  </td>
                  <td data-label="الطريقة">{p.method || "—"}</td>
                  <td data-label="الحالة">
                    {p.reverses_id ? (
                      <span className="badge badge-loss ent-badge-inline">
                        <StatusIcon tone="error" size={14} />
                        <span>قيد عكسي</span>
                      </span>
                    ) : p.is_reversed ? (
                      <span className="badge badge-superseded ent-badge-inline">
                        <StatusIcon tone="warning" size={14} />
                        <span>معكوسة</span>
                      </span>
                    ) : (
                      <span className="badge badge-approved ent-badge-inline">
                        <StatusIcon tone="success" size={14} />
                        <span>مسددة</span>
                      </span>
                    )}
                  </td>
                  {isAdmin && (
                    <td data-label="الإجراء" data-export-ignore="true">
                      {!p.is_reversed && pAmt > 0 && (
                        <div className="ent-status-stack">
                          <button
                            type="button"
                            className="btn btn-danger-outline btn-small"
                            disabled={e.subsidiary_is_active === false}
                            title={
                              e.subsidiary_is_active === false
                                ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً"
                                : undefined
                            }
                            onClick={() => {
                              setReversePaymentTarget(p);
                              setReversePaymentReason("");
                            }}
                          >
                            عكس دفعة
                          </button>
                          {e.subsidiary_is_active === false && (
                            <div className="ent-archived-note">
                              <StatusIcon tone="warning" size={14} />
                              <span>الشركة مؤرشفة — ألغِ الأرشفة أولاً</span>
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              );
            })
          )}
        </DataTable>
      </div>
    </div>
  );
};
