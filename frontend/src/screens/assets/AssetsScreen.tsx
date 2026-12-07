import React, { useState } from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { DateField } from "../../components/DateField";
import { DataTable } from "../../components/DataTable";
import { BudgetAmountInput } from "../../components/BudgetAmountInput";
import { Drawer } from "../../components/ui/Drawer";
import { formatDate } from "../../utils/format";
import { formatDzd, FieldError, StatusBadge, SubmitReason } from "../../components/SharedComponents";

const ASSET_LIFE_ERROR = "مدة الاهتلاك يجب أن تكون عدداً صحيحاً لا يقل عن سنة واحدة.";

function normalizeAssetLife(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) {
    return null;
  }
  const years = Number(text);
  return Number.isSafeInteger(years) && years >= 1 ? years : null;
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
  clearMessages: () => void;
  token: string | null;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  selectedAssetSchedule: any | null;
  setSelectedAssetSchedule: React.Dispatch<React.SetStateAction<any | null>>;
  isAdmin: boolean;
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
  clearMessages,
  token,
  setSuccessMsg,
  setErrorMsg,
  selectedAssetSchedule,
  setSelectedAssetSchedule,
  isAdmin,
}) => {
  const previewLife = normalizeAssetLife(assetLife);
  const [addDrawerOpen, setAddDrawerOpen] = useState(false);
  const [assetLifeError, setAssetLifeError] = useState("");
  const [assetNameError, setAssetNameError] = useState("");
  const [assetValueError, setAssetValueError] = useState("");
  const assetReasons = [
    ...(assetName.trim() ? [] : ["أدخل اسم الأصل."]),
    ...(Number(assetValue || 0) > 0 ? [] : ["أدخل قيمة أصلية أكبر من الصفر."]),
    ...(assetDate ? [] : ["أدخل تاريخ الشراء."]),
    ...(previewLife !== null ? [] : [ASSET_LIFE_ERROR]),
  ];
  return (
            <div>
              <div className="page-header">
                <div>
                  <h2>الأصول والاهتلاكات</h2>
                  <p className="page-subtitle">
                    إدارة الأصول الثابتة واحتساب قسط الاهتلاك اليومي خطياً لتغذية بنود الاستثمارات
                    في الميزانية تلقائياً
                  </p>
                </div>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    clearMessages();
                    setAddDrawerOpen(true);
                  }}
                >
                  إدخال أصل جديد
                </button>
              </div>

              <div className="alert-warning">
                تنبيه تنظيمي: عمليات بيع الأصول أو إخراجها من الخدمة لا تُدار داخل هذا النظام،
                ويتم تسجيل آثارها المالية خارج النظام.
              </div>

              {/* 3 Asset Summary KPI Cards */}
              <div className="card-grid">
                <div className="card">
                  <div className="card-title">إجمالي القيمة الأصلية للأصول</div>
                  <div className="card-value">
                    {formatDzd(
                      assets.reduce((acc, a) => acc + Number(a.original_value || 0), 0)
                    )}
                  </div>
                </div>
                <div className="card">
                  <div className="card-title">إجمالي الاهتلاك المتراكم</div>
                  <div className="card-value" style={{ color: "#c05621" }}>
                    {formatDzd(
                      assets.reduce(
                        (acc, a) => acc + Number(a.accumulated_depreciation || 0),
                        0
                      )
                    )}
                  </div>
                </div>
                <div className="card card-derived">
                  <div className="card-title">🔒 القيمة الصافية الحالية (تُغذي الميزانية)</div>
                  <div className="card-value">
                    {formatDzd(assets.reduce((acc, a) => acc + Number(a.net_value || 0), 0))}
                  </div>
                </div>
              </div>

              <Drawer
                open={addDrawerOpen}
                onClose={() => setAddDrawerOpen(false)}
                title="إدخال أصل جديد"
              >
                <div className="form-row">
                  <div className="form-field">
                    <label htmlFor="asset-sub">الشركة المالكة</label>
                    <select
                      id="asset-sub"
                      value={assetSubId}
                      onChange={(e) => setAssetSubId(e.target.value)}
                    >
                      {subsidiaries.map((s) => (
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
                    {assetNameError && (
                      <FieldError id="asset-name-error">{assetNameError}</FieldError>
                    )}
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
                    {assetValueError && (
                      <FieldError id="asset-val-error">{assetValueError}</FieldError>
                    )}
                  </div>
                  <DateField
                    id="asset-date"
                    label="تاريخ الشراء"
                    value={assetDate}
                    onChange={setAssetDate}
                  />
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
                    {assetLifeError && (
                      <FieldError id="asset-life-error">{assetLifeError}</FieldError>
                    )}
                  </div>
                </div>
                <div style={{ marginTop: "0.75rem" }}>
                  <button
                    type="button"
                    className="btn"
                    disabled={
                      !assetName.trim() ||
                      Boolean(assetValueError) ||
                      Number(assetValue || 0) <= 0 ||
                      !assetDate ||
                      previewLife === null ||
                      guard.isBusy("asset-create")
                    }
                    aria-describedby="asset-save-reason"
                    onClick={() =>
                      guard.run("asset-create", async () => {
                      clearMessages();
                      if (!assetName.trim()) {
                        setAssetNameError("اسم الأصل مطلوب ولا يمكن أن يكون فارغاً.");
                        return;
                      }
                      const years = normalizeAssetLife(assetLife);
                      if (years === null) {
                        setAssetLifeError(ASSET_LIFE_ERROR);
                        return;
                      }
                      try {
                        await apiFetch(
                          "/api/assets/",
                          {
                            method: "POST",
                            body: JSON.stringify({
                              subsidiary_id: Number(assetSubId),
                              category: assetCat,
                              name: assetName.trim(),
                              original_value: assetValue,
                              acquired_on: assetDate,
                              useful_life_years: years,
                            }),
                          },
                          token
                        );
                        setSuccessMsg("تم إدخال الأصل بنجاح.");
                        setAssetName("");
                        setAssetNameError("");
                        setAddDrawerOpen(false);
                        setAssets(await apiFetch("/api/assets/", {}, token));
                      } catch (err: any) {
                        setErrorMsg(err.message);
                      }
                      })
                    }
                  >
                    حفظ الأصل
                  </button>
                </div>
                <SubmitReason
                  id="asset-save-reason"
                  reasons={assetReasons}
                />
                {Number(assetValue || 0) > 0 && previewLife !== null && assetDate && (() => {
                  const start = new Date(`${assetDate}T00:00:00Z`);
                  const years = previewLife;
                  const end = new Date(Date.UTC(start.getUTCFullYear() + years, start.getUTCMonth(), start.getUTCDate()));
                  const totalDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000));
                  const daily = Number(assetValue) / totalDays;
                  const yrStart = new Date(Date.UTC(start.getUTCFullYear(), 0, 1));
                  const yrEnd = new Date(Date.UTC(start.getUTCFullYear() + 1, 0, 1));
                  const firstYearDays = Math.max(0, Math.round((yrEnd.getTime() - Math.max(start.getTime(), yrStart.getTime())) / 86400000));
                  const firstYearDep = daily * firstYearDays;
                  return (
                    <div className="alert-info" style={{ marginTop: "0.75rem", marginBottom: 0 }}>
                      معاينة الاهتلاك (بحساب الأيام الفعلي والسنوات الكبيسة): إجمالي المدة{" "}
                      <strong>{totalDays} يوماً</strong> · القسط اليومي{" "}
                      <strong>{formatDzd(daily)}</strong> · قسط سنة الشراء ({firstYearDays} يوماً){" "}
                      <strong>{formatDzd(firstYearDep)}</strong>
                    </div>
                  );
                })()}
              </Drawer>

              {selectedAssetSchedule && (
                <div
                  className="detail-modal-backdrop"
                  role="presentation"
                  onClick={() => setSelectedAssetSchedule(null)}
                >
                  <div
                    className="detail-modal-card wizard-modal-card"
                    role="dialog"
                    aria-modal="true"
                    aria-label="جدول الاهتلاك السنوي"
                    onClick={(ev) => ev.stopPropagation()}
                  >
                    <div className="detail-modal-header">
                      <h3 style={{ margin: 0 }}>
                        جدول الاهتلاك السنوي للأصل: {selectedAssetSchedule.name} (
                        {selectedAssetSchedule.subsidiary_name})
                      </h3>
                      <button
                        type="button"
                        className="filters-close-btn"
                        onClick={() => setSelectedAssetSchedule(null)}
                        aria-label="إغلاق الجدول"
                      >
                        ✕
                      </button>
                    </div>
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
                            <td>{row.year}</td>
                            <td>{row.days_counted} يوم</td>
                            <td>{formatDzd(row.amount)}</td>
                            <td>{formatDzd(row.accumulated_after)}</td>
                            <td>{formatDzd(row.net_after)}</td>
                          </tr>
                        ))}
                    </DataTable>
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

              <div className="panel mobile-cards-panel">
                <h3>سجل الأصول</h3>
                <DataTable
                  caption="سجل الأصول"
                  colSpan={10}
                  isEmpty={assets.length === 0}
                  emptyMessage="لا توجد أصول مسجلة بعد."
                  head={
                    <>
                      <th>الشركة المالكة</th>
                      <th>الأصل</th>
                      <th>التصنيف</th>
                      <th>القيمة الأصلية</th>
                      <th>تاريخ الشراء</th>
                      <th>مدة الاهتلاك (سنوات)</th>
                      <th>قسط السنة</th>
                      <th>القيمة الصافية</th>
                      <th>الحالة</th>
                      <th>الجدول</th>
                    </>
                  }
                >
                    {assets.map((a) => (
                      <tr key={a.id}>
                        <td data-label="الشركة المالكة">{a.subsidiary_name}</td>
                        <td data-label="الأصل">
                          <strong>{a.name}</strong>
                        </td>
                        <td data-label="التصنيف">{a.category}</td>
                        <td data-label="القيمة الأصلية">{formatDzd(a.original_value)}</td>
                        <td data-label="تاريخ الشراء">{formatDate(a.acquired_on)}</td>
                        <td data-label="مدة الاهتلاك">{a.useful_life_years}</td>
                        <td data-label="قسط السنة">{formatDzd(a.year_depreciation ?? "0.00")}</td>
                        <td data-label="القيمة الصافية">
                          <strong>{formatDzd(a.net_value ?? a.original_value)}</strong>
                        </td>
                        <td data-label="الحالة">
                          <StatusBadge status={a.is_approved ? "approved" : "draft"} />
                        </td>
                        <td data-label="الإجراءات">
                          <div style={{ display: "flex", gap: "0.35rem" }}>
                            {(a.schedule ?? []).length > 0 && (
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ padding: "0.2rem 0.55rem", fontSize: "0.76rem" }}
                                onClick={() => setSelectedAssetSchedule(a)}
                              >
                                عرض الجدول
                              </button>
                            )}
                            {isAdmin && !a.is_approved && (
                              <div>
                                <button
                                  type="button"
                                  className="btn btn-success"
                                  style={{ padding: "0.2rem 0.55rem", fontSize: "0.76rem" }}
                                  disabled={
                                    guard.isBusy(`asset-approve-${a.id}`) ||
                                    a.subsidiary_is_active === false
                                  }
                                  title={
                                    a.subsidiary_is_active === false
                                      ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً"
                                      : undefined
                                  }
                                  onClick={() =>
                                    guard.run(`asset-approve-${a.id}`, async () => {
                                    clearMessages();
                                    try {
                                      await apiFetch(
                                        `/api/assets/${a.id}/approve/`,
                                        { method: "POST", body: JSON.stringify({}) },
                                        token
                                      );
                                      setSuccessMsg("تم اعتماد الأصل الثابت بنجاح.");
                                      setAssets(await apiFetch("/api/assets/", {}, token));
                                    } catch (err: any) {
                                      setErrorMsg(err.message);
                                    }
                                    })
                                  }
                                >
                                  اعتماد
                                </button>
                                {a.subsidiary_is_active === false && (
                                  <div className="muted" style={{ fontSize: "0.76rem", marginTop: "0.2rem" }}>
                                    الشركة مؤرشفة — ألغِ الأرشفة أولاً
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                </DataTable>
              </div>
            </div>
  );
};
