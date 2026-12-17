import React, { useState } from "react";
import { FieldError } from "../../components/SharedComponents";
import { LtrBdi, StatusIcon } from "../../components/ui";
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
    <main className="main-content login-shell" dir="rtl">
      <div className="login-container">
        <header className="login-hero">
          <div className="login-hero-brand">
            <LtrBdi>GROUP KDS</LtrBdi>
          </div>
          <h1 className="login-hero-title">النظام المالي المجمّع — مجموعة الشركات</h1>
          <p className="login-hero-subtitle">
            إدارة الشركة الأم الحاضنة لرأس المال والشركات الفرعية والميزانيات والزكاة
          </p>
        </header>

        <section className="panel login-card" aria-labelledby="login-card-heading">
          <h2 id="login-card-heading" className="login-card-title">
            تسجيل الدخول — نظام مجموعة الشركات
          </h2>
          {errorMsg && (
            <div className="alert-error alert-with-icon" role="alert">
              <StatusIcon tone="error" />
              <div className="alert-with-icon-body">{errorMsg}</div>
            </div>
          )}
          <form onSubmit={submit} noValidate>
            <div className="form-field login-field">
              <label htmlFor="login-username">اسم المستخدم</label>
              <input
                id="login-username"
                name="username"
                type="text"
                dir="ltr"
                spellCheck={false}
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
            <div className="form-field login-field-last">
              <label htmlFor="login-password">كلمة المرور</label>
              <div className="password-input-wrap">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  spellCheck={false}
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
              className="btn login-submit-btn"
              disabled={isBusy}
              aria-busy={isBusy || undefined}
            >
              {isBusy ? "جارٍ تسجيل الدخول…" : "دخول إلى النظام"}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
};
