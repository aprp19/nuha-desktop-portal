import { useEffect, useRef } from "react";
import { api, ApiError, type Session } from "../api";

const MARGIN_MS = 60_000; // refresh this long before the access token expires
const RETRY_MS = 30_000; // after a network failure

/** Expiry of a JWT in ms since epoch, or null if it can't be read. */
function expiry(token: string): number | null {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { exp } = JSON.parse(atob(payload));
    return typeof exp === "number" ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Keeps the access token fresh: refreshes shortly before it expires and again whenever the
 * launcher is shown (timers can be throttled while hidden). Ends the session if the server
 * rejects the refresh token.
 */
export function useSessionRefresh(
  session: Session | null,
  onSession: (session: Session) => void,
  onExpired: () => void,
  shownTick: number,
) {
  const latest = useRef({ session, onSession, onExpired });
  latest.current = { session, onSession, onExpired };

  useEffect(() => {
    if (!session) return;
    let timer: number | undefined;
    let cancelled = false;

    async function run() {
      const current = latest.current.session;
      if (!current || cancelled) return;
      const exp = expiry(current.token);
      const wait = exp === null ? null : exp - Date.now() - MARGIN_MS;
      if (wait !== null && wait > 0) {
        timer = window.setTimeout(run, Math.min(wait, 2_147_000_000));
        return;
      }
      try {
        const next = await api.refresh(current);
        if (cancelled) return;
        latest.current.onSession(next);
        // The new token's own expiry schedules the next run via the session effect.
      } catch (reason) {
        if (cancelled) return;
        if (reason instanceof ApiError && reason.status > 0 && reason.status < 500) latest.current.onExpired();
        else timer = window.setTimeout(run, RETRY_MS);
      }
    }

    void run();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [session?.token, shownTick]);
}
