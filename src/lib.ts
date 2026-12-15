import type { PortalApp } from "./api";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";

// The session lives in localStorage so the launcher and the top bar (separate windows) share it.
export const SESSION_KEY = "session";

export function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export const writeJson = (key: string, value: unknown) =>
  localStorage.setItem(key, JSON.stringify(value));

export async function toast(title: string, body: string) {
  let allowed = await isPermissionGranted();
  if (!allowed) allowed = (await requestPermission()) === "granted";
  if (allowed) sendNotification({ title, body });
}

export const IS_MAC = /Mac/i.test(navigator.platform);

/** Windows says "Start with Windows"; macOS calls it logging in. */
export const AUTOSTART_LABEL = IS_MAC ? "Start at login" : "Start with Windows";

/** The in-app search shortcut: Cmd+K on macOS, Ctrl+K elsewhere. */
export const SEARCH_HINT = IS_MAC ? "⌘ K" : "Ctrl K";

const MAC_SYMBOLS: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Super: "⌘" };

/** "Alt+Space" -> "⌥ Space" on macOS, "Alt + Space" elsewhere. */
export function formatShortcut(accelerator: string): string {
  const keys = accelerator.split("+");
  return IS_MAC ? keys.map((key) => MAC_SYMBOLS[key] ?? key).join(" ") : keys.join(" + ");
}

/**
 * Turns a key press into an accelerator the Rust side parses ("Ctrl+Shift+K"), or null while only
 * modifiers are held or the key is not supported. A shortcut needs at least one modifier, or it
 * would swallow ordinary typing in every program.
 */
export function acceleratorFrom(event: KeyboardEvent): string | null {
  const code = event.code;
  if (/^(Control|Shift|Alt|Meta|OS)(Left|Right)$/.test(code)) return null;
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code;
  else if (["Space", "Enter", "Tab", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(code)) key = code;
  else if (code === "Minus" || code === "Equal" || code === "Comma" || code === "Period" || code === "Slash" || code === "Semicolon" || code === "Quote" || code === "Backquote" || code === "Backslash" || code === "BracketLeft" || code === "BracketRight") key = code;
  if (!key) return null;
  const modifiers = [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Super"].filter(Boolean);
  if (modifiers.length === 0) return null;
  return [...modifiers, key].join("+");
}

const SECTIONS = ["Apps", "Links", "Private"];
/** Private items get their own section, whatever their type. */
const section = (app: PortalApp) => (app.private ? 2 : app.type === "link" ? 1 : 0);

export interface WorkspaceGroup {
  workspace: string;
  sections: { title: string; apps: PortalApp[] }[];
}

/** Workspaces in portal order; within one: apps, links, then private; pinned first in each. */
export function groupByWorkspace(apps: PortalApp[]): WorkspaceGroup[] {
  const sorted = [...apps].sort(
    (a, b) =>
      a.workspaceOrder - b.workspaceOrder ||
      a.workspace.localeCompare(b.workspace) ||
      section(a) - section(b) ||
      Number(b.pinned) - Number(a.pinned),
  );
  const groups: WorkspaceGroup[] = [];
  for (const app of sorted) {
    let group = groups[groups.length - 1];
    if (group?.workspace !== app.workspace) groups.push((group = { workspace: app.workspace, sections: [] }));
    const title = SECTIONS[section(app)];
    let current = group.sections[group.sections.length - 1];
    if (current?.title !== title) group.sections.push((current = { title, apps: [] }));
    current.apps.push(app);
  }
  return groups;
}

export const CLIPBOARD_CLEAR_MS = 30_000; // how long a copied credential stays on the clipboard
