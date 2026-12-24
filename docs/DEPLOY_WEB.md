# Deploying the web app (Netlify)

The web app is the same Expo app built for the browser. It's where shared trip and vault links land
for anyone without Travyy installed. Settings are in `netlify.toml`.

Live at **https://travyy.netlify.app** (Netlify project `travyy`, first deployed 2026-11-27).
This folder is linked to it, so `npx netlify-cli deploy --build --prod` redeploys.

## First deploy

From the `Travyy` folder:

```bash
npx netlify-cli login
```

```bash
npx netlify-cli deploy --build --prod
```

The first time, choose **Create & configure a new project**, pick your team and a project name.
The name becomes the address: `travyy` → `https://travyy.netlify.app` (pick another if it's taken).

`--build` runs `npm run build:web` on your computer, so it uses `.env.local` (API and Supabase).
Later deploys are the same command.

To deploy from GitHub instead: put the code in a repository, then Netlify → Add new project →
Import from Git, with base directory `Travyy`. That build can't see `.env.local`: add
`EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` under
Project configuration → Environment variables (the same values as in `eas.json`).

## After the first deploy

1. **Supabase → Authentication → URL Configuration:** add
   `https://<name>.netlify.app/auth-callback` to Redirect URLs, and set Site URL to
   `https://<name>.netlify.app`. Without it, signing in on the web (needed to join a vault)
   doesn't finish.
2. **Phones share web links (done for `travyy.netlify.app`):** set `EXPO_PUBLIC_WEB_URL=https://<name>.netlify.app` in each
   profile's `env` in `eas.json` (and in `.env.local` for development), then make new builds.
   Invites become `https://<name>.netlify.app/join-vault?t=…`, which every chat app makes
   tappable, and vault copies become links instead of plain text.

## Opening the app from those links

Without this, an https link opens the web app even when Travyy is installed.

- **iOS:** `ios.associatedDomains: ['applinks:<name>.netlify.app']` in `app.config.ts`, and
  `public/.well-known/apple-app-site-association` listing `<Team ID>.app.travyy` and the paths
  `/join-vault*`, `/join-trip*`, `/shared*`. The Team ID is in the Apple Developer account.
- **Android (done for preview builds):** `android.intentFilters` in `app.config.ts` claims
  `/join-vault`, `/join-trip`, `/shared-vault` and `/shared` on the web host, and
  `public/.well-known/assetlinks.json` lists `app.travyy.preview` with its EAS keystore's SHA-256.
  Before a production or development build, add an entry for `app.travyy` / `app.travyy.dev` with
  that build's fingerprint (`npx eas-cli credentials -p android`). For builds shipped through Google
  Play, use the app signing key's SHA-256 from Play Console → Test and release → App integrity.
  Check with Google:
  `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://travyy.netlify.app&relation=delegate_permission/common.handle_all_urls`

Both need a new store build. `netlify.toml` already serves these files with the right headers.

## Link previews

What WhatsApp, Instagram and iMessage show under a shared link comes from
`netlify/edge-functions/link-preview.ts`, which runs on Netlify before the page is served (Netlify
finds it by its folder; nothing to set up). Shared vault and trip links carry their content in the
link, so the preview names them ("🏖️ Goa weekend · 2 spots in Goa"); invites and the home page get
a fixed title. The pictures are `public/og/*.png`, drawn by `node scripts/make-link-previews.js`
(re-run it after changing the text or colours there).

Previews are cached by the chat apps, often for days: a link already sent keeps its old preview.
To check one, fetch it as a crawler would:

```bash
curl -s -A "WhatsApp/2.23" "https://travyy.netlify.app/join-vault?t=x" | grep og:
```
