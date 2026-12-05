import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { StatusBadge } from "../../components/SharedComponents";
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
                <div className="form-row">
                  <div className="form-field">
                    <label htmlFor="new-user-person">الشخص (شريك الجهد)</label>
                    <select
                      id="new-user-person"
                      value={newUserPersonId}
                      onChange={(e) => setNewUserPersonId(e.target.value)}
                    >
                      <option value="">اختر الشخص...</option>
                      {participants.map((p) => (
                        <option key={p.person_id} value={String(p.person_id)}>
                          {p.full_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label htmlFor="new-user-username">اسم المستخدم</label>
                    <input
                      id="new-user-username"
                      dir="ltr"
                      value={newUserUsername}
                      onChange={(e) => setNewUserUsername(e.target.value)}
                      placeholder="مثال: علي_أحمد"
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="new-user-password">كلمة المرور</label>
                    <input
                      id="new-user-password"
                      type="password"
                      value={newUserPassword}
                      onChange={(e) => setNewUserPassword(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn"
                    disabled={guard.isBusy("user-create")}
                    onClick={() =>
                      guard.run("user-create", async () => {
                      clearMessages();
                      try {
                        await apiFetch(
                          "/api/users/",
                          {
                            method: "POST",
                            body: JSON.stringify({
                              person_id: Number(newUserPersonId),
                              username: newUserUsername,
                              password: newUserPassword,
                            }),
                          },
                          token
                        );
                        setSuccessMsg("تم إنشاء حساب شريك الجهد بنجاح.");
                        setNewUserUsername("");
                        setNewUserPassword("");
                        setAppUsers(await apiFetch("/api/users/", {}, token));
                      } catch (err: any) {
                        setErrorMsg(err.message);
                      }
                      })
                    }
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
