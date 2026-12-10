// Real backend: crm-gateway-service (which proxies nuha-auth and the CRM access service).
import { mockApi } from "./mock";
import type { Credentials, PortalApi, Session } from "./types";

const URL_KEY = "gatewayUrl";
export const DEFAULT_GATEWAY_URL = (import.meta.env.VITE_GATEWAY_URL ?? "http://localhost:8080").replace(/\/+$/, "");

/** The server the widget talks to: the user's setting, else the build default. */
export const getGatewayUrl = () => localStorage.getItem(URL_KEY) || DEFAULT_GATEWAY_URL;

/** Saves a new server address; an empty value restores the default. Returns the cleaned URL. */
export function setGatewayUrl(value: string) {
  const text = value.trim().replace(/\/+$/, "");
  if (!text) {
    localStorage.removeItem(URL_KEY);
    return DEFAULT_GATEWAY_URL;
  }
  const url = new URL(text); // throws on garbage
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("The address must start with http:// or https://");
  localStorage.setItem(URL_KEY, text);
  return text;
}

/** Checks that a gateway answers at the given address. */
export async function pingGateway(base: string) {
  const response = await fetch(`${base}/health`).catch(() => null);
  if (!response?.ok) throw new Error(response ? `Server answered ${response.status}` : "Cannot reach the server");
}

/** Gateway envelope: { statusCode, message, data } */
interface Envelope<T> {
  statusCode?: number;
  message?: string;
  data?: T;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit & { token?: string; roleUid?: string } = {}): Promise<T> {
  const { token, roleUid, ...rest } = init;
  const headers = new Headers(rest.headers);
  headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (roleUid) headers.set("X-Role-Uid", roleUid);

  let response: Response;
  try {
    response = await fetch(`${getGatewayUrl()}${path}`, { ...rest, headers });
  } catch {
    throw new ApiError("Cannot reach the server. Check your network or VPN.", 0);
  }

  const body = (await response.json().catch(() => null)) as Envelope<T> | null;
  if (!response.ok) {
    // Gateway error bodies carry the reason in `data` (string) or `message`.
    const detail = typeof body?.data === "string" ? body.data : undefined;
    throw new ApiError(detail || body?.message || `Request failed (${response.status})`, response.status);
  }
  return body?.data as T;
}

interface LoginData {
  token: string;
  session_refresh_token?: string;
  user: { id: string; email: string; name: string; username?: string; avatar_url?: string };
}

interface RoleItem {
  uid?: string;
  role_uid?: string;
  role_name?: string;
  name?: string;
  role_code?: string;
}

function toRole(item: RoleItem) {
  const uid = item.role_uid ?? item.uid ?? "";
  const name = item.role_name ?? item.name ?? item.role_code ?? "";
  return uid ? { uid, name } : null;
}

let inflight: Promise<Session> | null = null;

export const gatewayApi: PortalApi = {
  async login({ identifier, password, turnstileToken }: Credentials): Promise<Session> {
    const login = await request<LoginData>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email_or_username: identifier, password, cf_turnstile_response: turnstileToken }),
    });

    // A hub account is not enough: the user also needs a role in CRM access.
    let roles: { uid: string; name: string }[];
    try {
      const data = await request<{ roles?: RoleItem[] | null }>("/api/access/user-role", { token: login.token });
      roles = (data?.roles ?? []).map(toRole).filter((role) => role !== null);
    } catch (reason) {
      await request("/api/auth/logout", { method: "POST", token: login.token }).catch(() => {});
      throw reason;
    }
    if (roles.length === 0) {
      await request("/api/auth/logout", { method: "POST", token: login.token }).catch(() => {});
      throw new ApiError("Your account has no CRM access. Ask an administrator to assign a role.", 403);
    }

    return {
      token: login.token,
      refreshToken: login.session_refresh_token,
      role: roles[0],
      roles,
      user: { name: login.user.name, email: login.user.email, workspace: roles[0].name },
    };
  },

  async refresh(session) {
    // Single-flight: concurrent callers share one request, because the refresh token rotates.
    inflight ??= request<{ token: string; session_refresh_token?: string }>("/api/auth/refresh-session", {
      method: "POST",
      body: JSON.stringify({
        expired_token: session.token,
        session_refresh_token: session.refreshToken ?? "",
      }),
    })
      .then((data) => ({
        ...session,
        token: data.token,
        refreshToken: data.session_refresh_token || session.refreshToken,
      }))
      .finally(() => (inflight = null));
    return inflight;
  },

  async logout(session) {
    await request("/api/auth/logout", { method: "POST", token: session.token }).catch(console.error);
  },

  // The gateway has no launcher-apps or notifications endpoint yet, so these stay mocked.
  getApps: mockApi.getApps,
  getNotifications: mockApi.getNotifications,
};
