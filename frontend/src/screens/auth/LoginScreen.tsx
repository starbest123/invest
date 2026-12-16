import React, { useState } from "react";
import { FieldError } from "../../components/SharedComponents";
import { SubmitGuard } from "../../hooks/useSubmitGuard";

export interface LoginScreenProps {
  guard: SubmitGuard;
  errorMsg: string;
  handleLogin: (e: React.FormEvent) => Promise<void>;
  usernameInput: string;
  setUsernameInput: React.Dispatch<React.SetStateAction<string>>;
  passwordInput: string;
  setPasswordInput: React.Dispatch<React.SetStateAction<string>>;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  guard,
  errorMsg,
  handleLogin,
  usernameInput,
  setUsernameInput,
  passwordInput,
  setPasswordInput,
}) => {
  const [errors, setErrors] = useState({ username: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next = {
      username: usernameInput.trim() ? "" : "أدخل اسم المستخدم.",
      password: passwordInput ? "" : "أدخل كلمة المرور.",
    };
    setErrors(next);
    if (next.username || next.password) return;
    void handleLogin(event);
  };

  const isBusy = guard.isBusy("login");

  return (
    <div
      className="main-content"
      dir="rtl"
      style={{ maxWidth: "460px", margin: "4.5rem auto" }}
    >
      <div
        className="parent-hero-card"
        style={{ marginBottom: "1rem", justifyContent: "center", textAlign: "center" }}
      >
        <div>
          <h3>النظام المالي المجمّع — مجموعة الشركات</h3>
          <div style={{ fontSize: "0.84rem", color: "#d6e3ff", marginTop: "0.25rem" }}>
            إدارة الشركة الأم الحاضنة لرأس المال والشركات الفرعية والميزانيات والزكاة
          </div>
        </div>
      </div>
      <div className="panel">
        <h2>تسجيل الدخول — نظام مجموعة الشركات</h2>
        {errorMsg && (
          <div className="alert-error" role="alert">
            {errorMsg}
          </div>
        )}
        <form onSubmit={submit} noValidate>
          <div className="form-field" style={{ marginBottom: "1rem" }}>
            <label htmlFor="login-username">اسم المستخدم</label>
            <input
              id="login-username"
              type="text"
              dir="ltr"
              autoComplete="username"
              value={usernameInput}
              onChange={(e) => {
                setUsernameInput(e.target.value);
                if (errors.username) setErrors((prev) => ({ ...prev, username: "" }));
              }}
              required
              aria-invalid={errors.username ? true : undefined}
              aria-describedby={errors.username ? "login-username-error" : undefined}
              className={errors.username ? "input-invalid" : undefined}
            />
            {errors.username && (
              <FieldError id="login-username-error">{errors.username}</FieldError>
            )}
          </div>
          <div className="form-field" style={{ marginBottom: "1.25rem" }}>
            <label htmlFor="login-password">كلمة المرور</label>
            <div className="password-input-wrap">
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={passwordInput}
                onChange={(e) => {
                  setPasswordInput(e.target.value);
                  if (errors.password) setErrors((prev) => ({ ...prev, password: "" }));
                }}
                required
                aria-invalid={errors.password ? true : undefined}
                aria-describedby={errors.password ? "login-password-error" : undefined}
                className={errors.password ? "input-invalid" : undefined}
              />
              <button
                type="button"
                className="password-toggle-btn"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
              >
                {showPassword ? "إخفاء" : "إظهار"}
              </button>
            </div>
            {errors.password && (
              <FieldError id="login-password-error">{errors.password}</FieldError>
            )}
          </div>
          <button
            type="submit"
            className="btn"
            style={{ width: "100%" }}
            disabled={isBusy}
            aria-busy={isBusy || undefined}
          >
            {isBusy ? "جارٍ تسجيل الدخول…" : "دخول إلى النظام"}
          </button>
        </form>
      </div>
    </div>
  );
};
