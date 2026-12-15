// Real backend: crm-gateway-service (which proxies nuha-auth and the CRM access service).
import { readJson, SESSION_KEY, writeJson } from "../lib";
import type { Credentials, CredentialField, PortalApi, PortalApp, PortalNotification, Session } from "./types";

const ENV_KEY = "environment";
const LEGACY_URL_KEY = "gatewayUrl"; // versions before 0.1.5 let the user type a server address

export type Environment = "dev" | "prod";

/** Each environment has its own backend and its own Turnstile site key (public, not a secret). */
export const ENVIRONMENTS: Record<Environment, { label: string; url: string; turnstileSiteKey: string }> = {
  dev: { label: "DEV", url: "https://dev-crm.app.nuha.care", turnstileSiteKey: "0x4AAAAAAD7MJAtvmLAdQKfA" },
  prod: { label: "PROD", url: "https://crm.app.nuha.care", turnstileSiteKey: "0x4AAAAAAD7smYPWQ8DPITwY" },
};

// Installed builds talk to production; `npm run tauri dev` talks to dev.
const DEFAULT_ENVIRONMENT: Environment = import.meta.env.DEV ? "dev" : "prod";

/** Keeps users who typed one of the two known addresses on that environment. */
function migrateLegacyServer() {
  const old = localStorage.getItem(LEGACY_URL_KEY);
  if (old === null) return;
  localStorage.removeItem(LEGACY_URL_KEY);
  const url = old.trim().replace(/\/+$/, "").toLowerCase();
  const match = (Object.keys(ENVIRONMENTS) as Environment[]).find((name) => ENVIRONMENTS[name].url === url);
  if (match && !localStorage.getItem(ENV_KEY)) localStorage.setItem(ENV_KEY, match);
}
migrateLegacyServer();

export function getEnvironment(): Environment {
  const saved = localStorage.getItem(ENV_KEY);
  return saved === "dev" || saved === "prod" ? saved : DEFAULT_ENVIRONMENT;
}

export const setEnvironment = (name: Environment) => localStorage.setItem(ENV_KEY, name);

/** The server the widget talks to. */
export const getGatewayUrl = () => ENVIRONMENTS[getEnvironment()].url;

export const getTurnstileSiteKey = () => ENVIRONMENTS[getEnvironment()].turnstileSiteKey;

/** A notification link is an absolute URL or a path on the CRM website, which is the server itself. */
function resolveLink(cta?: { url?: string; link?: string; href?: string } | null) {
  const link = cta?.url ?? cta?.link ?? cta?.href;
  if (!link) return {};
  if (/^https?:\/\//i.test(link)) return { url: link };
  return link.startsWith("/") ? { url: getGatewayUrl() + link } : {};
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

let canRefresh = false;
/** Only the launcher window may rotate tokens; the top bar just picks up what it stored. */
export const allowSessionRefresh = () => void (canRefresh = true);

const storedSession = () => readJson<Session | null>(SESSION_KEY, null);

/**
 * A call with the stored session's token. On a 401 it retries once with a newer token: one that
 * another window already stored, or one it refreshes itself (launcher window only).
 */
async function authed<T>(path: string, init: RequestInit = {}): Promise<T> {
  const used = storedSession();
  if (!used) throw new ApiError("You are signed out.", 401);
  try {
    return await request<T>(path, { ...init, token: used.token });
  } catch (reason) {
    if (!(reason instanceof ApiError) || reason.status !== 401) throw reason;
    const latest = storedSession();
    let next = latest && latest.token !== used.token ? latest : null;
    if (!next && canRefresh) {
      next = await gatewayApi.refresh(used);
      writeJson(SESSION_KEY, next);
      window.dispatchEvent(new CustomEvent("session-refreshed", { detail: next }));
    }
    if (!next) throw reason;
    return request<T>(path, { ...init, token: next.token });
  }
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

interface Workspace {
  uid: string;
  name: string;
  type: "personal" | "division";
  order?: number;
}

interface NotificationItem {
  uid: string;
  title: string;
  body: string;
  cta?: { url?: string; link?: string; href?: string } | null;
  created_at?: string;
}

const UNREAD_LIMIT = 50;
const READ_LIMIT = 20; // the server keeps 30 days; the panel only needs the latest few

/** The server returns either unread or read items per call, never both. */
async function notificationPage(read: boolean, limit: number): Promise<PortalNotification[]> {
  const data = await authed<{ list: NotificationItem[] }>(`/api/notifications?is_read=${read}&limit=${limit}`);
  return data.list.map((n) => ({
    id: n.uid,
    title: n.title,
    body: n.body,
    createdAt: n.created_at ?? "",
    read,
    ...resolveLink(n.cta),
  }));
}

interface VaultItem {
  uid: string;
  workspace_uid: string;
  workspace_name: string;
  item_type: "app" | "link";
  title: string;
  url: string;
  category?: string;
  icon?: string;
  description?: string;
  visibility?: string; // "all_users" or a restricted value
  has_credentials?: boolean;
  is_pinned?: boolean;
}

interface ItemPage {
  list: VaultItem[];
  meta_data: { total_pages?: number };
}

/** Stored links are often typed without a scheme ("docs.example.com/sheet"). */
function normalizeUrl(url: string) {
  const text = url.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(text) || text === "" ? text : `https://${text}`;
}

function toRole(item: RoleItem) {
  const uid = item.role_uid ?? item.uid ?? "";
  const name = item.role_name ?? item.name ?? item.role_code ?? "";
  return uid ? { uid, name } : null;
}

let inflight: Promise<Session> | null = null;

const PAGE_SIZE = 100; // the server's maximum

/** Every item the user can see, across pages (server order: pinned first). */
async function allItems() {
  const items: VaultItem[] = [];
  for (let page = 1; ; page++) {
    const data = await authed<ItemPage>(`/api/portal/items?limit=${PAGE_SIZE}&page=${page}`);
    items.push(...data.list);
    if (page >= (data.meta_data?.total_pages ?? 1)) return items;
  }
}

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

  /** Workspaces are the parents (shared "division" ones are global, "personal" is the user's own); vault items are the apps. */
  async getApps() {
    const [workspaces, items] = await Promise.all([
      authed<{ list: Workspace[] }>("/api/portal/workspaces"),
      allItems(),
    ]);
    const byUid = new Map(workspaces.list.map((w) => [w.uid, w]));
    return items.map<PortalApp>((item) => ({
      id: item.uid,
      name: item.title,
      description: item.description || item.category || "",
      url: normalizeUrl(item.url),
      icon: item.icon ?? "",
      scope: byUid.get(item.workspace_uid)?.type === "personal" ? "personal" : "global",
      workspace: item.workspace_name,
      workspaceOrder: byUid.get(item.workspace_uid)?.order ?? 0,
      category: item.category ?? "",
      type: item.item_type,
      private: !!item.visibility && item.visibility !== "all_users",
      hasCredentials: item.has_credentials ?? false,
      pinned: item.is_pinned ?? false,
    }));
  },

  async togglePin(_session, app) {
    const data = await authed<{ is_pinned: boolean }>(`/api/portal/items/${app.id}/pin`, { method: "POST" });
    return data.is_pinned;
  },

  async revealCredential(_session, app, field: CredentialField) {
    const data = await authed<{ username?: string; password?: string }>(`/api/portal/items/${app.id}/reveal`, {
      method: "POST",
      body: JSON.stringify({ action: field === "username" ? "copy_username" : "copy_password" }),
    });
    const value = data[field];
    if (!value) throw new ApiError(`This app has no saved ${field}.`, 404);
    return value;
  },

  async getNotifications() {
    const [unread, read] = await Promise.all([notificationPage(false, UNREAD_LIMIT), notificationPage(true, READ_LIMIT)]);
    return [...unread, ...read].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async markRead(_session, id) {
    await authed(`/api/notifications/mark-as-read/${id}`, { method: "POST" });
  },

  async markAllRead() {
    await authed("/api/notifications/mark-all-as-read", { method: "POST" });
  },

  // The gateway accepts the token as a query parameter for WebSockets, since browsers can't set headers.
  notificationStreamUrl(session) {
    return `${getGatewayUrl().replace(/^http/i, "ws")}/api/notifications/ws?token=${encodeURIComponent(session.token)}`;
  },
};
