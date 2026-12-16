/**
 * Session-expiry sign-in dialog.
 *
 * It sits above the page without unmounting it, so whatever the user was
 * writing stays exactly where it is. Nothing is stored on the device and the
 * failed request is never replayed: after signing in again the user decides
 * when to press the button.
 */
import React, { useEffect, useRef, useState } from "react";
import { FieldError } from "./SharedComponents";
import { SubmitGuard } from "../hooks/useSubmitGuard";

export interface SessionExpiryDialogProps {
  guard: SubmitGuard;
  usernameInput: string;
  setUsernameInput: React.Dispatch<React.SetStateAction<string>>;
  passwordInput: string;
  setPasswordInput: React.Dispatch<React.SetStateAction<string>>;
  onSubmit: (event: React.FormEvent) => void | Promise<void>;
  errorMsg: string;
  onLogout: () => void | Promise<void>;
}

export const SessionExpiryDialog: React.FC<SessionExpiryDialogProps> = ({
  guard,
  usernameInput,
  setUsernameInput,
  passwordInput,
  setPasswordInput,
  onSubmit,
  errorMsg,
  onLogout,
}) => {
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const [errors, setErrors] = useState({ username: "", password: "" });

  useEffect(() => {
    passwordRef.current?.focus();
  }, []);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next = {
      username: usernameInput.trim() ? "" : "أدخل اسم المستخدم.",
      password: passwordInput ? "" : "أدخل كلمة المرور.",
    };
    setErrors(next);
    if (next.username || next.password) return;
    void onSubmit(event);
  };

  return (
    <div className="session-overlay" data-testid="session-expiry-overlay">
      <div
        className="session-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-expiry-title"
      >
        <h2 id="session-expiry-title" className="session-dialog-title">
          انتهت جلسة العمل
        </h2>
        <p className="session-dialog-text">
          لم يُرسل ما كتبته إلى الخادم ولم يُحفظ على هذا الجهاز. أدخل كلمة المرور لمواصلة
          العمل، وسيبقى كل ما كتبته في هذه الصفحة كما هو.
        </p>
        {errorMsg && (
          <div className="alert-error" role="alert">
            {errorMsg}
          </div>
        )}
        <form onSubmit={submit}>
          <div className="form-field">
            <label htmlFor="session-username">اسم المستخدم</label>
            <input
              id="session-username"
              type="text"
              dir="ltr"
              autoComplete="username"
              value={usernameInput}
              onChange={(event) => {
                setUsernameInput(event.target.value);
                if (errors.username) setErrors((prev) => ({ ...prev, username: "" }));
              }}
              disabled={guard.isBusy("re-login")}
              aria-invalid={errors.username ? true : undefined}
              aria-describedby={errors.username ? "session-username-error" : undefined}
              className={errors.username ? "input-invalid" : undefined}
            />
            {errors.username && (
              <FieldError id="session-username-error">{errors.username}</FieldError>
            )}
          </div>
          <div className="form-field">
            <label htmlFor="session-password">كلمة المرور</label>
            <input
              id="session-password"
              ref={passwordRef}
              type="password"
              dir="ltr"
              autoComplete="current-password"
              value={passwordInput}
              onChange={(event) => {
                setPasswordInput(event.target.value);
                if (errors.password) setErrors((prev) => ({ ...prev, password: "" }));
              }}
              disabled={guard.isBusy("re-login")}
              aria-invalid={errors.password ? true : undefined}
              aria-describedby={errors.password ? "session-password-error" : undefined}
              className={errors.password ? "input-invalid" : undefined}
            />
            {errors.password && (
              <FieldError id="session-password-error">{errors.password}</FieldError>
            )}
          </div>
          <p className="session-dialog-note">
            لمتابعة العمل بنفس المستخدم تبقى البيانات كما هي، وإذا دخل مستخدم آخر تُمسح بيانات
            الصفحة كلها.
          </p>
          <div className="form-row">
            <button type="submit" className="btn btn-primary" disabled={guard.isBusy("re-login")}>
              متابعة العمل
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void onLogout()}
              disabled={guard.isBusy("re-login")}
            >
              الخروج من الدخول
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
