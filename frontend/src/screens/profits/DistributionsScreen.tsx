import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { StatusBadge } from "../../components/SharedComponents";
import { DataTable } from "../../components/DataTable";
import { useDialogA11y } from "../../hooks/useDialogA11y";
import { Amount, LtrBdi } from "../../components/ui/Bdi";
import { StatusIcon } from "../../components/ui/AlertIcon";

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

  const steps: { num: number; label: string; state: string }[] = [
    { num: 1, label: "اعتماد النتيجة", state: step1 },
    { num: 2, label: "إعداد التوزيع", state: step2 },
    { num: 3, label: "مراجعة الحساب", state: step3 },
    { num: 4, label: "اعتماد التوزيع", state: step4 },
    { num: 5, label: "إنشاء الاستحقاق", state: step5 },
    { num: 6, label: "المدفوعات والتسويات", state: step6 },
  ];

  const filteredDistributions = distributions.filter((d) => {
    const net = Number(d.net_result || 0);
    if (pnlTab === "profit") return net >= 0;
    if (pnlTab === "loss") return net < 0;
    return true;
  });

  const previewIsLoss = Boolean(previewData && Number(previewData.net_result || 0) < 0);

  return (
    <div className="screen-stack">
      <div className="page-header">
        <div>
          <h1>النتائج والتوزيعات</h1>
          <p className="page-subtitle">
            حساب النتيجة الصافية بعد المنح وتوزيع الأرباح اليومي والمرجّح زمنياً على شركاء
            الجهد والمال
          </p>
        </div>

        <div
          className="profits-filter-tabs"
          role="tablist"
          aria-label="تصفية التوزيعات حسب نوع النتيجة"
        >
          <button
            type="button"
            role="tab"
            aria-selected={pnlTab === "all"}
            className={`btn ${pnlTab === "all" ? "" : "btn-secondary"}`}
            onClick={() => setPnlTab("all")}
          >
            كافة التوزيعات
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={pnlTab === "profit"}
            className={`btn ${pnlTab === "profit" ? "" : "btn-secondary"}`}
            onClick={() => setPnlTab("profit")}
          >
            حالة الربح
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={pnlTab === "loss"}
            className={`btn ${pnlTab === "loss" ? "" : "btn-secondary"}`}
            onClick={() => setPnlTab("loss")}
          >
            حالة الخسارة
          </button>
        </div>
      </div>

      {/* 6-Step Distribution Stepper */}
      <div className="panel profits-stepper-panel">
        <ol className="profits-stepper-list" aria-label="مراحل مسار التوزيع">
          {steps.map((s) => (
            <li key={s.num} className={`profits-stepper-item ${s.state}`}>
              <span className="profits-stepper-num" aria-hidden="true">
                {s.state === "done" ? "✓" : <LtrBdi>{s.num}</LtrBdi>}
              </span>
              <span className="profits-stepper-label">{s.label}</span>
            </li>
          ))}
        </ol>
      </div>

      {isAdmin && (
        <div className="panel">
          <h2 className="profits-panel-heading">اعتماد توزيع نتيجة ميزانية معتمدة</h2>
          {approvedBudgets.length === 0 ? (
            <div className="alert-info profits-inline-banner">
              <span className="profits-inline-banner-body">
                <StatusIcon tone="info" />
                <span>
                  لا توجد ميزانيات معتمدة بانتظار التوزيع حالياً — اعتمد ميزانية من شاشة الميزانيات أولاً.
                </span>
              </span>
            </div>
          ) : (
            <div className="profits-approve-grid">
              {approvedBudgets.map((b) => (
                <div key={b.id} className="profits-approve-item">
                  <button
                    type="button"
                    className="btn"
                    aria-label={
                      guard.isBusy(`distribution-preview-${b.id}`)
                        ? "جارٍ تحميل المعاينة…"
                        : `معاينة واعتماد توزيع ${b.subsidiary_name} (${b.fiscal_year})`
                    }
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
                    {guard.isBusy(`distribution-preview-${b.id}`) ? (
                      "جارٍ تحميل المعاينة…"
                    ) : (
                      <>
                        معاينة واعتماد توزيع {b.subsidiary_name} (<LtrBdi>{b.fiscal_year}</LtrBdi>)
                      </>
                    )}
                  </button>
                  {b.subsidiary_is_active === false && (
                    <div className="ent-archived-note">
                      <StatusIcon tone="warning" size={14} />
                      <span>الشركة مؤرشفة — ألغِ الأرشفة أولاً</span>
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
              <h2 className="profits-panel-heading" style={{ margin: 0 }}>
                معاينة التوزيع قبل القفل — {previewData.subsidiary_name} (<LtrBdi>{previewData.fiscal_year}</LtrBdi>)
              </h2>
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
              <div className="alert-error modal-inline-error dist-alert-row" role="alert">
                <StatusIcon tone="error" />
                <span>{previewModalError}</span>
              </div>
            )}
            {previewIsLoss && (
              <div className="alert-error dist-alert-row" role="status">
                <StatusIcon tone="error" />
                <span>
                  توزيع خسارة: نصيب شركاء الجهد = <Amount value="0.00" />، وتُوزَّع الخسارة
                  كاملةً على الشركاء بالمال بنسبة رأس المال المجمّع مع تخفيض تلقائي لرأس المال
                  في أول يوم من السنة التجارية التالية، ودون إنشاء استحقاقات ربح.
                </span>
              </div>
            )}
            <div className={`dist-preview-summary ${previewIsLoss ? "is-loss" : ""}`}>
              <div className="dist-preview-metric">
                <span className="dist-preview-metric-label">النتيجة قبل المنح</span>
                <span className="dist-preview-metric-val">
                  <Amount value={previewData.result_before_grants} />
                </span>
              </div>
              <div className="dist-preview-metric">
                <span className="dist-preview-metric-label">المنح</span>
                <span className="dist-preview-metric-val">
                  <Amount value={previewData.total_grants} />
                </span>
              </div>
              <div className="dist-preview-metric">
                <span className="dist-preview-metric-label">الصافي الموزَّع</span>
                <span className="dist-preview-metric-val">
                  <Amount value={previewData.net_result} />
                </span>
                {previewIsLoss && (
                  <span className="dist-loss-pill">
                    <StatusIcon tone="error" size={14} />
                    <span>صافي خسارة (لا تُحسب منح)</span>
                  </span>
                )}
              </div>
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
                  <td data-label="الشريك">
                    <strong>{l.participant_name}</strong>
                  </td>
                  <td data-label="العنصر">
                    <span
                      className={`badge ent-badge-inline ${
                        l.component === "effort"
                          ? "badge-submitted"
                          : l.component === "loss"
                            ? "badge-loss"
                            : "badge-draft"
                      }`}
                    >
                      {l.component === "loss" && <StatusIcon tone="error" size={14} />}
                      <span>
                        {l.component === "effort"
                          ? "جهد"
                          : l.component === "loss"
                            ? "خسارة"
                            : "مال"}
                      </span>
                    </span>
                  </td>
                  <td data-label="النصيب المتوقع">
                    <strong className={Number(l.share_amount || 0) < 0 ? "ent-amount-negative" : undefined}>
                      <Amount value={l.share_amount} />
                    </strong>
                  </td>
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
                <StatusIcon tone="success" size={16} />
                <span>{previewBusy ? "جارٍ الاعتماد…" : "تأكيد واعتماد التوزيع"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {lastApprovedDistId !== null && !lastApprovedIsLoss && onOpenEntitlements && (
        <div className="alert-info profits-inline-banner" role="status">
          <span className="profits-inline-banner-body">
            <StatusIcon tone="success" />
            <span>
              تم اعتماد التوزيع بنجاح. يمكنك الآن الانتقال مباشرة إلى استحقاقات هذا التوزيع
              لتوجيهها أو دفعها.
            </span>
          </span>
          <button
            type="button"
            className="btn"
            onClick={() => onOpenEntitlements(lastApprovedDistId)}
          >
            الانتقال إلى استحقاقات هذا التوزيع
          </button>
        </div>
      )}

      {lastApprovedDistId !== null && lastApprovedIsLoss && (
        <div className="alert-warning profits-inline-banner" role="status">
          <span className="profits-inline-banner-body">
            <StatusIcon tone="warning" />
            <span>
              تم اعتماد توزيع الخسارة وتحميلها على أصحاب المال دون إنشاء استحقاقات ربح.
            </span>
          </span>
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
          <div className="screen-error-title">
            <StatusIcon tone="error" />
            <span>تعذر تحميل التوزيعات</span>
          </div>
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
            <StatusIcon tone="info" />
            <span>لا توجد توزيعات مطابقة للتصفية الحالية.</span>
          </div>
        </div>
      ) : (
        filteredDistributions.map((d) => {
          const isLoss = Number(d.net_result || 0) < 0;
          return (
            <div className="panel mobile-cards-panel" key={d.id}>
              <div className="dist-card-header">
                <h2 className="dist-card-title">
                  <span>
                    توزيع {d.subsidiary_name} — سنة <LtrBdi>{d.fiscal_year}</LtrBdi>
                  </span>
                  <StatusBadge status={d.status} />
                </h2>
                <div className="dist-card-actions">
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
                <div className="alert-error dist-alert-row" role="status">
                  <StatusIcon tone="error" />
                  <span>
                    تنبيه خسارة مالية: وفقاً لقواعد النظام، حصة شركاء الجهد من الخسارة ={" "}
                    <Amount value="0.00" />، وتُحمَّل الخسارة بالكامل (
                    <LtrBdi>100%</LtrBdi>) على الشركاء بالمال بنسبة رأس المال المجمّع الموزون
                    بالزمن مع تخفيض متوازن لرأس المال في بداية السنة التالية.
                  </span>
                </div>
              )}

              <div className="dist-kpi-grid">
                <div className="dist-kpi-card">
                  <div className="dist-kpi-label">النتيجة قبل خصم المنح</div>
                  <div className="dist-kpi-value">
                    <Amount value={d.result_before_grants} />
                  </div>
                </div>
                <div className="dist-kpi-card">
                  <div className="dist-kpi-label">إجمالي المنح المستقطعة</div>
                  <div className="dist-kpi-value">
                    <Amount value={d.grants_total} />
                  </div>
                </div>
                <div className={`dist-kpi-card ${isLoss ? "is-loss" : ""}`}>
                  <div className="dist-kpi-label">النتيجة الصافية الموزَّعة</div>
                  <div className="dist-kpi-value">
                    <Amount value={d.net_result} />
                  </div>
                  {isLoss && (
                    <span className="dist-loss-pill">
                      <StatusIcon tone="error" size={14} />
                      <span>صافي خسارة (لا تُحسب منح)</span>
                    </span>
                  )}
                </div>
              </div>

              <DataTable
                caption="بنود التوزيع"
                head={
                  <>
                    <th>الشريك</th>
                    <th>العنصر</th>
                    <th>النصيب (د.ج)</th>
                  </>
                }
                colSpan={3}
              >
                {(d.lines ?? []).map((line: any) => {
                  const shareNum = Number(line.share_amount || 0);
                  return (
                    <tr key={line.id}>
                      <td data-label="الشريك">
                        <strong>{line.participant_name}</strong>
                      </td>
                      <td data-label="العنصر">
                        <span
                          className={`badge ent-badge-inline ${
                            line.component === "effort"
                              ? "badge-submitted"
                              : line.component === "loss"
                                ? "badge-loss"
                                : "badge-draft"
                          }`}
                        >
                          {line.component === "loss" && <StatusIcon tone="error" size={14} />}
                          <span>
                            {line.component === "effort"
                              ? "جهد"
                              : line.component === "money"
                                ? "مال"
                                : "خسارة"}
                          </span>
                        </span>
                      </td>
                      <td data-label="النصيب (د.ج)">
                        <span className={shareNum < 0 ? "ent-amount-negative" : undefined}>
                          <Amount value={line.share_amount} />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </DataTable>
            </div>
          );
        })
      )}
    </div>
  );
};
