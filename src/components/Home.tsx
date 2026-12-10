import type { UseQueryResult } from "@tanstack/react-query";
import { KeyRound, LogOut, Search, Star, User as UserIcon } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useState, type Ref } from "react";
import type { CredentialField, PortalApp, User } from "../api";
import { rise, spring, stagger } from "../motion";
import { AppIcon } from "./AppIcon";

type Scope = "all" | "global" | "personal";
const SCOPES: { id: Scope; label: string }[] = [
  { id: "all", label: "All" },
  { id: "global", label: "Global" },
  { id: "personal", label: "Mine" },
];

interface Props {
  user: User;
  apps: UseQueryResult<PortalApp[]>;
  apiOnline: boolean | null; // null while connecting
  syncedAt: number;
  searchRef: Ref<HTMLInputElement>;
  onOpen: (url: string) => void;
  onTogglePin: (app: PortalApp) => void;
  onCopy: (app: PortalApp, field: CredentialField) => void;
  onLogout: () => void;
}

export function Home({ user, apps, apiOnline, syncedAt, searchRef, onOpen, onTogglePin, onCopy, onLogout }: Props) {
  const [scope, setScope] = useState<Scope>("all");
  const [query, setQuery] = useState("");

  const all = apps.data ?? [];
  const needle = query.trim().toLowerCase();
  const matches = all
    .filter((a) => scope === "all" || a.scope === scope)
    .filter((a) => `${a.name} ${a.description} ${a.workspace}`.toLowerCase().includes(needle))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned)); // stable: the server order is kept within each group
  const initials = user.name.split(" ").map((part) => part[0]).slice(0, 2).join("");

  return (
    <m.main variants={stagger(0.05, 0.03)}>
      <m.div variants={rise}>
        <h1>Welcome, {user.name.split(" ")[0]}</h1>
        <p className="muted">{user.email}</p>
      </m.div>

      <m.label className="search" variants={rise}>
        <Search />
        <input
          ref={searchRef}
          type="search"
          placeholder="Search applications"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && matches[0] && onOpen(matches[0].url)}
        />
        <kbd>Ctrl K</kbd>
      </m.label>

      <m.div className="tabs" role="tablist" variants={rise}>
        {SCOPES.map(({ id, label }) => (
          <button key={id} role="tab" aria-selected={scope === id} className={scope === id ? "on" : undefined} onClick={() => setScope(id)}>
            {label}
          </button>
        ))}
      </m.div>

      <m.div className="scroll" variants={rise}>
        <h2>My Applications</h2>
        <m.div id="apps" variants={stagger(0.035)}>
          <AnimatePresence mode="popLayout">
          {matches.map((app) => (
            <m.div
              className="card"
              key={app.id}
              layout="position"
              variants={rise}
              exit={{ opacity: 0, scale: 0.85, transition: { duration: 0.14 } }}
              transition={spring}
            >
              <m.button
                className="launch"
                title={`${app.url} · ${app.workspace}`}
                whileHover={{ y: -4, transition: spring }}
                whileTap={{ scale: 0.95, transition: spring }}
                onClick={() => onOpen(app.url)}
              >
                <span className="tile">
                  <AppIcon name={app.icon} />
                </span>
                <strong>{app.name}</strong>
                <small className="muted">{app.description}</small>
              </m.button>
              <button
                className="ghost star"
                title={app.pinned ? "Unpin" : "Pin to top"}
                aria-label={`Pin ${app.name}`}
                aria-pressed={app.pinned}
                onClick={() => onTogglePin(app)}
              >
                <Star />
              </button>
              {app.hasCredentials && (
                <span className="creds">
                  <button className="ghost" title="Copy username" aria-label={`Copy ${app.name} username`} onClick={() => onCopy(app, "username")}>
                    <UserIcon />
                  </button>
                  <button className="ghost" title="Copy password" aria-label={`Copy ${app.name} password`} onClick={() => onCopy(app, "password")}>
                    <KeyRound />
                  </button>
                </span>
              )}
            </m.div>
          ))}
          </AnimatePresence>
        </m.div>
        {all.length > 0 && matches.length === 0 && (
          <p className="muted">No applications here yet.</p>
        )}
      </m.div>

      <m.div className="status" variants={rise}>
        <span>
          <i className={`dot ${apiOnline === null ? "maintenance" : apiOnline ? "online" : "offline"}`} />
          {apiOnline === null ? "Connecting" : apiOnline ? "Hub API connected" : "Hub API offline"}
        </span>
        {apps.data && <span>{all.length} apps</span>}
        {syncedAt > 0 && (
          <span>Synced {new Date(syncedAt).toLocaleTimeString([], { timeStyle: "short" })}</span>
        )}
      </m.div>

      <m.footer variants={rise}>
        <span id="avatar">{initials}</span>
        <div>
          <strong>{user.name}</strong>
          <small className="muted">{user.workspace}</small>
        </div>
        <button className="ghost" title="Sign out" aria-label="Sign out" onClick={onLogout}>
          <LogOut />
        </button>
      </m.footer>
    </m.main>
  );
}
