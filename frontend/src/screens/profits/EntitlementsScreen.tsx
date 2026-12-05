import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  formatDzd,
  ImpactSummary,
  MoneyInput,
  ReasonDialog,
  SubmitReason,
} from "../../components/SharedComponents";
import { DateField } from "../../components/DateField";
import { formatDate } from "../../utils/format";
import { DataTable } from "../../components/DataTable";

export interface EntitlementsScreenProps {
  guard: SubmitGuard;
  isAdmin: boolean;
  entitlements: any[];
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
}) => {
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

      {/* Partner Entitlement Routing Card (Withdraw vs Reinvest) */}
      {isAdmin && entitlements.length > 0 && (
        <div className="panel">
          <h3>توجيه استحقاق الشريك (سحب نقدي أو إعادة ضخ بتاريخ سريان 1 جانفي التالي)</h3>
          <div className="form-row">
            <div className="form-field">
              <label htmlFor="choice-ent">الاستحقاق</label>
              <select
                id="choice-ent"
                value={choiceEntId}
                onChange={(e) => setChoiceEntId(e.target.value)}
              >
                {entitlements.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.participant_name} ({e.fiscal_year}) — المتبقي:{" "}
                    {formatDzd(e.remaining)}
                  </option>
                ))}
              </select>
            </div>
            <MoneyInput
              id="choice-withdraw"
              label="المخصّص للسحب النقدي"
              value={choiceWithdraw}
              onChange={setChoiceWithdraw}
            />
            <MoneyInput
              id="choice-reinvest"
              label="المخصّص لإعادة الضخ في رأس المال"
              value={choiceReinvest}
              onChange={setChoiceReinvest}
            />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={guard.isBusy("entitlement-choice")}
              onClick={() =>
                guard.run("entitlement-choice", async () => {
                clearMessages();
                try {
                  await apiFetch(
                    `/api/entitlements/${choiceEntId}/choice/`,
                    {
                      method: "POST",
                      body: JSON.stringify({
                        withdraw_amount: choiceWithdraw,
                        reinvest_amount: choiceReinvest,
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم تسجيل اختيار الشريك (سحب / إعادة ضخ) بنجاح.");
                  setEntitlements(await apiFetch("/api/entitlements/", {}, token));
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
            >
              اعتماد توجيه الاستحقاق
            </button>
          </div>
        </div>
      )}

      {/* Payment Entry Form */}
      {isAdmin && entitlements.length > 0 && (
        <div className="panel">
          <h3>تسجيل دفعة على استحقاق</h3>
          <ImpactSummary
            summaryText={`سيتم تسجيل دفعة فعلية بقيمة ${formatDzd(
              payAmount
            )} بتاريخ ${payDate}.`}
          />
          <div className="form-row">
            <div className="form-field">
              <label htmlFor="pay-ent">الاستحقاق</label>
              <select
                id="pay-ent"
                value={payEntId}
                onChange={(e) => setPayEntId(e.target.value)}
              >
                {entitlements.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.participant_name} ({e.fiscal_year}) — المتبقي:{" "}
                    {formatDzd(e.remaining)}
                  </option>
                ))}
              </select>
            </div>
            <MoneyInput
              id="pay-amount"
              label="مبلغ الدفعة"
              value={payAmount}
              onChange={setPayAmount}
            />
            <DateField
              id="pay-date"
              label="تاريخ الدفع"
              value={payDate}
              onChange={setPayDate}
            />
            <button
              type="button"
              className="btn"
              disabled={!payDate || guard.isBusy("payment-create")}
              aria-describedby="payment-save-reason"
              onClick={() =>
                guard.run("payment-create", async () => {
                clearMessages();
                try {
                  await apiFetch(
                    "/api/payments/",
                    {
                      method: "POST",
                      body: JSON.stringify({
                        entitlement_id: Number(payEntId),
                        amount: payAmount,
                        paid_on: payDate,
                        method: "تحويل بنكي",
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم تسجيل الدفعة بنجاح.");
                  setEntitlements(await apiFetch("/api/entitlements/", {}, token));
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
            >
              تسجيل الدفعة
            </button>
          </div>
          <SubmitReason
            id="payment-save-reason"
            reasons={payDate ? [] : ["أدخل تاريخ الدفع."]}
          />
        </div>
      )}

      <div className="panel">
        <h3>جدول الاستحقاقات</h3>
        <DataTable caption="استحقاقات الشركاء" head={<>
              <th>الشريك</th>
              <th>السنة</th>
              <th>النوع</th>
              <th>المستحق</th>
              <th>المدفوع</th>
              <th>المُعاد ضخه</th>
              <th>المتبقي</th>
              <th>موعد السحب</th>

          </>} colSpan={8}>
            {entitlements.map((e) => {
              const daysLeft = e.deadline
                ? Math.ceil(
                    (new Date(`${e.deadline}T00:00:00`).getTime() - Date.now()) /
                      86400000
                  )
                : null;
              return (
                <tr key={e.id}>
                  <td>
                    <strong>{e.participant_name}</strong>
                  </td>
                  <td>{e.fiscal_year}</td>
                  <td>{e.kind_display}</td>
                  <td>{formatDzd(e.amount)}</td>
                  <td>{formatDzd(e.paid)}</td>
                  <td>{formatDzd(e.reinvested)}</td>
                  <td>{formatDzd(e.remaining)}</td>
                  <td>
                    <div>{formatDate(e.deadline)}</div>
                    {daysLeft !== null && Number(e.remaining || 0) > 0 && (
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
                </tr>
              );
            })}

        </DataTable>
      </div>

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

      <div className="panel">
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
                  <td>{e.participant_name}</td>
                  <td>{e.fiscal_year}</td>
                  <td>{formatDzd(p.amount)}</td>
                  <td>{formatDate(p.paid_on)}</td>
                  <td>{p.method || "—"}</td>
                  <td>
                    {p.reverses_id ? (
                      <span className="badge badge-incomplete">قيد عكسي</span>
                    ) : p.is_reversed ? (
                      <span className="badge badge-superseded">معكوسة</span>
                    ) : (
                      <span className="badge badge-approved">مسددة</span>
                    )}
                  </td>
                  {isAdmin && (
                    <td>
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
