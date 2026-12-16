import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Bell, KeyRound, LayoutGrid, Link2, Lock, Search, Settings, Star, User as UserIcon, X } from "lucide-react";
import * as m from "motion/react-m";
import { useEffect, useRef, useState } from "react";
import { api, type CredentialField, type PortalApp, type PortalNotification, type Session } from "./api";
import { AppIcon } from "./components/AppIcon";
import { CLIPBOARD_CLEAR_MS, groupByWorkspace, readJson } from "./lib";

// The window is a fixed transparent canvas; only the black shape inside it grows and shrinks.
// That keeps the animation on the GPU instead of resizing a native window every frame.
const WINDOW = { width: 720, height: 330 }; // wider than the panel: its 12px flared top corners sit outside it
const PILL = { width: 150, height: 12 };
const EAR = 24; // how far the closed notch peeks out on each side of a MacBook's camera housing
const PANEL = { width: 640, height: 296 }; // the expanded panel
const TABS = ["apps", "pinned"] as const;
type Tab = (typeof TABS)[number];
const ALL = "";
const NOTICE_MS = 3000;
const BANNER = { width: 460, height: 84 };
const BANNER_MS = 7000; // how long a notification stays up unless the pointer is on it
const LEAVE_DELAY_MS = 350;
const SETTLE_MS = 320; // wait for the closing animation before the window turns click-through

const shape = { type: "spring", stiffness: 380, damping: 34, mass: 0.9 } as const;

function load() {
  const session = readJson<Session | null>("session", null);
  const settings = readJson<{ notch?: boolean }>("settings", {});
  return { session: session?.token ? session : null, enabled: settings.notch !== false };
}

/** Top-centre bar: a small pill that grows into a searchable row of app launchers on hover. */
export default function Notch() {
  const [{ session, enabled }, setState] = useState(load);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const timer = useRef<number>(undefined);
  const settle = useRef<number>(undefined);
  const search = useRef<HTMLInputElement>(null);
  const pointerInside = useRef(false);
  const [portalOpen, setPortalOpen] = useState(false); // the main launcher window is on screen
  const [queue, setQueue] = useState<PortalNotification[]>([]); // new notifications; the first is on show
  const [unread, setUnread] = useState(0);
  const [tab, setTab] = useState<Tab>("apps");
  const [picked, setPicked] = useState(ALL); // workspace chip
  const [notice, setNotice] = useState("");
  const [inset, setInset] = useState(0); // height a MacBook's camera housing covers at the top
  const noticeTimer = useRef<number>(undefined);
  const queryClient = useQueryClient();
  const [bannerHover, setBannerHover] = useState(false);
  const lastBanner = useRef<PortalNotification | null>(null); // keeps the text while the banner animates out
  const portalOpenRef = useRef(false);
  portalOpenRef.current = portalOpen;

  // The main window owns sign-in and settings; follow its changes.
  useEffect(() => {
    const sync = () => setState(load());
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const apps = useQuery({
    queryKey: ["notch-apps", session?.user.email],
    queryFn: () => api.getApps(session!),
    enabled: session !== null && enabled,
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
  });
  const all = apps.data ?? [];
  const needle = query.trim().toLowerCase();
  const found = all.filter((a) => `${a.name} ${a.description} ${a.workspace}`.toLowerCase().includes(needle));
  const workspaces = [...new Map([...all].sort((x, y) => x.workspaceOrder - y.workspaceOrder).map((a) => [a.workspace, a])).keys()];
  const workspace = workspaces.includes(picked) ? picked : ALL; // a workspace that vanished falls back to All
  const pinnedCount = all.filter((a) => a.pinned).length;
  // Pinned tab: one flat grid. Apps tab: workspaces, each split into apps, links and private.
  const groups = groupByWorkspace(
    tab === "pinned" ? found.filter((a) => a.pinned) : found.filter((a) => workspace === ALL || a.workspace === workspace),
  );
  const matches = groups.flatMap((g) => g.sections.flatMap((s) => s.apps)); // display order, for Enter

  // The housing hides the normal pill, so with something unread the pill grows past it. The housing
  // is about six times as wide as the menu bar is tall, at any display scaling.
  const peek = inset > 0 && unread > 0;
  const housing = inset * 6;
  const pill = peek ? { width: housing + 2 * EAR, height: inset } : PILL;
  useEffect(() => {
    void invoke("set_notch_hot", { width: pill.width + 20, height: pill.height + 4 });
  }, [pill.width, pill.height]);

  const visible = session !== null && enabled;
  useEffect(() => {
    window.clearTimeout(timer.current);
    window.clearTimeout(settle.current);
    setOpen(false);
    setQuery("");
    invoke<number>("set_notch", { visible, ...WINDOW }).then(setInset, console.error);
    void invoke("set_notch_asleep", { asleep: true });
  }, [visible]);

  // Step aside while the launcher is open. Hiding is noticed by polling: it can happen from the
  // minimize button, the taskbar or the tray, and none of those announce themselves.
  useEffect(() => {
    const check = () => invoke<boolean>("portal_open").then(setPortalOpen, console.error);
    check();
    const poll = window.setInterval(check, 200);
    const stop = listen("launcher-shown", () => setPortalOpen(true));
    return () => {
      window.clearInterval(poll);
      void stop.then((off) => off());
    };
  }, []);
  useEffect(() => {
    if (portalOpen) collapse();
  }, [portalOpen]);

  const banner = portalOpen ? null : (queue[0] ?? null);
  if (banner) lastBanner.current = banner;
  const bannerItem = banner ?? lastBanner.current;

  // The main window reports new notifications and the unread count.
  useEffect(() => {
    const stops = [
      listen<PortalNotification[]>("notch-notify", (event) => {
        if (portalOpenRef.current) return;
        setQueue((current) => [...event.payload, ...current.filter((n) => !event.payload.some((p) => p.id === n.id))]);
      }),
      listen<number>("unread-count", (event) => setUnread(event.payload)),
      listen<number>("notch-inset", (event) => setInset(event.payload)), // moved to another display
    ];
    void emit("notch-ready");
    return () => stops.forEach((stop) => void stop.then((off) => off()));
  }, []);
  useEffect(() => {
    if (portalOpen) setQueue([]);
  }, [portalOpen]);

  // A banner needs clicks, so wake the window; it goes click-through again once everything is gone.
  useEffect(() => {
    if (banner) {
      window.clearTimeout(settle.current);
      void invoke("set_notch_asleep", { asleep: false });
    } else if (!open) {
      const wait = window.setTimeout(() => void invoke("set_notch_asleep", { asleep: true }), SETTLE_MS);
      return () => window.clearTimeout(wait);
    }
  }, [banner?.id, open]);

  // Auto-dismiss, paused while the pointer is on the banner.
  useEffect(() => {
    if (!banner || bannerHover) return;
    const wait = window.setTimeout(dismiss, BANNER_MS);
    return () => window.clearTimeout(wait);
  }, [banner?.id, bannerHover]);

  function dismiss() {
    setBannerHover(false);
    setQueue((current) => current.slice(1));
  }

  async function openItem(item: PortalNotification) {
    setQueue((current) => current.filter((n) => n.id !== item.id));
    setBannerHover(false);
    if (session) {
      api
        .markRead(session, item.id)
        .then(() => emit("notifications-changed"))
        .catch(console.error);
    }
    if (item.url) {
      await openUrl(item.url).catch(console.error);
    } else {
      await invoke("open_portal"); // no link: show the notifications list in the launcher
      await emit("open-notifications");
    }
  }

  function expand() {
    if (portalOpen) return;
    window.clearTimeout(timer.current);
    window.clearTimeout(settle.current);
    void invoke("set_notch_asleep", { asleep: false });
    setOpen(true);
  }

  function collapse() {
    window.clearTimeout(timer.current);
    setOpen(false);
    setQuery("");
    search.current?.blur();
    settle.current = window.setTimeout(() => void invoke("set_notch_asleep", { asleep: true }), SETTLE_MS);
  }

  // Closes shortly after the pointer leaves, unless the user is typing.
  function scheduleCollapse() {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (!pointerInside.current && document.activeElement !== search.current) collapse();
    }, LEAVE_DELAY_MS);
  }

  // Rust wakes the collapsed (click-through) window when the pointer reaches the pill.
  useEffect(() => {
    const stop = listen("notch-hover", () => {
      pointerInside.current = true;
      expand();
    });
    return () => void stop.then((off) => off());
  }, []);

  const flash = (text: string) => {
    window.clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = window.setTimeout(() => setNotice(""), NOTICE_MS);
  };

  async function togglePin(target: PortalApp) {
    if (!session) return;
    const key = ["notch-apps", session.user.email];
    const flip = (pinned: boolean) =>
      queryClient.setQueryData<PortalApp[]>(key, (list) => list?.map((a) => (a.id === target.id ? { ...a, pinned } : a)));
    flip(!target.pinned); // instant feedback; the server answer is the truth
    try {
      flip(await api.togglePin(session, target));
    } catch (reason) {
      flip(target.pinned);
      flash(reason instanceof Error ? reason.message : "Could not pin.");
    }
  }

  async function copyCredential(target: PortalApp, field: CredentialField) {
    if (!session) return;
    try {
      const value = await api.revealCredential(session, target, field);
      await writeText(value);
      flash(`${target.name} ${field} copied. Cleared in ${CLIPBOARD_CLEAR_MS / 1000}s.`);
      window.setTimeout(async () => {
        // Only clear what we put there: leave anything the user copied since.
        if ((await readText().catch(() => null)) === value) await writeText("").catch(() => {});
      }, CLIPBOARD_CLEAR_MS);
    } catch (reason) {
      flash(reason instanceof Error ? reason.message : "Could not copy.");
    }
  }

  async function openLauncher(event?: "open-notifications" | "tray-settings") {
    await invoke("open_portal");
    if (event) await emit(event);
  }

  async function launch(app: PortalApp) {
    if (!/^https?:\/\//i.test(app.url)) return;
    await openUrl(app.url).catch(console.error);
    collapse();
  }

  if (!visible) return null;

  return (
    <div className="notch-stage">
      <m.div
        className="notch"
        // Slides up out of sight while the launcher is open, and back down when it closes.
        style={{ pointerEvents: portalOpen ? "none" : "auto" }}
        initial={false}
        animate={{
          y: portalOpen ? -(pill.height + 6) : 0,
          width: banner ? BANNER.width : open ? PANEL.width : pill.width,
          height: banner ? BANNER.height + inset : open ? PANEL.height : pill.height,
          "--flare": open || banner ? "12px" : "6px",
        }}
        // Coming back waits for the launcher to finish its closing animation; hover growth never waits.
        transition={{ ...shape, y: { ...shape, delay: portalOpen ? 0 : 0.2 } }}
        onMouseEnter={() => {
          pointerInside.current = true;
          if (banner) setBannerHover(true);
          else expand();
        }}
        onMouseLeave={() => {
          pointerInside.current = false;
          setBannerHover(false);
          scheduleCollapse();
        }}
      >
        <m.div
          className="notch-body"
          initial={false}
          animate={{ borderBottomLeftRadius: open || banner ? 26 : 6, borderBottomRightRadius: open || banner ? 26 : 6 }}
          transition={shape}
        >
        <m.div className="notch-handle" initial={false} animate={{ opacity: open || banner ? 0 : 1 }} transition={{ duration: 0.12 }} />
        {unread > 0 && !open && !banner && <span
            className="notch-unread"
            title={`${unread} unread`}
            style={peek ? { left: `calc(50% + ${housing / 2 + EAR / 2 - 3}px)`, bottom: inset / 2 - 3 } : undefined}
          />}
        <m.div
          className="notch-content"
          style={{ width: PANEL.width, height: PANEL.height, pointerEvents: open && !banner ? "auto" : "none" }}
          initial={false}
          animate={{ opacity: open && !banner ? 1 : 0, y: open && !banner ? 0 : -8 }}
          transition={{ duration: 0.18, delay: open && !banner ? 0.07 : 0 }}
        >
          <div className="notch-head">
            <div className="notch-tabs" role="tablist">
              {TABS.map((id) => (
                <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : undefined} onClick={() => setTab(id)}>
                  {id === "apps" ? <LayoutGrid /> : <Star />}
                  {id === "apps" ? "Apps" : "Pinned"}
                  {id === "pinned" && pinnedCount > 0 && <small>{pinnedCount}</small>}
                </button>
              ))}
            </div>
            <div className="notch-actions">
              <button className="notch-icon" title="Notifications" aria-label="Notifications" onClick={() => void openLauncher("open-notifications")}>
                <Bell />
                {unread > 0 && <i className="notch-badge" />}
              </button>
              <button className="notch-icon" title="Settings" aria-label="Settings" onClick={() => void openLauncher("tray-settings")}>
                <Settings />
              </button>
              <button className="notch-icon" title="Open Nuha Portal" aria-label="Open Nuha Portal" onClick={() => void openLauncher()}>
                <LayoutGrid />
              </button>
              <button className="notch-icon" title="Close" aria-label="Close" onClick={collapse}>
                <X />
              </button>
            </div>
          </div>
          <label className="notch-search">
            <Search />
            <input
              ref={search}
              type="text"
              placeholder="Search applications"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onBlur={() => !pointerInside.current && scheduleCollapse()}
              onKeyDown={(event) => {
                if (event.key === "Enter" && matches[0]) void launch(matches[0]);
                else if (event.key === "Escape") collapse();
              }}
            />
          </label>
          {tab === "apps" && workspaces.length > 1 && (
            <div className="notch-chips">
              {[ALL, ...workspaces].map((name) => (
                <button key={name || "all"} className={workspace === name ? "on" : undefined} onClick={() => setPicked(name)}>
                  {name || "All"}
                </button>
              ))}
            </div>
          )}
          <div className="notch-scroll">
            {groups.flatMap((group) =>
              group.sections.map((sec, index) => {
                // The workspace name leads its first section; later ones carry only their kind.
                const label = index > 0 ? sec.title : sec.title === "Apps" ? group.workspace : `${group.workspace} · ${sec.title}`;
                return (
                  <section key={`${group.workspace}/${sec.title}`} className="notch-section">
                    <h4 title={`${group.workspace} · ${sec.title}`}>{tab === "pinned" ? group.workspace : label}</h4>
                    <div className="notch-grid">
                      {sec.apps.map((app) => (
                        <div key={app.id} className="notch-tile">
                          <button className="notch-launch" title={`${app.name} · ${app.workspace}`} onClick={() => void launch(app)}>
                            <span className="tile">
                              <AppIcon name={app.icon} />
                            </span>
                            <small>
                              {app.private ? <Lock aria-label="Private" /> : app.type === "link" ? <Link2 aria-label="Link" /> : null}
                              <span>{app.name}</span>
                            </small>
                          </button>
                          <span className={app.pinned ? "notch-tools pinned" : "notch-tools"}>
                            <button title={app.pinned ? "Unpin" : "Pin to top"} aria-label={`Pin ${app.name}`} aria-pressed={app.pinned} onClick={() => void togglePin(app)}>
                              <Star />
                            </button>
                            {app.hasCredentials && (
                              <>
                                <button title="Copy username" aria-label={`Copy ${app.name} username`} onClick={() => void copyCredential(app, "username")}>
                                  <UserIcon />
                                </button>
                                <button title="Copy password" aria-label={`Copy ${app.name} password`} onClick={() => void copyCredential(app, "password")}>
                                  <KeyRound />
                                </button>
                              </>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              }),
            )}
            {matches.length === 0 && (
              <p className="notch-empty">
                {all.length === 0 ? "No apps yet" : tab === "pinned" && !needle ? "Pin an app with its star to keep it here" : "No apps match"}
              </p>
            )}
          </div>
          {notice && <p className="notch-notice">{notice}</p>}
        </m.div>
        <m.div
          className="notch-banner"
          style={{ width: BANNER.width, paddingTop: 14 + inset, pointerEvents: banner ? "auto" : "none" }}
          initial={false}
          animate={{ opacity: banner ? 1 : 0, y: banner ? 0 : -8 }}
          transition={{ duration: 0.18, delay: banner ? 0.07 : 0 }}
        >
          {bannerItem && (
            <>
              <span className="tile portal">
                <Bell />
              </span>
              <button className="notch-text" onClick={() => void openItem(bannerItem)}>
                <strong>{bannerItem.title}</strong>
                <span>{bannerItem.body}</span>
              </button>
              {queue.length > 1 && <small className="notch-more">+{queue.length - 1}</small>}
              <button className="primary notch-go" onClick={() => void openItem(bannerItem)}>
                {bannerItem.url ? "Open" : "View"}
              </button>
              <button className="ghost" title="Dismiss" aria-label="Dismiss" onClick={dismiss}>
                <X />
              </button>
            </>
          )}
        </m.div>
        </m.div>
      </m.div>
    </div>
  );
}
