# Nuha Portal

Windows 11 and macOS (Apple Silicon) launcher for the team's apps, built with Tauri 2, React, TypeScript, TanStack Query and Motion.

## Run

    npm install
    npm run tauri dev      # development
    npm run tauri build    # installer in src-tauri/target/release/bundle/nsis/

The window starts hidden: press the global shortcut (Ctrl+Space on Windows, Option+Space on macOS; change it in Settings) or click the tray icon.

## Where things are

| File | Purpose |
|---|---|
| `src/api/types.ts` | Contract with the backend |
| `src/api/mock.ts` | Dummy apps, user and notifications |
| `src/api/index.ts` | Chooses which API implementation is used |
| `src/App.tsx` | Window behavior, sign-in, header |
| `src/components/` | Home, notifications, settings, app icons |
| `src/hooks/` | Data syncing, updates, events from Rust |
| `src/styles.css` | Windows 11 glass style |
| `src/motion.ts` | Animation speed and feel |
| `src-tauri/src/lib.rs` | Tray menu, global shortcut, autostart, window position |

## Updates

Settings has a **Check for updates** button, and the app also checks every 6 hours. Updates are
signed; the public key and the endpoint are in `src-tauri/tauri.conf.json` (`plugins.updater`).

To publish a release:

1. Raise `version` in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`.
2. Commit, then push a tag: `git tag v0.1.1 && git push origin v0.1.1`.
3. The `Release` workflow (`.github/workflows/release.yml`) builds the installer, signs it and
   attaches it to a GitHub release together with `latest.json`, which the app reads.

The same workflow also builds the macOS `.dmg`. Tag `v0.1.2-rc1` style names to publish a
pre-release that the updater ignores, for testing. macOS signing and notarization need Apple
Developer secrets: see [docs/macos-signing.md](docs/macos-signing.md). Until they are added the
app is ad-hoc signed and macOS asks users to right-click > Open the first time.

One-time setup in the repository's Settings > Secrets and variables > Actions:

- `TAURI_SIGNING_PRIVATE_KEY`: the contents of the private key file (kept outside this repo).
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: its password (empty if none).

Without the private key nobody can publish updates the installed apps accept, so back it up.
The updater downloads `latest.json` without logging in, so the repository's releases must be
public, or the endpoint must point to a server you host.

## Questions for the backend team

1. Which SSO provider and protocol (OIDC, OAuth 2.0, SAML)? For OIDC, we need a
   public client with Authorization Code + PKCE, the issuer URL, client ID and
   an allowed redirect URI for a desktop app.
2. Endpoints for the user's app list and notifications, matching `types.ts`.
3. Is the API reachable only on the office network or VPN?

## Before real use

- Sign-in is fake. Real SSO should open the system browser, not an embedded form.
- Keep real tokens in Windows Credential Manager, not `localStorage`.
- To call the real API from the web page, add its address to `connect-src` in
  `src-tauri/tauri.conf.json` and have the backend allow the app's origin (CORS).
