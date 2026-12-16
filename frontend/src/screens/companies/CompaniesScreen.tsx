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
import { Drawer } from "../../components/ui/Drawer";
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
        <Drawer
          open={showCreateDrawer}
          onClose={() => setShowCreateDrawer(false)}
          title="إضافة شركة جديدة"
          error={createDrawerError}
          busy={guard.isBusy("company-create")}
        >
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
          <SubmitReason id="company-save-reason" reasons={companyReasons} />
        </Drawer>
      )}

      {isAdmin && subsidiaries.length > 0 && (
        <Drawer
          open={showSplitDrawer}
          onClose={() => setShowSplitDrawer(false)}
          title={`تحديث حصة الجهد وحصة المال — ${selectedSplitSub?.name || ""}`}
          error={splitDrawerError}
          busy={guard.isBusy("company-split")}
        >
          <div className="form-row">
            <div className="form-field">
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
          <SubmitReason id="company-split-reason" reasons={splitReasons} />
        </Drawer>
      )}

      <Drawer
        open={Boolean(historyCompany)}
        onClose={() => setHistoryCompany(null)}
        title={`السجل التاريخي لحصص الجهد والمال 🔒 — ${historyCompany?.name || ""}`}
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
          <div className="panel" style={{ borderColor: "var(--color-primary)", marginBottom: "1rem" }}>
            {archiveCheckLoading && (
              <div className="alert-info" role="status" style={{ marginBottom: "0.75rem" }}>
                جارٍ التحقق من موانع الأرشفة والأصول المرتبطة…
              </div>
            )}
            {archiveCheckError && (
              <div className="alert-warning" role="alert" style={{ marginBottom: "0.75rem", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                <span>{archiveCheckError}</span>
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
              <div className="alert-error" role="alert" style={{ marginBottom: "0.75rem" }}>
                <strong>لا يمكن أرشفة الشركة حالياً لوجود الموانع التالية:</strong>
                <ul style={{ margin: "0.5rem 0 0", paddingInlineStart: "1.25rem" }}>
                  {archiveBlockers.map((b: any, idx: number) => (
                    <li key={idx} style={{ marginBottom: "0.35rem" }}>
                      <span>{b.label}</span>
                      {b.kind === "capital" && (
                        <span
                          style={{
                            display: "block",
                            fontSize: "0.82rem",
                            marginTop: "0.2rem",
                            color: "var(--color-on-surface-variant)",
                          }}
                        >
                          يمكنك إرجاع كامل رأس مال الفرعية إلى صندوق الأم عبر عملية «إرجاع إلى الأم»
                          في شاشة رأس المال قبل الأرشفة.
                        </span>
                      )}
                      {b.screen && setScreen && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          style={{ marginInlineStart: "0.5rem" }}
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
            )}

            {archiveAssets.length > 0 && (
              <div className="alert-warning" style={{ marginBottom: "0.75rem" }}>
                <strong>الأصول الثابتة المسجلة على {archiveTarget.name}:</strong>
                <ul style={{ margin: "0.4rem 0", paddingInlineStart: "1.25rem" }}>
                  {archiveAssets.map((a: any) => (
                    <li key={a.id}>
                      {a.name} ({a.category}) — صافي القيمة: <strong>{formatDzd(a.net_value)}</strong>
                    </li>
                  ))}
                </ul>
                <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.5rem", fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={ackAssets}
                    onChange={(e) => setAckAssets(e.target.checked)}
                  />
                  <span>أقرّ بصفتي مدير النظام بمراجعة الأصول الثابتة المذكورة وقيمتها الصافية قبل الأرشفة</span>
                </label>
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
          head={<>
              <th>المعرف</th>
              <th>الاسم</th>
              <th>النوع</th>
              <th>المجال</th>
              <th>تاريخ الإنشاء</th>
              <th>حصة الجهد</th>
              <th>حصة المال</th>
              <th>رأس المال المخصّص</th>
              <th>الحالة</th>
              <th>الإجراء</th>

          </>} colSpan={10}>
            {companies.map((c) => (
              <tr key={c.id}>
                <td data-label="المعرف">
                  <span className="code-chip">
                    {c.type === "parent" ? "الأم" : `فرعية-${c.id}`}
                  </span>
                </td>
                <td data-label="الاسم">
                  <strong>{c.name}</strong>
                </td>
                <td data-label="النوع">{c.type === "parent" ? "شركة أم" : "شركة فرعية"}</td>
                <td data-label="المجال">{c.sector || "—"}</td>
                <td data-label="تاريخ الإنشاء">{formatDate(c.founded_on)}</td>
                <td data-label="حصة الجهد">
                  {c.type === "subsidiary"
                    ? formatRatioPercent(c.effort_share ?? 0)
                    : "—"}
                </td>
                <td data-label="حصة المال">
                  {c.type === "subsidiary"
                    ? formatRatioPercent(c.money_share ?? 0)
                    : "—"}
                </td>
                <td data-label="رأس المال المخصّص"><bdi className="num-bidi">{formatDzd(c.allocated_capital ?? "0.00")}</bdi></td>
                <td data-label="الحالة">
                  <StatusBadge status={c.is_active ? "active" : "archived"} />
                </td>
                <td data-label="الإجراء" data-export-ignore="true">
                  <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                    {c.type === "subsidiary" && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "0.25rem 0.55rem", fontSize: "0.78rem" }}
                        onClick={() => setHistoryCompany(c)}
                      >
                        السجل التاريخي
                      </button>
                    )}
                    {isAdmin && c.type === "subsidiary" && c.is_active && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "0.25rem 0.55rem", fontSize: "0.78rem" }}
                        onClick={() => openSplitForCompany(c)}
                      >
                        تعديل التقسيم
                      </button>
                    )}
                    {isAdmin && c.is_active && c.type === "subsidiary" && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "0.25rem 0.55rem", fontSize: "0.78rem" }}
                        disabled={guard.isBusy(`company-archive-${c.id}`)}
                        onClick={() => startArchiveFlow(c)}
                      >
                        أرشفة
                      </button>
                    )}
                    {isAdmin && !c.is_active && c.type === "subsidiary" && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "0.25rem 0.55rem", fontSize: "0.78rem" }}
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
            ))}

        </DataTable>
        </div>
      </div>
    </div>
  );
};
