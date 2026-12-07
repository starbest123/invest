import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  formatDzd,
  StatusBadge,
  SubmitReason,
} from "../../components/SharedComponents";
import { BudgetAmountInput } from "../../components/BudgetAmountInput";
import { DateField } from "../../components/DateField";
import { DataTable } from "../../components/DataTable";
import { formatDate } from "../../utils/format";

export interface LoansScreenProps {
  guard: SubmitGuard;
  interCompanyTab?: "loans" | "reallocate";
  setInterCompanyTab?: React.Dispatch<React.SetStateAction<"loans" | "reallocate">>;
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
  repayLoanId?: string;
  setRepayLoanId?: React.Dispatch<React.SetStateAction<string>>;
  repayAmount?: string;
  setRepayAmount?: React.Dispatch<React.SetStateAction<string>>;
  repayDate: string;
  setRepayDate?: React.Dispatch<React.SetStateAction<string>>;
  reallocFromSubId?: string;
  setReallocFromSubId?: React.Dispatch<React.SetStateAction<string>>;
  reallocToSubId?: string;
  setReallocToSubId?: React.Dispatch<React.SetStateAction<string>>;
  reallocAmount?: string;
  setReallocAmount?: React.Dispatch<React.SetStateAction<string>>;
  reallocDate?: string;
  setReallocDate?: React.Dispatch<React.SetStateAction<string>>;
  reallocRef?: string;
  setReallocRef?: React.Dispatch<React.SetStateAction<string>>;
}

export const LoansScreen: React.FC<LoansScreenProps> = ({
  guard,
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
  loans,
  repayDate,
}) => {
  const [loanAmtErr, setLoanAmtErr] = React.useState("");
  const [repayModalLoan, setRepayModalLoan] = React.useState<any | null>(null);
  const [modalRepayAmt, setModalRepayAmt] = React.useState("");
  const [modalRepayDate, setModalRepayDate] = React.useState(repayDate);
  const [modalRepayErr, setModalRepayErr] = React.useState("");

  React.useEffect(() => {
    if (loanLenderId && loanBorrowerId === loanLenderId) {
      setLoanBorrowerId("");
    }
  }, [loanLenderId, loanBorrowerId, setLoanBorrowerId]);

  const borrowerOptions = subsidiaries.filter(
    (s) => String(s.id) !== String(loanLenderId)
  );

  const modalRepayNum = Number(modalRepayAmt || 0);
  const modalRepayRem = Number(repayModalLoan?.remaining || 0);
  const modalRepayInvalid = modalRepayNum <= 0;
  const modalRepayExceeds = modalRepayNum > modalRepayRem + 0.0001;

  const openRepayModal = (loan: any) => {
    clearMessages();
    setRepayModalLoan(loan);
    setModalRepayAmt(String(loan.remaining ?? "0"));
    setModalRepayDate(repayDate);
    setModalRepayErr("");
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>السلف بين الشركات الفرعية</h2>
          <p className="page-subtitle">
            تسجيل واعتماد وتسديد السلف التجارية قصيرة الأجل بين الشركات الفرعية (بلا فوائد)
          </p>
        </div>
      </div>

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
              {borrowerOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="loan-amount">مبلغ السلفة (د.ج)</label>
            <BudgetAmountInput
              id="loan-amount"
              ariaLabel="مبلغ السلفة"
              value={loanAmount}
              error={loanAmtErr}
              onChangeCanonical={(canonical, parseErr) => {
                if (parseErr) {
                  setLoanAmtErr(parseErr);
                  return;
                }
                if (canonical.startsWith("-")) {
                  setLoanAmount(canonical);
                  setLoanAmtErr("قيمة المبلغ لا يجوز أن تكون سالبة.");
                  return;
                }
                setLoanAmount(canonical);
                setLoanAmtErr("");
              }}
            />
            {loanAmtErr && <div className="field-error" role="alert">{loanAmtErr}</div>}
          </div>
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
            disabled={!loanDate || Boolean(loanAmtErr) || guard.isBusy("loan-create")}
            aria-describedby="loan-save-reason"
            onClick={() =>
              guard.run("loan-create", async () => {
              clearMessages();
              try {
                await apiFetch<{ id?: number }>(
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

      <div className="panel mobile-cards-panel">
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
                <td data-label="الشركة الممولة">
                  <strong>{l.lender_name}</strong>
                </td>
                <td data-label="الشركة المستفيدة">{l.borrower_name}</td>
                <td data-label="التاريخ">{formatDate(l.loan_date)}</td>
                <td data-label="المبلغ">{formatDzd(l.amount)}</td>
                <td data-label="الرصيد المتبقي">
                  <strong>{formatDzd(l.remaining)}</strong>
                </td>
                <td data-label="السبب">{l.reason || "—"}</td>
                <td data-label="الحالة">
                  <StatusBadge status={l.status} />
                </td>
                {isAdmin && (
                  <td data-label="الإجراء">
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
                    {l.status === "active" && Number(l.remaining || 0) > 0 && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => openRepayModal(l)}
                      >
                        تسديد
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
        </DataTable>
      </div>

      {repayModalLoan && (
        <div
          className="detail-modal-backdrop"
          role="presentation"
          onClick={() => !guard.isBusy(`loan-repay-${repayModalLoan.id}`) && setRepayModalLoan(null)}
        >
          <div
            className="detail-modal-card wizard-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="تسديد سلفة"
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="detail-modal-header">
              <div>
                <h3 style={{ margin: 0 }}>
                  تسديد سلفة — {repayModalLoan.lender_name} ← {repayModalLoan.borrower_name}
                </h3>
                <div className="muted">
                  المتبقي: {formatDzd(repayModalLoan.remaining)}
                </div>
              </div>
              <button
                type="button"
                className="filters-close-btn"
                onClick={() => setRepayModalLoan(null)}
                aria-label="إغلاق"
              >
                ✕
              </button>
            </div>
            <div className="form-row">
              <div className="form-field">
                <label htmlFor="modal-repay-amount">مبلغ التسديد (د.ج)</label>
                <BudgetAmountInput
                  id="modal-repay-amount"
                  ariaLabel="مبلغ التسديد"
                  value={modalRepayAmt}
                  error={modalRepayErr}
                  onChangeCanonical={(canonical, parseErr) => {
                    if (parseErr) {
                      setModalRepayErr(parseErr);
                      return;
                    }
                    if (canonical.startsWith("-")) {
                      setModalRepayAmt(canonical);
                      setModalRepayErr("قيمة المبلغ لا يجوز أن تكون سالبة.");
                      return;
                    }
                    setModalRepayAmt(canonical);
                    setModalRepayErr("");
                  }}
                />
                {modalRepayErr && <div className="field-error" role="alert">{modalRepayErr}</div>}
              </div>
              <DateField
                id="modal-repay-date"
                label="تاريخ التسديد"
                value={modalRepayDate}
                onChange={setModalRepayDate}
              />
            </div>
            {(modalRepayExceeds || (modalRepayInvalid && !modalRepayErr)) && (
              <div className="field-error" role="alert" style={{ marginBottom: "0.75rem" }}>
                {modalRepayExceeds
                  ? `مبلغ التسديد يتجاوز المتبقي (${formatDzd(repayModalLoan.remaining)}).`
                  : "أدخل مبلغ تسديد أكبر من الصفر."}
              </div>
            )}
            <div className="detail-modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={guard.isBusy(`loan-repay-${repayModalLoan.id}`)}
                onClick={() => setRepayModalLoan(null)}
              >
                إلغاء
              </button>
              <button
                type="button"
                className="btn btn-success"
                aria-describedby="modal-loan-repay-reason"
                disabled={
                  !modalRepayDate ||
                  Boolean(modalRepayErr) ||
                  modalRepayInvalid ||
                  modalRepayExceeds ||
                  guard.isBusy(`loan-repay-${repayModalLoan.id}`)
                }
                onClick={() =>
                  guard.run(`loan-repay-${repayModalLoan.id}`, async () => {
                    clearMessages();
                    try {
                      await apiFetch(
                        `/api/loans/${repayModalLoan.id}/repay/`,
                        {
                          method: "POST",
                          body: JSON.stringify({
                            amount: modalRepayAmt,
                            repaid_on: modalRepayDate,
                          }),
                        },
                        token
                      );
                      setSuccessMsg("تم تسجيل تسديد السلفة بنجاح.");
                      setRepayModalLoan(null);
                      setLoans(await apiFetch("/api/loans/", {}, token));
                    } catch (err: any) {
                      setErrorMsg(err.message);
                    }
                  })
                }
              >
                {guard.isBusy(`loan-repay-${repayModalLoan.id}`) ? "جارٍ التسجيل..." : "تأكيد التسديد"}
              </button>
            </div>
            <SubmitReason
              id="modal-loan-repay-reason"
              reasons={modalRepayDate ? [] : ["أدخل تاريخ التسديد."]}
            />
          </div>
        </div>
      )}
    </div>
  );
};
