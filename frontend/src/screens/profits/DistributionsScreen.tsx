import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { formatDzd, StatusBadge } from "../../components/SharedComponents";
import { DataTable } from "../../components/DataTable";
import { useDialogA11y } from "../../hooks/useDialogA11y";

export interface DistributionsScreenProps {
  guard: SubmitGuard;
  pnlTab: "all" | "profit" | "loss";
  setPnlTab: React.Dispatch<React.SetStateAction<"all" | "profit" | "loss">>;
  isAdmin: boolean;
  budgets: any[];
  clearMessages: () => void;
  token: string | null;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setDistributions: React.Dispatch<React.SetStateAction<any[]>>;
  setEntitlements: React.Dispatch<React.SetStateAction<any[]>>;
  setPayEntId: React.Dispatch<React.SetStateAction<string>>;
  setChoiceEntId: React.Dispatch<React.SetStateAction<string>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  distributions: any[];
  onOpenEntitlements?: (distributionId: number) => void;
  onOpenCapital?: () => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export const DistributionsScreen: React.FC<DistributionsScreenProps> = ({
  guard,
  pnlTab,
  setPnlTab,
  isAdmin,
  budgets,
  clearMessages,
  token,
  setSuccessMsg,
  setDistributions,
  setEntitlements,
  setPayEntId,
  setChoiceEntId,
  setErrorMsg,
  distributions,
  onOpenEntitlements,
  onOpenCapital,
  loading = false,
  error = null,
  onRetry,
}) => {
  const [previewData, setPreviewData] = React.useState<any | null>(null);
  const [previewModalError, setPreviewModalError] = React.useState<string>("");
  const [lastApprovedDistId, setLastApprovedDistId] = React.useState<number | null>(null);
  const [lastApprovedIsLoss, setLastApprovedIsLoss] = React.useState(false);

  const previewBusy = Boolean(
    previewData && guard.isBusy(`distribution-approve-${previewData.budget_id}`)
  );
  const previewDialogRef = useDialogA11y(
    Boolean(isAdmin && previewData),
    () => {
      setPreviewData(null);
      setPreviewModalError("");
    },
    previewBusy
  );

  const approvedBudgets = budgets.filter((b) => b.status === "approved");
  const hasApprovedBudget = approvedBudgets.length > 0;
  const hasAnyDist = distributions.length > 0;
  const hasApprovedDist = distributions.some((d) => d.status === "approved");
  const hasPendingPreview = Boolean(previewData);

  const step1 = hasApprovedBudget || hasAnyDist ? "done" : "current";
  const step2 = hasPendingPreview || hasAnyDist ? "done" : hasApprovedBudget ? "current" : "";
  const step3 = hasApprovedDist ? "done" : hasPendingPreview ? "current" : "";
  const step4 = hasApprovedDist ? "done" : "";
  const step5 = hasApprovedDist ? "done" : "";
  const step6 = hasApprovedDist ? "current" : "";

  const filteredDistributions = distributions.filter((d) => {
    const net = Number(d.net_result || 0);
    if (pnlTab === "profit") return net >= 0;
    if (pnlTab === "loss") return net < 0;
    return true;
  });

  const stepIcon = (st: string) =>
    st === "done" ? "✓" : st === "current" ? "●" : "○";

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>النتائج والتوزيعات</h2>
          <p className="page-subtitle">
            حساب النتيجة الصافية بعد المنح وتوزيع الأرباح اليومي والمرجّح زمنياً على شركاء
            الجهد والمال
          </p>
        </div>

        <div className="tabs-bar" style={{ marginBottom: 0, borderBottom: "none" }}>
          <button
            type="button"
            className={`btn ${pnlTab === "all" ? "" : "btn-secondary"}`}
            onClick={() => setPnlTab("all")}
          >
            كافة التوزيعات
          </button>
          <button
            type="button"
            className={`btn ${pnlTab === "profit" ? "" : "btn-secondary"}`}
            onClick={() => setPnlTab("profit")}
          >
            حالة الربح
          </button>
          <button
            type="button"
            className={`btn ${pnlTab === "loss" ? "" : "btn-secondary"}`}
            onClick={() => setPnlTab("loss")}
          >
            حالة الخسارة
          </button>
        </div>
      </div>

      {/* 6-Step Distribution Stepper */}
      <div className="panel">
        <ol className="stepper-grid">
          <li className={`stepper-item ${step1}`}>{stepIcon(step1)} 1. اعتماد النتيجة</li>
          <li className={`stepper-item ${step2}`}>{stepIcon(step2)} 2. إعداد التوزيع</li>
          <li className={`stepper-item ${step3}`}>{stepIcon(step3)} 3. مراجعة الحساب</li>
          <li className={`stepper-item ${step4}`}>{stepIcon(step4)} 4. اعتماد التوزيع</li>
          <li className={`stepper-item ${step5}`}>{stepIcon(step5)} 5. إنشاء الاستحقاق</li>
          <li className={`stepper-item ${step6}`}>{stepIcon(step6)} 6. المدفوعات والتسويات</li>
        </ol>
      </div>

      {isAdmin && (
        <div className="panel">
          <h3>اعتماد توزيع نتيجة ميزانية معتمدة</h3>
          {approvedBudgets.length === 0 ? (
            <div className="alert-info" style={{ marginBottom: 0 }}>
              لا توجد ميزانيات معتمدة بانتظار التوزيع حالياً — اعتمد ميزانية من شاشة الميزانيات أولاً.
            </div>
          ) : (
            <div className="form-row">
              {approvedBudgets.map((b) => (
                <div key={b.id}>
                  <button
                    type="button"
                    className="btn btn-success"
                    disabled={
                      b.subsidiary_is_active === false ||
                      guard.isBusy(`distribution-preview-${b.id}`) ||
                      guard.isBusy(`distribution-approve-${b.id}`)
                    }
                    title={
                      b.subsidiary_is_active === false
                        ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً"
                        : undefined
                    }
                    onClick={() =>
                      guard.run(`distribution-preview-${b.id}`, async () => {
                        clearMessages();
                        try {
                          const res = await apiFetch(
                            "/api/distributions/preview/",
                            {
                              method: "POST",
                              body: JSON.stringify({ budget_id: b.id }),
                            },
                            token
                          );
                          setPreviewModalError("");
                          setPreviewData(res);
                        } catch (err: any) {
                          setErrorMsg(err.message);
                        }
                      })
                    }
                  >
                    {guard.isBusy(`distribution-preview-${b.id}`)
                      ? "جارٍ تحميل المعاينة…"
                      : `معاينة واعتماد توزيع ${b.subsidiary_name} (${b.fiscal_year})`}
                  </button>
                  {b.subsidiary_is_active === false && (
                    <div className="muted" style={{ fontSize: "0.78rem", marginTop: "0.2rem" }}>
                      الشركة مؤرشفة — ألغِ الأرشفة أولاً
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {isAdmin && previewData && (
        <div
          className="detail-modal-overlay"
          onClick={() => !previewBusy && (setPreviewData(null), setPreviewModalError(""))}
        >
          <div
            ref={previewDialogRef}
            className="detail-modal-card wizard-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label={`معاينة توزيع ${previewData.subsidiary_name}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="wizard-modal-head">
              <h3 style={{ margin: 0 }}>
                معاينة التوزيع قبل القفل — {previewData.subsidiary_name} ({previewData.fiscal_year})
              </h3>
              <button
                type="button"
                className="filters-close-btn"
                disabled={previewBusy}
                onClick={() => {
                  setPreviewData(null);
                  setPreviewModalError("");
                }}
                aria-label="إغلاق المعاينة"
              >
                ✕
              </button>
            </div>
            {previewModalError && (
              <div className="alert-error modal-inline-error" role="alert">
                {previewModalError}
              </div>
            )}
            <div className="alert-info" style={{ marginBottom: "0.75rem" }}>
              النتيجة قبل المنح: <strong><bdi className="num-bidi">{formatDzd(previewData.result_before_grants)}</bdi></strong> ·
              المنح: <strong><bdi className="num-bidi">{formatDzd(previewData.total_grants)}</bdi></strong> ·
              الصافي الموزَّع: <strong><bdi className="num-bidi">{formatDzd(previewData.net_result)}</bdi></strong>
            </div>
            <DataTable
              caption="معاينة أنصبة الشركاء"
              colSpan={3}
              exportable={false}
              searchable={false}
              head={
                <>
                  <th>الشريك</th>
                  <th>العنصر</th>
                  <th>النصيب المتوقع</th>
                </>
              }
            >
              {(previewData.lines ?? []).map((l: any, idx: number) => (
                <tr key={idx}>
                  <td><strong>{l.participant_name}</strong></td>
                  <td>
                    <span
                      className={`badge ${
                        l.component === "effort"
                          ? "badge-submitted"
                          : l.component === "loss"
                            ? "badge-loss"
                            : "badge-draft"
                      }`}
                    >
                      {l.component === "effort" ? "جهد" : l.component === "loss" ? "خسارة" : "مال"}
                    </span>
                  </td>
                  <td><strong><bdi className="num-bidi">{formatDzd(l.share_amount)}</bdi></strong></td>
                </tr>
              ))}
            </DataTable>
            <div className="wizard-modal-foot" style={{ marginTop: "1rem" }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={previewBusy}
                onClick={() => {
                  setPreviewData(null);
                  setPreviewModalError("");
                }}
              >
                إلغاء
              </button>
              <button
                type="button"
                className="btn btn-success"
                disabled={previewBusy}
                onClick={() =>
                  guard.run(`distribution-approve-${previewData.budget_id}`, async () => {
                    clearMessages();
                    setPreviewModalError("");
                    try {
                      const approvedRes = await apiFetch<{ distribution_id?: number; id?: number }>(
                        "/api/distributions/approve/",
                        {
                          method: "POST",
                          body: JSON.stringify({
                            budget_id: previewData.budget_id,
                            idempotency_key: `UI-DIST-${previewData.budget_id}`,
                          }),
                        },
                        token
                      );
                      const isLossDist = Number(previewData.net_result || 0) < 0;
                      setSuccessMsg(
                        isLossDist
                          ? `تم اعتماد توزيع الخسارة لـ ${previewData.subsidiary_name} (${previewData.fiscal_year}) وتخفيض رأس المال وفق القواعد المعتمدة.`
                          : `تم اعتماد التوزيع وإنشاء الاستحقاقات لـ ${previewData.subsidiary_name} (${previewData.fiscal_year}).`
                      );
                      const createdDistId = approvedRes?.distribution_id ?? approvedRes?.id ?? null;
                      setPreviewData(null);
                      setPreviewModalError("");
                      const updatedDists = await apiFetch<any[]>("/api/distributions/", {}, token);
                      setDistributions(updatedDists);
                      const matchedDist =
                        createdDistId ??
                        updatedDists.find((d) => d.budget_id === previewData.budget_id)?.id ??
                        null;
                      setLastApprovedDistId(matchedDist);
                      setLastApprovedIsLoss(isLossDist);
                      const ents = await apiFetch<any[]>("/api/entitlements/", {}, token);
                      setEntitlements(ents);
                      if (ents.length > 0) {
                        setPayEntId((prev) => prev || String(ents[0].id));
                        setChoiceEntId((prev) => prev || String(ents[0].id));
                      }
                    } catch (err: any) {
                      setPreviewModalError(err?.message || "تعذر اعتماد التوزيع.");
                    }
                  })
                }
              >
                {previewBusy
                  ? "جارٍ الاعتماد…"
                  : "تأكيد واعتماد التوزيع"}
              </button>
            </div>
          </div>
        </div>
      )}

      {lastApprovedDistId !== null && !lastApprovedIsLoss && onOpenEntitlements && (
        <div className="alert-info" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
          <span>تم اعتماد التوزيع بنجاح. يمكنك الآن الانتقال مباشرة إلى استحقاقات هذا التوزيع لتوجيهها أو دفعها.</span>
          <button
            type="button"
            className="btn btn-success"
            onClick={() => onOpenEntitlements(lastApprovedDistId)}
          >
            الانتقال إلى استحقاقات هذا التوزيع
          </button>
        </div>
      )}

      {lastApprovedDistId !== null && lastApprovedIsLoss && (
        <div className="alert-warning" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
          <span>تم اعتماد توزيع الخسارة وتحميلها على أصحاب المال دون إنشاء استحقاقات ربح.</span>
          {onOpenCapital && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onOpenCapital}
            >
              عرض أثر الخسارة في رأس المال
            </button>
          )}
        </div>
      )}

      {error && distributions.length === 0 ? (
        <div className="screen-error-panel" role="alert">
          <div className="screen-error-title">تعذر تحميل التوزيعات</div>
          <p className="screen-error-desc">{error}</p>
          {onRetry && (
            <button type="button" className="btn btn-secondary" onClick={onRetry}>
              إعادة المحاولة
            </button>
          )}
        </div>
      ) : loading && distributions.length === 0 ? (
        <div className="panel" aria-busy="true" aria-label="جارٍ تحميل التوزيعات">
          <div className="table-loading-stack">
            <div className="skeleton-line skeleton-line-lg" />
            <div className="skeleton-line skeleton-line-md" />
            <div className="skeleton-line skeleton-line-sm" />
          </div>
        </div>
      ) : filteredDistributions.length === 0 ? (
        <div className="panel">
          <div className="empty-state-box">
            لا توجد توزيعات مطابقة للتصفية الحالية.
          </div>
        </div>
      ) : (
      filteredDistributions.map((d) => {
          const isLoss = Number(d.net_result || 0) < 0;
          return (
            <div className="panel" key={d.id}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  marginBottom: "0.75rem",
                }}
              >
                <h3 style={{ margin: 0 }}>
                  توزيع {d.subsidiary_name} — سنة {d.fiscal_year}{" "}
                  <StatusBadge status={d.status} />
                </h3>
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                  <span className="readonly-pill">🔒 محسوبة ومقفلة برمجياً</span>
                  {d.status === "approved" && onOpenEntitlements && Number(d.net_result || 0) > 0 && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={() => onOpenEntitlements(d.id)}
                    >
                      عرض استحقاقات هذا التوزيع
                    </button>
                  )}
                </div>
              </div>

              {isLoss && (
                <div className="alert-error">
                  تنبيه خسارة مالية: وفقاً لقواعد النظام، حصة شركاء الجهد من الخسارة =
                  0.00 د.ج، وتُحمَّل الخسارة بالكامل (100%) على الشركاء بالمال بنسبة رأس
                  المال المجمّع الموزون بالزمن مع تخفيض متوازن لرأس المال في بداية السنة
                  التالية.
                </div>
              )}

              <div className="card-grid" style={{ marginBottom: "0.75rem" }}>
                <div className="card card-derived">
                  <div className="card-title">النتيجة قبل خصم المنح</div>
                  <div className="card-value"><bdi className="num-bidi">{formatDzd(d.result_before_grants)}</bdi></div>
                </div>
                <div className="card card-derived">
                  <div className="card-title">إجمالي المنح المستقطعة</div>
                  <div className="card-value"><bdi className="num-bidi">{formatDzd(d.grants_total)}</bdi></div>
                </div>
                <div className="card card-derived">
                  <div className="card-title">النتيجة الصافية الموزَّعة</div>
                  <div className="card-value"><bdi className="num-bidi">{formatDzd(d.net_result)}</bdi></div>
                </div>
              </div>

              <DataTable caption="بنود التوزيع" head={<>
                    <th>الشريك</th>
                    <th>العنصر</th>
                    <th>النصيب (د.ج)</th>

                </>} colSpan={3}>
                  {(d.lines ?? []).map((line: any) => (
                    <tr key={line.id}>
                      <td>
                        <strong>{line.participant_name}</strong>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            line.component === "effort"
                              ? "badge-submitted"
                              : line.component === "loss"
                                ? "badge-loss"
                                : "badge-draft"
                          }`}
                        >
                          {line.component === "effort"
                            ? "جهد"
                            : line.component === "money"
                            ? "مال"
                            : "خسارة"}
                        </span>
                      </td>
                      <td><bdi className="num-bidi">{formatDzd(line.share_amount)}</bdi></td>
                    </tr>
                  ))}

              </DataTable>
            </div>
          );
        })
      )}
    </div>
  );
};
