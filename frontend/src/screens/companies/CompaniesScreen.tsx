import React, { useState } from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  DecisionRef,
  FieldError,
  formatDzd,
  formatRatioPercent,
  ImpactSummary,
  PercentInput,
  ReasonDialog,
  StatusBadge,
  SubmitReason,
  Timeline,
} from "../../components/SharedComponents";
import { DateField } from "../../components/DateField";
import { formatDate } from "../../utils/format";
import { DataTable } from "../../components/DataTable";

export interface CompaniesScreenProps {
  guard: SubmitGuard;
  parentCompany: any;
  participants: any[];
  isAdmin: boolean;
  compName: string;
  setCompName: React.Dispatch<React.SetStateAction<string>>;
  compType: string;
  setCompType: React.Dispatch<React.SetStateAction<string>>;
  compSector: string;
  setCompSector: React.Dispatch<React.SetStateAction<string>>;
  compFounded: string;
  setCompFounded: React.Dispatch<React.SetStateAction<string>>;
  clearMessages: () => void;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  token: string | null;
  loadCommonData: (activeToken: string | null) => Promise<void>;
  subsidiaries: any[];
  splitSubId: string;
  setSplitSubId: React.Dispatch<React.SetStateAction<string>>;
  splitEffort: string;
  setSplitEffort: React.Dispatch<React.SetStateAction<string>>;
  splitMoney: string;
  setSplitMoney: React.Dispatch<React.SetStateAction<string>>;
  splitDate: string;
  setSplitDate: React.Dispatch<React.SetStateAction<string>>;
  splitRef: string;
  setSplitRef: React.Dispatch<React.SetStateAction<string>>;
  companies: any[];
}

export const CompaniesScreen: React.FC<CompaniesScreenProps> = ({
  guard,
  parentCompany,
  participants,
  isAdmin,
  compName,
  setCompName,
  compType,
  setCompType,
  compSector,
  setCompSector,
  compFounded,
  setCompFounded,
  clearMessages,
  setErrorMsg,
  setSuccessMsg,
  token,
  loadCommonData,
  subsidiaries,
  splitSubId,
  setSplitSubId,
  splitEffort,
  setSplitEffort,
  splitMoney,
  setSplitMoney,
  splitDate,
  setSplitDate,
  splitRef,
  setSplitRef,
  companies,
}) => {
  const [nameError, setNameError] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<any | null>(null);
  const [archiveReason, setArchiveReason] = useState("");

  const companyReasons = [
    ...(compName.trim() ? [] : ["أدخل اسم الشركة."]),
    ...(compFounded ? [] : ["أدخل تاريخ الإنشاء."]),
  ];
  const splitReasons = splitDate ? [] : ["أدخل تاريخ السريان."];

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>الشركات</h2>
          <p className="page-subtitle">
            فصل الشركة الأم الحاضنة لرأس المال عن الشركات الفرعية التشغيلية وتحديد نسب
            الجهد والمال
          </p>
        </div>
      </div>

      {/* Parent Company Dark Hero Card */}
      <div className="parent-hero-card">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <h3>الشركة الأم: {parentCompany?.name || "مجموعة الشركات الأم"}</h3>
            <span
              className="badge"
              style={{ background: "#2b6cb0", color: "#ffffff" }}
            >
              كيان حاضن لرأس المال
            </span>
          </div>
          <p style={{ margin: "0.35rem 0 0 0", fontSize: "0.86rem", color: "#d6e3ff" }}>
            هذا الكيان مخصّص لتجميع وتخصيص رأس المال فقط؛ لا تصدر له ميزانية ختامية ولا
            نتيجة مالية ولا توزيع أرباح.
          </p>
        </div>
        <div style={{ display: "flex", gap: "1.5rem", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: "0.75rem", color: "#d6e3ff" }}>
              إجمالي رأس المال المجمّع
            </div>
            <div style={{ fontSize: "1.15rem", fontWeight: 700 }}>
              {formatDzd(parentCompany?.allocated_capital || "0.00")}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "#d6e3ff" }}>المشاركون</div>
            <div style={{ fontSize: "1.15rem", fontWeight: 700 }}>
              {participants.length}
            </div>
          </div>
        </div>
      </div>

      {isAdmin && (
        <div className="panel">
          <h3>إضافة شركة جديدة</h3>
          <ImpactSummary
            summaryText={`سيتم تسجيل الشركة "${compName || "..."}" كـ${
              compType === "parent" ? "شركة أم" : "شركة فرعية"
            } بتاريخ إنشاء ${compFounded}.`}
          />
          <div className="form-row">
            <div className="form-field">
              <label htmlFor="comp-name">اسم الشركة</label>
              <input
                id="comp-name"
                value={compName}
                onChange={(e) => {
                  setCompName(e.target.value);
                  if (nameError) setNameError("");
                }}
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameError ? "comp-name-error" : undefined}
                className={nameError ? "input-invalid" : undefined}
              />
              {nameError && <FieldError id="comp-name-error">{nameError}</FieldError>}
            </div>
            <div className="form-field">
              <label htmlFor="comp-type">النوع</label>
              <select
                id="comp-type"
                value={compType}
                onChange={(e) => setCompType(e.target.value)}
              >
                <option value="subsidiary">شركة فرعية</option>
                <option value="parent">شركة أم</option>
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="comp-sector">المجال</label>
              <input
                id="comp-sector"
                value={compSector}
                onChange={(e) => setCompSector(e.target.value)}
              />
            </div>
            <DateField
              id="comp-founded"
              label="تاريخ الإنشاء"
              value={compFounded}
              onChange={setCompFounded}
            />
            <button
              type="button"
              className="btn"
              disabled={!compFounded || guard.isBusy("company-create")}
              aria-describedby="company-save-reason"
              onClick={() =>
                guard.run("company-create", async () => {
                clearMessages();
                if (!compName.trim()) {
                  setNameError("اسم الشركة مطلوب ولا يمكن أن يكون فارغاً.");
                  return;
                }
                try {
                  await apiFetch(
                    "/api/companies/",
                    {
                      method: "POST",
                      body: JSON.stringify({
                        name: compName,
                        type: compType,
                        sector: compSector,
                        founded_on: compFounded,
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم إنشاء الشركة بنجاح.");
                  setCompName("");
                  await loadCommonData(token);
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
            >
              حفظ الشركة
            </button>
          </div>
          <SubmitReason id="company-save-reason" reasons={companyReasons} />
        </div>
      )}

      {isAdmin && subsidiaries.length > 0 && (
        <div className="panel">
          <h3>تحديث حصة الجهد وحصة المال لشركة فرعية (سجل تاريخي إلحاقي 🔒)</h3>
          <div className="form-row">
            <div className="form-field">
              <label htmlFor="split-sub">الشركة الفرعية</label>
              <select
                id="split-sub"
                value={splitSubId}
                onChange={(e) => setSplitSubId(e.target.value)}
              >
                {subsidiaries.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <PercentInput
              id="split-effort"
              label="حصة الجهد"
              fractionValue={splitEffort}
              onChangeFraction={(val) => {
                setSplitEffort(val);
                const rem = Math.max(0, 1 - Number(val));
                setSplitMoney(rem.toFixed(8));
              }}
            />
            <PercentInput
              id="split-money"
              label="حصة المال"
              fractionValue={splitMoney}
              onChangeFraction={setSplitMoney}
            />
            <DateField
              id="split-date"
              label="تاريخ السريان"
              value={splitDate}
              onChange={setSplitDate}
            />
            <DecisionRef id="split-ref" value={splitRef} onChange={setSplitRef} />
            <button
              type="button"
              className="btn"
              disabled={!splitDate || guard.isBusy("company-split")}
              aria-describedby="company-split-reason"
              onClick={() =>
                guard.run("company-split", async () => {
                clearMessages();
                try {
                  await apiFetch(
                    `/api/companies/${splitSubId}/split/`,
                    {
                      method: "POST",
                      body: JSON.stringify({
                        effort_share: splitEffort,
                        money_share: splitMoney,
                        effective_from: splitDate,
                        decision_ref: splitRef,
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم حفظ تقسيم حصة الجهد والمال بنجاح.");
                  await loadCommonData(token);
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
            >
              حفظ تقسيم الحصص
            </button>
          </div>
          <SubmitReason id="company-split-reason" reasons={splitReasons} />
        </div>
      )}

      {splitSubId && (
        <Timeline
          title={`السجل التاريخي لحصص الجهد والمال 🔒 — ${
            subsidiaries.find((s) => String(s.id) === splitSubId)?.name || ""
          }`}
          items={(
            subsidiaries.find((s) => String(s.id) === splitSubId)?.split_history || []
          ).map((sp: any) => ({
            id: sp.id,
            effective_from: sp.effective_from,
            effective_to: sp.effective_to,
            description: `جهد ${formatRatioPercent(sp.effort_share)} / مال ${formatRatioPercent(
              sp.money_share
            )}`,
            decision_ref: sp.decision_ref,
          }))}
        />
      )}

      <div className="panel">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <h3>قائمة شركات المجموعة</h3>
          <span style={{ fontSize: "0.8rem", color: "var(--color-on-surface-variant)" }}>
            يُمنع حذف أي شركة مرتبطة بسجلات مالية؛ يُستبدل بالأرشفة الموثقة
          </span>
        </div>
        {isAdmin && archiveTarget && (
          <ReasonDialog
            title={`تأكيد أرشفة الشركة: ${archiveTarget.name}`}
            reason={archiveReason}
            onChangeReason={setArchiveReason}
            isBusy={guard.isBusy(`company-archive-${archiveTarget.id}`)}
            onCancel={() => {
              setArchiveTarget(null);
              setArchiveReason("");
            }}
            onConfirm={() =>
              guard.run(`company-archive-${archiveTarget.id}`, async () => {
                const reasonText = archiveReason.trim();
                if (!reasonText) return;
                clearMessages();
                try {
                  await apiFetch(
                    `/api/companies/${archiveTarget.id}/archive/`,
                    {
                      method: "POST",
                      body: JSON.stringify({ reason: reasonText }),
                    },
                    token
                  );
                  setSuccessMsg(`تمت أرشفة الشركة ${archiveTarget.name}.`);
                  setArchiveTarget(null);
                  setArchiveReason("");
                  await loadCommonData(token);
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
          />
        )}
        <DataTable caption="الشركات" head={<>
              <th>المعرف</th>
              <th>الاسم</th>
              <th>النوع</th>
              <th>المجال</th>
              <th>تاريخ الإنشاء</th>
              <th>حصة الجهد</th>
              <th>حصة المال</th>
              <th>رأس المال المخصّص</th>
              <th>الحالة</th>
              {isAdmin && <th>الإجراء</th>}

          </>} colSpan={10}>
            {companies.map((c) => (
              <tr key={c.id}>
                <td>
                  <span className="code-chip">
                    {c.type === "parent" ? "الأم" : `فرعية-${c.id}`}
                  </span>
                </td>
                <td>
                  <strong>{c.name}</strong>
                </td>
                <td>{c.type === "parent" ? "شركة أم" : "شركة فرعية"}</td>
                <td>{c.sector || "—"}</td>
                <td>{formatDate(c.founded_on)}</td>
                <td>
                  {c.type === "subsidiary"
                    ? formatRatioPercent(c.effort_share ?? 0)
                    : "—"}
                </td>
                <td>
                  {c.type === "subsidiary"
                    ? formatRatioPercent(c.money_share ?? 0)
                    : "—"}
                </td>
                <td>{formatDzd(c.allocated_capital ?? "0.00")}</td>
                <td>
                  <StatusBadge status={c.is_active ? "active" : "superseded"} />
                </td>
                {isAdmin && (
                  <td>
                    {c.is_active && c.type === "subsidiary" && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "0.25rem 0.6rem", fontSize: "0.78rem" }}
                        disabled={guard.isBusy(`company-archive-${c.id}`)}
                        onClick={() => {
                          clearMessages();
                          setArchiveTarget(c);
                          setArchiveReason("");
                        }}
                      >
                        أرشفة
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}

        </DataTable>
      </div>
    </div>
  );
};
