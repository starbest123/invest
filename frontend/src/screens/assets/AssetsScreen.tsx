import React, { useState } from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { DateField } from "../../components/DateField";
import { DataTable } from "../../components/DataTable";
import { BudgetAmountInput } from "../../components/BudgetAmountInput";
import { Drawer } from "../../components/ui/Drawer";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { formatDate } from "../../utils/format";
import { formatDzd, FieldError, StatusBadge, SubmitReason } from "../../components/SharedComponents";
import { useDialogA11y } from "../../hooks/useDialogA11y";
import { Amount, LtrBdi } from "../../components/ui/Bdi";
import { StatusIcon } from "../../components/ui/AlertIcon";

const ASSET_LIFE_ERROR = "مدة الاهتلاك يجب أن تكون عدداً صحيحاً لا يقل عن سنة واحدة.";

function normalizeAssetLife(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) {
    return null;
  }
  const years = Number(text);
  return Number.isSafeInteger(years) && years >= 1 ? years : null;
}

function renderAssetNameWithBdi(name: string): React.ReactNode {
  if (!name) return "—";
  const parts = name.split(/([A-Za-z][A-Za-z0-9_-]{1,})/g);
  if (parts.length === 1) return name;
  return parts.map((part, idx) =>
    /^[A-Za-z][A-Za-z0-9_-]{1,}$/.test(part) ? (
      <LtrBdi key={idx} mono>
        {part}
      </LtrBdi>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export interface AssetsScreenProps {
  guard: SubmitGuard;
  assets: any[];
  setAssets: React.Dispatch<React.SetStateAction<any[]>>;
  assetSubId: string;
  setAssetSubId: React.Dispatch<React.SetStateAction<string>>;
  assetCat: string;
  setAssetCat: React.Dispatch<React.SetStateAction<string>>;
  assetName: string;
  setAssetName: React.Dispatch<React.SetStateAction<string>>;
  assetValue: string;
  setAssetValue: React.Dispatch<React.SetStateAction<string>>;
  assetDate: string;
  setAssetDate: React.Dispatch<React.SetStateAction<string>>;
  assetLife: string;
  setAssetLife: React.Dispatch<React.SetStateAction<string>>;
  subsidiaries: any[];
  fiscalYears?: any[];
  globalFyLabel?: string;
  clearMessages: () => void;
  token: string | null;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  selectedAssetSchedule: any | null;
  setSelectedAssetSchedule: React.Dispatch<React.SetStateAction<any | null>>;
  isAdmin: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  allowedSubsidiaryIds?: number[];
}

export const AssetsScreen: React.FC<AssetsScreenProps> = ({
  guard,
  assets,
  setAssets,
  assetSubId,
  setAssetSubId,
  assetCat,
  setAssetCat,
  assetName,
  setAssetName,
  assetValue,
  setAssetValue,
  assetDate,
  setAssetDate,
  assetLife,
  setAssetLife,
  subsidiaries,
  fiscalYears = [],
  globalFyLabel = "",
  clearMessages,
  token,
  setSuccessMsg,
  setErrorMsg,
  selectedAssetSchedule,
  setSelectedAssetSchedule,
  isAdmin,
  loading = false,
  error = null,
  onRetry,
  allowedSubsidiaryIds,
}) => {
  const [addDrawerOpen, setAddDrawerOpen] = useState(false);
  const [addMethod, setAddMethod] = useState<"depreciation" | "market_value">("depreciation");
  const [addError, setAddError] = useState("");
  const [assetLifeError, setAssetLifeError] = useState("");
  const [assetNameError, setAssetNameError] = useState("");
  const [assetValueError, setAssetValueError] = useState("");

  // Edit asset state
  const [editingAsset, setEditingAsset] = useState<any | null>(null);
  const [editMethod, setEditMethod] = useState<"depreciation" | "market_value">("depreciation");
  const [editLife, setEditLife] = useState("");
  const [editLifeError, setEditLifeError] = useState("");
  const [editReason, setEditReason] = useState("");
  const [editError, setEditError] = useState("");

  // Yearly market valuation modal state
  const [valuationAsset, setValuationAsset] = useState<any | null>(null);
  const [valFyId, setValFyId] = useState("");
  const [valAmount, setValAmount] = useState("");
  const [valAmountError, setValAmountError] = useState("");
  const [valNote, setValNote] = useState("");
  const [valError, setValError] = useState("");
  const [approveAssetTarget, setApproveAssetTarget] = useState<any | null>(null);

  const valBusy = Boolean(valuationAsset && guard.isBusy(`asset-val-${valuationAsset.id}`));
  const valDialogRef = useDialogA11y(
    Boolean(valuationAsset),
    () => setValuationAsset(null),
    valBusy
  );
  const scheduleDialogRef = useDialogA11y(
    Boolean(selectedAssetSchedule),
    () => setSelectedAssetSchedule(null)
  );

  const creatableSubsidiaries = React.useMemo(() => {
    const activeSubs = subsidiaries.filter((s) => s.is_active !== false);
    if (isAdmin || !allowedSubsidiaryIds) return activeSubs;
    return activeSubs.filter((s) => allowedSubsidiaryIds.includes(s.id));
  }, [subsidiaries, isAdmin, allowedSubsidiaryIds]);

  const effectiveAssetSubId = creatableSubsidiaries.some((s) => String(s.id) === String(assetSubId))
    ? assetSubId
    : (creatableSubsidiaries[0] ? String(creatableSubsidiaries[0].id) : "");

  const buildAssetsUrl = () =>
    globalFyLabel ? `/api/assets/?fiscal_year=${encodeURIComponent(globalFyLabel)}` : "/api/assets/";

  const reloadAssets = async () => {
    const fresh = await apiFetch<any[]>(buildAssetsUrl(), {}, token);
    setAssets(fresh);
    return fresh;
  };

  const previewLife = normalizeAssetLife(assetLife);
  const isAddMarket = addMethod === "market_value";
  const assetReasons = [
    ...(assetName.trim() ? [] : ["أدخل اسم الأصل."]),
    ...(Number(assetValue || 0) > 0 ? [] : ["أدخل قيمة أصلية أكبر من الصفر."]),
    ...(assetDate ? [] : ["أدخل تاريخ الشراء."]),
    ...(!isAddMarket && previewLife === null ? [ASSET_LIFE_ERROR] : []),
  ];

  const editLifeNormalized = normalizeAssetLife(editLife);
  const editReasons =
    editMethod === "depreciation" && editLifeNormalized === null ? [ASSET_LIFE_ERROR] : [];

  const openEditDrawer = (asset: any) => {
    clearMessages();
    setEditingAsset(asset);
    const method = asset.valuation_method === "market_value" ? "market_value" : "depreciation";
    setEditMethod(method);
    setEditLife(asset.useful_life_years ? String(asset.useful_life_years) : "");
    setEditLifeError("");
    setEditReason("");
    setEditError("");
  };

  const getAvailableFiscalYearsForModal = (asset: any) => {
    if (fiscalYears.length > 0) return fiscalYears;
    if (asset?.fiscal_year_id) {
      return [{ id: asset.fiscal_year_id, label: asset.fiscal_year_label || "" }];
    }
    return [];
  };

  const syncValuationFieldsForFy = (asset: any, fyIdStr: string) => {
    const existing = (asset?.valuations ?? []).find(
      (v: any) => String(v.fiscal_year_id) === fyIdStr
    );
    if (existing) {
      setValAmount(String(existing.market_value ?? ""));
      setValNote(existing.note || "");
    } else {
      setValAmount("");
      setValNote("");
    }
    setValAmountError("");
  };

  const openValuationModal = (asset: any) => {
    clearMessages();
    setValuationAsset(asset);
    setValError("");
    const availableFys = getAvailableFiscalYearsForModal(asset);
    const preferredFy =
      availableFys.find((f) => String(f.id) === String(asset.fiscal_year_id)) ||
      availableFys.find((f) => String(f.label) === String(globalFyLabel)) ||
      availableFys[0];
    const initialFyId = preferredFy ? String(preferredFy.id) : "";
    setValFyId(initialFyId);
    syncValuationFieldsForFy(asset, initialFyId);
  };

  const selectedValuationRecord = valuationAsset
    ? (valuationAsset.valuations ?? []).find((v: any) => String(v.fiscal_year_id) === valFyId)
    : null;
  const isSelectedValFyLocked = Boolean(
    selectedValuationRecord?.is_locked ||
      (valuationAsset &&
        String(valuationAsset.fiscal_year_id) === valFyId &&
        valuationAsset.is_year_locked)
  );
  const valNumeric = valAmount.trim() === "" ? NaN : Number(valAmount);
  const valReasons = [
    ...(valFyId ? [] : ["اختر السنة المالية."]),
    ...(!Number.isFinite(valNumeric) || valNumeric < 0
      ? ["أدخل قيمة سوقية صالحة (صفر أو أكبر)."]
      : []),
    ...(isSelectedValFyLocked ? ["هذه السنة معتمدة ومقفلة ولا يمكن تعديل تقييمها."] : []),
  ];

  const totalOriginalValue = assets.reduce((acc, a) => acc + Number(a.original_value || 0), 0);
  const totalAccumulated = assets.reduce(
    (acc, a) => acc + Number(a.accumulated_depreciation || 0),
    0
  );
  const totalNetValue = assets.reduce((acc, a) => acc + Number(a.net_value || 0), 0);

  return (
    <div className="screen-stack">
      <div className="page-header">
        <div>
          <h1>الأصول والاهتلاكات</h1>
          <p className="page-subtitle">
            إدارة الأصول الثابتة (الاهتلاك السنوي الخطي أو التقييم السوقي السنوي للآلات) لتغذية
            بنود الاستثمارات في الميزانية تلقائياً
          </p>
        </div>
        <button
          type="button"
          className="btn assets-header-cta"
          onClick={() => {
            clearMessages();
            setAddMethod("depreciation");
            setAddError("");
            setAssetNameError("");
            setAssetValueError("");
            setAssetLifeError("");
            setAddDrawerOpen(true);
          }}
        >
          إدخال أصل جديد
        </button>
      </div>

      <div className="alert-warning dist-alert-row" role="note" style={{ marginBottom: 0 }}>
        <StatusIcon tone="warning" />
        <span>
          تنبيه تنظيمي: عمليات بيع الأصول أو إخراجها من الخدمة لا تُدار داخل هذا النظام، ويتم تسجيل
          آثارها المالية خارج النظام.
        </span>
      </div>

      {/* 3 Asset Summary KPI Cards */}
      {error && assets.length === 0 ? (
        <div className="screen-error-panel" role="alert">
          <div className="screen-error-title">
            <StatusIcon tone="error" />
            <span>تعذر تحميل بيانات الأصول</span>
          </div>
          <p className="screen-error-desc">{error}</p>
          {onRetry && (
            <button type="button" className="btn btn-secondary" onClick={onRetry}>
              إعادة المحاولة
            </button>
          )}
        </div>
      ) : loading && assets.length === 0 ? (
        <div className="assets-kpi-grid" aria-busy="true" aria-label="جارٍ تحميل ملخص الأصول">
          {[0, 1, 2].map((i) => (
            <div key={i} className="assets-kpi-card skeleton-card">
              <div className="skeleton-line skeleton-line-sm" />
              <div className="skeleton-line skeleton-line-lg" />
            </div>
          ))}
        </div>
      ) : (
        <div className="assets-kpi-grid">
          <div className="assets-kpi-card">
            <div className="assets-kpi-label">إجمالي القيمة الأصلية للأصول</div>
            <div className="assets-kpi-value">
              <Amount value={totalOriginalValue} />
            </div>
          </div>
          <div className="assets-kpi-card is-accum">
            <div className="assets-kpi-label">إجمالي الاهتلاك المتراكم</div>
            <div className="assets-kpi-value">
              <Amount value={totalAccumulated} />
            </div>
          </div>
          <div className="assets-kpi-card is-derived">
            <div className="assets-kpi-label">🔒 القيمة الصافية الحالية (تُغذي الميزانية)</div>
            <div className="assets-kpi-value">
              <Amount value={totalNetValue} />
            </div>
          </div>
        </div>
      )}

      {/* Add Asset Drawer */}
      <Drawer
        open={addDrawerOpen}
        onClose={() => setAddDrawerOpen(false)}
        title="إدخال أصل جديد"
        busy={guard.isBusy("asset-create")}
      >
        {addError && (
          <div className="alert-error dist-alert-row" role="alert" style={{ marginBottom: "0.75rem" }}>
            <StatusIcon tone="error" />
            <span>{addError}</span>
          </div>
        )}
        <div className="form-row">
          <div className="form-field">
            <label htmlFor="asset-sub">الشركة المالكة</label>
            <select
              id="asset-sub"
              value={effectiveAssetSubId}
              onChange={(e) => setAssetSubId(e.target.value)}
            >
              {creatableSubsidiaries.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="asset-cat">تصنيف الأصل</label>
            <select
              id="asset-cat"
              value={assetCat}
              onChange={(e) => setAssetCat(e.target.value)}
            >
              <option value="تهيئة المحلات">تهيئة المحلات</option>
              <option value="معدات النقل">معدات النقل</option>
              <option value="العتاد والتجهيزات">العتاد والتجهيزات</option>
              <option value="التجهيزات الاجتماعية">التجهيزات الاجتماعية</option>
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="asset-method">طريقة التقييم</label>
            <select
              id="asset-method"
              value={addMethod}
              onChange={(e) => {
                const next = e.target.value as "depreciation" | "market_value";
                setAddMethod(next);
                setAssetLifeError("");
              }}
            >
              <option value="depreciation">اهتلاك خطي (بالسنوات)</option>
              <option value="market_value">تقييم سوقي سنوي (آلات...)</option>
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="asset-name">اسم الأصل</label>
            <input
              id="asset-name"
              value={assetName}
              aria-invalid={assetNameError ? true : undefined}
              aria-describedby={assetNameError ? "asset-name-error" : undefined}
              className={assetNameError ? "input-invalid" : undefined}
              onChange={(e) => {
                setAssetName(e.target.value);
                if (e.target.value.trim()) setAssetNameError("");
              }}
            />
            {assetNameError && <FieldError id="asset-name-error">{assetNameError}</FieldError>}
          </div>
          <div className="form-field">
            <label htmlFor="asset-val">القيمة الأصلية (د.ج)</label>
            <BudgetAmountInput
              id="asset-val"
              ariaLabel="القيمة الأصلية"
              value={assetValue}
              error={assetValueError}
              onChangeCanonical={(canonical, parseErr) => {
                if (parseErr) {
                  setAssetValueError(parseErr);
                  return;
                }
                if (canonical.startsWith("-")) {
                  setAssetValue(canonical);
                  setAssetValueError("لا يجوز إدخال مبلغ سالب في هذا الحقل.");
                  return;
                }
                setAssetValue(canonical);
                setAssetValueError("");
              }}
            />
            {assetValueError && <FieldError id="asset-val-error">{assetValueError}</FieldError>}
          </div>
          <DateField
            id="asset-date"
            label="تاريخ الشراء"
            value={assetDate}
            onChange={setAssetDate}
          />
          {!isAddMarket && (
            <div className="form-field">
              <label htmlFor="asset-life">مدة الاهتلاك (بالسنوات)</label>
              <input
                id="asset-life"
                type="number"
                min="1"
                value={assetLife}
                aria-invalid={assetLifeError ? true : undefined}
                aria-describedby={assetLifeError ? "asset-life-error" : undefined}
                className={assetLifeError ? "input-invalid" : undefined}
                onChange={(e) => {
                  setAssetLife(e.target.value);
                  if (normalizeAssetLife(e.target.value) === null) {
                    setAssetLifeError(ASSET_LIFE_ERROR);
                  } else {
                    setAssetLifeError("");
                  }
                }}
              />
              {assetLifeError && <FieldError id="asset-life-error">{assetLifeError}</FieldError>}
            </div>
          )}
        </div>
        <div className="assets-drawer-actions">
          <button
            type="button"
            className="btn"
            disabled={
              !assetName.trim() ||
              Boolean(assetValueError) ||
              Number(assetValue || 0) <= 0 ||
              !assetDate ||
              (!isAddMarket && previewLife === null) ||
              guard.isBusy("asset-create")
            }
            aria-describedby="asset-save-reason"
            onClick={() =>
              guard.run("asset-create", async () => {
                clearMessages();
                setAddError("");
                if (!assetName.trim()) {
                  setAssetNameError("اسم الأصل مطلوب ولا يمكن أن يكون فارغاً.");
                  return;
                }
                let years: number | null = null;
                if (!isAddMarket) {
                  years = normalizeAssetLife(assetLife);
                  if (years === null) {
                    setAssetLifeError(ASSET_LIFE_ERROR);
                    return;
                  }
                }
                try {
                  await apiFetch(
                    "/api/assets/",
                    {
                      method: "POST",
                      body: JSON.stringify({
                        subsidiary_id: Number(effectiveAssetSubId),
                        category: assetCat,
                        name: assetName.trim(),
                        original_value: assetValue,
                        acquired_on: assetDate,
                        valuation_method: addMethod,
                        useful_life_years: years,
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم إدخال الأصل بنجاح.");
                  setAssetName("");
                  setAssetValue("");
                  setAssetDate("");
                  setAssetNameError("");
                  setAssetValueError("");
                  setAddError("");
                  setAddDrawerOpen(false);
                  await reloadAssets();
                } catch (err: any) {
                  setAddError(err.message);
                  setErrorMsg(err.message);
                }
              })
            }
          >
            {guard.isBusy("asset-create") ? "جارٍ الحفظ…" : "حفظ الأصل"}
          </button>
        </div>
        <SubmitReason id="asset-save-reason" reasons={assetReasons} />
        {isAddMarket ? (
          <div className="alert-info dist-alert-row" style={{ marginTop: "0.75rem", marginBottom: 0 }}>
            <StatusIcon tone="info" />
            <span>
              هذا الأصل يعتمد <strong>التقييم السوقي السنوي</strong>: لا يخضع للاهتلاك الخطي، ويمكنك
              تحديد سعره السوقي لكل سنة مالية من زر «تقييم السنة» في الجدول.
            </span>
          </div>
        ) : (
          Number(assetValue || 0) > 0 &&
          previewLife !== null &&
          assetDate &&
          (() => {
            const start = new Date(`${assetDate}T00:00:00Z`);
            const years = previewLife;
            const annualDep = Number(assetValue) / years;
            const yrStart = new Date(Date.UTC(start.getUTCFullYear(), 0, 1));
            const yrEnd = new Date(Date.UTC(start.getUTCFullYear() + 1, 0, 1));
            const daysInPurchaseYear = Math.max(
              1,
              Math.round((yrEnd.getTime() - yrStart.getTime()) / 86400000)
            );
            const firstYearDays = Math.max(
              0,
              Math.round((yrEnd.getTime() - Math.max(start.getTime(), yrStart.getTime())) / 86400000)
            );
            const firstYearDep =
              firstYearDays === daysInPurchaseYear
                ? annualDep
                : (annualDep * firstYearDays) / daysInPurchaseYear;
            return (
              <div className="alert-info dist-alert-row" style={{ marginTop: "0.75rem", marginBottom: 0 }}>
                <StatusIcon tone="info" />
                <span>
                  معاينة الاهتلاك (قسط سنوي ثابت مع الوزن النسبي بالأيام): القسط السنوي{" "}
                  <strong><Amount value={annualDep} /></strong> · قسط سنة الشراء (
                  {firstYearDays} من {daysInPurchaseYear} يوماً){" "}
                  <strong><Amount value={firstYearDep} /></strong>
                </span>
              </div>
            );
          })()
        )}
      </Drawer>

      {/* Edit Asset Drawer */}
      <Drawer
        open={Boolean(editingAsset)}
        onClose={() => setEditingAsset(null)}
        title="تعديل خصائص الأصل"
        busy={Boolean(editingAsset && guard.isBusy(`asset-edit-${editingAsset.id}`))}
      >
        {editingAsset && (
          <div>
            {editError && (
              <div className="alert-error dist-alert-row" role="alert" style={{ marginBottom: "0.75rem" }}>
                <StatusIcon tone="error" />
                <span>{editError}</span>
              </div>
            )}
            <div className="alert-info dist-alert-row" style={{ marginBottom: "0.75rem" }}>
              <StatusIcon tone="info" />
              <span>
                <strong>{renderAssetNameWithBdi(editingAsset.name)}</strong> (
                {editingAsset.subsidiary_name}) — القيمة الأصلية{" "}
                <Amount value={editingAsset.original_value} /> · تاريخ الشراء{" "}
                <LtrBdi>{formatDate(editingAsset.acquired_on)}</LtrBdi>
              </span>
            </div>
            {editingAsset.has_locked_years && (
              <div className="alert-warning dist-alert-row" style={{ marginBottom: "0.75rem" }}>
                <StatusIcon tone="warning" />
                <span>
                  تنبيه: لهذا الأصل سنوات مالية معتمدة ومقفلة سابقاً؛ أي تعديل يسري على السنوات
                  المفتوحة القادمة فقط دون تغيير السجلات المعتمدة.
                </span>
              </div>
            )}
            <div className="form-row">
              <div className="form-field">
                <label htmlFor="edit-asset-method">طريقة التقييم</label>
                <select
                  id="edit-asset-method"
                  value={editMethod}
                  onChange={(e) => {
                    const next = e.target.value as "depreciation" | "market_value";
                    setEditMethod(next);
                    setEditLifeError("");
                  }}
                >
                  <option value="depreciation">اهتلاك خطي (بالسنوات)</option>
                  <option value="market_value">تقييم سوقي سنوي (آلات...)</option>
                </select>
              </div>
              {editMethod === "depreciation" && (
                <div className="form-field">
                  <label htmlFor="edit-asset-life">مدة الاهتلاك (بالسنوات)</label>
                  <input
                    id="edit-asset-life"
                    type="number"
                    min="1"
                    value={editLife}
                    aria-invalid={editLifeError ? true : undefined}
                    aria-describedby={editLifeError ? "edit-asset-life-error" : undefined}
                    className={editLifeError ? "input-invalid" : undefined}
                    onChange={(e) => {
                      setEditLife(e.target.value);
                      if (normalizeAssetLife(e.target.value) === null) {
                        setEditLifeError(ASSET_LIFE_ERROR);
                      } else {
                        setEditLifeError("");
                      }
                    }}
                  />
                  {editLifeError && (
                    <FieldError id="edit-asset-life-error">{editLifeError}</FieldError>
                  )}
                </div>
              )}
              <div className="form-field">
                <label htmlFor="edit-asset-reason">سبب التعديل (اختياري)</label>
                <input
                  id="edit-asset-reason"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                />
              </div>
            </div>
            <div className="assets-drawer-actions">
              <button
                type="button"
                className="btn"
                disabled={
                  (editMethod === "depreciation" && editLifeNormalized === null) ||
                  guard.isBusy(`asset-edit-${editingAsset.id}`)
                }
                aria-describedby="asset-edit-reason"
                onClick={() =>
                  guard.run(`asset-edit-${editingAsset.id}`, async () => {
                    clearMessages();
                    setEditError("");
                    try {
                      await apiFetch(
                        `/api/assets/${editingAsset.id}/`,
                        {
                          method: "PATCH",
                          body: JSON.stringify({
                            valuation_method: editMethod,
                            useful_life_years:
                              editMethod === "depreciation" ? editLifeNormalized : null,
                            reason: editReason.trim(),
                          }),
                        },
                        token
                      );
                      setSuccessMsg("تم تحديث خصائص الأصل بنجاح.");
                      setEditError("");
                      setEditingAsset(null);
                      await reloadAssets();
                    } catch (err: any) {
                      setEditError(err.message);
                      setErrorMsg(err.message);
                    }
                  })
                }
              >
                {guard.isBusy(`asset-edit-${editingAsset.id}`) ? "جارٍ الحفظ…" : "حفظ التعديلات"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={guard.isBusy(`asset-edit-${editingAsset.id}`)}
                onClick={() => setEditingAsset(null)}
              >
                إلغاء
              </button>
            </div>
            <SubmitReason id="asset-edit-reason" reasons={editReasons} />
          </div>
        )}
      </Drawer>

      {/* Yearly Market Valuation Modal */}
      {valuationAsset && (
        <div
          className="detail-modal-backdrop"
          role="presentation"
          onClick={() => !valBusy && setValuationAsset(null)}
        >
          <div
            ref={valDialogRef}
            className="detail-modal-card wizard-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="التقييم السوقي السنوي"
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="detail-modal-header">
              <h2 className="profits-panel-heading" style={{ margin: 0 }}>
                التقييم السوقي السنوي: {renderAssetNameWithBdi(valuationAsset.name)} (
                {valuationAsset.subsidiary_name})
              </h2>
              <button
                type="button"
                className="filters-close-btn"
                disabled={valBusy}
                onClick={() => setValuationAsset(null)}
                aria-label="إغلاق نافذة التقييم"
              >
                ✕
              </button>
            </div>

            {valError && (
              <div className="alert-error dist-alert-row" role="alert" style={{ marginTop: "0.75rem" }}>
                <StatusIcon tone="error" />
                <span>{valError}</span>
              </div>
            )}

            <div className="form-row" style={{ marginTop: "0.75rem" }}>
              <div className="form-field">
                <label htmlFor="val-fy">السنة المالية</label>
                <select
                  id="val-fy"
                  value={valFyId}
                  onChange={(e) => {
                    setValFyId(e.target.value);
                    syncValuationFieldsForFy(valuationAsset, e.target.value);
                  }}
                >
                  {getAvailableFiscalYearsForModal(valuationAsset).map((fy: any) => (
                    <option key={fy.id} value={fy.id}>
                      {fy.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="val-amount">القيمة السوقية (د.ج)</label>
                <BudgetAmountInput
                  id="val-amount"
                  ariaLabel="القيمة السوقية"
                  value={valAmount}
                  disabled={isSelectedValFyLocked || valBusy}
                  error={valAmountError}
                  onChangeCanonical={(canonical, parseErr) => {
                    if (parseErr) {
                      setValAmountError(parseErr);
                      return;
                    }
                    if (canonical.startsWith("-")) {
                      setValAmount(canonical);
                      setValAmountError("لا يجوز إدخال قيمة سوقية سالبة.");
                      return;
                    }
                    setValAmount(canonical);
                    setValAmountError("");
                  }}
                />
                {valAmountError && (
                  <FieldError id="val-amount-error">{valAmountError}</FieldError>
                )}
              </div>
              <div className="form-field">
                <label htmlFor="val-note">ملاحظة (اختياري)</label>
                <input
                  id="val-note"
                  value={valNote}
                  disabled={isSelectedValFyLocked || valBusy}
                  onChange={(e) => setValNote(e.target.value)}
                />
              </div>
            </div>

            <div style={{ marginTop: "0.75rem", marginBottom: "0.75rem" }}>
              <button
                type="button"
                className="btn"
                disabled={
                  !valFyId ||
                  Boolean(valAmountError) ||
                  !Number.isFinite(valNumeric) ||
                  valNumeric < 0 ||
                  isSelectedValFyLocked ||
                  valBusy
                }
                aria-describedby="asset-val-reason"
                onClick={() =>
                  guard.run(`asset-val-${valuationAsset.id}`, async () => {
                    clearMessages();
                    setValError("");
                    try {
                      await apiFetch(
                        `/api/assets/${valuationAsset.id}/valuations/${valFyId}/`,
                        {
                          method: "PUT",
                          body: JSON.stringify({
                            market_value: valAmount,
                            note: valNote.trim(),
                          }),
                        },
                        token
                      );
                      setSuccessMsg("تم حفظ القيمة السوقية للأصل بنجاح.");
                      setValError("");
                      const freshList = await reloadAssets();
                      const updatedRow = freshList.find((r) => r.id === valuationAsset.id);
                      if (updatedRow) {
                        setValuationAsset(updatedRow);
                      } else {
                        setValuationAsset(null);
                      }
                    } catch (err: any) {
                      setValError(err.message);
                      setErrorMsg(err.message);
                    }
                  })
                }
              >
                {valBusy ? "جارٍ الحفظ…" : "حفظ التقييم"}
              </button>
              <SubmitReason id="asset-val-reason" reasons={valReasons} />
            </div>

            <div className="assets-modal-table-wrap">
              <DataTable
                caption="سجل التقييمات السوقية"
                colSpan={4}
                isEmpty={(valuationAsset.valuations ?? []).length === 0}
                emptyMessage="لم تُسجَّل قيم سوقية لهذا الأصل بعد (تُعتمد القيمة الأصلية مؤقتاً)."
                head={
                  <>
                    <th>السنة</th>
                    <th>القيمة السوقية</th>
                    <th>ملاحظة</th>
                    <th>الحالة</th>
                  </>
                }
              >
                {(valuationAsset.valuations ?? []).map((v: any) => (
                  <tr key={v.fiscal_year_id}>
                    <td data-label="السنة">
                      <LtrBdi>{v.fiscal_year_label}</LtrBdi>
                    </td>
                    <td data-label="القيمة السوقية">
                      <strong>
                        <Amount value={v.market_value} />
                      </strong>
                    </td>
                    <td data-label="ملاحظة">{v.note || "—"}</td>
                    <td data-label="الحالة">
                      <StatusBadge status={v.is_locked ? "approved" : "draft"} />
                    </td>
                  </tr>
                ))}
              </DataTable>
            </div>

            <div className="detail-modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setValuationAsset(null)}
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Annual Depreciation Schedule Modal */}
      {selectedAssetSchedule && (
        <div
          className="detail-modal-backdrop"
          role="presentation"
          onClick={() => setSelectedAssetSchedule(null)}
        >
          <div
            ref={scheduleDialogRef}
            className="detail-modal-card wizard-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="جدول الاهتلاك السنوي"
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="detail-modal-header">
              <h2 className="profits-panel-heading" style={{ margin: 0 }}>
                جدول الاهتلاك السنوي للأصل: {renderAssetNameWithBdi(selectedAssetSchedule.name)} (
                {selectedAssetSchedule.subsidiary_name})
              </h2>
              <button
                type="button"
                className="filters-close-btn"
                onClick={() => setSelectedAssetSchedule(null)}
                aria-label="إغلاق الجدول"
              >
                ✕
              </button>
            </div>
            <div className="assets-modal-table-wrap">
              <DataTable
                caption="جدول اهتلاك الأصل"
                colSpan={5}
                isEmpty={(selectedAssetSchedule.schedule ?? []).length === 0}
                emptyMessage="لا يوجد جدول اهتلاك لهذا الأصل."
                head={
                  <>
                    <th>السنة</th>
                    <th>الأيام المحسوبة</th>
                    <th>قسط السنة</th>
                    <th>الاهتلاك المتراكم</th>
                    <th>القيمة الصافية</th>
                  </>
                }
              >
                {(selectedAssetSchedule.schedule ?? []).map((row: any) => (
                  <tr key={row.year}>
                    <td data-label="السنة">
                      <LtrBdi>{row.year}</LtrBdi>
                    </td>
                    <td data-label="الأيام المحسوبة">
                      <LtrBdi>{row.days_counted}</LtrBdi> يوم
                    </td>
                    <td data-label="قسط السنة">
                      <Amount value={row.amount} />
                    </td>
                    <td data-label="الاهتلاك المتراكم">
                      <Amount value={row.accumulated_after} />
                    </td>
                    <td data-label="القيمة الصافية">
                      <strong>
                        <Amount value={row.net_after} />
                      </strong>
                    </td>
                  </tr>
                ))}
              </DataTable>
            </div>
            <div className="detail-modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setSelectedAssetSchedule(null)}
              >
                إغلاق الجدول
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="panel mobile-cards-panel assets-table-panel">
        <h2 className="profits-panel-heading">سجل الأصول</h2>
        <DataTable
          caption="سجل الأصول"
          colSpan={10}
          loading={loading}
          error={error}
          onRetry={onRetry}
          isEmpty={assets.length === 0}
          emptyMessage="لا توجد أصول مسجلة بعد."
          head={
            <>
              <th>الشركة المالكة</th>
              <th>الأصل</th>
              <th>التصنيف</th>
              <th>القيمة الأصلية</th>
              <th>تاريخ الشراء</th>
              <th>التقييم / السنوات</th>
              <th>قسط السنة</th>
              <th>القيمة الصافية</th>
              <th>الحالة</th>
              <th>الإجراءات</th>
            </>
          }
        >
          {assets.map((a) => {
            const isMarket = a.valuation_method === "market_value";
            const hasSubAccess =
              isAdmin ||
              !allowedSubsidiaryIds ||
              allowedSubsidiaryIds.includes(a.subsidiary_id);
            const canEdit = isAdmin || (hasSubAccess && !a.is_approved);
            const isArchivedSub = a.subsidiary_is_active === false;
            return (
              <tr key={a.id}>
                <td data-label="الشركة المالكة">{a.subsidiary_name}</td>
                <td data-label="الأصل">
                  <strong>{renderAssetNameWithBdi(a.name)}</strong>
                </td>
                <td data-label="التصنيف">{a.category}</td>
                <td data-label="القيمة الأصلية">
                  <Amount value={a.original_value} />
                </td>
                <td data-label="تاريخ الشراء">
                  <LtrBdi>{formatDate(a.acquired_on)}</LtrBdi>
                </td>
                <td data-label="التقييم / السنوات">
                  {isMarket ? (
                    <span className="badge badge-draft">تقييم سوقي</span>
                  ) : (
                    <LtrBdi>{a.useful_life_years}</LtrBdi>
                  )}
                </td>
                <td data-label="قسط السنة">
                  {isMarket && Number(a.year_depreciation || 0) === 0 ? (
                    <span className="muted">—</span>
                  ) : (
                    <Amount value={a.year_depreciation ?? "0.00"} />
                  )}
                </td>
                <td data-label="القيمة الصافية">
                  <div className="ent-amount-cell">
                    <strong>
                      <Amount value={a.net_value ?? a.original_value} />
                    </strong>
                    {isMarket && a.needs_valuation && !a.is_year_locked && (
                      <span className="assets-unvalued-note">
                        <StatusIcon tone="warning" size={14} />
                        <span>
                          لم يُقيَّم لـ {a.fiscal_year_label || globalFyLabel}
                        </span>
                      </span>
                    )}
                  </div>
                </td>
                <td data-label="الحالة">
                  <StatusBadge status={a.is_approved ? "approved" : "draft"} />
                </td>
                <td data-label="الإجراءات" data-export-ignore="true">
                  <div className="assets-action-group">
                    {isMarket ? (
                      hasSubAccess && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          disabled={isArchivedSub}
                          title={
                            isArchivedSub ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً" : undefined
                          }
                          onClick={() => openValuationModal(a)}
                        >
                          تقييم السنة
                        </button>
                      )
                    ) : (
                      (a.schedule ?? []).length > 0 && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => setSelectedAssetSchedule(a)}
                        >
                          عرض الجدول
                        </button>
                      )
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        disabled={isArchivedSub}
                        title={
                          isArchivedSub ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً" : undefined
                        }
                        onClick={() => openEditDrawer(a)}
                      >
                        تعديل
                      </button>
                    )}
                    {isAdmin && !a.is_approved && (
                      <button
                        type="button"
                        className="btn btn-success btn-small"
                        disabled={
                          guard.isBusy(`asset-approve-${a.id}`) || isArchivedSub
                        }
                        title={
                          isArchivedSub ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً" : undefined
                        }
                        onClick={() => {
                          clearMessages();
                          setApproveAssetTarget(a);
                        }}
                      >
                        <StatusIcon tone="success" size={14} />
                        <span>اعتماد</span>
                      </button>
                    )}
                    {isArchivedSub && (
                      <div className="ent-archived-note">
                        <StatusIcon tone="warning" size={14} />
                        <span>الشركة مؤرشفة — ألغِ الأرشفة أولاً</span>
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </DataTable>
      </div>
      <ConfirmDialog
        open={Boolean(approveAssetTarget)}
        title="تأكيد اعتماد الأصل الثابت"
        description={
          approveAssetTarget
            ? `هل تريد اعتماد الأصل «${approveAssetTarget.name}» التابع لشركة «${approveAssetTarget.subsidiary_name}» بقيمة أصلية ${formatDzd(approveAssetTarget.original_value)}؟ سيُدرج الأصل تلقائياً ضمن بنود الاستثمارات في الميزانية.`
            : ""
        }
        confirmLabel="تأكيد الاعتماد"
        tone="warning"
        busy={Boolean(approveAssetTarget && guard.isBusy(`asset-approve-${approveAssetTarget.id}`))}
        onCancel={() => setApproveAssetTarget(null)}
        onConfirm={() => {
          if (!approveAssetTarget) return;
          const targetId = approveAssetTarget.id;
          void guard.run(`asset-approve-${targetId}`, async () => {
            clearMessages();
            try {
              await apiFetch(
                `/api/assets/${targetId}/approve/`,
                { method: "POST", body: JSON.stringify({}) },
                token
              );
              setApproveAssetTarget(null);
              setSuccessMsg("تم اعتماد الأصل الثابت بنجاح.");
              await reloadAssets();
            } catch (err: any) {
              setErrorMsg(err.message);
            }
          });
        }}
      />
    </div>
  );
};
