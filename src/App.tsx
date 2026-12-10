import { useQueryClient } from "@tanstack/react-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Bell, Minus, Settings as SettingsIcon, X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { allowSessionRefresh, api, type CredentialField, type Credentials, type PortalApp, type PortalNotification, type Role, type Session } from "./api";
import logo from "./assets/logo-mark.svg";
import { Home } from "./components/Home";
import { LoginForm } from "./components/LoginForm";
import { Splash } from "./components/Splash";
import { RolePicker } from "./components/RolePicker";
import type { Settings } from "./components/SettingsPanel";
import { useHubData } from "./hooks/useHubData";
import { useNotificationStream } from "./hooks/useNotificationStream";
import { useSessionRefresh } from "./hooks/useSessionRefresh";
import { useTauriEvent } from "./hooks/useTauriEvent";
import { useUpdater } from "./hooks/useUpdater";
import { readJson, SESSION_KEY, writeJson } from "./lib";
import { leave, passThrough, rise, spring, stagger, windowVariants } from "./motion";

// Secondary screens load the first time they are opened.
const NotificationsPanel = lazy(() => import("./components/NotificationsPanel"));
const SettingsPanel = lazy(() => import("./components/SettingsPanel"));

const SPLASH_MIN_MS = 1500;
const SPLASH_MAX_MS = 6000;
const CLIPBOARD_CLEAR_MS = 30_000; // how long a copied credential stays on the clipboard
const win = getCurrentWindow();

type Panel = "notifications" | "settings" | null;

function savedSession() {
  const session = readJson<Session | null>(SESSION_KEY, null);
  return session?.user.workspace ? session : null;
}

export default function App() {
  const queryClient = useQueryClient();
  const [session, setSession] = useState(savedSession);
  const [pending, setPending] = useState<Session | null>(null); // signed in, role not chosen yet
  const [splash, setSplash] = useState(false); // loading screen right after sign-in
  const [splashMinDone, setSplashMinDone] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [visible, setVisible] = useState(false);
  const [shownTick, setShownTick] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<number>(undefined);
  const [settings, setSettings] = useState<Settings>(() => ({
    alwaysOnTop: true,
    autoHide: false,
    notch: true,
    ...readJson<Partial<Settings>>("settings", {}),
  }));
  const searchRef = useRef<HTMLInputElement>(null);
  const hideTimer = useRef<number>(undefined);
  const updater = useUpdater();
  const { apps, notifications } = useHubData(session);
  const unread = (notifications.data ?? []).filter((n) => !n.read).length;
  const notificationsKey = ["notifications", session?.user.email];

  // New notifications arrive over the WebSocket; the one-minute poll is the fallback.
  useNotificationStream(session, () => void queryClient.invalidateQueries({ queryKey: notificationsKey }));

  async function markRead(ids: string[] | "all") {
    if (!session) return;
    const apply = (read: (id: string) => boolean) =>
      queryClient.setQueryData<PortalNotification[]>(notificationsKey, (list) =>
        list?.map((n) => (read(n.id) ? { ...n, read: true } : n)),
      );
    apply((id) => ids === "all" || ids.includes(id));
    try {
      if (ids === "all") await api.markAllRead(session);
      else await Promise.all(ids.map((id) => api.markRead(session, id)));
    } catch (reason) {
      showError(reason);
      void queryClient.invalidateQueries({ queryKey: notificationsKey }); // restore the server's truth
    }
  }

  // Leave the splash once it has played long enough and the first data has arrived (or failed).
  useEffect(() => {
    if (splash && splashMinDone && !apps.isPending) setSplash(false);
  }, [splash, splashMinDone, apps.isPending]);
  useEffect(() => {
    if (!splash) return;
    const cap = window.setTimeout(() => setSplash(false), SPLASH_MAX_MS); // never hang on a slow server
    return () => window.clearTimeout(cap);
  }, [splash]);

  const showError = (reason: unknown) => {
    console.error(reason);
    setError(reason instanceof Error ? reason.message : String(reason));
  };

  const flash = (text: string) => {
    window.clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = window.setTimeout(() => setNotice(""), 3500);
  };

  async function togglePin(target: PortalApp) {
    if (!session) return;
    const key = ["apps", session.user.email];
    const flip = (pinned: boolean) =>
      queryClient.setQueryData<PortalApp[]>(key, (list) => list?.map((a) => (a.id === target.id ? { ...a, pinned } : a)));
    flip(!target.pinned); // instant feedback; the server answer below is the truth
    try {
      flip(await api.togglePin(session, target));
    } catch (reason) {
      flip(target.pinned);
      showError(reason);
    }
  }

  async function copyCredential(target: PortalApp, field: CredentialField) {
    if (!session) return;
    try {
      const value = await api.revealCredential(session, target, field);
      await writeText(value);
      flash(`${target.name} ${field} copied. It will be cleared in ${CLIPBOARD_CLEAR_MS / 1000}s.`);
      window.setTimeout(async () => {
        // Only clear what we put there: leave anything the user copied since.
        if ((await readText().catch(() => null)) === value) await writeText("").catch(() => {});
      }, CLIPBOARD_CLEAR_MS);
    } catch (reason) {
      showError(reason);
    }
  }

  function hide() {
    window.clearTimeout(hideTimer.current);
    setVisible(false);
    setError("");
    // Give the closing animation time to finish.
    hideTimer.current = window.setTimeout(() => win.hide().catch(showError), 170);
  }

  function shown() {
    window.clearTimeout(hideTimer.current);
    setVisible(true);
    setShownTick((n) => n + 1);
    searchRef.current?.focus();
    queryClient.invalidateQueries();
  }

  async function open(url: string) {
    try {
      if (!/^https?:\/\//i.test(url)) throw new Error(`Blocked link: ${url}`);
      await openUrl(url);
      hide();
    } catch (reason) {
      showError(reason);
    }
  }

  /** Enters the launcher. A fresh sign-in first shows the loading splash. */
  function start(next: Session, welcome: boolean) {
    writeJson(SESSION_KEY, next);
    setPending(null);
    setSession(next);
    if (welcome) {
      setSplash(true);
      setSplashMinDone(false);
      window.setTimeout(() => setSplashMinDone(true), SPLASH_MIN_MS);
    }
  }

  function chooseRole(base: Session, role: Role, welcome = false) {
    start({ ...base, role, user: { ...base.user, workspace: role.name } }, welcome);
  }

  async function login(credentials: Credentials) {
    try {
      const next = await api.login(credentials);
      setError("");
      if (next.roles.length > 1) setPending(next);
      else start(next, true);
    } catch (reason) {
      showError(reason);
    }
  }

  // The token belongs to the old server, so just forget it (the panel stays open).
  function dropSession() {
    setSplash(false);
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    setPending(null);
    queryClient.removeQueries();
  }

  function logout() {
    setSplash(false);
    setPending(null);
    if (session) void api.logout(session);
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    setPanel(null);
    setError("");
    queryClient.removeQueries();
  }

  useSessionRefresh(
    session,
    (next) => {
      writeJson(SESSION_KEY, next);
      setSession(next);
    },
    () => {
      logout();
      setError("Your session expired. Please sign in again.");
    },
    shownTick,
  );

  // A call that had to refresh the token announces the new session.
  useEffect(() => {
    allowSessionRefresh();
    const onRefreshed = (event: Event) => setSession((event as CustomEvent<Session>).detail);
    window.addEventListener("session-refreshed", onRefreshed);
    return () => window.removeEventListener("session-refreshed", onRefreshed);
  }, []);

  useTauriEvent("launcher-shown", shown);
  useTauriEvent("launcher-hide", hide);
  useTauriEvent("tray-refresh", () => void queryClient.invalidateQueries());
  useTauriEvent("tray-settings", () => setPanel("settings"));
  useTauriEvent("tray-logout", logout);

  // The window may already be visible, for example after a reload in development.
  useEffect(() => {
    win.isVisible().then((isVisible) => isVisible && shown(), showError);
  }, []);

  useEffect(() => {
    writeJson("settings", settings);
    win.setAlwaysOnTop(settings.alwaysOnTop).catch(showError);
  }, [settings]);

  useEffect(() => {
    const unlisten = win.onFocusChanged(({ payload: focused }) => {
      if (focused || !settings.autoHide) return;
      // Dragging the window can drop focus for a moment, so check again.
      window.setTimeout(async () => {
        if (!(await win.isFocused())) hide();
      }, 150);
    });
    return () => void unlisten.then((stop) => stop());
  }, [settings.autoHide]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.ctrlKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPanel(null);
        // Wait for the panel to close so the search box can take focus.
        window.setTimeout(() => searchRef.current?.select());
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (panel) setPanel(null);
        else hide();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [panel]);

  const failure = apps.error ?? notifications.error;
  const message = error || (failure ? String(failure.message) : "");
  const apiOnline = failure ? false : apps.data && notifications.data ? true : null;

  return (
    <m.div
      id="shell"
      className={panel ? "panel-open" : undefined}
      variants={windowVariants}
      initial="closed"
      animate={visible ? "open" : "closed"}
    >
      <header data-tauri-drag-region>
        <img className="logo" src={logo} alt="" data-tauri-drag-region draggable={false} />
        <span className="title" data-tauri-drag-region>Nuha Portal</span>
        {session && (
          <button
            className="ghost"
            title="Notifications"
            aria-label="Notifications"
            onClick={() => {
              setPanel("notifications");
                      }}
          >
            <Bell />
            {unread > 0 && panel !== "notifications" && (
              <m.i id="badge" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring} />
            )}
          </button>
        )}
        <button className="ghost" title="Settings" aria-label="Settings" onClick={() => setPanel("settings")}>
          <SettingsIcon />
        </button>
        <button className="ghost" title="Minimize" aria-label="Minimize" onClick={() => win.minimize().catch(showError)}>
          <Minus />
        </button>
        <button className="ghost close" title="Hide to tray" aria-label="Hide to tray" onClick={hide}>
          <X />
        </button>
      </header>

      {message && <p id="error" role="alert">{message}</p>}
      {notice && !message && <p id="notice" role="status">{notice}</p>}

      <div className="screen">
        <AnimatePresence mode="wait">
          <m.div key={session ? (splash ? "splash" : "home") : pending ? "role" : "login"} className="view" variants={passThrough} exit={leave}>
            {session && splash ? (
              <Splash />
            ) : session ? (
              <Home
                key={session.user.email}
                user={session.user}
                apps={apps}
                apiOnline={apiOnline}
                syncedAt={Math.min(apps.dataUpdatedAt, notifications.dataUpdatedAt)}
                searchRef={searchRef}
                onOpen={open}
                onTogglePin={togglePin}
                onCopy={copyCredential}
                onLogout={logout}
              />
            ) : pending ? (
              <RolePicker
                roles={pending.roles}
                onPick={(role) => chooseRole(pending, role, true)}
                onCancel={() => {
                  void api.logout(pending);
                  setPending(null);
                }}
              />
            ) : (
              <m.section id="login-view" variants={stagger(0.06, 0.03)}>
                <m.img className="logo large" src={logo} alt="Nuha" variants={rise} draggable={false} />
                <m.h1 variants={rise}>Welcome back</m.h1>
                <m.p className="muted" variants={rise}>Sign in with your Nuha Hub account to continue.</m.p>
                <m.div variants={rise}>
                  <LoginForm onSubmit={login} />
                </m.div>
                <m.small className="muted brand" variants={rise}>Neural Universal Healthcare Application</m.small>
              </m.section>
            )}
          </m.div>
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {panel && (
          <m.div
            key={panel}
            className="panel-layer"
            initial={{ opacity: 0, x: 40 }}
            animate={{ opacity: 1, x: 0, transition: spring }}
            exit={{ opacity: 0, x: 40, transition: { duration: 0.12, ease: "easeIn" } }}
          >
            <Suspense>
              {panel === "notifications" ? (
                <NotificationsPanel
                  items={notifications.data ?? []}
                  onOpen={(item) => {
                    void markRead([item.id]);
                    if (item.url) void open(item.url);
                  }}
                  onMarkRead={(item) => void markRead([item.id])}
                  onMarkAll={() => void markRead("all")}
                  onClose={() => setPanel(null)}
                />
              ) : (
                <SettingsPanel settings={settings} updater={updater} role={session?.role} roles={session?.roles} onServerChange={dropSession} onRole={(role) => session && chooseRole(session, role)} onChange={setSettings} onError={showError} onClose={() => setPanel(null)} />
              )}
            </Suspense>
          </m.div>
        )}
      </AnimatePresence>
    </m.div>
  );
}
