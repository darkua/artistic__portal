# Portfolio Editor (desktop app)

A desktop app for macOS and Windows for editing the website, translating it and publishing it, with nothing else to install.

- **Edit:** the app opens the website in edit mode. Double-click a text to change it, and drag images to reorder or upload them, as in `npm run dev:admin`.
- **Translate:** when you change a text in one language, the other language is translated automatically by a free online AI service (Gemini, Groq or OpenRouter), or by Ollama on the same computer.
- **Publish:** the **Publish** button sends the changes to GitHub, and Cloudflare rebuilds the website. The editor watches the website and shows the progress (sent, rebuilding, online). When the new version is live it says so, with a link to view it.

## For the person editing the site

### Install

1. Open the [latest release](https://github.com/darkua/artistic__portal/releases/latest) and download the installer for your computer:
   - Mac with an Apple chip (M1, M2 and later): `Portfolio-Editor-…-mac-arm64.dmg`
   - Mac with an Intel chip: `Portfolio-Editor-…-mac-x64.dmg`
   - Windows: `Portfolio-Editor-…-win-x64.exe`
2. The app is not signed (signing costs money), so the first launch needs one extra step:
   - **Mac:** open the `.dmg` and drag the app to Applications.
     1. Open the app.
     2. If macOS says it "can't be opened" or "is damaged", go to **System Settings → Privacy & Security** and click **Open Anyway**.
     3. If there is no such button, run this once in Terminal: `xattr -cr "/Applications/Portfolio Editor.app"`
   - **Windows:** if SmartScreen shows "Windows protected your PC", click **More info → Run anyway**.
3. **Mac only:** the first time the app starts, macOS asks whether it may use the keychain. Choose **Always Allow**; the keychain keeps your token and key encrypted. After each app update this may be asked again.

### First start

If your developer gave you a ready-made installer (its name ends in `-client`), there is nothing to set up. The app downloads the website by itself the first time it starts.

Otherwise the app asks for two things, once:

1. **A GitHub access token**, which lets the app publish:
   1. On GitHub, go to **Settings → Developer settings → Fine-grained tokens → Generate new token** ([direct link](https://github.com/settings/personal-access-tokens/new)).
   2. Under **Repository access**, choose *Only select repositories* and select `artistic__portal`.
   3. Under **Permissions → Contents**, choose *Read and write*.
   4. Generate the token and paste it into the app.

   Tokens expire. When publishing says the token was refused, create a new one and paste it in **Settings**.
2. **A translation key (optional but recommended).** The default is Google Gemini's free tier:
   1. Get a key at <https://aistudio.google.com/apikey>.
   2. Paste it into the app.
   3. Press **Test translation**.

   Groq (<https://console.groq.com/keys>) and OpenRouter work the same way. You can also turn translation off.

The app then downloads a copy of the website, about 55 MB, to this computer.

### Everyday use

- **Edit as usual.** Saved changes stay on this computer until you publish them. The button in the bottom-right corner shows how many changes are waiting.
- **Publish** puts them online. A small panel shows the progress, and when the website runs the new version you get **"Your changes are online!"** with a **View website** link. That usually takes 1 to 3 minutes, and you can keep editing meanwhile.
- If someone else changed the website in the meantime, both sets of changes are kept. If you both edited the same text, your version wins.
- **Undo all** discards everything that has not been published yet.
- You can close the app with unpublished changes. They are still there next time.

## For the developer

### How it fits together

```
desktop/main.ts (Electron)
 ├─ settings: <userData>/settings.json (GitHub token + API key encrypted with safeStorage)
 ├─ <userData>/site: the app's own clone of this repo (isomorphic-git, no git install needed)
 ├─ server/app.js on 127.0.0.1:38475: the same editor API as `npm run dev:server`
 │    + serves app/admin (this site built with VITE_ADMIN_MODE=true) and <site>/public
 └─ window → http://127.0.0.1:38475
```

- **Same code everywhere:** `server/` is shared by the dev server and the app. Inside it:
  - `images.js` uses sharp, replacing ImageMagick.
  - `translate.js` is an OpenAI-compatible client.
  - `publish.js` handles git.
  - `jsonMerge.js` merges the JSON structurally when publishing.
- **Publish only commits content:** that is `src/data/portfolioData.json` and `public/`. Inside the app it also merges anything pushed to `main` in the meantime. When run from your own checkout (`npm run dev:server`), it only commits and pushes, and never merges into your working tree.
- **The editor updates itself from the website:** see the next section. Content always comes from the repo.

### Editor updates (no new installer for code changes)

The installed app is a fixed shell: the window, the keychain, built-in client settings, and native modules (sharp). The editor it runs is replaceable. That means the screens (this site built in admin mode) plus the server code (`server/editor.js` and everything it imports).

- **Every website build publishes the editor:** `npm run build` (and so every Cloudflare deploy) runs `scripts/build-editor.mjs`. It writes `dist/_editor/editor-<hash>.json` (screens and server code in one file, about 4 MB, no secrets) and `dist/_editor/manifest.json` (commit, commit time, SHA-256).
- **At startup the app runs the newest editor it has** that starts: a download, else the one built into the installer. It compares them by commit time.
- **After startup it checks `<website>/_editor/manifest.json`, and again every hour.** If the website has a newer editor, the app downloads it, checks the SHA-256, unpacks it into `<userData>/editor/<commit>/` and offers **Restart now** (or uses it at the next start). The two newest are kept.
- **If a downloaded editor fails to start,** it is marked `.bad`, never used again, and the app starts the previous one.
- **Settings shows which editor is running** at the bottom: built in, or updated from the website.
- **When `SHELL_API` changes, apps need a new installer:** `server/shellApi.js` holds the contract between the shell (`desktop/main.ts`) and the editor. Raise it when `server/editor.js` changes in a way installed apps can't use, such as renamed exports or different options. Apps ignore editors with another `SHELL_API`, so after raising it, send editors a new installer. A new native dependency, or anything in `desktop/` itself, also needs a new installer.
- **Running from source** (`desktop:dev`, `desktop:start`) always uses this checkout's code, never a download.

### Knowing when a publish is live

- Every Publish raises a **site version** number by one (`siteVersion` in `portfolioData.json`, always above the version already on GitHub). The commit message ends in `(vN)`, and the website shows `vN` in small text at the end of the footer.
- Each site build writes `dist/version.json` with that version and the commit it was built from (`scripts/write-version.mjs`, run by `npm run build`).
- On Cloudflare Workers Builds the commit comes from `WORKERS_CI_COMMIT_SHA`; elsewhere it falls back to `git rev-parse HEAD`.
- The worker serves the file uncached.
- After a push, the editor polls `<website>/version.json` every 5 seconds until it shows the published version or a higher one. For builds without a version it compares commits instead. That needs:
  - the **Website address** in Settings
  - the Cloudflare build command to stay `npm run build`

  If the site build fails, the panel says after 30 minutes that it could not confirm the new version. **Settings → Check website** shows which version is live now.

### Ready-made client installers (settings built in)

1. Run the app from source with `npm run desktop:start`, or `npm run desktop:dev`.
2. Fill in **Settings**: the website address, repository, branch, token, author and translation key.
3. Press **Use these settings for client builds**. This writes `desktop/editor.config.json`, which is gitignored and has mode 600.
4. Build the installers:
   ```bash
   npm run desktop:build:client:mac   # → desktop/release-client/*-mac-arm64-client.dmg and *-mac-x64-client.dmg
   npm run desktop:build:client:win   # → desktop/release-client/*-win-x64-client.exe (builds fine on a Mac)
   ```
   On first start, the installed app copies the built-in settings into its own encrypted settings and downloads the website without asking anything. Settings it already has are never overwritten.

Later updates come from the public GitHub Releases, which carry no secrets. The settings stay because they were already saved on the client's computer.

> **Client installers contain the GitHub token and the API key.** Anyone with the file can extract them. Send it only to the client, privately (not by public link, not in a release). CI refuses to build one. Use a fine-grained token limited to this repository, and if an installer leaks, revoke the token on GitHub and build a new installer.

To build from another config file: `EDITOR_CONFIG=/path/to/config.json npm run desktop:build:client:mac`.

### Commands (from the repo root)

| Command | What it does |
|---|---|
| `npm run desktop:install` | Install the app's own dependencies (`desktop/node_modules`) |
| `npm run desktop:dev` | Run Vite admin mode plus Electron against **this checkout** (live reload) |
| `npm run desktop:start` | Build the editor UI and run the app as a user would (clones into its own profile) |
| `npm run desktop:build` / `desktop:build:win` | Build plain installers (no built-in settings) for Mac / Windows into `desktop/release/` |
| `npm run desktop:build:client:mac` / `:win` | Build client installers with the built-in settings into `desktop/release-client/` |

To test with a separate profile, run `desktop/node_modules/.bin/electron desktop --user-data-dir=/tmp/editor-test`. The app writes its log to `<userData>/logs/main.log`:
- macOS: `~/Library/Application Support/Portfolio Editor/`
- Windows: `%APPDATA%\Portfolio Editor\`

### Releasing a new version

1. Bump `version` in `desktop/package.json` and commit.
2. Run `git tag v0.2.0 && git push origin v0.2.0`. The tag must match the version.
3. `.github/workflows/desktop-release.yml` builds the Mac (arm64 + x64) and Windows installers and attaches them to the release.
   - Windows installs update themselves.
   - Mac users get a "new version available" message with a download link. Updating automatically would need an Apple Developer ID.

### Signing (optional, paid)

Without signing, users see the first-launch warnings described above.

- **macOS:** an Apple Developer ID ($99/year) lets you sign and notarize. Updates then install themselves and the keychain prompt stops returning after updates.
  1. Remove `identity: null` from `electron-builder.yml`.
  2. Add the `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` secrets to the workflow.
- **Windows:** a code-signing certificate removes the SmartScreen warning.

### Translation settings in dev

In dev, `npm run dev:server` defaults to Ollama (as before). These environment variables override the settings:
- `SITE_URL` sets the website address.
- `TRANSLATE_PROVIDER`, `TRANSLATE_API_KEY` and `TRANSLATE_MODEL`
- `OLLAMA_BASE_URL` and `OLLAMA_MODEL` still work.

You can also use **Settings** in the admin UI, which saves to `.editor-settings.json` (gitignored).
