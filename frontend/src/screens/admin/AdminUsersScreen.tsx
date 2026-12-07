import React, { useState } from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { FieldError, StatusBadge } from "../../components/SharedComponents";
import { DataTable } from "../../components/DataTable";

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
}) => {
  const [personError, setPersonError] = useState("");
  const [usernameError, setUsernameError] = useState("");
  const [passwordError, setPasswordError] = useState("");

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
                <DataTable caption="حسابات المستخدمين" head={<>
                      <th>اسم المستخدم</th>
                      <th>الدور</th>
                      <th>الشخص المرتبط</th>
                      <th>الحالة</th>

                  </>} colSpan={4}>
                    {appUsers.map((au) => (
                      <tr key={au.id}>
                        <td dir="ltr" style={{ textAlign: "right" }}>
                          <strong>{au.username}</strong>
                        </td>
                        <td>{au.role === "admin" ? "مدير النظام" : "شريك جهد"}</td>
                        <td>{au.person_name || "—"}</td>
                        <td>
                          <StatusBadge status={au.is_active ? "active" : "superseded"} />
                        </td>
                      </tr>
                    ))}

                </DataTable>
              </div>
            </div>
  );
};
