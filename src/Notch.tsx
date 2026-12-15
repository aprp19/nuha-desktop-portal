import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Bell, LayoutGrid, Search, X } from "lucide-react";
import * as m from "motion/react-m";
import { useEffect, useRef, useState } from "react";
import { api, type PortalApp, type PortalNotification, type Session } from "./api";
import { AppIcon } from "./components/AppIcon";
import { groupByWorkspace, readJson } from "./lib";

// The window is a fixed transparent canvas; only the black shape inside it grows and shrinks.
// That keeps the animation on the GPU instead of resizing a native window every frame.
const WINDOW = { width: 760, height: 180 }; // wider than the bar: the flared top corners sit outside it
const EAR = 12; // radius of those flared corners, as on a MacBook notch (keep in sync with styles.css)
const PILL = { width: 150, height: 12 };
const BAR_HEIGHT = 150;
const BANNER = { width: 460, height: 84 };
const BANNER_MS = 7000; // how long a notification stays up unless the pointer is on it
const ITEM_WIDTH = 68;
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
  const groups = groupByWorkspace(all.filter((a) => `${a.name} ${a.description} ${a.workspace}`.toLowerCase().includes(needle)));
  const matches = groups.flatMap((g) => g.sections.flatMap((s) => s.apps)); // display order, for Enter
  const barWidth = Math.max(340, Math.min(WINDOW.width - 2 * EAR - 16, all.length * ITEM_WIDTH + groupByWorkspace(all).reduce((sum, g) => sum + g.sections.length, 0) * 12 + 150));

  const visible = session !== null && enabled;
  useEffect(() => {
    window.clearTimeout(timer.current);
    window.clearTimeout(settle.current);
    setOpen(false);
    setQuery("");
    void invoke("set_notch", { visible, ...WINDOW });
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
          y: portalOpen ? -(PILL.height + 6) : 0,
          width: banner ? BANNER.width : open ? barWidth : PILL.width,
          height: banner ? BANNER.height : open ? BAR_HEIGHT : PILL.height,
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
          animate={{ borderBottomLeftRadius: open || banner ? 26 : 10, borderBottomRightRadius: open || banner ? 26 : 10 }}
          transition={shape}
        >
        <m.div className="notch-handle" initial={false} animate={{ opacity: open || banner ? 0 : 1 }} transition={{ duration: 0.12 }} />
        {unread > 0 && !open && !banner && <span className="notch-unread" title={`${unread} unread`} />}
        <m.div
          className="notch-content"
          style={{ width: barWidth, pointerEvents: open && !banner ? "auto" : "none" }}
          initial={false}
          animate={{ opacity: open && !banner ? 1 : 0, y: open && !banner ? 0 : -8 }}
          transition={{ duration: 0.18, delay: open && !banner ? 0.07 : 0 }}
        >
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
          <div className="notch-row">
            <div className="notch-apps">
              {groups.flatMap((group) =>
                group.sections.map((sec, index) => {
                  // The workspace name leads its first section; later ones carry only their kind.
                  const label = index > 0 ? sec.title : sec.title === "Apps" ? group.workspace : `${group.workspace} · ${sec.title}`;
                  return (
                    <div key={`${group.workspace}/${sec.title}`} className="notch-group">
                      <span className="notch-ws" title={`${group.workspace} · ${sec.title}`}>{label}</span>
                      <div className="notch-group-apps">
                        {sec.apps.map((app) => (
                          <button key={app.id} className="notch-app" title={`${app.name} · ${app.workspace}`} onClick={() => launch(app)}>
                            <span className="tile">
                              <AppIcon name={app.icon} />
                            </span>
                            <small>{app.name}</small>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                }),
              )}
              {matches.length === 0 && <p className="notch-empty">{all.length ? "No apps match" : "No apps yet"}</p>}
            </div>
            <span className="notch-divider" />
            <button className="notch-app" title="Open Nuha Portal" onClick={() => void invoke("open_portal")}>
              <span className="tile portal">
                <LayoutGrid />
              </span>
              <small>Portal</small>
            </button>
          </div>
        </m.div>
        <m.div
          className="notch-banner"
          style={{ width: BANNER.width, pointerEvents: banner ? "auto" : "none" }}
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
