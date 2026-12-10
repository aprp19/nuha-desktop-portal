import type { UseQueryResult } from "@tanstack/react-query";
import { LogOut, Search, Star } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useState, type Ref } from "react";
import type { PortalApp, User } from "../api";
import { rise, spring, stagger } from "../motion";
import { readJson, writeJson } from "../lib";
import { AppIcon } from "./AppIcon";

interface Props {
  user: User;
  apps: UseQueryResult<PortalApp[]>;
  apiOnline: boolean | null; // null while connecting
  syncedAt: number;
  searchRef: Ref<HTMLInputElement>;
  onOpen: (url: string) => void;
  onLogout: () => void;
}

export function Home({ user, apps, apiOnline, syncedAt, searchRef, onOpen, onLogout }: Props) {
  const favoritesKey = `favorites:${user.email}`;
  const [favorites, setFavorites] = useState(() => new Set(readJson<string[]>(favoritesKey, [])));
  const [query, setQuery] = useState("");

  const all = apps.data ?? [];
  const matches = all
    .filter((a) => `${a.name} ${a.description}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)));
  const online = all.filter((a) => a.status === "online").length;
  const initials = user.name.split(" ").map((part) => part[0]).slice(0, 2).join("");

  function toggleFavorite(id: string) {
    const next = new Set(favorites);
    if (!next.delete(id)) next.add(id);
    writeJson(favoritesKey, [...next]);
    setFavorites(next);
  }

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
                title={`${app.url} (${app.status})`}
                whileHover={{ y: -4, transition: spring }}
                whileTap={{ scale: 0.95, transition: spring }}
                onClick={() => onOpen(app.url)}
              >
                <span className="tile">
                  <AppIcon name={app.icon} />
                </span>
                <strong>
                  {app.name}
                  <i className={`dot ${app.status}`} />
                </strong>
                <small className="muted">{app.description}</small>
              </m.button>
              <button
                className="ghost star"
                title={favorites.has(app.id) ? "Unpin" : "Pin to top"}
                aria-label={`Favorite ${app.name}`}
                aria-pressed={favorites.has(app.id)}
                onClick={() => toggleFavorite(app.id)}
              >
                <Star />
              </button>
            </m.div>
          ))}
          </AnimatePresence>
        </m.div>
        {all.length > 0 && matches.length === 0 && (
          <p className="muted">No applications match your search.</p>
        )}
      </m.div>

      <m.div className="status" variants={rise}>
        <span>
          <i className={`dot ${apiOnline === null ? "maintenance" : apiOnline ? "online" : "offline"}`} />
          {apiOnline === null ? "Connecting" : apiOnline ? "Hub API connected" : "Hub API offline"}
        </span>
        {apps.data && <span>{online}/{all.length} services online</span>}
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
