# Plan: people, profiles, following and the Travel Card

_Written 2 December 2026. Phases are ordered so each one ships and is tested on its own._

**Status:** Phase 0 built (2 December 2026): Appearance setting, light by default (Profile →
Appearance; `appearance` in the app store); a night map recoloured to match the app
(`scripts/make-dark-map.js`); link previews for vault, trip and invite links
(`netlify/edge-functions/link-preview.ts`, pictures from `scripts/make-link-previews.js`).

## 1. What we're building, and why

Five asks, one idea: **Travyy becomes a place where people are visible.** Today a shared vault shows
"3 people" and nothing else; the profile is a stats page only its owner sees.

| Ask | What it becomes |
|---|---|
| Vault sharing works properly, and everyone sees who joined | A vault has **people**: faces, names, who added which spot, who joined when |
| Usernames and following (glide has these) | An **identity** (`@username`) and a **follow graph**, with private accounts, blocking and reporting from day one |
| A profile worth looking at | A profile that's **for other people**: your Travel Card, your public vaults, your countries |
| A shareable "travel personality", like Spotify Wrapped | The **Travel Card**: an image made for Instagram Stories and WhatsApp, plus a year-end **Recap** |
| Light mode by default, dark mode that also looks right | An **Appearance** setting (Light default · Dark · System) and a dark-mode pass |

### What glide has today (checked on a phone, 2 December 2026)

| Where | What glide does |
|---|---|
| **Profile** | `@username` header with Share, Edit and Settings. A ticket-style card: photo, name, @username, Followers / Following, then All saves · Visited · Favourites. Below that, a grid of vaults |
| **Share profile** | Link `app.justglide.ai/@username` and a polaroid-style card: initial or photo, handwritten name, Countries · Saves · Visited. Copy link or share |
| **Followers** | Two tabs (followers / following). The empty state is "No followers yet", with no way to find people |
| **Edit profile** | Photo, name, username ("5 changes in 30 minutes"), bio, gender, birthday |
| **Settings** | Notifications, blocked users, appearance, support, "talk to the founders", invite friends |
| **Vaults list** | Filters All / Mine / Invited. Shared vaults show an avatar stack. A bell for notifications |
| **Shared vault** | An avatar stack by the place count; a "0/12 visited" progress bar. Each spot has like / visited / note, **"Added by @Alpha"** and an emoji reaction |
| **Members** | Owner badge, "You", a leave button, and "View member changes" |
| **Vault settings** | Mute, Add to, Leave, an activity log, the member list |
| **Activity log** | By day: "joined the vault", "updated the shared notes", one line **per spot added** |

**What this means for the plan:**
- **The vault-people part of Phase 2 is the baseline,** not a differentiator. glide already has members
  with roles, "added by", leave, an activity log and mute.
- **The gaps to beat:**
  - **A share card with nothing to say.** glide's card is three counts. Ours carries a persona and an
    evidence line, which is the reason to post it.
  - **Finding people.** Their followers screen has no search or suggestions, so following goes nowhere.
    Ours: search, "people in your vaults", and contacts later.
  - **A noisy activity log.** One row per spot. Ours batches ("Priya added 7 spots").
  - **Reactions with no point.** Reactions on spots are there, but nothing turns them into a decision.
    Ours: votes that feed the trip planner ("4 of 5 want this").
  - **Nothing after the vault.** No trip, no split.
- **Smaller things to copy:**
  - Owner / You badges.
  - The visited progress bar on a vault.
  - Mine / Invited filters on the vaults list.
  - Per-vault mute.
  - Shared notes on a vault.
- **What we won't copy:** asking for gender and birthday (not needed, and a privacy cost), and username
  changes every few minutes (links break; we keep 30 days).

### Where we can beat glide (and Corner, Mapstr, Beli)

- **Follow a vault, not only a person.** Copying a vault (glide's "steal good taste", which we already
  ship) freezes it. Following a vault keeps it live: when a creator adds the new café to "Goa
  weekend", followers get it. Creators get a reason to keep vaults good; followers get a reason to
  come back.
- **Friends on the map, not in a feed.** Beli's lesson: a short feed beats doomscrolling. Ours is a
  map layer: "3 friends saved this" on a place, and a toggle that shows friends' public spots in the
  city you're in. Nobody in the reels-to-map category does this.
- **Social that ends in a trip.** A vault with friends turns into a plan and a split in two taps.
  That's our positioning (docs/RESEARCH.md §3), and no social places app has it.
- **A personality you'd post.** Category mix *and* behaviour ("you actually go" vs "the dreamer"),
  and later a rarity line ("only 6% of travellers are Night Owls"). Wrapped works because the card
  flatters identity and invites comparison (sources below).

## 2. Principles

1. **Saves stay private.** Nothing becomes public by accident. Only what someone puts in a public or
   shared vault is visible, and it's a copy (like `vault_spots` today), never a window into `places`.
2. **Every social table ships with its security tests**, in `supabase/tests/`, like everything since
   November. Row-level security is the product's privacy policy.
3. **Local-first stays.** Screens read local stores; social data that isn't yours (other people's
   profiles, the feed) is read through React Query with a cache, not synced into Zustand.
4. **Safety isn't a later phase.** Block, report and private accounts land with following. Apple
   (guideline 1.2) and Google both require them for user-generated content.
5. **Share cards are designed once and look the same in light and dark mode.** They're images.

## 3. Architecture

### 3.1 Identity: `profiles` grows up

```
profiles
  id            uuid  (= auth.users.id)
  username      citext unique, 3–20 chars, [a-z0-9._], not starting/ending with '.'
  display_name  text 1–80                       (exists)
  bio           text ≤ 160
  avatar_path   text  (Supabase Storage; generated avatar when null)
  home_city     text
  is_private    boolean default false
  stats         jsonb  (published by the phone: countries, cities, spots, visit rate, persona)
  created_at / updated_at
```

- **Claiming a username:** `claim_username(name)` checks the format and a reserved list (admin,
  travyy, support, …) and is case-insensitive. Rename at most once every 30 days, so links don't rot.
  `username_available(name)` for live checking while typing.
- **Who can read a profile:**
  - **A card** (username, name, avatar, bio, counts, persona): anyone signed in, unless you're
    blocked. Exposed through a `public_profiles` view that returns only these columns.
  - **Content** (public vaults, map): public account → anyone; private → approved followers.
  - **Today's rule** (people on a trip with you) stays, and gains **people in a vault with you**.
- **Stats are published by the phone,** because places are private on the server too. The phone
  computes aggregates (counts, persona) and writes `profiles.stats`. It's self-reported, which is
  fine for a vanity card, and nothing about individual places leaves the phone.

### 3.2 Vault people (the immediate gap)

Most of this exists: `vault_members (vault_id, user_id, joined_at)`, the owner in `vaults.user_id`,
`vault_spots.added_by`. Missing: reading names, and doing anything with them.

- `vault_people(vault)` (definer rights, checks `is_vault_member`) returns the owner and members with
  name, username, avatar, role and joined date. One call; no profile table exposure beyond that.
- **Roles:** add `role` to `vault_members`: `editor` (today's behaviour) or `viewer` (can see, can't
  add). The invite link carries the role. The owner can change roles and remove anyone; anyone can
  leave.
- **Who added what:** spot rows already store `added_by`; the vault screen shows the face on each
  spot and "Added by Priya · 2 days ago".
- **Invite by username,** not only by link: `vault_invites (vault_id, invitee, invited_by, role,
  status)`. The invitee sees it in their inbox and accepts. The link stays for people not on Travyy.
- **Live updates:** Supabase Realtime on `vault_spots` and `vault_members` for the vault on screen, so
  a friend's new spot appears without pulling to refresh. Sync stays the source of truth; Realtime
  just triggers it.

### 3.3 The follow graph

```
follows   (follower, followee, status: 'accepted' | 'pending', created_at)   pk (follower, followee)
blocks    (blocker, blocked, created_at)
reports   (reporter, subject_type, subject_id, reason, created_at)          server-read only
vault_follows (user_id, vault_id, created_at)
```

- **Following** a public account is immediate; a private one creates a `pending` request the other
  person approves. Blocking removes follows both ways and hides each from the other everywhere
  (profiles, vaults, search). Every read policy checks `not private.blocked_between(a, b)`.
- **Vault visibility:** `vaults.visibility`: `private` (default) · `shared` (people you invite; today's
  shared vaults) · `public` (on your profile, followable). Public vault spots are copies in
  `vault_spots`, the mechanism shared vaults already use, so making a vault public publishes a copy
  and keeps `places` private.
- **Following a vault** subscribes to its spots: they appear as a vault on your phone (read-only, like
  a `viewer` member), and you can copy any spot into your saves.
- **Counts** (followers, following, vault followers) live in columns kept by triggers, so profiles
  don't count rows on every view.
- **Search:** usernames and names by prefix (a `pg_trgm` index). No contact upload in v1: it's a
  privacy review in both stores, and username + share links get us started.

### 3.4 Activity and notifications

- **`activity`** (actor, verb, object, vault, created_at), written by database triggers: joined a vault,
  added spots to a vault, made a vault public, followed you. The profile shows "recent", the vault
  shows its own history, and the friends' feed (later) is a query over people you follow. That's
  fan-out on read, fine into the hundreds of thousands of users.
- **Push:** `push_tokens (user_id, token, platform)`; `expo-notifications` on the phone; the Node API
  sends through Expo's push service from a webhook on `activity` inserts. First notifications:
  someone joined your vault, a friend added spots, a follow request, a vault you follow changed.
  Batched ("Priya added 4 spots to Goa weekend"), never one per spot.

### 3.5 The Travel Card and Recap

**The persona engine** (`features/persona/`, pure functions, tested):
- **Primary type** from the category mix, as today: Food Pilgrim, Café Hopper, Night Owl, Culture
  Collector, Trail Chaser, Treasure Hunter, Stay Curator, Thrill Seeker, Explorer (no clear lead).
- **A behaviour modifier**, which is what makes it feel personal and not a horoscope:
  - **"who actually goes"**: visit rate above 30%;
  - **"the Dreamer"**: lots saved, little visited;
  - **"Globetrotter"**: five or more countries;
  - **"Local Legend"**: most saves in one city;
  - **"Squad Captain"**: trips with three or more people.
- **One line of evidence:** "42 cafés across 6 cities · 61% visited". Evidence is what makes people
  believe it and share it.
- **Rarity** ("only 6% are Night Owls"), once enough profiles publish stats: a nightly aggregate
  on the server, read by the card.

**The card itself:**
- Three formats, one React component tree: **Story** 1080×1920, **Square** 1080×1080, and the
  **link preview** 1200×630.
- Bold colour per persona, an illustration per type, the evidence line, and `travyy.app/@username`
  at the bottom. One design, independent of the app's theme.
- **Rendering:** the phone renders the component off-screen and captures it with
  `react-native-view-shot`. Sharing:
  1. the system share sheet (`expo-sharing`), which covers WhatsApp, Instagram, X and saving;
  2. later, "Share to Instagram Story" directly (`react-native-share`, needs a Facebook App ID and a
     development build).
- **Link previews:** a Netlify Edge Function serves `og:image` and `og:title` for `/@username`,
  `/shared-vault` and `/join-vault`, with the image drawn by `satori`, so a link pasted in WhatsApp
  shows the card, not a blank Travyy logo. This one change helps every link we already send.

**Moments to share** (the growth loop):
- **Always-on:** the card on your profile, with a share button.
- **Milestones:** first country, 10th city, a vault completed, a trip settled. Each is a small card
  offered once, never nagging.
- **Recap:** "Your 2026 in places", a five-screen story (spots saved, cities, top category, the place
  you saved most like it, persona) at the end of the year. Wrapped's lesson: once a year, everyone at
  once, makes it an event.

### 3.6 The profile, redesigned

```
┌───────────────────────────────┐
│ ⚙                     Share ↗ │   settings in the gear, not on the page
│ (avatar) Rahul Lokare         │
│ @rahul · Pune                 │
│ "Cafés first, sights later"   │
│ 128 followers · 96 following  │   [Edit profile] or [Follow] on someone else's
├───────────────────────────────┤
│ ███ TRAVEL CARD ███           │   persona hero, tap → share sheet
│ Café Hopper, who actually goes│
├───────────────────────────────┤
│ 🇮🇳 🇵🇹 🇹🇭 🇻🇳  6 countries  │   passport stamps row
│ 23 cities · 142 spots · 61% ◔ │
├───────────────────────────────┤
│ Vaults · Trips · Map          │   tabs: public vaults, trips, countries map
└───────────────────────────────┘
```

- **One component for every profile.** Your own profile and someone else's are the same screen: Edit
  vs Follow, and private content hidden from others.
- **Settings move to a screen:**
  - **Account:** name, username, email, sign out.
  - **Appearance:** Light · Dark · System.
  - **Plan** and **Backup status**.
  - **Privacy:** private account, who can invite me, blocked accounts.
  - **Reset**.
- **Public URL:** `/@username` on the web: the card, public vaults and "Open in Travyy".

### 3.7 Appearance: light by default

- **A setting:** `appearance: 'light' | 'dark' | 'system'` in the app store, **default `light`**.
- **ThemeProvider** follows the setting instead of the system, and calls `Appearance.setColorScheme`
  so native parts (tab bar, alerts, keyboard, status bar) match it.
- **The map style** follows the theme, not the system.
- **A dark-mode pass:**
  - **Every screen in both themes,** with screenshots as a checklist.
  - **Contrast:** check against WCAG AA on the text and pill tokens.
  - **Map pins and photo cards** on the dark map.
  - **The paywall and share screens.**

## 4. Phases

Each phase ends with tests (database security, store and sync, screens) and a build tested on a
phone.

| # | Phase | Ships | Size |
|---|---|---|---|
| **0** | **Appearance + link previews** | Light default and setting; dark pass; OG previews for vault and trip links (static image per link type) | ~1 week |
| **1** | **Identity** | Usernames (claim, check, rename rules), avatar (generated, then upload), bio, edit profile; profile read rules incl. vault-mates; `/@username` web page | ~1.5 weeks |
| **2** | **Vault people** | People list with faces, Owner/You badges and roles; "added by" on spots; remove person, change role, leave, mute; Mine/Shared filter; visited progress bar; batched activity log; invite by username + inbox; Realtime updates; push for joins and new spots. Later in the phase: votes on spots that feed the trip planner | ~2 weeks |
| **3** | **Profile + Travel Card v1** | New profile layout and settings screen; persona engine with modifiers and evidence; Story/Square card, share sheet; card in OG preview of `/@username` | ~2 weeks |
| **4** | **Following** | Follow/requests/private accounts; block and report (with an admin view); public vaults on profiles; follow a vault; user search; "friends saved this" on places | ~2.5 weeks |
| **5** | **Friends' map, feed, Recap** | Friends layer on the map; short activity feed; milestones; rarity; year-end Recap; direct Instagram Story share | ~3 weeks |

**Why this order:**
1. **Phases 0 and 1 first.** Phase 0 is cheap and improves every link already being sent today.
   Identity (1) is what every later phase displays.
2. **Vault people (2) before following.** It's the gap you asked about first, and it proves profiles,
   Realtime and push on a small, private audience before anything is public.
3. **The card (3) before following (4).** Sharing it brings people in; following gives them a reason
   to stay.

**The year-end option:** Recap season is December. If a 2026 Recap matters this year, a **lite
Recap** (card + three screens, built on the Phase 3 persona engine) could jump ahead after Phase 0.
Phase 1 would then move to January.

## 5. What to measure

| Phase | Metric | Target |
|---|---|---|
| 0 | Link opens per shared link (with previews vs without) | +25% |
| 1 | Signed-in users who claim a username | > 70% |
| 2 | Shared vaults with 3+ people | > 30% of shared vaults |
| 3 | Profiles that share their card at least once | > 15% |
| 3 | Installs attributed to `/@username` links | tracked from day one |
| 4 | Users following 3+ people within 7 days of signing up | > 40% |
| 5 | Weekly users who open a friend's spot | > 20% |

## 6. Risks

- **Privacy mistakes are the expensive kind.** Mitigations:
  - **Exact homes:** a saved "home" or a friend's flat must never be public by accident. Public
    vaults are opt-in per vault, and the publish screen shows what will be seen.
  - **Visit dates:** never public.
- **Store review:** UGC needs block, report, terms and a way to contact us. That ships in Phase 4,
  before public profiles go live.
- **Username squatting and abuse:** a reserved list, rename cooldown, reports, and the server can
  revoke a name.
- **Supabase free tier:**
  - Realtime and Storage (avatars) count against quotas.
  - Push and OG rendering add server work.
  - The paid tier (BACKEND.md, "first real users") comes before Phase 4's public launch.
- **Instagram Story sharing** needs a Facebook App ID and a native module, so it waits for Phase 5;
  the share sheet covers it until then.

## Sources

- [Spotify newsroom: Wrapped share cards](https://newsroom.spotify.com/tag/wrapped-campaign) ·
  [TechCrunch on Listening Personalities and direct sharing](https://techcrunch.com/?p=2449677) ·
  [UX Collective: why Wrapped is popular](https://uxdesign.cc/why-is-spotify-wrapped-so-popular-5c503e79a3ee) ·
  [ADMA: personal, shareable, no strings](https://adma.com.au/resources/personal-shareable-no-strings-attached-the-winning-formula-behind-spotify-wrapped)
- [Beli (Wikipedia)](https://en.wikipedia.org/wiki/Beli_(app)) ·
  [Food Network on Beli and Gen Z](https://www.foodnetwork.com/fn-dish/news/beli-app-trend) ·
  [Beli analysis](https://startupsignals.substack.com/p/beli-your-food-diary-and-dining-advisor)
- [corner (App Store)](https://apps.apple.com/app/id1668282277) ·
  [Mapstr (App Store)](https://apps.apple.com/us/app/mapstr-save-follow-places/id917288465)
- [glide (justglide.ai)](https://www.justglide.ai/) · glide's usernames and following couldn't be
  confirmed from public pages; see also docs/GLIDE_VAULT_RESEARCH.md
- [Sharing images to Instagram Stories from Expo](https://dev.to/bhatvikrant/a-step-by-step-guide-to-share-images-from-your-expo-react-native-app-to-instagram-stories-1feb) ·
  [Expo: captureRef / react-native-view-shot](https://docs.expo.dev/versions/v57.0.0/sdk/captureRef.md) ·
  [Expo blog: social sharing on Marathon](https://expo.dev/blog/how-we-promote-social-sharing-on-marathon-with-expo)
