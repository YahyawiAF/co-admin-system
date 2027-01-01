// Centralized HTTP client with automatic token refresh
import { visitorAuthHeader } from "@/lib/visitorCache";
import { NetworkError, setServerFailed } from "@/lib/admin-offline";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

let globalTokenRefreshCallback:
  | ((forceRefresh?: boolean) => Promise<string | null>)
  | null = null;
let globalSessionExpiredCallback: (() => void) | null = null;

export function setTokenRefreshCallback(
  callback: (forceRefresh?: boolean) => Promise<string | null>
) {
  globalTokenRefreshCallback = callback;
}

export function clearTokenRefreshCallback() {
  globalTokenRefreshCallback = null;
}

export function setSessionExpiredCallback(callback: () => void) {
  globalSessionExpiredCallback = callback;
}

export function clearSessionExpiredCallback() {
  globalSessionExpiredCallback = null;
}

function getStoredToken() {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("accessToken");
}

function parseApiError(error: unknown): Error {
  const body = (error || {}) as {
    message?: string | string[] | { message?: string; occupants?: unknown };
    occupants?: unknown;
  };
  let message = "Request failed";
  let occupants: unknown;
  if (typeof body.message === "string") {
    message = body.message;
    occupants = body.occupants;
  } else if (Array.isArray(body.message)) {
    message = body.message.join(", ");
    occupants = body.occupants;
  } else if (body.message && typeof body.message === "object") {
    message = body.message.message || message;
    occupants = body.message.occupants || body.occupants;
  } else if (body.occupants) {
    occupants = body.occupants;
  }
  const err = new Error(message) as Error & { occupants?: unknown };
  if (occupants) err.occupants = occupants;
  return err;
}

/** Admin pages → staff permission module (lets the API pick the right rights when an endpoint is shared). */
const PAGE_MODULE: Array<[RegExp, string]> = [
  [/^\/journal/, "journal"],
  [/^\/reservations/, "reservations"],
  [/^\/impayes/, "impayes"],
  [/^\/abonnements/, "abonnements"],
];

function contextHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const out: Record<string, string> = {};
  const path = window.location.pathname;
  const mod = PAGE_MODULE.find(([re]) => re.test(path))?.[1];
  if (mod) out["X-App-Module"] = mod;
  const org = localStorage.getItem("admin_organization_id");
  if (org) out["X-Organization-Id"] = org;
  return out;
}

/** Some answers have no body (freeing a seat): that is a success, not an error. */
async function readBody<T>(response: Response): Promise<T> {
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** fetch, with words staff understand when the server cannot be reached. */
async function reach(url: string, init: RequestInit): Promise<Response> {
  try {
    const response = await fetch(url, init);
    setServerFailed(false);
    return response;
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    setServerFailed(true);
    const reading = !init.method || init.method === "GET";
    throw new NetworkError(
      reading
        ? "Pas de connexion"
        : navigator.onLine
          ? "Pas de réponse du serveur : vérifie avant de recommencer"
          : "Hors ligne : rien n’est enregistré"
    );
  }
}

interface RequestOptions extends RequestInit {
  skipAuth?: boolean;
  skipAutoRefresh?: boolean;
}

export async function httpClient<T = unknown>(
  url: string,
  options: RequestOptions = {}
): Promise<T> {
  const { skipAuth = false, skipAutoRefresh = false, ...fetchOptions } =
    options;
  const fullUrl = url.startsWith("http") ? url : `${API_BASE_URL}${url}`;

  if (skipAuth) {
    const response = await reach(fullUrl, {
      ...fetchOptions,
      headers: {
        "Content-Type": "application/json",
        ...visitorAuthHeader(),
        ...(fetchOptions.headers as Record<string, string>),
      },
    });
    if (!response.ok) {
      const error = await response
        .json()
        .catch(() => ({ message: "Request failed" }));
      throw parseApiError(error);
    }
    if (response.status === 204) return undefined as T;
    return readBody<T>(response);
  }

  let currentToken = getStoredToken();

  if (
    !skipAutoRefresh &&
    globalTokenRefreshCallback &&
    typeof window !== "undefined" &&
    localStorage.getItem("refreshToken")
  ) {
    try {
      if (!currentToken) {
        await globalTokenRefreshCallback(true);
        currentToken = getStoredToken();
      }
    } catch {
      /* continue with existing token */
    }
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...contextHeaders(),
    ...(fetchOptions.headers as Record<string, string>),
  };
  if (currentToken) headers.Authorization = `Bearer ${currentToken}`;
  else Object.assign(headers, visitorAuthHeader());

  let response = await reach(fullUrl, {
    ...fetchOptions,
    headers: headers as HeadersInit,
  });

  if (response.status === 401 && !skipAutoRefresh && globalTokenRefreshCallback) {
    try {
      const newToken = await globalTokenRefreshCallback(true);
      const refreshed = newToken || getStoredToken();
      if (refreshed) {
        response = await reach(fullUrl, {
          ...fetchOptions,
          headers: {
            ...headers,
            Authorization: `Bearer ${refreshed}`,
          } as HeadersInit,
        });
      }
    } catch (e) {
      // The network dropped while renewing the sign-in: not a reason to sign out
      if (e instanceof TypeError) throw e;
    }
    if (response.status === 401 && globalSessionExpiredCallback) {
      globalSessionExpiredCallback();
    }
  }

  if (!response.ok) {
    const error = await response
      .json()
      .catch(() => ({ message: "Request failed" }));
    throw parseApiError(error);
  }
  if (response.status === 204) return undefined as T;
  return readBody<T>(response);
}

export const http = {
  get: <T = unknown>(url: string, options?: RequestOptions) =>
    httpClient<T>(url, { ...options, method: "GET" }),
  post: <T = unknown>(url: string, data?: unknown, options?: RequestOptions) =>
    httpClient<T>(url, {
      ...options,
      method: "POST",
      body: data ? JSON.stringify(data) : undefined,
    }),
  patch: <T = unknown>(url: string, data?: unknown, options?: RequestOptions) =>
    httpClient<T>(url, {
      ...options,
      method: "PATCH",
      body: data ? JSON.stringify(data) : undefined,
    }),
  put: <T = unknown>(url: string, data?: unknown, options?: RequestOptions) =>
    httpClient<T>(url, {
      ...options,
      method: "PUT",
      body: data ? JSON.stringify(data) : undefined,
    }),
  delete: <T = unknown>(url: string, options?: RequestOptions) =>
    httpClient<T>(url, { ...options, method: "DELETE" }),
};

export { API_BASE_URL };
