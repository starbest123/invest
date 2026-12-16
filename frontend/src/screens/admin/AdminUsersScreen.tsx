import React, { useState } from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { FieldError, StatusBadge } from "../../components/SharedComponents";
import { DataTable } from "../../components/DataTable";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { useDialogA11y } from "../../hooks/useDialogA11y";

export interface AdminUsersScreenProps {
  guard: SubmitGuard;
  token: string | null;
  participants: any[];
  appUsers: any[];
  setAppUsers: React.Dispatch<React.SetStateAction<any[]>>;
  newUserPersonId: string;
  setNewUserPersonId: React.Dispatch<React.SetStateAction<string>>;
  newUserUsername: string;
  setNewUserUsername: React.Dispatch<React.SetStateAction<string>>;
  newUserPassword: string;
  setNewUserPassword: React.Dispatch<React.SetStateAction<string>>;
  clearMessages: () => void;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export const AdminUsersScreen: React.FC<AdminUsersScreenProps> = ({
  guard,
  token,
  participants,
  appUsers,
  setAppUsers,
  newUserPersonId,
  setNewUserPersonId,
  newUserUsername,
  setNewUserUsername,
  newUserPassword,
  setNewUserPassword,
  clearMessages,
  setSuccessMsg,
  setErrorMsg,
  loading = false,
  error = null,
  onRetry,
}) => {
  const [personError, setPersonError] = useState("");
  const [usernameError, setUsernameError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [toggleTarget, setToggleTarget] = useState<any | null>(null);
  const [toggleReason, setToggleReason] = useState("");
  const [toggleDialogErr, setToggleDialogErr] = useState("");
  const [resetPwdTarget, setResetPwdTarget] = useState<any | null>(null);
  const [resetPwdValue, setResetPwdValue] = useState("");
  const [resetPwdReason, setResetPwdReason] = useState("");
  const [resetPwdErr, setResetPwdErr] = useState("");

  const resetPwdBusy = Boolean(
    resetPwdTarget && guard.isBusy(`user-reset-pwd-${resetPwdTarget.id}`)
  );
  const resetPwdDialogRef = useDialogA11y(
    Boolean(resetPwdTarget),
    () => {
      setResetPwdTarget(null);
      setResetPwdValue("");
      setResetPwdReason("");
      setResetPwdErr("");
    },
    resetPwdBusy
  );

  const linkedPersonIds = new Set(
    appUsers.map((au) => au.person_id).filter((id) => id !== null && id !== undefined)
  );
  const eligibleEffortPartners = (() => {
    const seen = new Set<number>();
    const list: any[] = [];
    for (const p of participants) {
      if (p.kind === "money_only") continue;
      if (linkedPersonIds.has(p.person_id)) continue;
      if (seen.has(p.person_id)) continue;
      seen.add(p.person_id);
      list.push(p);
    }
    return list;
  })();

  return (
            <div>
              <div className="page-header">
                <div>
                  <h2>حسابات شركاء الجهد</h2>
                  <p className="page-subtitle">
                    إنشاء وإدارة حسابات الدخول لشركاء الجهد المرتبطين بشركاتهم الفرعية
                  </p>
                </div>
              </div>

              <div className="panel">
                <h3>إنشاء حساب شريك جهد جديد</h3>
                {eligibleEffortPartners.length === 0 && (
                  <div className="alert-info" style={{ marginBottom: "0.75rem" }}>
                    جميع شركاء الجهد المسجلين مرتبطون بحسابات دخول حالياً.
                  </div>
                )}
                <div className="form-row">
                  <div className="form-field">
                    <label htmlFor="new-user-person">الشخص (شريك الجهد)</label>
                    <select
                      id="new-user-person"
                      value={newUserPersonId}
                      aria-invalid={personError ? true : undefined}
                      aria-describedby={personError ? "new-user-person-error" : undefined}
                      className={personError ? "input-invalid" : undefined}
                      onChange={(e) => {
                        setNewUserPersonId(e.target.value);
                        setPersonError("");
                      }}
                    >
                      <option value="">اختر شريك الجهد...</option>
                      {eligibleEffortPartners.map((p) => (
                        <option key={p.person_id} value={String(p.person_id)}>
                          {p.full_name}
                        </option>
                      ))}
                    </select>
                    {personError && <FieldError id="new-user-person-error">{personError}</FieldError>}
                  </div>
                  <div className="form-field">
                    <label htmlFor="new-user-username">اسم المستخدم</label>
                    <input
                      id="new-user-username"
                      dir="ltr"
                      value={newUserUsername}
                      aria-invalid={usernameError ? true : undefined}
                      aria-describedby={usernameError ? "new-user-username-error" : undefined}
                      className={usernameError ? "input-invalid" : undefined}
                      onChange={(e) => {
                        setNewUserUsername(e.target.value);
                        setUsernameError("");
                      }}
                      placeholder="مثال: علي_أحمد"
                    />
                    {usernameError && <FieldError id="new-user-username-error">{usernameError}</FieldError>}
                  </div>
                  <div className="form-field">
                    <label htmlFor="new-user-password">كلمة المرور</label>
                    <input
                      id="new-user-password"
                      type="password"
                      dir="ltr"
                      autoComplete="new-password"
                      value={newUserPassword}
                      aria-invalid={passwordError ? true : undefined}
                      aria-describedby={passwordError ? "new-user-password-error" : undefined}
                      className={passwordError ? "input-invalid" : undefined}
                      onChange={(e) => {
                        setNewUserPassword(e.target.value);
                        setPasswordError("");
                      }}
                    />
                    {passwordError && <FieldError id="new-user-password-error">{passwordError}</FieldError>}
                  </div>
                  <button
                    type="button"
                    className="btn"
                    disabled={guard.isBusy("user-create")}
                    onClick={() => {
                      clearMessages();
                      let hasErr = false;
                      if (!newUserPersonId) {
                        setPersonError("اختر شريك جهد غير مرتبط بحساب.");
                        hasErr = true;
                      }
                      if (!newUserUsername.trim()) {
                        setUsernameError("أدخل اسم المستخدم.");
                        hasErr = true;
                      }
                      if (!newUserPassword) {
                        setPasswordError("أدخل كلمة المرور.");
                        hasErr = true;
                      }
                      if (hasErr) return;
                      void guard.run("user-create", async () => {
                      try {
                        await apiFetch(
                          "/api/users/",
                          {
                            method: "POST",
                            body: JSON.stringify({
                              person_id: Number(newUserPersonId),
                              username: newUserUsername.trim(),
                              password: newUserPassword,
                            }),
                          },
                          token
                        );
                        setSuccessMsg("تم إنشاء حساب شريك الجهد بنجاح.");
                        setNewUserPersonId("");
                        setNewUserUsername("");
                        setNewUserPassword("");
                        setAppUsers(await apiFetch("/api/users/", {}, token));
                      } catch (err: any) {
                        setErrorMsg(err.message);
                      }
                      });
                    }}
                  >
                    إنشاء الحساب
                  </button>
                </div>
              </div>

              <div className="panel">
                <h3>حسابات النظام الحالية</h3>
                <DataTable
                  caption="حسابات المستخدمين"
                  loading={loading}
                  error={error}
                  onRetry={onRetry}
                  head={<>
                      <th>اسم المستخدم</th>
                      <th>الدور</th>
                      <th>الشخص المرتبط</th>
                      <th>الحالة</th>
                      <th data-export-ignore="true">الإجراءات</th>

                  </>} colSpan={5}>
                    {appUsers.map((au) => (
                      <tr key={au.id}>
                        <td dir="ltr" style={{ textAlign: "right" }}>
                          <strong>{au.username}</strong>
                        </td>
                        <td>{au.role === "admin" ? "مدير النظام" : "شريك جهد"}</td>
                        <td>{au.person_name || "—"}</td>
                        <td>
                          <StatusBadge status={au.is_active ? "active" : "inactive"} />
                        </td>
                        <td data-export-ignore="true">
                          {au.role !== "admin" ? (
                            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                              <button
                                type="button"
                                className={`btn btn-small ${au.is_active ? "btn-danger-outline" : "btn-secondary"}`}
                                onClick={() => {
                                  clearMessages();
                                  setToggleReason("");
                                  setToggleDialogErr("");
                                  setToggleTarget(au);
                                }}
                              >
                                {au.is_active ? "تعطيل" : "تفعيل"}
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-small"
                                onClick={() => {
                                  clearMessages();
                                  setResetPwdValue("");
                                  setResetPwdReason("");
                                  setResetPwdErr("");
                                  setResetPwdTarget(au);
                                }}
                              >
                                تعيين كلمة مرور
                              </button>
                            </div>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                      </tr>
                    ))}

                </DataTable>
              </div>

              <ConfirmDialog
                open={Boolean(toggleTarget)}
                title={
                  toggleTarget?.is_active
                    ? `تعطيل حساب: ${toggleTarget?.username ?? ""}`
                    : `تفعيل حساب: ${toggleTarget?.username ?? ""}`
                }
                description={
                  toggleTarget?.is_active
                    ? "سيُمنع هذا الحساب من تسجيل الدخول حتى يُعاد تفعيله، مع الاحتفاظ بكافة سجلاته التاريخية."
                    : "سيتمكن هذا الحساب من تسجيل الدخول مجدداً وفق صلاحيات شركاته المسندة."
                }
                confirmLabel={toggleTarget?.is_active ? "تأكيد التعطيل" : "تأكيد التفعيل"}
                tone={toggleTarget?.is_active ? "danger" : "primary"}
                requireReason={true}
                reason={toggleReason}
                onReasonChange={setToggleReason}
                reasonLabel="سبب الإجراء (إلزامي للتوثيق)"
                error={toggleDialogErr}
                busy={Boolean(toggleTarget && guard.isBusy(`user-toggle-${toggleTarget.id}`))}
                onCancel={() => {
                  setToggleTarget(null);
                  setToggleReason("");
                  setToggleDialogErr("");
                }}
                onConfirm={() => {
                  if (!toggleTarget) return;
                  void guard.run(`user-toggle-${toggleTarget.id}`, async () => {
                    clearMessages();
                    setToggleDialogErr("");
                    try {
                      await apiFetch(
                        `/api/users/${toggleTarget.id}/`,
                        {
                          method: "PATCH",
                          body: JSON.stringify({
                            is_active: !toggleTarget.is_active,
                            reason: toggleReason.trim(),
                          }),
                        },
                        token
                      );
                      setSuccessMsg(
                        toggleTarget.is_active
                          ? `تم تعطيل الحساب ${toggleTarget.username} بنجاح.`
                          : `تم تفعيل الحساب ${toggleTarget.username} بنجاح.`
                      );
                      setToggleTarget(null);
                      setToggleReason("");
                      setAppUsers(await apiFetch("/api/users/", {}, token));
                    } catch (err: any) {
                      setToggleDialogErr(err?.message || "تعذر تحديث حالة الحساب.");
                    }
                  });
                }}
              />

              {resetPwdTarget && (
                <div
                  className="detail-modal-overlay"
                  role="presentation"
                  onClick={() => !resetPwdBusy && setResetPwdTarget(null)}
                >
                  <div
                    ref={resetPwdDialogRef}
                    className="detail-modal-card wizard-modal-card"
                    style={{ maxWidth: "460px" }}
                    role="dialog"
                    aria-modal="true"
                    aria-label="تعيين كلمة مرور جديدة للحساب"
                    onClick={(ev) => ev.stopPropagation()}
                  >
                    <div className="wizard-modal-head">
                      <h3 style={{ margin: 0 }}>
                        تعيين كلمة مرور — {resetPwdTarget.username}
                      </h3>
                      <button
                        type="button"
                        className="filters-close-btn"
                        disabled={resetPwdBusy}
                        onClick={() => setResetPwdTarget(null)}
                        aria-label="إغلاق"
                      >
                        ✕
                      </button>
                    </div>
                    {resetPwdErr && (
                      <div className="alert-error modal-inline-error" role="alert">
                        {resetPwdErr}
                      </div>
                    )}
                    <div className="form-field" style={{ marginBottom: "0.75rem" }}>
                      <label htmlFor="admin-reset-pwd">كلمة المرور الجديدة</label>
                      <input
                        id="admin-reset-pwd"
                        type="password"
                        dir="ltr"
                        autoComplete="new-password"
                        value={resetPwdValue}
                        onChange={(e) => setResetPwdValue(e.target.value)}
                      />
                    </div>
                    <div className="form-field" style={{ marginBottom: "0.75rem" }}>
                      <label htmlFor="admin-reset-pwd-reason">سبب التعيين (إلزامي)</label>
                      <input
                        id="admin-reset-pwd-reason"
                        type="text"
                        value={resetPwdReason}
                        onChange={(e) => setResetPwdReason(e.target.value)}
                        placeholder="مثال: نسيان كلمة المرور"
                      />
                    </div>
                    <div className="wizard-modal-foot">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={resetPwdBusy}
                        onClick={() => setResetPwdTarget(null)}
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={!resetPwdValue || !resetPwdReason.trim() || resetPwdBusy}
                        onClick={() =>
                          void guard.run(`user-reset-pwd-${resetPwdTarget.id}`, async () => {
                            clearMessages();
                            setResetPwdErr("");
                            try {
                              await apiFetch(
                                `/api/users/${resetPwdTarget.id}/`,
                                {
                                  method: "PATCH",
                                  body: JSON.stringify({
                                    new_password: resetPwdValue,
                                    reason: resetPwdReason.trim(),
                                  }),
                                },
                                token
                              );
                              setSuccessMsg(
                                `تم تعيين كلمة مرور جديدة للحساب ${resetPwdTarget.username} بنجاح.`
                              );
                              setResetPwdTarget(null);
                              setResetPwdValue("");
                              setResetPwdReason("");
                            } catch (err: any) {
                              setResetPwdErr(err?.message || "تعذر تعيين كلمة المرور.");
                            }
                          })
                        }
                      >
                        {resetPwdBusy ? "جارٍ الحفظ…" : "تأكيد التعيين"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
  );
};
