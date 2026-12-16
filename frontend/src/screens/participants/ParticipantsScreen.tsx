import React, { useState } from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  DecisionRef,
  FieldError,
  formatDzd,
  formatRatioPercent,
  PercentInput,
  SubmitReason,
} from "../../components/SharedComponents";
import { DateField } from "../../components/DateField";
import { DataTable } from "../../components/DataTable";
import { Drawer } from "../../components/ui/Drawer";
import { formatDate } from "../../utils/format";

export interface ParticipantsScreenProps {
  guard: SubmitGuard;
  subsidiaries: any[];
  isAdmin: boolean;
  partName: string;
  setPartName: React.Dispatch<React.SetStateAction<string>>;
  partKind: string;
  setPartKind: React.Dispatch<React.SetStateAction<string>>;
  partStart: string;
  setPartStart: React.Dispatch<React.SetStateAction<string>>;
  clearMessages: () => void;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  token: string | null;
  loadCommonData: (activeToken: string | null) => Promise<void>;
  isEffortSum100: boolean;
  effortSum: number;
  rebalanceSubId: string;
  setRebalanceSubId: React.Dispatch<React.SetStateAction<string>>;
  rebalanceDate: string;
  setRebalanceDate: React.Dispatch<React.SetStateAction<string>>;
  rebalanceRef: string;
  setRebalanceRef: React.Dispatch<React.SetStateAction<string>>;
  rebalanceRows: { participation_id: string; effort_ratio: string }[];
  setRebalanceRows: React.Dispatch<
    React.SetStateAction<{ participation_id: string; effort_ratio: string }[]>
  >;
  participants: any[];
  stakeholderTab: "capital" | "sweat";
  setStakeholderTab: React.Dispatch<React.SetStateAction<"capital" | "sweat">>;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export const ParticipantsScreen: React.FC<ParticipantsScreenProps> = ({
  guard,
  subsidiaries,
  isAdmin,
  partName,
  setPartName,
  partKind,
  setPartKind,
  partStart,
  setPartStart,
  clearMessages,
  setErrorMsg,
  setSuccessMsg,
  token,
  loadCommonData,
  isEffortSum100,
  effortSum,
  rebalanceSubId,
  setRebalanceSubId,
  rebalanceDate,
  setRebalanceDate,
  rebalanceRef,
  setRebalanceRef,
  rebalanceRows,
  setRebalanceRows,
  participants,
  stakeholderTab,
  setStakeholderTab,
  loading = false,
  error = null,
  onRetry,
}) => {
  const [nameError, setNameError] = useState("");
  const [createDrawerError, setCreateDrawerError] = useState("");
  const [rebalanceDrawerError, setRebalanceDrawerError] = useState("");
  const [showCreateDrawer, setShowCreateDrawer] = useState(false);
  const [showRebalanceDrawer, setShowRebalanceDrawer] = useState(false);

  const prefillRebalanceForSub = (subId: string) => {
    setRebalanceSubId(subId);
    setRebalanceDrawerError("");
    const activeRows: { participation_id: string; effort_ratio: string }[] = [];
    for (const p of participants) {
      for (const ea of p.effort_assignments ?? []) {
        if (String(ea.subsidiary_id) === String(subId)) {
          activeRows.push({
            participation_id: String(p.id),
            effort_ratio: String(ea.effort_ratio),
          });
        }
      }
    }
    if (activeRows.length > 0) {
      setRebalanceRows(activeRows);
    } else {
      setRebalanceRows([{ participation_id: "", effort_ratio: "1.00000000" }]);
    }
  };

  const participantReasons = [
    ...(partName.trim() ? [] : ["أدخل الاسم الكامل للمشارك."]),
    ...(partStart ? [] : ["أدخل تاريخ البداية."]),
  ];
  const selectedRebalanceSub = subsidiaries.find((s) => String(s.id) === rebalanceSubId);
  const isRebalanceSubArchived = selectedRebalanceSub?.is_active === false;
  const hasEmptyRebalancePartner = rebalanceRows.some((r) => !r.participation_id);
  const nonEmptyIds = rebalanceRows.map((r) => r.participation_id).filter(Boolean);
  const hasDuplicateRebalancePartner = new Set(nonEmptyIds).size !== nonEmptyIds.length;
  const hasInvalidRowRatio = rebalanceRows.some((r) => {
    const n = Number(r.effort_ratio || 0);
    return !Number.isFinite(n) || n <= 0 || n > 1;
  });
  const effortReasons = [
    ...(isEffortSum100 ? [] : ["يجب أن يكون مجموع نسب الجهد 100.00% بالضبط."]),
    ...(hasEmptyRebalancePartner ? ["اختر شريك الجهد في كل سطر."] : []),
    ...(hasDuplicateRebalancePartner ? ["لا يمكن تكرار نفس شريك الجهد في أكثر من سطر."] : []),
    ...(hasInvalidRowRatio ? ["يجب أن تكون نسبة كل شريك أكبر من 0% ولا تتجاوز 100%."] : []),
    ...(rebalanceSubId ? [] : ["اختر الشركة الفرعية."]),
    ...(rebalanceDate ? [] : ["أدخل تاريخ السريان."]),
    ...(isRebalanceSubArchived ? ["الشركة مؤرشفة — ألغِ الأرشفة أولاً."] : []),
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>المشاركون (المستثمرون وشركاء الجهد)</h2>
          <p className="page-subtitle">
            إدارة المستثمرين بالمال وشركاء الجهد وضمان توازن النسب اليومي (100%)
          </p>
        </div>
        {isAdmin && (
          <div className="ds-header-actions">
            <button
              type="button"
              className="btn"
              onClick={() => {
                clearMessages();
                setNameError("");
                setCreateDrawerError("");
                setShowCreateDrawer(true);
              }}
            >
              + إضافة مشارك
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                clearMessages();
                if (rebalanceSubId) prefillRebalanceForSub(rebalanceSubId);
                setShowRebalanceDrawer(true);
              }}
            >
              موازنة نسب الجهد
            </button>
          </div>
        )}
      </div>

      {/* 100% Effort Ratio Indicator Bar per Subsidiary */}
      {subsidiaries.length > 0 && (
        <div className="panel">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "0.75rem",
              flexWrap: "wrap",
            }}
          >
            <h3 style={{ margin: 0 }}>حالة توازن نسب الجهد للسنة الحالية</h3>
            <span style={{ fontSize: "0.8rem", color: "var(--color-on-surface-variant)" }}>
              يجب أن يساوي إجمالي نسب الجهد 100.00% في كل يوم من السنة التجارية
            </span>
          </div>
          <div className="card-grid" style={{ marginBottom: 0 }}>
            {subsidiaries.map((sub) => {
              const ratioNum = Number(sub.effort_ratio_sum ?? 1);
              const isOk = Math.abs(ratioNum - 1) < 0.0001;
              return (
                <div key={sub.id} className="card">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <strong>{sub.name}</strong>
                    <span
                      className={`badge ${isOk ? "badge-approved" : "badge-incomplete"}`}
                    >
                      {formatRatioPercent(ratioNum)} {isOk ? "(متوازنة)" : "(غير متوازنة)"}
                    </span>
                  </div>
                  <div className="progress-track">
                    <div
                      className={isOk ? "progress-fill-ok" : "progress-fill-err"}
                      style={{ width: `${Math.min(100, ratioNum * 100)}%` }}
                    />
                  </div>
                  {isAdmin && (
                    <div style={{ marginTop: "0.5rem", display: "flex", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "0.2rem 0.55rem", fontSize: "0.78rem" }}
                        onClick={() => {
                          clearMessages();
                          prefillRebalanceForSub(String(sub.id));
                          setShowRebalanceDrawer(true);
                        }}
                      >
                        موازنة
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {isAdmin && (
        <Drawer
          open={showCreateDrawer}
          onClose={() => setShowCreateDrawer(false)}
          title="تسجيل مشارك جديد في الشركة الأم"
          error={createDrawerError}
          busy={guard.isBusy("participant-create")}
        >
          <div className="form-row">
            <div className="form-field">
              <label htmlFor="part-name">الاسم الكامل</label>
              <input
                id="part-name"
                value={partName}
                onChange={(e) => {
                  setPartName(e.target.value);
                  if (nameError) setNameError("");
                }}
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameError ? "part-name-error" : undefined}
                className={nameError ? "input-invalid" : undefined}
              />
              {nameError && <FieldError id="part-name-error">{nameError}</FieldError>}
            </div>
            <div className="form-field">
              <label htmlFor="part-kind">نوع المشاركة</label>
              <select
                id="part-kind"
                value={partKind}
                onChange={(e) => setPartKind(e.target.value)}
              >
                <option value="money_only">مستثمر (مال فقط)</option>
                <option value="effort_only">شريك جهد فقط</option>
                <option value="effort_and_money">شريك جهد ومال معاً</option>
              </select>
            </div>
            <DateField
              id="part-start"
              label="تاريخ البداية"
              value={partStart}
              onChange={setPartStart}
            />
            <button
              type="button"
              className="btn"
              disabled={!partStart || guard.isBusy("participant-create")}
              aria-describedby="participant-save-reason"
              onClick={() =>
                guard.run("participant-create", async () => {
                clearMessages();
                if (!partName.trim()) {
                  setNameError("الاسم الكامل للمشارك مطلوب ولا يمكن أن يكون فارغاً.");
                  return;
                }
                try {
                  await apiFetch(
                    "/api/participants/",
                    {
                      method: "POST",
                      body: JSON.stringify({
                        full_name: partName,
                        kind: partKind,
                        started_on: partStart,
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم تسجيل المشارك بنجاح.");
                  setPartName("");
                  setCreateDrawerError("");
                  setShowCreateDrawer(false);
                  await loadCommonData(token);
                } catch (err: any) {
                  setCreateDrawerError(err?.message || "تعذر تسجيل المشارك.");
                  setErrorMsg(err.message);
                }
              })
            }
            >
              تسجيل المشاركة
            </button>
          </div>
          <SubmitReason id="participant-save-reason" reasons={participantReasons} />
        </Drawer>
      )}

      {isAdmin && (
        <Drawer
          open={showRebalanceDrawer}
          onClose={() => setShowRebalanceDrawer(false)}
          title="إعادة موازنة نسب شركاء الجهد"
          error={rebalanceDrawerError}
          busy={guard.isBusy("effort-rebalance")}
        >
          <div className={isEffortSum100 ? "alert-info" : "alert-error"}>
            مجموع نسب شركاء الجهد الحالي: {formatRatioPercent(effortSum)}{" "}
            {isEffortSum100
              ? "(المجموع يساوي 100% تماماً)"
              : "— يجب أن يساوي المجموع 100% ليُسمح بالحفظ"}
          </div>
          <div className="form-row">
            <div className="form-field">
              <label htmlFor="reb-sub">الشركة الفرعية</label>
              <select
                id="reb-sub"
                value={rebalanceSubId}
                onChange={(e) => prefillRebalanceForSub(e.target.value)}
              >
                {subsidiaries.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <DateField
              id="reb-date"
              label="تاريخ السريان"
              value={rebalanceDate}
              onChange={setRebalanceDate}
            />
            <DecisionRef id="reb-ref" value={rebalanceRef} onChange={setRebalanceRef} />
          </div>
          {rebalanceRows.map((row, idx) => (
            <div className="form-row" key={idx} style={{ alignItems: "flex-end" }}>
              <div className="form-field">
                <label htmlFor={`reb-part-${idx}`}>شريك الجهد</label>
                <select
                  id={`reb-part-${idx}`}
                  value={row.participation_id}
                  onChange={(e) => {
                    const next = [...rebalanceRows];
                    next[idx].participation_id = e.target.value;
                    setRebalanceRows(next);
                  }}
                >
                  <option value="">اختر شريك جهد</option>
                  {participants
                    .filter((p) => p.kind !== "money_only")
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name}
                      </option>
                    ))}
                </select>
              </div>
              <PercentInput
                id={`reb-ratio-${idx}`}
                label="نسبة الشريك من الجهد"
                fractionValue={row.effort_ratio}
                onChangeFraction={(val) => {
                  const next = [...rebalanceRows];
                  next[idx].effort_ratio = val;
                  setRebalanceRows(next);
                }}
              />
              {rebalanceRows.length > 1 && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ marginBottom: "0.25rem" }}
                  onClick={() =>
                    setRebalanceRows(rebalanceRows.filter((_, i) => i !== idx))
                  }
                >
                  حذف
                </button>
              )}
            </div>
          ))}
          <div className="form-row">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                setRebalanceRows([
                  ...rebalanceRows,
                  { participation_id: "", effort_ratio: "0.00000000" },
                ])
              }
            >
              إضافة سطر شريك جهد
            </button>
            <button
              type="button"
              className="btn"
              disabled={
                !isEffortSum100 ||
                hasEmptyRebalancePartner ||
                hasDuplicateRebalancePartner ||
                hasInvalidRowRatio ||
                !rebalanceSubId ||
                !rebalanceDate ||
                isRebalanceSubArchived ||
                guard.isBusy("effort-rebalance")
              }
              aria-describedby="effort-save-reason"
              onClick={() =>
                guard.run("effort-rebalance", async () => {
                clearMessages();
                setRebalanceDrawerError("");
                try {
                  await apiFetch(
                    `/api/companies/${rebalanceSubId}/effort/`,
                    {
                      method: "POST",
                      body: JSON.stringify({
                        effective_from: rebalanceDate,
                        decision_ref: rebalanceRef,
                        assignments: rebalanceRows,
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم تحديث وموازنة نسب الجهد بنجاح.");
                  setShowRebalanceDrawer(false);
                  await loadCommonData(token);
                } catch (err: any) {
                  setRebalanceDrawerError(err?.message || "تعذر حفظ نسب الجهد.");
                  setErrorMsg(err.message);
                }
              })
            }
            >
              حفظ نسب الجهد (100%)
            </button>
          </div>
          <SubmitReason id="effort-save-reason" reasons={effortReasons} />
        </Drawer>
      )}

      {/* Tabs: Investors vs Effort Partners */}
      <div className="panel">
        <div className="tabs-bar" role="tablist" aria-label="تصنيف المشاركين">
          <button
            type="button"
            role="tab"
            aria-selected={stakeholderTab === "capital"}
            className={`tab-btn ${stakeholderTab === "capital" ? "active" : ""}`}
            onClick={() => setStakeholderTab("capital")}
          >
            المستثمرون وشركاء المال
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={stakeholderTab === "sweat"}
            className={`tab-btn ${stakeholderTab === "sweat" ? "active" : ""}`}
            onClick={() => setStakeholderTab("sweat")}
          >
            شركاء الجهد ونسبهم في الفرعيات
          </button>
        </div>

        {stakeholderTab === "capital" ? (
          <div className="mobile-cards-panel">
          <DataTable
            caption="المشاركون بالمال"
            colSpan={5}
            loading={loading}
            error={error}
            onRetry={onRetry}
            isEmpty={participants.length === 0}
            emptyMessage="لا يوجد مشاركون مسجلون بعد."
            head={
              <>
                <th>الاسم الكامل</th>
                <th>نوع المشاركة</th>
                <th>رأس المال الحالي</th>
                <th>نسبة المجمّع</th>
                <th>تاريخ البداية</th>
              </>
            }
          >
              {participants.map((p) => (
                <tr key={p.id}>
                  <td data-label="الاسم الكامل">
                    <strong>{p.full_name}</strong>
                  </td>
                  <td data-label="نوع المشاركة">
                    <span className="badge badge-draft">
                      {p.kind === "money_only"
                        ? "مستثمر (مال فقط)"
                        : p.kind === "effort_only"
                        ? "شريك جهد فقط"
                        : "شريك جهد ومال"}
                    </span>
                  </td>
                  <td data-label="رأس المال الحالي"><bdi className="num-bidi">{formatDzd(p.current_capital ?? "0.00")}</bdi></td>
                  <td data-label="نسبة المجمّع">{p.pool_percent ? `${p.pool_percent}%` : "0.00%"}</td>
                  <td data-label="تاريخ البداية">{formatDate(p.started_on)}</td>
                </tr>
              ))}
          </DataTable>
          </div>
        ) : (
          <div className="mobile-cards-panel">
          <DataTable
            caption="شركاء الجهد"
            colSpan={4}
            loading={loading}
            error={error}
            onRetry={onRetry}
            isEmpty={participants.filter((p) => p.kind !== "money_only").length === 0}
            emptyMessage="لا يوجد شركاء جهد مسجلون بعد."
            head={
              <>
                <th>شريك الجهد</th>
                <th>نوع المشاركة</th>
                <th>الفرعيات ونسب الجهد الحالية</th>
                <th>تاريخ البداية</th>
              </>
            }
          >
              {participants
                .filter((p) => p.kind !== "money_only")
                .map((p) => (
                  <tr key={p.id}>
                    <td data-label="شريك الجهد">
                      <strong>{p.full_name}</strong>
                    </td>
                    <td data-label="نوع المشاركة">
                      {p.kind === "effort_only" ? "شريك جهد فقط" : "شريك جهد ومال"}
                    </td>
                    <td data-label="الفرعيات ونسب الجهد الحالية">
                      {(p.effort_assignments ?? []).length === 0
                        ? "لا توجد تعيينات نشطة"
                        : (p.effort_assignments ?? [])
                            .map(
                              (ea: any) =>
                                `${ea.subsidiary_name}: ${formatRatioPercent(
                                  ea.effort_ratio
                                )}`
                            )
                            .join(" | ")}
                    </td>
                    <td data-label="تاريخ البداية">{formatDate(p.started_on)}</td>
                  </tr>
                ))}
          </DataTable>
          </div>
        )}
      </div>
    </div>
  );
};
