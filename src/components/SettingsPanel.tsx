import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTauriEvent } from "../hooks/useTauriEvent";
import { DEFAULT_GATEWAY_URL, getCrmWebUrl, getGatewayUrl, pingGateway, setCrmWebUrl, setGatewayUrl, type Role } from "../api";
import type { Updater } from "../hooks/useUpdater";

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

export default function SettingsPanel({ settings, updater, role, roles = [], onRole, onServerChange, onChange, onError, onClose }: Props) {
  const [autostart, setAutostart] = useState(false);
  const [shortcutOk, setShortcutOk] = useState(true);
  const [version, setVersion] = useState("");
  const [server, setServer] = useState(getGatewayUrl);
  const [serverNote, setServerNote] = useState("");
  const [checking, setChecking] = useState(false);
  const [web, setWeb] = useState(getCrmWebUrl);
  const [webNote, setWebNote] = useState("");

  function saveWeb() {
    try {
      setWeb(setCrmWebUrl(web));
      setWebNote("Saved.");
    } catch (reason) {
      setWebNote(reason instanceof Error ? reason.message : "Invalid address.");
    }
  }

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
    invoke<boolean>("shortcut_available").then(setShortcutOk, onError);
    getVersion().then(setVersion, onError);
  }, []);
  // Rust reports the real state after any change, including from the tray menu.
  useTauriEvent<boolean>("autostart-changed", setAutostart);

  return (
    <aside>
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
        <Toggle label="Start with Windows" checked={autostart} onChange={(enabled) => void invoke("set_autostart", { enabled }).catch(onError)} />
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
      <div className="group">
        <form
          className="option server"
          onSubmit={(e) => {
            e.preventDefault();
            saveWeb();
          }}
        >
          <span>CRM website</span>
          <input
            type="text"
            value={web}
            spellCheck={false}
            placeholder="https://crm.example.com"
            onChange={(e) => setWeb(e.target.value)}
          />
          <button type="submit">Save</button>
        </form>
      </div>
      <p className="muted">{webNote || "Used to open links from notifications."}</p>
      <p className="muted">
        {shortcutOk
          ? "Press Ctrl + Space anywhere to show or hide Nuha Portal."
          : "Ctrl + Space is taken by another program. Use the tray icon."}
      </p>
      <div className="group">
        <div className="option">
          <span>Version {version}</span>
          {updater.configured && (
            <button disabled={updater.busy} onClick={updater.run}>
              {updater.update ? "Install and restart" : "Check for updates"}
            </button>
          )}
        </div>
      </div>
      <p className="muted">{updater.message}</p>
    </aside>
  );
}
