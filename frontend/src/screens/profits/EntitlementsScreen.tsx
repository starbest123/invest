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

export interface EntitlementsScreenProps {
  guard: SubmitGuard;
  isAdmin: boolean;
  entitlements: any[];
  filterDistributionId?: string | null;
  onClearDistributionFilter?: () => void;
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
  choiceEntId,
  setChoiceEntId,
  choiceWithdraw,
  setChoiceWithdraw,
  choiceReinvest,
  setChoiceReinvest,
  clearMessages,
  token,
  setSuccessMsg,
  setEntitlements,
  setErrorMsg,
  payAmount,
  setPayAmount,
  payDate,
  setPayDate,
  payEntId,
  setPayEntId,
  reversePaymentTarget,
  setReversePaymentTarget,
  reversePaymentReason,
  setReversePaymentReason,
  filterDistributionId = null,
  onClearDistributionFilter,
}) => {
  const [choiceModalEnt, setChoiceModalEnt] = React.useState<any | null>(null);
  const [modalWithdraw, setModalWithdraw] = React.useState("");
  const [modalReinvest, setModalReinvest] = React.useState("");
  const [modalWithdrawErr, setModalWithdrawErr] = React.useState("");
  const [modalReinvestErr, setModalReinvestErr] = React.useState("");

  const [payModalEnt, setPayModalEnt] = React.useState<any | null>(null);
  const [modalPayAmt, setModalPayAmt] = React.useState("");
  const [modalPayDate, setModalPayDate] = React.useState(payDate);
  const [modalPayErr, setModalPayErr] = React.useState("");

  const visibleEntitlements = filterDistributionId
    ? entitlements.filter((e) => String(e.distribution_id ?? "") === filterDistributionId)
    : entitlements;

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
  };

  const openPayModal = (e: any) => {
    clearMessages();
    setPayModalEnt(e);
    setModalPayAmt(String(e.remaining ?? "0"));
    setModalPayDate(payDate);
    setModalPayErr("");
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>الاستحقاقات والمدفوعات</h2>
          <p className="page-subtitle">
            توجيه استحقاقات الشركاء بين السحب النقدي وإعادة الضخ في رأس المال وتسجيل
            المدفوعات الفعلية
          </p>
        </div>
      </div>

      {filterDistributionId && (
        <div
          className="alert-info"
          style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}
        >
          <span>عرض استحقاقات التوزيع المحدد فقط ({visibleEntitlements.length} استحقاق).</span>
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

      <div className="panel entitlements-cards-panel">
        <h3>جدول الاستحقاقات</h3>
        <DataTable caption="استحقاقات الشركاء" head={<>
              <th>الشريك</th>
              <th>السنة</th>
              <th>المصدر</th>
              <th>النوع</th>
              <th>المستحق</th>
              <th>المدفوع</th>
              <th>المُعاد ضخه</th>
              <th>المتبقي</th>
              <th>موعد السحب</th>
              {isAdmin && <th>الإجراءات</th>}

          </>} colSpan={isAdmin ? 10 : 9}>
            {visibleEntitlements.map((e) => {
              const daysLeft = e.deadline
                ? Math.ceil(
                    (new Date(`${e.deadline}T00:00:00`).getTime() - Date.now()) /
                      86400000
                  )
                : null;
              const remNum = Number(e.remaining || 0);
              return (
                <tr key={e.id}>
                  <td data-label="الشريك">
                    <strong>{e.participant_name}</strong>
                  </td>
                  <td data-label="السنة">{e.fiscal_year}</td>
                  <td data-label="المصدر">
                    <span className="badge badge-draft">
                      {e.component === "effort"
                        ? "جهد"
                        : e.component === "money"
                          ? "مال"
                          : "—"}
                    </span>
                  </td>
                  <td data-label="النوع">{e.kind_display}</td>
                  <td data-label="المستحق">{formatDzd(e.amount)}</td>
                  <td data-label="المدفوع">{formatDzd(e.paid)}</td>
                  <td data-label="المُعاد ضخه">{formatDzd(e.reinvested)}</td>
                  <td data-label="المتبقي">
                    <strong>{formatDzd(e.remaining)}</strong>
                  </td>
                  <td data-label="موعد السحب">
                    <div>{formatDate(e.deadline)}</div>
                    {daysLeft !== null && remNum > 0 && (
                      <span
                        className={`badge ${
                          daysLeft <= 0
                            ? "badge-incomplete"
                            : daysLeft <= 30
                              ? "badge-submitted"
                              : "badge-draft"
                        }`}
                        style={{ marginTop: "0.2rem" }}
                      >
                        {daysLeft <= 0 ? "انتهت المهلة" : `متبقي ${daysLeft} يوماً`}
                      </span>
                    )}
                  </td>
                  {isAdmin && (
                    <td data-label="الإجراءات">
                      {remNum > 0 ? (
                        <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-small"
                            onClick={() => openChoiceModal(e)}
                          >
                            توجيه
                          </button>
                          <button
                            type="button"
                            className="btn btn-success btn-small"
                            onClick={() => openPayModal(e)}
                          >
                            دفع
                          </button>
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
          onClick={() => !guard.isBusy(`entitlement-choice-${choiceModalEnt.id}`) && setChoiceModalEnt(null)}
        >
          <div
            className="detail-modal-card wizard-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="توجيه الاستحقاق"
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="detail-modal-header">
              <div>
                <h3 style={{ margin: 0 }}>
                  توجيه استحقاق — {choiceModalEnt.participant_name} (
                  {choiceModalEnt.component === "effort" ? "جهد" : choiceModalEnt.component === "money" ? "مال" : choiceModalEnt.kind_display})
                </h3>
                <div className="muted">
                  سنة {choiceModalEnt.fiscal_year} — المتبقي: {formatDzd(choiceModalEnt.remaining)}
                </div>
              </div>
              <button
                type="button"
                className="filters-close-btn"
                onClick={() => setChoiceModalEnt(null)}
                aria-label="إغلاق"
              >
                ✕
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
                {modalWithdrawErr && <div className="field-error" role="alert">{modalWithdrawErr}</div>}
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
                  <div className="muted" style={{ fontSize: "0.78rem", marginTop: "0.2rem" }}>
                    الشركة مؤرشفة — إعادة الضخ ممنوعة، السحب النقدي متاح فقط.
                  </div>
                )}
                {modalReinvestErr && <div className="field-error" role="alert">{modalReinvestErr}</div>}
              </div>
            </div>
            {(modalChoiceExceeds || modalChoiceZeroBoth) && (
              <div className="field-error" role="alert" style={{ marginBottom: "0.75rem" }}>
                {modalChoiceExceeds
                  ? `مجموع السحب وإعادة الضخ يتجاوز المتبقي (${formatDzd(choiceModalEnt.remaining)}).`
                  : "أدخل مبلغاً أكبر من الصفر للسحب أو لإعادة الضخ."}
              </div>
            )}
            <div className="detail-modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={guard.isBusy(`entitlement-choice-${choiceModalEnt.id}`)}
                onClick={() => setChoiceModalEnt(null)}
              >
                إلغاء
              </button>
              <button
                type="button"
                className="btn btn-success"
                disabled={
                  Boolean(modalWithdrawErr) ||
                  Boolean(modalReinvestErr) ||
                  modalChoiceZeroBoth ||
                  modalChoiceExceeds ||
                  guard.isBusy(`entitlement-choice-${choiceModalEnt.id}`)
                }
                onClick={() =>
                  guard.run(`entitlement-choice-${choiceModalEnt.id}`, async () => {
                    clearMessages();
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
                      setErrorMsg(err.message);
                    }
                  })
                }
              >
                {guard.isBusy(`entitlement-choice-${choiceModalEnt.id}`) ? "جارٍ الحفظ..." : "تأكيد التوجيه"}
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
          onClick={() => !guard.isBusy(`payment-create-${payModalEnt.id}`) && setPayModalEnt(null)}
        >
          <div
            className="detail-modal-card wizard-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="دفع استحقاق"
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="detail-modal-header">
              <div>
                <h3 style={{ margin: 0 }}>
                  دفع استحقاق — {payModalEnt.participant_name} (
                  {payModalEnt.component === "effort" ? "جهد" : payModalEnt.component === "money" ? "مال" : payModalEnt.kind_display})
                </h3>
                <div className="muted">
                  سنة {payModalEnt.fiscal_year} — المتبقي: {formatDzd(payModalEnt.remaining)}
                </div>
              </div>
              <button
                type="button"
                className="filters-close-btn"
                onClick={() => setPayModalEnt(null)}
                aria-label="إغلاق"
              >
                ✕
              </button>
            </div>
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
                {modalPayErr && <div className="field-error" role="alert">{modalPayErr}</div>}
              </div>
              <DateField
                id="modal-pay-date"
                label="تاريخ الدفع"
                value={modalPayDate}
                onChange={setModalPayDate}
              />
            </div>
            {(modalPayExceeds || (modalPayInvalidAmt && !modalPayErr)) && (
              <div className="field-error" role="alert" style={{ marginBottom: "0.75rem" }}>
                {modalPayExceeds
                  ? `مبلغ الدفعة يتجاوز المتبقي (${formatDzd(payModalEnt.remaining)}).`
                  : "أدخل مبلغ دفعة أكبر من الصفر."}
              </div>
            )}
            <div className="detail-modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={guard.isBusy(`payment-create-${payModalEnt.id}`)}
                onClick={() => setPayModalEnt(null)}
              >
                إلغاء
              </button>
              <button
                type="button"
                className="btn btn-success"
                aria-describedby="modal-payment-save-reason"
                disabled={
                  !modalPayDate ||
                  Boolean(modalPayErr) ||
                  modalPayInvalidAmt ||
                  modalPayExceeds ||
                  guard.isBusy(`payment-create-${payModalEnt.id}`)
                }
                onClick={() =>
                  guard.run(`payment-create-${payModalEnt.id}`, async () => {
                    clearMessages();
                    try {
                      await apiFetch(
                        "/api/payments/",
                        {
                          method: "POST",
                          body: JSON.stringify({
                            entitlement_id: Number(payModalEnt.id),
                            amount: modalPayAmt,
                            paid_on: modalPayDate,
                            method: "تحويل بنكي",
                          }),
                        },
                        token
                      );
                      setSuccessMsg("تم تسجيل الدفعة بنجاح.");
                      setPayModalEnt(null);
                      setEntitlements(await apiFetch("/api/entitlements/", {}, token));
                    } catch (err: any) {
                      setErrorMsg(err.message);
                    }
                  })
                }
              >
                {guard.isBusy(`payment-create-${payModalEnt.id}`) ? "جارٍ التسجيل..." : "تأكيد الدفع"}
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

      <div className="panel entitlements-cards-panel">
        <h3>سجل الدفعات المسددة التفصيلي</h3>
        <DataTable caption="دفعات الاستحقاقات" head={<>
              <th>الشريك</th>
              <th>السنة</th>
              <th>المبلغ</th>
              <th>تاريخ الدفع</th>
              <th>الطريقة</th>
              <th>الحالة</th>
              {isAdmin && <th>الإجراء</th>}

          </>} colSpan={7}>
            {entitlements.flatMap((e) =>
              (e.payments || []).map((p: any) => (
                <tr key={p.id}>
                  <td data-label="الشريك">{e.participant_name}</td>
                  <td data-label="السنة">{e.fiscal_year}</td>
                  <td data-label="المبلغ">{formatDzd(p.amount)}</td>
                  <td data-label="تاريخ الدفع">{formatDate(p.paid_on)}</td>
                  <td data-label="الطريقة">{p.method || "—"}</td>
                  <td data-label="الحالة">
                    {p.reverses_id ? (
                      <span className="badge badge-incomplete">قيد عكسي</span>
                    ) : p.is_reversed ? (
                      <span className="badge badge-superseded">معكوسة</span>
                    ) : (
                      <span className="badge badge-approved">مسددة</span>
                    )}
                  </td>
                  {isAdmin && (
                    <td data-label="الإجراء">
                      {!p.is_reversed && Number(p.amount) > 0 && (
                        <>
                          <button
                            type="button"
                            className="btn btn-warning"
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
                            <div className="muted" style={{ fontSize: "0.8rem", marginTop: "0.25rem" }}>
                              الشركة مؤرشفة — ألغِ الأرشفة أولاً
                            </div>
                          )}
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ))
            )}

        </DataTable>
      </div>
    </div>
  );
};
