/**
 * API client helper communicating with the Django REST Framework backend.
 *
 * C1 — the access token lives in memory only. The refresh token is an httpOnly
 * cookie the browser cannot read; the client renews the access token silently
 * through /api/auth/refresh/ and echoes the CSRF cookie in a header.
 */

export interface AuthUser {
  id: number;
  username: string;
  role: string;
  is_admin: boolean;
  subsidiary_ids: number[];
  must_change_password?: boolean;
}

const LOGIN_PATH = "/api/auth/login/";
const REFRESH_PATH = "/api/auth/refresh/";
const LOGOUT_PATH = "/api/auth/logout/";

let accessToken: string | null = null;
let lastRefreshedUser: AuthUser | null = null;
let refreshInFlight: Promise<boolean> | null = null;
let restoreInFlight: Promise<AuthUser | null> | null = null;

const tokenListeners = new Set<(token: string | null) => void>();

export function setAccessToken(token: string | null): void {
  accessToken = token;
  tokenListeners.forEach((listener) => listener(token));
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function subscribeAccessToken(
  listener: (token: string | null) => void
): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

function readCookie(name: string): string {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : "";
}

/** Renews the access token from the httpOnly refresh cookie. */
export async function refreshAccessToken(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const response = await fetch(REFRESH_PATH, {
          method: "POST",
          credentials: "same-origin",
          headers: { "X-CSRFToken": readCookie("csrftoken") },
        });
        if (!response.ok) return false;
        const data = (await response.json()) as { access?: string; user?: AuthUser };
        if (!data?.access) return false;
        lastRefreshedUser = data.user ?? null;
        setAccessToken(data.access);
        return true;
      } catch {
        return false;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

/** Restores the signed-in user after a page reload, if the session is alive. */
export async function restoreSession(): Promise<AuthUser | null> {
  if (!restoreInFlight) {
    restoreInFlight = (async () => {
      try {
        const renewed = await refreshAccessToken();
        if (!renewed) return null;
        if (lastRefreshedUser) return lastRefreshedUser;
        return await apiFetch<AuthUser>("/api/auth/me/");
      } catch {
        return null;
      } finally {
        restoreInFlight = null;
      }
    })();
  }
  return restoreInFlight;
}

/** Ends the session on the server (revokes the refresh token) and locally. */
export async function logoutSession(): Promise<void> {
  try {
    await fetch(LOGOUT_PATH, {
      method: "POST",
      credentials: "same-origin",
      headers: { "X-CSRFToken": readCookie("csrftoken") },
    });
  } catch {
    // The local session is cleared regardless.
  }
  setAccessToken(null);
}

function buildHeaders(
  options: RequestInit,
  token: string | null
): Record<string, string> {
  const isFormData =
    typeof FormData !== "undefined" && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const send = (bearer: string | null) =>
    fetch(path, {
      ...options,
      headers: buildHeaders(options, bearer),
      credentials: "same-origin",
    });

  const isAuthEndpoint = path === LOGIN_PATH || path === REFRESH_PATH;
  const networkErrorMsg =
    "تعذر الاتصال بالخادم — بياناتك ما زالت محفوظة في الشاشة، أعد المحاولة بعد التحقق من الاتصال.";
  let response: Response;
  try {
    response = await send(token ?? accessToken);
  } catch {
    throw new Error(networkErrorMsg);
  }

  if (response.status === 401 && !isAuthEndpoint) {
    if (await refreshAccessToken()) {
      try {
        response = await send(accessToken);
      } catch {
        throw new Error(networkErrorMsg);
      }
    }
    if (response.status === 401) {
      window.dispatchEvent(new Event("kds-auth-expired"));
      throw new Error("انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.");
    }
  }

  if (!response.ok) {
    let errorDetail =
      response.status >= 500 ? networkErrorMsg : "حدث خطأ أثناء تنفيذ العملية.";
    let errorData: any = null;
    try {
      const data = await response.json();
      errorData = data;
      if (data && typeof data.detail === "string") {
        errorDetail = data.detail;
      } else if (response.status >= 500) {
        errorDetail = "حدث خطأ أثناء تنفيذ العملية.";
      }
    } catch {
      // keep networkErrorMsg for unreachable proxy (500/502/503/504 without JSON)
    }
    const err: any = new Error(errorDetail);
    err.data = errorData;
    throw err;
  }

  return (await response.json()) as T;
}

export async function apiDownloadBlob(
  path: string,
  filename: string,
  token?: string | null
): Promise<void> {
  const send = (bearer: string | null) =>
    fetch(path, {
      method: "GET",
      headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
      credentials: "same-origin",
    });

  const networkErrorMsg =
    "تعذر الاتصال بالخادم لتنزيل الملف — أعد المحاولة بعد التحقق من الاتصال.";
  let response: Response;
  try {
    response = await send(token ?? accessToken);
  } catch {
    throw new Error(networkErrorMsg);
  }
  if (response.status === 401) {
    if (await refreshAccessToken()) {
      try {
        response = await send(accessToken);
      } catch {
        throw new Error(networkErrorMsg);
      }
    }
    if (response.status === 401) {
      window.dispatchEvent(new Event("kds-auth-expired"));
      throw new Error("انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.");
    }
  }

  if (!response.ok) {
    let errorDetail = "تعذر تصدير التقرير المطلوب.";
    try {
      const data = await response.json();
      if (data && typeof data.detail === "string") {
        errorDetail = data.detail;
      }
    } catch {
      // keep default Arabic error message
    }
    throw new Error(errorDetail);
  }

  const blob = await response.blob();
  const blobUrl = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(blobUrl);
}

export { REFRESH_PATH as AUTH_REFRESH_PATH };
