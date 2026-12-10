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

export type AppStatus = "online" | "maintenance" | "offline";

export interface PortalApp {
  id: string;
  name: string;
  description: string;
  url: string; // http(s) only, domain or IP address
  icon: string; // a key from src/components/AppIcon.tsx
  status: AppStatus;
}

export interface PortalNotification {
  id: string;
  title: string;
  body: string;
  createdAt: string; // ISO 8601
  url?: string;
}

export interface PortalApi {
  login(credentials: Credentials): Promise<Session>; // rejects if the user has no CRM role
  refresh(session: Session): Promise<Session>; // rotates tokens; rejects with status 401 when the session is over
  logout(session: Session): Promise<void>;
  getApps(session: Session): Promise<PortalApp[]>; // only apps this user may open
  getNotifications(session: Session): Promise<PortalNotification[]>; // newest first
}
