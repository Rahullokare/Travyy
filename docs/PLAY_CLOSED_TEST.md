# Google Play closed test

What it takes to get Travyy to testers on Google Play, and the answers its forms ask for. Play's rules were checked on 24 December 2026 against the pages linked here; read them again if much time has passed.

## The rules that matter

- **12 testers for 14 days.** A personal developer account created after 13 November 2023 needs at least 12 testers opted in to the closed test, without a break, for the last 14 days before it can apply for production ([Play help](https://support.google.com/googleplay/android-developer/answer/14151465)). Someone who leaves and rejoins starts again, so invite more than 12.
- **Android 16 (API 36).** New apps must target it ([Play help](https://support.google.com/googleplay/android-developer/answer/11926878)). React Native 0.88 already does.
- **Deleting an account** must work in the app and on a public web page ([Play help](https://support.google.com/googleplay/android-developer/answer/13327111)): Profile › Delete account, and `/delete-account`.
- **Reviewers must be able to sign in** ([Play help](https://support.google.com/googleplay/android-developer/answer/15748846)). Travyy only offers Google, so they need a Google account made for them.

## Before the first build

1. **Database.** `npx supabase db push --remote` from `Travyy` (first time: see "Applying the schema" in `BACKEND.md`). On 24 December 2026 the hosted project had everything up to `20261205000000_delete_account.sql`, but not live trips (`20261224000000`) or the vault rejoin fix (`20261224010000`).
2. **Render.** `SUPABASE_SERVICE_ROLE_KEY` must be set on `travyy-api`, or deleting an account fails.
3. **Sign-in.** In Supabase › Authentication › URL Configuration, `travyy://auth-callback` must be in Redirect URLs. In Google Cloud, the OAuth consent screen must be published ("In production"), or only listed test users get in. See `BACKEND.md`.
4. **Contact email.** Set `EXPO_PUBLIC_CONTACT_EMAIL` in the `production` profile of `eas.json` and in Netlify. Play requires a privacy contact in the policy.
5. **Website.** Deploy it, so `/privacy` and `/delete-account` are live (`DEPLOY_WEB.md`).

## Build and send

1. In Play Console, create the app: name Travyy, type App, Free.
2. `npx eas-cli@latest build --profile production --platform android`
3. Create a Google service account key and give it to EAS ([Expo's steps](https://docs.expo.dev/submit/android/)), then `npx eas-cli@latest submit --profile production --platform android`. It goes to the closed testing track ("alpha") as a draft, so nothing reaches testers until you roll it out. Or upload the `.aab` by hand under Test and release › Closed testing.
4. **Links that open the app.** Copy the SHA-256 of the *app signing key* from Play Console › Test and release › App integrity into a new `app.travyy` entry in `public/.well-known/assetlinks.json`, and deploy the website. Until then shared links open in the browser.
5. Add testers by email list or Google Group, roll the release out, and send them the opt-in link.

## On a phone

The verify skill (`.claude/skills/verify`) covers sign-in, saving and sharing in the web build. Once per release, on the installed app:

- sign in with a Google account that isn't on the consent screen's test list
- the map draws, and "near me" asks for location only when tapped
- share a reel from Instagram to Travyy
- a trip invite sent to a second phone joins it to the same trip
- a shared trip link opens the app, not the browser
- Profile › Delete account works with a throwaway account

## Play Console answers

**Privacy policy:** `https://travyy.netlify.app/privacy`
**Account deletion URL:** `https://travyy.netlify.app/delete-account`
**Ads:** none. **Category:** Travel & Local. **Target age:** 18 and over is simplest; the policy rules out under-13s.
**App access:** restricted. "Tap Continue with Google and sign in with this account", plus the reviewer account's email and password. Turn off 2-step verification on it.

**Data safety.** All of it is encrypted in transit, and people can ask for deletion. Nothing is sold or used for ads.

| Data | Why | Notes |
|---|---|---|
| Name, email address, user ID | Account | From Google sign-in; username and bio are optional |
| Approximate location | App functionality | Only when searching for a place, rounded to about 10 km, sent to OpenStreetMap. Not stored. Optional |
| Other financial info | App functionality | Trip costs people type in. Optional |
| Other user-generated content | App functionality | Saved places, notes, vaults, trips |
| App interactions | App functionality | The monthly count of AI imports. Also analytics if `EXPO_PUBLIC_POSTHOG_KEY` is ever set (it isn't now) |

Precise location stays on the phone, except the point of a pin someone drops, which is looked up on OpenStreetMap.

## Store listing

**Short description** (80 characters at most)

> Save spots from reels, plan trips day by day and split the costs with friends.

**Full description**

> Travyy is the group trip app, from the reel in the group chat to the last rupee settled.
>
> SAVE SPOTS FROM ANYWHERE
> Share an Instagram Reel, TikTok, YouTube or Google Maps link to Travyy. It looks for the places mentioned, you check them, and they land on your map.
>
> TURN PINS INTO A PLAN
> Pick a city and how many days. Travyy groups your spots by neighbourhood and puts each day in walking order. Move stops around until it's right, then send the whole trip as a link that opens on a map.
>
> COLLECT PLACES TOGETHER
> Make vaults like "Cafés to try" or "Goa weekend", and invite friends to add their own.
>
> SPLIT THE COSTS
> Log who paid for what, in any currency, and see who owes whom.
>
> Saving spots, sharing trips and splitting costs are free without limits. The free plan includes one planned trip and 15 AI imports a month.

**Graphics:** icon `public/icon-512.png`, feature graphic `docs/play/feature-graphic.png`. Play also needs at least two phone screenshots, taken on a phone so the map shows.
