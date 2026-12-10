import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { LayoutGrid, Search } from "lucide-react";
import * as m from "motion/react-m";
import { useEffect, useRef, useState } from "react";
import { api, type PortalApp, type Session } from "./api";
import { AppIcon } from "./components/AppIcon";
import { readJson } from "./lib";

// The window is a fixed transparent canvas; only the black shape inside it grows and shrinks.
// That keeps the animation on the GPU instead of resizing a native window every frame.
const WINDOW = { width: 720, height: 180 };
const PILL = { width: 150, height: 12 };
const BAR_HEIGHT = 142;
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
  const email = session?.user.email ?? "";
  const favorites = new Set(readJson<string[]>(`favorites:${email}`, []));
  const all = [...(apps.data ?? [])].sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)));
  const needle = query.trim().toLowerCase();
  const matches = all.filter((a) => `${a.name} ${a.description}`.toLowerCase().includes(needle));
  const barWidth = Math.max(340, Math.min(WINDOW.width - 20, all.length * ITEM_WIDTH + 150));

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
          width: open ? barWidth : PILL.width,
          height: open ? BAR_HEIGHT : PILL.height,
          borderBottomLeftRadius: open ? 22 : 10,
          borderBottomRightRadius: open ? 22 : 10,
        }}
        // Coming back waits for the launcher to finish its closing animation; hover growth never waits.
        transition={{ ...shape, y: { ...shape, delay: portalOpen ? 0 : 0.2 } }}
        onMouseEnter={() => {
          pointerInside.current = true;
          expand();
        }}
        onMouseLeave={() => {
          pointerInside.current = false;
          scheduleCollapse();
        }}
      >
        <m.div className="notch-handle" initial={false} animate={{ opacity: open ? 0 : 1 }} transition={{ duration: 0.12 }} />
        <m.div
          className="notch-content"
          style={{ width: barWidth, pointerEvents: open ? "auto" : "none" }}
          initial={false}
          animate={{ opacity: open ? 1 : 0, y: open ? 0 : -8 }}
          transition={{ duration: 0.18, delay: open ? 0.07 : 0 }}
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
              {matches.map((app) => (
                <button key={app.id} className="notch-app" title={`${app.name} (${app.status})`} onClick={() => launch(app)}>
                  <span className="tile">
                    <AppIcon name={app.icon} />
                    <i className={`dot ${app.status}`} />
                  </span>
                  <small>{app.name}</small>
                </button>
              ))}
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
      </m.div>
    </div>
  );
}
