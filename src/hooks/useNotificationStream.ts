import { useEffect } from "react";
import { api, type Session } from "../api";

const MIN_RETRY_MS = 2_000;
const MAX_RETRY_MS = 60_000;

/**
 * Listens to the gateway's notification WebSocket and calls `onPing` whenever something arrives.
 * It reconnects with a growing delay, and with the new token after a refresh. Polling stays on
 * as a fallback, so a dead socket only costs speed.
 */
export function useNotificationStream(session: Session | null, onPing: () => void) {
  useEffect(() => {
    const url = session && api.notificationStreamUrl?.(session);
    if (!url) return;
    let socket: WebSocket | undefined;
    let timer: number | undefined;
    let closed = false;
    let delay = MIN_RETRY_MS;

    function connect() {
      socket = new WebSocket(url!);
      socket.onopen = () => (delay = MIN_RETRY_MS);
      socket.onmessage = () => onPing();
      socket.onclose = () => {
        if (closed) return;
        timer = window.setTimeout(connect, delay);
        delay = Math.min(delay * 2, MAX_RETRY_MS);
      };
    }
    connect();
    return () => {
      closed = true;
      window.clearTimeout(timer);
      socket?.close();
    };
  }, [session?.token]);
}
