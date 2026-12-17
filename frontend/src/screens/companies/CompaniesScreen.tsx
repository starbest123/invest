import React, { useState } from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  DecisionRef,
  FieldError,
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
import { Drawer } from "../../components/ui/Drawer";
import { Amount, LtrBdi, Pct } from "../../components/ui/Bdi";
import { StatusIcon } from "../../components/ui/AlertIcon";
import { ScreenKey } from "../../types";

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
  setScreen?: React.Dispatch<React.SetStateAction<ScreenKey>>;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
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
  setScreen,
  loading = false,
  error = null,
  onRetry,
}) => {
  const [nameError, setNameError] = useState("");
  const [createDrawerError, setCreateDrawerError] = useState("");
  const [splitDrawerError, setSplitDrawerError] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<any | null>(null);
  const [archiveReason, setArchiveReason] = useState("");
  const [archiveBlockers, setArchiveBlockers] = useState<any[]>([]);
  const [archiveAssets, setArchiveAssets] = useState<any[]>([]);
  const [archiveCheckLoading, setArchiveCheckLoading] = useState(false);
  const [archiveCheckError, setArchiveCheckError] = useState("");
  const [ackAssets, setAckAssets] = useState(false);
  const [unarchiveTarget, setUnarchiveTarget] = useState<any | null>(null);
  const [unarchiveReason, setUnarchiveReason] = useState("");
  const [showCreateDrawer, setShowCreateDrawer] = useState(false);
  const [showSplitDrawer, setShowSplitDrawer] = useState(false);
  const [historyCompany, setHistoryCompany] = useState<any | null>(null);

  const syncSplitFieldsForSub = (subId: string) => {
    setSplitSubId(subId);
    const sub = subsidiaries.find((s) => String(s.id) === String(subId));
    if (sub && sub.effort_share !== undefined && sub.effort_share !== null) {
      const eff = Number(sub.effort_share);
      setSplitEffort(eff.toFixed(8));
      setSplitMoney(Math.max(0, 1 - eff).toFixed(8));
    }
  };

  const openSplitForCompany = (c: any) => {
    clearMessages();
    setSplitDrawerError("");
    syncSplitFieldsForSub(String(c.id));
    setShowSplitDrawer(true);
  };

  const runArchiveCheck = (companyId: number) => {
    setArchiveCheckLoading(true);
    setArchiveCheckError("");
    void apiFetch<any>(`/api/companies/${companyId}/archive-check/`, {}, token)
      .then((res) => {
        if (res && !Array.isArray(res)) {
          setArchiveBlockers(Array.isArray(res.blockers) ? res.blockers : []);
          setArchiveAssets(Array.isArray(res.assets) ? res.assets : []);
        }
      })
      .catch((err: any) => {
        setArchiveCheckError(
          err?.message || "تعذر التحقق المسبق من موانع الأرشفة. يمكنك إعادة المحاولة."
        );
      })
      .finally(() => {
        setArchiveCheckLoading(false);
      });
  };

  const startArchiveFlow = (c: any) => {
    clearMessages();
    setUnarchiveTarget(null);
    setArchiveTarget(c);
    setArchiveReason("");
    setArchiveBlockers([]);
    setArchiveAssets([]);
    setAckAssets(false);
    runArchiveCheck(c.id);
  };

  const companyReasons = [
    ...(compName.trim() ? [] : ["أدخل اسم الشركة."]),
    ...(compFounded ? [] : ["أدخل تاريخ الإنشاء."]),
  ];
  const selectedSplitSub = subsidiaries.find((s) => String(s.id) === splitSubId);
  const isSplitSubArchived = selectedSplitSub?.is_active === false;
  const splitReasons = [
    ...(splitDate ? [] : ["أدخل تاريخ السريان."]),
    ...(isSplitSubArchived ? ["الشركة مؤرشفة — ألغِ الأرشفة أولاً."] : []),
  ];

  const splitEffortPct = Math.min(100, Math.max(0, Number(splitEffort || 0) * 100));
  const splitMoneyPct = Math.min(100, Math.max(0, Number(splitMoney || 0) * 100));

  return (
    <div className="screen-stack">
      <div className="page-header">
        <div>
          <h1>الشركات</h1>
          <p className="page-subtitle">
            فصل الشركة الأم الحاضنة لرأس المال عن الشركات الفرعية التشغيلية وتحديد نسب
            الجهد والمال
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
              + إضافة شركة
            </button>
          </div>
        )}
      </div>

      {/* Parent Company Banking-Blue Hero Card */}
      <section className="parent-hero-card" aria-label="ملخص الشركة الأم">
        <div className="parent-hero-main">
          <div className="parent-hero-title-row">
            <h2>الشركة الأم: {parentCompany?.name || "مجموعة الشركات الأم"}</h2>
            <span className="parent-hero-badge">كيان حاضن لرأس المال</span>
          </div>
          <p className="parent-hero-desc">
            هذا الكيان مخصّص لتجميع وتخصيص رأس المال فقط؛ لا تصدر له ميزانية ختامية ولا
            نتيجة مالية ولا توزيع أرباح.
          </p>
        </div>
        <div className="parent-hero-metrics">
          <div className="parent-hero-metric">
            <div className="parent-hero-metric-label">إجمالي رأس المال المجمّع</div>
            <div className="parent-hero-metric-val">
              <Amount value={parentCompany?.allocated_capital || "0.00"} />
            </div>
          </div>
          <div className="parent-hero-metric">
            <div className="parent-hero-metric-label">المشاركون</div>
            <div className="parent-hero-metric-val">
              <LtrBdi>{participants.length}</LtrBdi>
            </div>
          </div>
        </div>
      </section>

      {isAdmin && (
        <Drawer
          open={showCreateDrawer}
          onClose={() => setShowCreateDrawer(false)}
          title="إضافة شركة جديدة"
          subtitle="تسجيل كيان جديد ضمن هيكل المجموعة وتحديد تاريخ تأسيسه"
          error={createDrawerError}
          busy={guard.isBusy("company-create")}
        >
          <div className="drawer-form-stack">
            <ImpactSummary
              summaryText={`سيتم تسجيل الشركة "${compName || "..."}" كـ${
                compType === "parent" ? "شركة أم" : "شركة فرعية"
              } بتاريخ إنشاء ${compFounded || "—"}.`}
            />
            <div className="drawer-form-section">
              <div className="drawer-form-grid">
                <div className="form-field drawer-field-full">
                  <label htmlFor="comp-name">اسم الشركة</label>
                  <input
                    id="comp-name"
                    placeholder="مثال: فرعية الصناعات التحويلية"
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
                    placeholder="مثال: التجارة، النقل، التصنيع"
                    value={compSector}
                    onChange={(e) => setCompSector(e.target.value)}
                  />
                </div>
                <div className="drawer-field-full">
                  <DateField
                    id="comp-founded"
                    label="تاريخ الإنشاء"
                    value={compFounded}
                    onChange={setCompFounded}
                  />
                </div>
              </div>
            </div>
            <div className="drawer-form-footer">
              <SubmitReason id="company-save-reason" reasons={companyReasons} />
              <div className="drawer-form-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={guard.isBusy("company-create")}
                  onClick={() => setShowCreateDrawer(false)}
                >
                  إلغاء
                </button>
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
                        setCreateDrawerError("");
                        setShowCreateDrawer(false);
                        await loadCommonData(token);
                      } catch (err: any) {
                        setCreateDrawerError(err?.message || "تعذر إنشاء الشركة.");
                        setErrorMsg(err.message);
                      }
                    })
                  }
                >
                  حفظ الشركة
                </button>
              </div>
            </div>
          </div>
        </Drawer>
      )}

      {isAdmin && subsidiaries.length > 0 && (
        <Drawer
          open={showSplitDrawer}
          onClose={() => setShowSplitDrawer(false)}
          title={`تحديث حصة الجهد وحصة المال — ${selectedSplitSub?.name || ""}`}
          subtitle="تُضبط الحصة المقابلة تلقائياً ليبقى المجموع مساوياً 100%"
          error={splitDrawerError}
          busy={guard.isBusy("company-split")}
        >
          <div className="drawer-form-stack">
            {/* Live visual split preview */}
            <div className="split-live-preview" aria-live="polite">
              <div className="split-live-head">
                <span className="split-legend-item">
                  <span className="split-dot is-effort" aria-hidden="true" />
                  حصة الجهد: <strong><Pct fraction={splitEffort} /></strong>
                </span>
                <span className="split-legend-item">
                  <span className="split-dot is-money" aria-hidden="true" />
                  حصة المال: <strong><Pct fraction={splitMoney} /></strong>
                </span>
              </div>
              <div className="split-live-bar" aria-hidden="true">
                <span
                  className="split-bar-seg is-effort"
                  style={{ width: `${splitEffortPct}%` }}
                />
                <span
                  className="split-bar-seg is-money"
                  style={{ width: `${splitMoneyPct}%` }}
                />
              </div>
            </div>

            <div className="drawer-form-section">
              <div className="drawer-section-title">بيانات الشركة ونسب التقسيم</div>
              <div className="drawer-form-grid">
                <div className="form-field drawer-field-full">
                  <label htmlFor="split-sub">الشركة الفرعية</label>
                  <select
                    id="split-sub"
                    value={splitSubId}
                    onChange={(e) => syncSplitFieldsForSub(e.target.value)}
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
                  onChangeFraction={(val) => {
                    setSplitMoney(val);
                    const rem = Math.max(0, 1 - Number(val));
                    setSplitEffort(rem.toFixed(8));
                  }}
                />
              </div>
            </div>

            <div className="drawer-form-section">
              <div className="drawer-section-title">توثيق السريان والقرار</div>
              <div className="drawer-form-grid">
                <DateField
                  id="split-date"
                  label="تاريخ السريان"
                  value={splitDate}
                  onChange={setSplitDate}
                />
                <DecisionRef id="split-ref" value={splitRef} onChange={setSplitRef} />
              </div>
            </div>

            <div className="drawer-form-footer">
              <SubmitReason id="company-split-reason" reasons={splitReasons} />
              <div className="drawer-form-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={guard.isBusy("company-split")}
                  onClick={() => setShowSplitDrawer(false)}
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!splitDate || isSplitSubArchived || guard.isBusy("company-split")}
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
                        setSplitDrawerError("");
                        setShowSplitDrawer(false);
                        await loadCommonData(token);
                      } catch (err: any) {
                        setSplitDrawerError(err?.message || "تعذر حفظ تقسيم الحصص.");
                        setErrorMsg(err.message);
                      }
                    })
                  }
                >
                  حفظ تقسيم الحصص
                </button>
              </div>
            </div>
          </div>
        </Drawer>
      )}

      <Drawer
        open={Boolean(historyCompany)}
        onClose={() => setHistoryCompany(null)}
        title={`السجل التاريخي لحصص الجهد والمال — ${historyCompany?.name || ""}`}
        subtitle="سجل غير قابل للتعديل لكافة فترات تقسيم الأرباح المعتمدة"
      >
        {historyCompany && (
          <Timeline
            title={`التاريخ الزمني — ${historyCompany.name}`}
            items={(historyCompany.split_history || []).map((sp: any) => ({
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
      </Drawer>

      <section className="panel companies-table-panel">
        <div className="screen-panel-head">
          <div>
            <h2>قائمة شركات المجموعة</h2>
            <p className="screen-panel-sub">
              يُمنع حذف أي شركة مرتبطة بسجلات مالية؛ يُستبدل بالأرشفة الموثقة
            </p>
          </div>
        </div>

        {isAdmin && archiveTarget && (
          <div className="panel archive-flow-card">
            {archiveCheckLoading && (
              <div className="alert-info alert-with-icon" role="status">
                <StatusIcon tone="info" size={18} />
                <div className="alert-with-icon-body">
                  جارٍ التحقق من موانع الأرشفة والأصول المرتبطة…
                </div>
              </div>
            )}
            {archiveCheckError && (
              <div className="alert-warning alert-with-icon archive-alert-row" role="alert">
                <StatusIcon tone="warning" size={18} />
                <div className="alert-with-icon-body">{archiveCheckError}</div>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => runArchiveCheck(archiveTarget.id)}
                >
                  إعادة المحاولة
                </button>
              </div>
            )}
            {archiveBlockers.length > 0 && (
              <div className="alert-error alert-with-icon" role="alert">
                <StatusIcon tone="error" size={18} />
                <div className="alert-with-icon-body">
                  <strong>لا يمكن أرشفة الشركة حالياً لوجود الموانع التالية:</strong>
                  <ul className="archive-list">
                    {archiveBlockers.map((b: any, idx: number) => (
                      <li key={idx} className="archive-blocker-item">
                        <div className="archive-blocker-main">
                          <span>{b.label}</span>
                          {b.kind === "capital" && (
                            <span className="archive-blocker-hint">
                              يمكنك إرجاع كامل رأس مال الفرعية إلى صندوق الأم عبر عملية «إرجاع إلى الأم»
                              في شاشة رأس المال قبل الأرشفة.
                            </span>
                          )}
                        </div>
                        {b.screen && setScreen && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-small"
                            onClick={() => {
                              setArchiveTarget(null);
                              setScreen(b.screen as ScreenKey);
                            }}
                          >
                            معالجة ←
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {archiveAssets.length > 0 && (
              <div className="alert-warning alert-with-icon">
                <StatusIcon tone="warning" size={18} />
                <div className="alert-with-icon-body">
                  <strong>الأصول الثابتة المسجلة على {archiveTarget.name}:</strong>
                  <ul className="archive-list">
                    {archiveAssets.map((a: any) => (
                      <li key={a.id}>
                        {a.name} ({a.category}) — صافي القيمة:{" "}
                        <strong>
                          <Amount value={a.net_value} />
                        </strong>
                      </li>
                    ))}
                  </ul>
                  <label className="archive-ack-label">
                    <input
                      type="checkbox"
                      checked={ackAssets}
                      onChange={(e) => setAckAssets(e.target.checked)}
                    />
                    <span>
                      أقرّ بصفتي مدير النظام بمراجعة الأصول الثابتة المذكورة وقيمتها الصافية قبل الأرشفة
                    </span>
                  </label>
                </div>
              </div>
            )}

            <ReasonDialog
              title={`تأكيد أرشفة الشركة: ${archiveTarget.name}`}
              reason={archiveReason}
              onChangeReason={setArchiveReason}
              isBusy={
                guard.isBusy(`company-archive-${archiveTarget.id}`) ||
                archiveBlockers.length > 0 ||
                (archiveAssets.length > 0 && !ackAssets)
              }
              onCancel={() => {
                setArchiveTarget(null);
                setArchiveReason("");
                setArchiveBlockers([]);
                setArchiveAssets([]);
                setAckAssets(false);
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
                        body: JSON.stringify({
                          reason: reasonText,
                          acknowledge_assets: ackAssets,
                        }),
                      },
                      token
                    );
                    setSuccessMsg(`تمت أرشفة الشركة ${archiveTarget.name}.`);
                    setArchiveTarget(null);
                    setArchiveReason("");
                    setArchiveBlockers([]);
                    setArchiveAssets([]);
                    setAckAssets(false);
                    await loadCommonData(token);
                  } catch (err: any) {
                    if (err?.data?.blockers) setArchiveBlockers(err.data.blockers);
                    if (err?.data?.assets) setArchiveAssets(err.data.assets);
                    setErrorMsg(err.message);
                  }
                })
              }
            />
          </div>
        )}

        {isAdmin && unarchiveTarget && (
          <ReasonDialog
            title={`تأكيد إلغاء أرشفة الشركة: ${unarchiveTarget.name}`}
            reason={unarchiveReason}
            onChangeReason={setUnarchiveReason}
            isBusy={guard.isBusy(`company-unarchive-${unarchiveTarget.id}`)}
            onCancel={() => {
              setUnarchiveTarget(null);
              setUnarchiveReason("");
            }}
            onConfirm={() =>
              guard.run(`company-unarchive-${unarchiveTarget.id}`, async () => {
                const reasonText = unarchiveReason.trim();
                if (!reasonText) return;
                clearMessages();
                try {
                  await apiFetch(
                    `/api/companies/${unarchiveTarget.id}/unarchive/`,
                    {
                      method: "POST",
                      body: JSON.stringify({ reason: reasonText }),
                    },
                    token
                  );
                  setSuccessMsg(`تم إلغاء أرشفة الشركة ${unarchiveTarget.name} وإعادتها للعمل.`);
                  setUnarchiveTarget(null);
                  setUnarchiveReason("");
                  await loadCommonData(token);
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
          />
        )}

        <div className="mobile-cards-panel">
          <DataTable
            caption="الشركات"
            loading={loading}
            error={error}
            onRetry={onRetry}
            head={
              <>
                <th>الشركة والكيان</th>
                <th>تاريخ الإنشاء</th>
                <th>تقسيم الجهد / المال</th>
                <th>رأس المال المخصّص</th>
                <th>الحالة</th>
                <th data-export-ignore="true">الإجراء</th>
              </>
            }
            colSpan={6}
          >
            {companies.map((c) => {
              const effPct = Math.min(100, Math.max(0, Number(c.effort_share ?? 0) * 100));
              const monPct = Math.min(100, Math.max(0, Number(c.money_share ?? 0) * 100));
              return (
                <tr key={c.id}>
                  <td data-label="الشركة والكيان">
                    <div className="company-identity-cell">
                      <div className="company-identity-top">
                        <span className="code-chip">
                          {c.type === "parent" ? "الأم" : `فرعية-${c.id}`}
                        </span>
                        <strong className="company-identity-name">{c.name}</strong>
                      </div>
                      <div className="company-identity-meta">
                        <span>{c.type === "parent" ? "شركة أم" : "شركة فرعية"}</span>
                        {c.sector && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{c.sector}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </td>
                  <td data-label="تاريخ الإنشاء" className="cell-nowrap">
                    <LtrBdi>{formatDate(c.founded_on)}</LtrBdi>
                  </td>
                  <td data-label="تقسيم الجهد / المال">
                    {c.type === "subsidiary" ? (
                      <div className="company-split-cell">
                        <div className="company-split-labels">
                          <span className="split-inline-stat">
                            جهد <Pct fraction={c.effort_share ?? 0} />
                          </span>
                          <span className="split-inline-sep" aria-hidden="true">
                            /
                          </span>
                          <span className="split-inline-stat">
                            مال <Pct fraction={c.money_share ?? 0} />
                          </span>
                        </div>
                        <div className="company-split-mini-bar" aria-hidden="true">
                          <span
                            className="split-bar-seg is-effort"
                            style={{ width: `${effPct}%` }}
                          />
                          <span
                            className="split-bar-seg is-money"
                            style={{ width: `${monPct}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <span className="cell-muted">—</span>
                    )}
                  </td>
                  <td data-label="رأس المال المخصّص" className="cell-nowrap">
                    <Amount value={c.allocated_capital ?? "0.00"} />
                  </td>
                  <td data-label="الحالة">
                    <StatusBadge status={c.is_active ? "active" : "archived"} />
                  </td>
                  <td data-label="الإجراء" data-export-ignore="true">
                    <div className="table-actions-row">
                      {c.type === "subsidiary" && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => setHistoryCompany(c)}
                        >
                          السجل التاريخي
                        </button>
                      )}
                      {isAdmin && c.type === "subsidiary" && c.is_active && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => openSplitForCompany(c)}
                        >
                          تعديل التقسيم
                        </button>
                      )}
                      {isAdmin && c.is_active && c.type === "subsidiary" && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          disabled={guard.isBusy(`company-archive-${c.id}`)}
                          onClick={() => startArchiveFlow(c)}
                        >
                          أرشفة
                        </button>
                      )}
                      {isAdmin && !c.is_active && c.type === "subsidiary" && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          disabled={guard.isBusy(`company-unarchive-${c.id}`)}
                          onClick={() => {
                            clearMessages();
                            setArchiveTarget(null);
                            setUnarchiveTarget(c);
                            setUnarchiveReason("");
                          }}
                        >
                          إلغاء الأرشفة
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </DataTable>
        </div>
      </section>
    </div>
  );
};
