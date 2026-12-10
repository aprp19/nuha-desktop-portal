import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api, type PortalNotification, type Session } from "../api";

const SYNC_MS = 60_000; // also syncs whenever the launcher is opened

/** Apps and notifications for the signed-in user, kept fresh in the background. */
export function useHubData(session: Session | null, onFresh: (items: PortalNotification[]) => void) {
  const options = {
    enabled: session !== null,
    refetchInterval: SYNC_MS,
    refetchIntervalInBackground: true, // keep syncing while hidden in the tray
  };
  const user = session?.user.email;
  const apps = useQuery({ ...options, queryKey: ["apps", user], queryFn: () => api.getApps(session!) });
  const notifications = useQuery({
    ...options,
    queryKey: ["notifications", user],
    queryFn: () => api.getNotifications(session!),
  });

  // Report only what arrives after the first load for this user.
  const seen = useRef<{ user?: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    const items = notifications.data;
    if (!items) {
      seen.current = null;
      return;
    }
    const previous = seen.current?.user === user ? seen.current : null;
    seen.current = { user, ids: new Set(items.map((item) => item.id)) };
    const fresh = previous ? items.filter((item) => !previous.ids.has(item.id) && !item.read) : [];
    if (fresh.length === 0) return;
    onFresh(fresh);
  }, [notifications.data, user]);

  return { apps, notifications };
}
