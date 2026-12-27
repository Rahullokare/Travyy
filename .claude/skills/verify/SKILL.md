---
name: verify
description: Check that Travyy works before calling work done, opening a PR or making a store build. Runs every CI check, then walks through sign-in, saving a place and sharing a trip in the real web build.
---

# Verify Travyy

Run both parts from the repository root. They can run one after the other in one go.

## 1. The checks CI runs

```bash
.claude/skills/verify/checks.sh
```

Typecheck, lint, format and tests for the app, the API server and the database rules, side by side
(under a minute). While fixing a failure, run only its part: `checks.sh app`, `server` or `database`.

When platform code, `app.config.ts` or dependencies changed, bundle the phones too:

```bash
npx expo export --platform android --platform ios --output-dir "$(mktemp -d)"
```

## 2. The walkthrough

```bash
node .claude/skills/verify/walkthrough.js
```

Builds the production web app and uses it at phone size: intro, Google sign-in, saving two places,
planning a trip, sending a copy, inviting a friend to plan it live, turning a vault into a trip in one
tap, and the public privacy and delete-account pages. It prints one line per step and the folder with a
screenshot of each.
`--skip-build` reuses the last build, `--shots <folder>` picks where screenshots go.

Look at the screenshots, not only the "ok" lines: a step can pass on a screen that looks wrong.
The maps are blank on purpose (no tiles are downloaded).

It needs Playwright, which isn't a project dependency. If it says so:
`npm install --no-save playwright && npx playwright install chromium`.

**What it can't tell you.** Google, Supabase and OpenStreetMap are stand-ins, so nothing touches the
hosted project. It doesn't cover the hosted database's migrations, Google's consent screen, the native
map, "Share to Travyy" or links opening the installed app. Before a store release, do those once on a
phone (`docs/PLAY_CLOSED_TEST.md`, "On a phone").

## When something fails

1. Read the failing step's message and screenshot, and find the cause in the app. Change the
   walkthrough only when the app changed on purpose.
2. "Requests to services nobody expected" means the app now sends something to a new host. Add it to
   the privacy policy (`src/features/legal/privacyPolicy.ts`) and to Play's Data safety answers, then
   to `standIns` in `walkthrough.js`.
3. Re-run what failed, then both parts once at the end.
4. Report what ran, what failed and what was fixed. Never say a part passed if it was skipped.

## Adding a flow

Add a `step('…', async () => {…})` to `main` in `walkthrough.js`. Find things by the label a person
sees (`button('Share trip')`). A second person is another `newPhone(5)` (a number of their own); use `seen.writes` to check what
was sent to the database.
