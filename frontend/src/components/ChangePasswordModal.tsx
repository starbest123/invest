import React, { useState } from "react";
import { apiFetch } from "../api";
import { useDialogA11y } from "../hooks/useDialogA11y";

export interface ChangePasswordModalProps {
  open: boolean;
  mandatory?: boolean;
  token: string | null;
  onClose: () => void;
  onSuccess: () => void;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  open,
  mandatory = false,
  token,
  onClose,
  onSuccess,
}) => {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleClose = () => {
    if (mandatory || busy) return;
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setError("");
    onClose();
  };

  const dialogRef = useDialogA11y(open, handleClose, mandatory || busy);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!currentPassword) {
      setError("أدخل كلمة المرور الحالية.");
      return;
    }
    if (!newPassword || newPassword.length < 8) {
      setError("يجب أن تتكون كلمة المرور الجديدة من 8 أحرف على الأقل.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("تأكيد كلمة المرور الجديدة غير متطابق.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch(
        "/api/auth/change-password/",
        {
          method: "POST",
          body: JSON.stringify({
            current_password: currentPassword,
            new_password: newPassword,
          }),
        },
        token
      );
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setError("");
      onSuccess();
    } catch (err: any) {
      setError(err?.message || "تعذر تحديث كلمة المرور.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="detail-modal-overlay"
      role="presentation"
      onClick={() => !mandatory && !busy && handleClose()}
    >
      <div
        ref={dialogRef}
        className="detail-modal-card wizard-modal-card"
        style={{ maxWidth: "460px" }}
        role="dialog"
        aria-modal="true"
        aria-label="تغيير كلمة المرور"
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="wizard-modal-head">
          <div>
            <h3 style={{ margin: 0 }}>تغيير كلمة المرور</h3>
            {mandatory && (
              <p className="page-subtitle" style={{ margin: "0.25rem 0 0" }}>
                تستخدم كلمة المرور الافتراضية؛ يجب تغييرها لحماية حسابك قبل المتابعة.
              </p>
            )}
          </div>
          {!mandatory && (
            <button
              type="button"
              className="filters-close-btn"
              disabled={busy}
              onClick={handleClose}
              aria-label="إغلاق"
            >
              ✕
            </button>
          )}
        </div>

        {error && (
          <div className="alert-error modal-inline-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-field" style={{ marginBottom: "0.75rem" }}>
            <label htmlFor="cp-current">كلمة المرور الحالية</label>
            <input
              id="cp-current"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>
          <div className="form-field" style={{ marginBottom: "0.75rem" }}>
            <label htmlFor="cp-new">كلمة المرور الجديدة</label>
            <input
              id="cp-new"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>
          <div className="form-field" style={{ marginBottom: "0.75rem" }}>
            <label htmlFor="cp-confirm">تأكيد كلمة المرور الجديدة</label>
            <input
              id="cp-confirm"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>
          <div className="wizard-modal-foot">
            {!mandatory && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={handleClose}
              >
                إلغاء
              </button>
            )}
            <button type="submit" className="btn" disabled={busy}>
              {busy ? "جارٍ التحديث…" : "حفظ كلمة المرور"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
