// The contract with the backend team: share this file with them.

export interface User {
  name: string;
  email: string;
  workspace: string;
}

export interface Role {
  uid: string;
  name: string;
}

export interface Session {
  token: string;
  refreshToken?: string;
  role: Role; // active CRM role
  roles: Role[];
  user: User;
}

export interface Credentials {
  identifier: string; // email or username
  password: string;
  turnstileToken?: string; // Cloudflare bot-check token, required by the gateway
}

export interface PortalApp {
  id: string;
  name: string;
  description: string;
  url: string; // http(s) only, domain or IP address
  icon: string; // a key from src/components/AppIcon.tsx; unknown keys get a generic icon
  scope: "global" | "personal"; // global: shared division workspace; personal: the user's own
  workspace: string; // name of the workspace that holds it
  workspaceOrder: number; // position of that workspace in the portal
  category: string;
  type: "app" | "link"; // an app may carry saved credentials
  private: boolean; // restricted to chosen people instead of every user
  hasCredentials: boolean;
  pinned: boolean;
}

export type CredentialField = "username" | "password";

export interface PortalNotification {
  id: string;
  title: string;
  body: string;
  createdAt: string; // ISO 8601
  read: boolean;
  url?: string; // absolute http(s) link; relative paths are resolved against the server address
}

export interface PortalApi {
  login(credentials: Credentials): Promise<Session>; // rejects if the user has no CRM role
  refresh(session: Session): Promise<Session>; // rotates tokens; rejects with status 401 when the session is over
  logout(session: Session): Promise<void>;
  getApps(session: Session): Promise<PortalApp[]>; // only apps this user may open, pinned first
  togglePin(session: Session, app: PortalApp): Promise<boolean>; // returns the new pinned state
  revealCredential(session: Session, app: PortalApp, field: CredentialField): Promise<string>; // audited by the server
  getNotifications(session: Session): Promise<PortalNotification[]>; // newest first, unread and recently read
  markRead(session: Session, id: string): Promise<void>;
  markAllRead(session: Session): Promise<void>;
  notificationStreamUrl?(session: Session): string; // WebSocket that pings on new notifications
}
