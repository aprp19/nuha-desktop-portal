import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { acceleratorFrom, AUTOSTART_LABEL, formatShortcut } from "../lib";
import { useTauriEvent } from "../hooks/useTauriEvent";
import { DEFAULT_GATEWAY_URL, getGatewayUrl, pingGateway, setGatewayUrl, type Role } from "../api";
import type { Updater } from "../hooks/useUpdater";
import { ScrollArea } from "./ScrollArea";

export interface Settings {
  alwaysOnTop: boolean;
  autoHide: boolean;
  notch: boolean;
}

interface Props {
  settings: Settings;
  updater: Updater;
  role?: Role;
  roles?: Role[];
  onRole?: (role: Role) => void;
  onServerChange?: () => void; // called after the server address changed
  onChange: (settings: Settings) => void;
  onError: (error: unknown) => void;
  onClose: () => void;
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="option">
      {label}
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

interface ShortcutInfo {
  accelerator: string;
  registered: boolean;
  default: string;
}

/** Shows the global shortcut; click it, then press the new combination. */
function ShortcutRow({ onError }: { onError: (error: unknown) => void }) {
  const [info, setInfo] = useState<ShortcutInfo>();
  const [recording, setRecording] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    invoke<ShortcutInfo>("get_shortcut").then(setInfo, onError);
  }, []);

  useEffect(() => {
    if (!recording) return;
    // The current shortcut must not fire while its replacement is being typed.
    void invoke("pause_shortcut", { paused: true });
    function onKey(event: KeyboardEvent) {
      event.preventDefault();
      event.stopPropagation(); // Escape here cancels recording, it must not close the panel
      if (event.key === "Escape") return setRecording(false);
      const accelerator = acceleratorFrom(event);
      if (!accelerator) {
        if (!/^(Control|Shift|Alt|Meta)$/.test(event.key)) setNote("Hold Ctrl, Alt, Shift or ⌘ together with a key.");
        return;
      }
      setRecording(false);
      invoke<ShortcutInfo>("set_shortcut", { accelerator }).then(
        (next) => (setInfo(next), setNote("")),
        (reason) => setNote(String(reason)),
      );
    }
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      // Put the shortcut back (a freshly set one is already registered).
      invoke("pause_shortcut", { paused: false }).catch(onError);
    };
  }, [recording]);

  function reset() {
    setNote("");
    invoke<ShortcutInfo>("reset_shortcut").then(setInfo, (reason) => setNote(String(reason)));
  }

  if (!info) return null;
  return (
    <>
      <div className="group">
        <div className="option">
          <span>Show / hide shortcut</span>
          <span className="shortcut-actions">
            {info.accelerator !== info.default && !recording && (
              <button type="button" onClick={reset}>Reset</button>
            )}
            <button type="button" className="shortcut-key" onClick={() => (setNote(""), setRecording(!recording))}>
              {recording ? "Press keys…" : formatShortcut(info.accelerator)}
            </button>
          </span>
        </div>
      </div>
      <p className="muted">
        {note ||
          (info.registered
            ? `Press ${formatShortcut(info.accelerator)} anywhere to show or hide Nuha Portal.`
            : `${formatShortcut(info.accelerator)} is taken by another program. Pick another one, or use the tray icon.`)}
      </p>
    </>
  );
}

const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;

function UpdateProgress({ done, total }: { done: number; total: number }) {
  const percent = total ? Math.min(100, Math.round((done / total) * 100)) : undefined;
  return (
    <div className="progress">
      <div
        className="bar"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span className={percent === undefined ? "indeterminate" : undefined} style={percent === undefined ? undefined : { width: `${percent}%` }} />
      </div>
      <span className="muted">
        {percent === undefined ? megabytes(done) : `${megabytes(done)} of ${megabytes(total)} (${percent}%)`}
      </span>
    </div>
  );
}

export default function SettingsPanel({ settings, updater, role, roles = [], onRole, onServerChange, onChange, onError, onClose }: Props) {
  const [autostart, setAutostart] = useState(false);
  const [version, setVersion] = useState("");
  const [server, setServer] = useState(getGatewayUrl);
  const [serverNote, setServerNote] = useState("");
  const [checking, setChecking] = useState(false);
  async function saveServer(value: string) {
    setChecking(true);
    setServerNote("");
    try {
      const before = getGatewayUrl();
      const url = setGatewayUrl(value);
      const changed = url !== before;
      setServer(url);
      await pingGateway(url).then(
        () => setServerNote("Connected."),
        (reason) => setServerNote(`Saved, but ${reason instanceof Error ? reason.message : reason}.`),
      );
      if (changed) onServerChange?.();
    } catch (reason) {
      setServerNote(reason instanceof Error ? reason.message : "Invalid address.");
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    invoke<boolean>("get_autostart").then(setAutostart, onError);
    getVersion().then(setVersion, onError);
  }, []);
  // Rust reports the real state after any change, including from the tray menu.
  useTauriEvent<boolean>("autostart-changed", setAutostart);

  return (
    <aside>
      <ScrollArea>
      <div className="scroll-pad">
      <div className="panel-head">
        <h2>Settings</h2>
        <button className="ghost" aria-label="Close" onClick={onClose}>
          <X />
        </button>
      </div>
      {role && roles.length > 1 && (
        <div className="group">
          <label className="option">
            Role
            <select value={role.uid} onChange={(e) => onRole?.(roles.find((r) => r.uid === e.target.value)!)}>
              {roles.map((r) => (
                <option key={r.uid} value={r.uid}>{r.name}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="group">
        <Toggle label="Always on top" checked={settings.alwaysOnTop} onChange={(alwaysOnTop) => onChange({ ...settings, alwaysOnTop })} />
        <Toggle label="Hide when clicking outside" checked={settings.autoHide} onChange={(autoHide) => onChange({ ...settings, autoHide })} />
        <Toggle label="Show top bar" checked={settings.notch} onChange={(notch) => onChange({ ...settings, notch })} />
        <Toggle label={AUTOSTART_LABEL} checked={autostart} onChange={(enabled) => void invoke("set_autostart", { enabled }).catch(onError)} />
      </div>
      <div className="group">
        <form
          className="option server"
          onSubmit={(e) => {
            e.preventDefault();
            void saveServer(server);
          }}
        >
          <span>Server</span>
          <input
            type="text"
            value={server}
            spellCheck={false}
            placeholder={DEFAULT_GATEWAY_URL}
            onChange={(e) => setServer(e.target.value)}
          />
          <button type="submit" disabled={checking}>{checking ? "Checking…" : "Save"}</button>
          <button type="button" disabled={checking} onClick={() => void saveServer("")}>Reset</button>
        </form>
      </div>
      {serverNote && <p className="muted">{serverNote} Changing the server signs you out.</p>}
      <ShortcutRow onError={onError} />
      <div className="group">
        <div className="option">
          <span>Version {version}</span>
          {updater.configured && updater.progress && (
            <UpdateProgress done={updater.progress.done} total={updater.progress.total} />
          )}
          {updater.configured && !updater.progress && (
            <button disabled={updater.busy} onClick={updater.run}>
              {updater.update
                ? updater.busy ? "Installing..." : `Update to ${updater.update.version}`
                : updater.busy ? "Checking..." : "Check for updates"}
            </button>
          )}
        </div>
      </div>
      <p className="muted">
        {updater.message}
        {updater.checkedAt && !updater.busy && ` Last checked ${updater.checkedAt.toLocaleTimeString([], { timeStyle: "short" })}.`}
      </p>
      </div>
      </ScrollArea>
    </aside>
  );
}
