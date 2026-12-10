// Dummy backend. Replace with a real implementation of PortalApi later.
import type { AppStatus, PortalApi, PortalApp, PortalNotification } from "./types";

const app = (
  id: string,
  name: string,
  description: string,
  url: string,
  icon: string,
  status: AppStatus = "online",
): PortalApp => ({ id, name, description, url, icon, status });

const apps: PortalApp[] = [
  app("crm", "CRM", "Leads and customers", "https://example.com/crm", "users"),
  app("hr", "HR Portal", "Leave and payroll", "https://example.com/hr", "briefcase"),
  app("finance", "Finance", "Invoices and claims", "https://example.com/finance", "wallet"),
  app("helpdesk", "Helpdesk", "Support tickets", "https://example.com/helpdesk", "lifebuoy"),
  app("inventory", "Inventory", "Stock levels", "http://192.168.1.10", "package"),
  app("attendance", "Attendance", "Clock in and out", "http://192.168.1.11:8080", "clock", "maintenance"),
  app("docs", "Documents", "Shared files", "https://example.com/docs", "file"),
  app("projects", "Projects", "Tasks and timelines", "https://example.com/projects", "kanban"),
  app("reports", "Reports", "Dashboards", "https://example.com/reports", "chart", "offline"),
  app("wiki", "Wiki", "Guides and policies", "https://example.com/wiki", "book"),
];

let firstPoll: number | undefined;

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

  async getNotifications() {
    firstPoll ??= Date.now();
    const list: PortalNotification[] = [
      {
        id: "n1",
        title: "Welcome",
        body: "This is a sample notification.",
        createdAt: new Date(firstPoll).toISOString(),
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
      });
    }
    return list;
  },
};
