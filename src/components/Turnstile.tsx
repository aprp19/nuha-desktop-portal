import { useEffect, useRef } from "react";

export const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? "0x4AAAAAAD7MJAtvmLAdQKfA";

interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id?: string): void;
  remove(id?: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let script: Promise<void> | null = null;
function loadScript() {
  script ??= new Promise<void>((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    el.async = true;
    el.onload = () => resolve();
    el.onerror = () => {
      script = null; // allow a retry
      reject(new Error("Could not load the bot check. Check your internet connection."));
    };
    document.head.append(el);
  });
  return script;
}

export interface TurnstileHandle {
  reset: () => void;
}

interface Props {
  onToken: (token: string | null) => void;
  onError: (message: string) => void;
  handle: React.RefObject<TurnstileHandle | null>;
}

/** Cloudflare Turnstile checkbox. Tokens are single-use: call handle.reset() after each attempt. */
export function Turnstile({ onToken, onError, handle }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const cb = useRef({ onToken, onError });
  cb.current = { onToken, onError };

  useEffect(() => {
    let id: string | undefined;
    let gone = false;
    loadScript().then(
      () => {
        if (gone || !box.current || !window.turnstile) return;
        id = window.turnstile.render(box.current, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: "dark",
          size: "flexible",
          appearance: "interaction-only", // invisible unless Cloudflare needs the user to act
          callback: (token: string) => cb.current.onToken(token),
          "expired-callback": () => cb.current.onToken(null),
          "error-callback": () => {
            cb.current.onToken(null);
            cb.current.onError("The bot check failed to load. Try again.");
          },
        });
        handle.current = {
          reset: () => {
            cb.current.onToken(null);
            window.turnstile?.reset(id);
          },
        };
      },
      (reason) => cb.current.onError(reason.message),
    );
    return () => {
      gone = true;
      handle.current = null;
      if (id) window.turnstile?.remove(id);
    };
  }, []);

  return <div ref={box} className="turnstile" />;
}
