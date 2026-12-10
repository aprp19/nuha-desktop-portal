# Nuha Portal

Windows 11 launcher for the team's apps, built with Tauri 2, React, TypeScript, TanStack Query and Motion.

## Run

    npm install
    npm run tauri dev      # development
    npm run tauri build    # installer in src-tauri/target/release/bundle/nsis/

The window starts hidden: press Ctrl+Space or click the tray icon.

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
| `src-tauri/src/lib.rs` | Tray menu, Ctrl+Space, autostart, window position |

## Turning on automatic updates

1. Create a signing key once. Keep the private key and password somewhere safe and
   out of the project: without them, installed copies cannot be updated.

       npm run tauri signer generate -- -w $HOME/.tauri/nuha-desktop.key

2. In `src-tauri/tauri.conf.json`, add `"createUpdaterArtifacts": true` under
   `bundle`, and add:

       "plugins": {
         "updater": {
           "pubkey": "<contents of nuha-desktop.key.pub>",
           "endpoints": ["https://<your-server>/nuha-desktop/latest.json"]
         }
       }

3. Before `npm run tauri build`, set `TAURI_SIGNING_PRIVATE_KEY` and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
4. For each release, raise `version` in `tauri.conf.json`, then upload the
   installer and a `latest.json` containing its URL and the `.sig` file contents.
   Format: https://v2.tauri.app/plugin/updater/

A beta channel would be a second endpoint used by a separate build.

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
