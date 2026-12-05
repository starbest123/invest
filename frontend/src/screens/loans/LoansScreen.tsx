import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  DecisionRef,
  formatDzd,
  MoneyInput,
  StatusBadge,
  SubmitReason,
} from "../../components/SharedComponents";
import { DateField } from "../../components/DateField";
import { DataTable } from "../../components/DataTable";
import { formatDate } from "../../utils/format";

export interface LoansScreenProps {
  guard: SubmitGuard;
  interCompanyTab: "loans" | "reallocate";
  setInterCompanyTab: React.Dispatch<React.SetStateAction<"loans" | "reallocate">>;
  isAdmin: boolean;
  loanLenderId: string;
  setLoanLenderId: React.Dispatch<React.SetStateAction<string>>;
  subsidiaries: any[];
  loanBorrowerId: string;
  setLoanBorrowerId: React.Dispatch<React.SetStateAction<string>>;
  loanAmount: string;
  setLoanAmount: React.Dispatch<React.SetStateAction<string>>;
  loanReason: string;
  setLoanReason: React.Dispatch<React.SetStateAction<string>>;
  loanDate: string;
  setLoanDate: React.Dispatch<React.SetStateAction<string>>;
  clearMessages: () => void;
  token: string | null;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setLoans: React.Dispatch<React.SetStateAction<any[]>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  loadCommonData: (activeToken: string | null) => Promise<void>;
  loans: any[];
  repayLoanId: string;
  setRepayLoanId: React.Dispatch<React.SetStateAction<string>>;
  repayAmount: string;
  setRepayAmount: React.Dispatch<React.SetStateAction<string>>;
  repayDate: string;
  setRepayDate: React.Dispatch<React.SetStateAction<string>>;
  reallocFromSubId: string;
  setReallocFromSubId: React.Dispatch<React.SetStateAction<string>>;
  reallocToSubId: string;
  setReallocToSubId: React.Dispatch<React.SetStateAction<string>>;
  reallocAmount: string;
  setReallocAmount: React.Dispatch<React.SetStateAction<string>>;
  reallocDate: string;
  setReallocDate: React.Dispatch<React.SetStateAction<string>>;
  reallocRef: string;
  setReallocRef: React.Dispatch<React.SetStateAction<string>>;
}

export const LoansScreen: React.FC<LoansScreenProps> = ({
  guard,
  interCompanyTab,
  setInterCompanyTab,
  isAdmin,
  loanLenderId,
  setLoanLenderId,
  subsidiaries,
  loanBorrowerId,
  setLoanBorrowerId,
  loanAmount,
  setLoanAmount,
  loanReason,
  setLoanReason,
  loanDate,
  setLoanDate,
  clearMessages,
  token,
  setSuccessMsg,
  setLoans,
  setErrorMsg,
  loadCommonData,
  loans,
  repayLoanId,
  setRepayLoanId,
  repayAmount,
  setRepayAmount,
  repayDate,
  setRepayDate,
  reallocFromSubId,
  setReallocFromSubId,
  reallocToSubId,
  setReallocToSubId,
  reallocAmount,
  setReallocAmount,
  reallocDate,
  setReallocDate,
  reallocRef,
  setReallocRef,
}) => {
  return (
    <div>
      <div className="page-header">
        <div>
          <h2>السلف بين الشركات الفرعية</h2>
          <p className="page-subtitle">
            فصل تام بين السلف التجارية قصيرة الأجل بين الفرعيات وإعادة تخصيص رأس المال بقرار
            الأم
          </p>
        </div>
      </div>

      <div className="tabs-bar">
        <button
          type="button"
          className={`tab-btn ${interCompanyTab === "loans" ? "active" : ""}`}
          onClick={() => setInterCompanyTab("loans")}
        >
          أ. السلف بين الشركات الفرعية
        </button>
        {isAdmin && (
          <button
            type="button"
            className={`tab-btn ${interCompanyTab === "reallocate" ? "active" : ""}`}
            onClick={() => setInterCompanyTab("reallocate")}
          >
            ب. إعادة تخصيص رأس المال (قرار الأم)
          </button>
        )}
      </div>

      {interCompanyTab === "loans" ? (
        <>
          <div className="panel">
            <h3>تسجيل سلفة جديدة (بلا فوائد)</h3>
            <div className="form-row">
              <div className="form-field">
                <label htmlFor="loan-lender">الشركة الممولة</label>
                <select
                  id="loan-lender"
                  value={loanLenderId}
                  onChange={(e) => setLoanLenderId(e.target.value)}
                >
                  {subsidiaries.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="loan-borrower">الشركة المستفيدة</label>
                <select
                  id="loan-borrower"
                  value={loanBorrowerId}
                  onChange={(e) => setLoanBorrowerId(e.target.value)}
                >
                  <option value="">اختر الشركة المستفيدة</option>
                  {subsidiaries.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <MoneyInput
                id="loan-amount"
                label="مبلغ السلفة"
                value={loanAmount}
                onChange={setLoanAmount}
              />
              <div className="form-field">
                <label htmlFor="loan-reason">السبب</label>
                <input
                  id="loan-reason"
                  value={loanReason}
                  onChange={(e) => setLoanReason(e.target.value)}
                />
              </div>
              <DateField
                id="loan-date"
                label="التاريخ"
                value={loanDate}
                onChange={setLoanDate}
              />
              <button
                type="button"
                className="btn"
                disabled={!loanDate || guard.isBusy("loan-create")}
                aria-describedby="loan-save-reason"
                onClick={() =>
                  guard.run("loan-create", async () => {
                  clearMessages();
                  try {
                    const created = await apiFetch<{ id?: number }>(
                      "/api/loans/",
                      {
                        method: "POST",
                        body: JSON.stringify({
                          lender_id: Number(loanLenderId),
                          borrower_id: Number(loanBorrowerId),
                          amount: loanAmount,
                          reason: loanReason,
                          loan_date: loanDate,
                        }),
                      },
                      token
                    );
                    setSuccessMsg("تم تسجيل السلفة بنجاح.");
                    if (created?.id) {
                      setRepayLoanId((prev) => prev || String(created.id));
                    }
                    setLoans(await apiFetch("/api/loans/", {}, token));
                  } catch (err: any) {
                    setErrorMsg(err.message);
                  }
                  })
                }
              >
                حفظ السلفة
              </button>
            </div>
            <SubmitReason
              id="loan-save-reason"
              reasons={loanDate ? [] : ["أدخل تاريخ السلفة."]}
            />
          </div>

          {isAdmin && loans.length > 0 && (
            <div className="panel">
              <h3>تسجيل تسديد (كلي أو جزئي) على سلفة</h3>
              <div className="form-row">
                <div className="form-field">
                  <label htmlFor="repay-loan">السلفة</label>
                  <select
                    id="repay-loan"
                    value={repayLoanId}
                    onChange={(e) => setRepayLoanId(e.target.value)}
                  >
                    {loans.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.lender_name} ← {l.borrower_name} (المتبقي:{" "}
                        {formatDzd(l.remaining)})
                      </option>
                    ))}
                  </select>
                </div>
                <MoneyInput
                  id="repay-amount"
                  label="مبلغ التسديد"
                  value={repayAmount}
                  onChange={setRepayAmount}
                />
                <DateField
                  id="repay-date"
                  label="تاريخ التسديد"
                  value={repayDate}
                  onChange={setRepayDate}
                />
                <button
                  type="button"
                  className="btn btn-success"
                  disabled={!repayDate || guard.isBusy("loan-repay")}
                  aria-describedby="loan-repay-reason"
                  onClick={() =>
                    guard.run("loan-repay", async () => {
                    clearMessages();
                    try {
                      await apiFetch(
                        `/api/loans/${repayLoanId}/repay/`,
                        {
                          method: "POST",
                          body: JSON.stringify({
                            amount: repayAmount,
                            repaid_on: repayDate,
                          }),
                        },
                        token
                      );
                      setSuccessMsg("تم تسجيل تسديد السلفة بنجاح.");
                      setLoans(await apiFetch("/api/loans/", {}, token));
                    } catch (err: any) {
                      setErrorMsg(err.message);
                    }
                    })
                  }
                >
                  تسجيل التسديد
                </button>
              </div>
              <SubmitReason
                id="loan-repay-reason"
                reasons={repayDate ? [] : ["أدخل تاريخ التسديد."]}
              />
            </div>
          )}

          <div className="panel">
            <h3>قائمة السلف بين الشركات الفرعية</h3>
            <DataTable
              caption="قائمة السلف بين الشركات الفرعية"
              colSpan={isAdmin ? 8 : 7}
              isEmpty={loans.length === 0}
              emptyMessage="لا توجد سلف مسجلة بعد."
              head={
                <>
                  <th>الشركة الممولة</th>
                  <th>الشركة المستفيدة</th>
                  <th>التاريخ</th>
                  <th>المبلغ</th>
                  <th>الرصيد المتبقي</th>
                  <th>السبب</th>
                  <th>الحالة</th>
                  {isAdmin && <th>الإجراء</th>}
                </>
              }
            >
                {loans.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <strong>{l.lender_name}</strong>
                    </td>
                    <td>{l.borrower_name}</td>
                    <td>{formatDate(l.loan_date)}</td>
                    <td>{formatDzd(l.amount)}</td>
                    <td>{formatDzd(l.remaining)}</td>
                    <td>{l.reason || "—"}</td>
                    <td>
                      <StatusBadge status={l.status} />
                    </td>
                    {isAdmin && (
                      <td>
                        {l.status === "draft" && (
                          <div>
                            <button
                              type="button"
                              className="btn btn-success"
                              style={{ padding: "0.25rem 0.6rem", fontSize: "0.78rem" }}
                              disabled={
                                guard.isBusy(`loan-approve-${l.id}`) ||
                                l.lender_is_active === false ||
                                l.borrower_is_active === false
                              }
                              title={
                                l.lender_is_active === false || l.borrower_is_active === false
                                  ? "إحدى الشركتين مؤرشفة — ألغِ الأرشفة أولاً"
                                  : undefined
                              }
                              onClick={() =>
                                guard.run(`loan-approve-${l.id}`, async () => {
                                clearMessages();
                                try {
                                  await apiFetch(
                                    `/api/loans/${l.id}/approve/`,
                                    { method: "POST", body: JSON.stringify({}) },
                                    token
                                  );
                                  setSuccessMsg("تم اعتماد السلفة بنجاح.");
                                  setLoans(await apiFetch("/api/loans/", {}, token));
                                } catch (err: any) {
                                  setErrorMsg(err.message);
                                }
                                })
                              }
                            >
                              اعتماد
                            </button>
                            {(l.lender_is_active === false || l.borrower_is_active === false) && (
                              <div className="muted" style={{ fontSize: "0.76rem", marginTop: "0.2rem" }}>
                                إحدى الشركتين مؤرشفة — ألغِ الأرشفة أولاً
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
            </DataTable>
          </div>
        </>
      ) : (
        <div className="panel">
          <h3>إعادة تخصيص رأس المال بقرار رسمي من الشركة الأم</h3>
          <div className="form-row">
            <div className="form-field">
              <label htmlFor="ic-re-from">الشركة المصدرة (تخفيض)</label>
              <select
                id="ic-re-from"
                value={reallocFromSubId}
                onChange={(e) => setReallocFromSubId(e.target.value)}
              >
                {subsidiaries.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="ic-re-to">الشركة المستقبلة (زيادة)</label>
              <select
                id="ic-re-to"
                value={reallocToSubId}
                onChange={(e) => setReallocToSubId(e.target.value)}
              >
                {subsidiaries.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <MoneyInput
              id="ic-re-amt"
              label="المبلغ"
              value={reallocAmount}
              onChange={setReallocAmount}
            />
            <DateField
              id="ic-re-date"
              label="تاريخ السريان"
              value={reallocDate}
              onChange={setReallocDate}
            />
            <DecisionRef id="ic-re-ref" value={reallocRef} onChange={setReallocRef} />
            <button
              type="button"
              className="btn"
              disabled={!reallocDate || guard.isBusy("loan-capital-reallocate")}
              aria-describedby="loan-realloc-reason"
              onClick={() =>
                guard.run("loan-capital-reallocate", async () => {
                clearMessages();
                try {
                  await apiFetch(
                    "/api/capital/reallocate/",
                    {
                      method: "POST",
                      body: JSON.stringify({
                        from_subsidiary_id: Number(reallocFromSubId),
                        to_subsidiary_id: Number(reallocToSubId),
                        amount: reallocAmount,
                        effective_on: reallocDate,
                        decision_ref: reallocRef,
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم تنفيذ إعادة تخصيص رأس المال بنجاح.");
                  await loadCommonData(token);
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
            >
              اعتماد إعادة التخصيص
            </button>
          </div>
          <SubmitReason
            id="loan-realloc-reason"
            reasons={reallocDate ? [] : ["أدخل تاريخ إعادة التخصيص."]}
          />
        </div>
      )}
    </div>
  );
};
