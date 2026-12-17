import React from "react";
import { StatusIcon } from "./ui";

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode; onRetry?: () => void },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode; onRetry?: () => void }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="panel screen-error-panel" role="alert">
          <div className="screen-error-head">
            <StatusIcon tone="error" size={20} />
            <h3>تعذر عرض هذه الشاشة</h3>
          </div>
          <p className="page-subtitle">
            حدث خطأ غير متوقع أثناء عرض بيانات الشاشة. يمكنك إعادة المحاولة أو الانتقال إلى شاشة أخرى.
          </p>
          <div style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="btn"
              onClick={() => {
                this.setState({ hasError: false });
                this.props.onRetry?.();
              }}
            >
              إعادة المحاولة
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
