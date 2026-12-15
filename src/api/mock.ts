// Dummy backend for working without a server (VITE_USE_MOCK=true).
import type { PortalApi, PortalApp, PortalNotification } from "./types";

const app = (
  id: string,
  name: string,
  description: string,
  url: string,
  icon: string,
  scope: PortalApp["scope"] = "global",
  extra: Partial<PortalApp> = {},
): PortalApp => ({
  id, name, description, url, icon, scope,
  workspace: scope === "global" ? "Company" : "My apps",
  workspaceOrder: scope === "global" ? 0 : 1,
  category: "", type: "link", private: false, hasCredentials: false, pinned: false,
  ...extra,
});

const apps: PortalApp[] = [
  app("crm", "CRM", "Leads and customers", "https://example.com/crm", "users", "global", { pinned: true }),
  app("hr", "HR Portal", "Leave and payroll", "https://example.com/hr", "briefcase", "global", { type: "app", hasCredentials: true }),
  app("finance", "Finance", "Invoices and claims", "https://example.com/finance", "wallet"),
  app("helpdesk", "Helpdesk", "Support tickets", "https://example.com/helpdesk", "lifebuoy"),
  app("sheet", "My spreadsheet", "Weekly targets", "https://example.com/sheet", "file", "personal"),
];

let firstPoll: number | undefined;
const readIds = new Set<string>();

export const mockApi: PortalApi = {
  async login() {
    const role = { uid: "demo-role", name: "Sales" };
    return {
      token: "dummy-token",
      role,
      roles: [role],
      user: { name: "Demo User", email: "demo@example.com", workspace: role.name },
    };
  },

  async refresh(session) {
    return session;
  },

  async logout() {},

  async getApps() {
    return apps;
  },

  async togglePin(_session, target) {
    const item = apps.find((a) => a.id === target.id);
    if (!item) return false;
    item.pinned = !item.pinned;
    apps.sort((a, b) => Number(b.pinned) - Number(a.pinned));
    return item.pinned;
  },

  async revealCredential(_session, _app, field) {
    return field === "username" ? "demo.user" : "demo-password";
  },

  async markRead(_session, id) {
    readIds.add(id);
  },

  async markAllRead() {
    ["n1", "n2"].forEach((id) => readIds.add(id));
  },

  async getNotifications() {
    firstPoll ??= Date.now();
    const list: PortalNotification[] = [
      {
        id: "n1",
        title: "Welcome",
        body: "This is a sample notification.",
        createdAt: new Date(firstPoll).toISOString(),
        read: readIds.has("n1"),
      },
    ];
    // A second one appears on the first sync after 30 seconds, to demonstrate the toast.
    if (Date.now() - firstPoll >= 30_000) {
      list.unshift({
        id: "n2",
        title: "New lead assigned",
        body: "Open the CRM to follow up.",
        createdAt: new Date(firstPoll + 30_000).toISOString(),
        url: "https://example.com/crm",
        read: readIds.has("n2"),
      });
    }
    return list;
  },
};
