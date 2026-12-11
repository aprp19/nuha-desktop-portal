import { invoke } from "@tauri-apps/api/core";
import type { Update } from "@tauri-apps/plugin-updater";
import { useEffect, useRef, useState } from "react";
import { toast } from "../lib";

const CHECK_MS = 6 * 60 * 60 * 1000;

export function useUpdater() {
  const [configured, setConfigured] = useState(false);
  const [update, setUpdate] = useState<Update | null>(null);
  const [message, setMessage] = useState("Automatic updates are not set up yet.");
  const [busy, setBusy] = useState(false);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  // Download progress in bytes; total is 0 when the server does not say how big the file is.
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const announced = useRef("");

  async function check() {
    // Loaded only when needed.
    const { check } = await import("@tauri-apps/plugin-updater");
    const found = await check();
    setCheckedAt(new Date());
    setUpdate(found);
    setMessage(found ? `Version ${found.version} is available.` : "You are up to date.");
    if (found && announced.current !== found.version) {
      announced.current = found.version;
      await toast("Update available", `Open Settings to install ${found.version}.`);
    }
  }

  async function run() {
    setBusy(true);
    try {
      if (update) {
        setMessage("Downloading the update...");
        setProgress({ done: 0, total: 0 });
        let done = 0;
        let total = 0;
        await update.downloadAndInstall((event) => {
          if (event.event === "Started") {
            total = event.data.contentLength ?? 0;
            setProgress({ done: 0, total });
          } else if (event.event === "Progress") {
            done += event.data.chunkLength;
            setProgress({ done, total });
          } else {
            setProgress({ done: total || done, total });
            setMessage("Installing the update...");
          }
        });
        // Windows closes the app to run the installer, which starts it again. macOS only swaps
        // the app files, so restart here.
        setMessage("Update installed. Restarting...");
        const { relaunch } = await import("@tauri-apps/plugin-process");
        await relaunch();
      } else {
        setMessage("Checking for updates...");
        await check();
      }
    } catch (error) {
      setMessage(`Could not ${update ? "install the update" : "check for updates"}: ${error instanceof Error ? error.message : error}`);
    } finally {
      setProgress(null);
      setBusy(false);
    }
  }

  useEffect(() => {
    invoke<boolean>("updates_configured").then((on) => {
      setConfigured(on);
      if (on) setMessage("");
    }, console.error);
  }, []);

  useEffect(() => {
    if (!configured) return;
    // Background checks fail quietly, for example when offline.
    const quietly = () => void check().catch(console.error);
    quietly();
    const timer = window.setInterval(quietly, CHECK_MS);
    return () => window.clearInterval(timer);
  }, [configured]);

  return { configured, update, message, busy, checkedAt, progress, run };
}

export type Updater = ReturnType<typeof useUpdater>;
