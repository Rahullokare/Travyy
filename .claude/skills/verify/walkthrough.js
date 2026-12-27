/* eslint-env node */
/**
 * Walks through Travyy the way a tester would, on the real production web bundle at phone size:
 * sign in with Google, save a place, plan a trip, share it, and open the link as a friend.
 *
 * Nothing leaves this computer. Google, Supabase and OpenStreetMap are answered by the stand-ins
 * below, so it needs no account and writes nothing to the hosted project. A request to any other
 * host fails the run: it means the app started sending something somewhere new.
 *
 *   node .claude/skills/verify/walkthrough.js [--skip-build] [--shots <folder>]
 *
 * To cover a new flow, add a `step(...)` to `main`.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const DIST = path.join(os.tmpdir(), 'travyy-verify-web');
const SUPABASE = 'https://supabase.verify.test';
const API = 'https://api.verify.test';
const arg = (name) =>
  process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const SHOTS = path.resolve(arg('--shots') ?? path.join(os.tmpdir(), 'travyy-verify-shots'));

function loadPlaywright() {
  try {
    return require('playwright');
  } catch {
    console.error(
      'Playwright is missing. Run: npm install --no-save playwright && npx playwright install chromium',
    );
    process.exit(2);
  }
}

function build() {
  console.log('Building the web app…');
  execFileSync('npx', ['expo', 'export', '--platform', 'web', '--output-dir', DIST, '--clear'], {
    cwd: ROOT,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      // A developer's .env.local must not point the walkthrough at the hosted project.
      EXPO_NO_DOTENV: '1',
      EXPO_NO_TELEMETRY: '1',
      APP_VARIANT: 'production',
      EXPO_PUBLIC_API_URL: API,
      EXPO_PUBLIC_SUPABASE_URL: SUPABASE,
      EXPO_PUBLIC_SUPABASE_ANON_KEY: 'verify-anon-key-not-a-real-key',
    },
  });
}

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
};

/** Serves the build as Netlify does: real files first, index.html for every other path. */
function serve() {
  const server = http.createServer((req, res) => {
    const wanted = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const isFile =
      wanted.startsWith(DIST + path.sep) && fs.existsSync(wanted) && fs.statSync(wanted).isFile();
    const file = isFile ? wanted : path.join(DIST, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const PLACES = [
  { name: 'Baga Beach', lat: 15.5553, lon: 73.7517, category: 'natural', type: 'beach' },
  { name: 'Fort Aguada', lat: 15.4925, lon: 73.7737, category: 'tourism', type: 'attraction' },
];
/** Saved later, for the vault: another town, too far from the first two for the same day. */
const FAR_PLACES = [
  { name: 'Palolem Beach', lat: 15.01, lon: 74.0232, category: 'natural', type: 'beach', city: 'Canacona' },
];
const hit = (p) => ({
  ...p,
  display_name: `${p.name}, ${p.city ?? 'Goa'}, India`,
  importance: 0.5,
  address: { city: p.city ?? 'Goa', country: 'India', country_code: 'in' },
});

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function sessionFor(id) {
  const user = {
    id,
    aud: 'authenticated',
    role: 'authenticated',
    email: 'tester@example.com',
    app_metadata: { provider: 'google' },
    user_metadata: { full_name: 'Test Traveller' },
    created_at: '2026-01-01T00:00:00Z',
  };
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, exp, role: user.role })}.c2ln`,
    refresh_token: 'verify-refresh',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: exp,
    user,
  };
}

const INVITE = '00000000-0000-4000-8000-0000000000ff';

/**
 * Just enough of the database for people to plan one trip together. The real rules are SQL, tested
 * in supabase/tests/live-trips.test.ts.
 */
function makeDatabase() {
  const trips = new Map();
  let clock = Date.now();
  const mayRead = (trip, user) => trip.row.owner_id === user || trip.guests.has(user);
  const visible = (user) => [...trips.values()].filter((t) => mayRead(t, user));
  return {
    /** The answer to a call, or undefined when it isn't about trips. */
    answer(user, name, body, query) {
      const invited = () => [...trips.values()].find((t) => t.shared);
      switch (name) {
        case 'rpc/save_trips':
          for (const { stops, removed: _removed, ...trip } of body.payload) {
            const old = trips.get(trip.id);
            const at = new Date((clock += 1000)).toISOString();
            trips.set(trip.id, {
              guests: old?.guests ?? new Set(),
              shared: old?.shared ?? false,
              row: {
                ...trip,
                owner_id: old?.row.owner_id ?? user,
                currency: null,
                updated_at: at,
                deleted_at: null,
              },
              stops: stops.map((s) => ({ ...s, id: s.place_id, trip_id: trip.id })),
            });
          }
          return [];
        case 'rpc/my_shared_trips':
          return visible(user)
            .filter((t) => t.shared)
            .map((t) => ({
              trip_id: t.row.id,
              role: t.row.owner_id === user ? 'owner' : 'editor',
              people: 1 + t.guests.size,
            }));
        case 'rpc/trip_invite_link':
          trips.get(body.trip).shared = true;
          return INVITE;
        case 'rpc/trip_invite': {
          const t = invited();
          if (!t || body.invite !== INVITE) return [];
          const you = t.row.owner_id === user ? 'owner' : t.guests.has(user) ? 'editor' : null;
          return [
            {
              trip_id: you && t.row.id,
              name: t.row.name,
              city: t.row.city,
              days: t.row.day_count,
              stops: t.stops.length,
              people: 1 + t.guests.size,
              owner_name: 'Asha',
              owner_username: null,
              role: 'editor',
              you,
              names: [],
            },
          ];
        }
        case 'rpc/join_trip':
          invited().guests.add(user);
          return invited().row.id;
        case 'rpc/trip_changed_at':
          return trips.get(body.trip)?.row.updated_at ?? null;
        case 'trips':
          return visible(user).map((t) => t.row);
        case 'trip_stops':
          return visible(user)
            .flatMap((t) => t.stops)
            .filter((s) => query.get('trip_id')?.includes(s.trip_id) ?? true);
      }
    },
  };
}

/** Answers every outside request, and remembers what the app tried to store and where it went. */
async function standIns(context, origin, user, database) {
  const seen = { writes: [], unexpected: [], errors: [], deleted: false };
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': '*',
  };
  await context.route(
    (url) => url.origin !== origin && url.protocol.startsWith('http'),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const json = (body, status = 200) => route.fulfill({ status, headers: cors, json: body });
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });

      if (url.origin === SUPABASE) {
        if (url.pathname === '/auth/v1/settings') return json({ external: { google: true } });
        if (url.pathname === '/auth/v1/authorize') {
          // Google's page, skipped: straight back to the app with a one-time code.
          const back = new URL(url.searchParams.get('redirect_to'));
          back.searchParams.set('code', 'verify-code');
          return route.fulfill({ status: 302, headers: { Location: back.href } });
        }
        if (url.pathname === '/auth/v1/token') return json(sessionFor(user));
        if (url.pathname.startsWith('/auth/v1/')) return json({});
        if (url.pathname.startsWith('/rest/v1/')) {
          if (request.method() !== 'GET')
            seen.writes.push({ to: url.pathname.slice('/rest/v1/'.length), body: request.postData() ?? '' });
          const name = url.pathname.slice('/rest/v1/'.length);
          const who = request.headers().authorization?.includes('.c2ln') ? user : undefined;
          const reads = request.method() === 'GET' || name.startsWith('rpc/');
          const body = request.method() === 'GET' ? undefined : (request.postDataJSON() ?? {});
          return json((reads && database.answer(who, name, body, url.searchParams)) ?? []);
        }
      }
      if (url.origin === API) {
        if (url.pathname === '/health') return json({ ok: true, ai: false });
        if (url.pathname === '/account/delete') {
          seen.deleted = !!request.headers().authorization;
          return json({ ok: true });
        }
      }
      if (url.hostname === 'nominatim.openstreetmap.org') {
        if (url.pathname === '/search') {
          const q = url.searchParams.get('q').toLowerCase();
          return json([...PLACES, ...FAR_PLACES].filter((p) => p.name.toLowerCase().includes(q)).map(hit));
        }
        const at = [...PLACES, ...FAR_PLACES].find(
          (p) => Math.abs(p.lat - Number(url.searchParams.get('lat'))) < 0.001,
        );
        return json(at ? hit(at) : { error: 'Unable to geocode' });
      }
      if (url.hostname === 'tiles.openfreemap.org') return json({ version: 8, sources: {}, layers: [] });
      if (url.hostname === 'en.wikipedia.org') return json({ query: { pages: [] } });
      seen.unexpected.push(`${request.method()} ${url.origin}${url.pathname}`);
      return route.abort();
    },
  );
  context.on('weberror', (e) => seen.errors.push(e.error().stack ?? String(e.error())));
  return seen;
}

async function main() {
  const { chromium } = loadPlaywright();
  if (!process.argv.includes('--skip-build')) build();
  fs.mkdirSync(SHOTS, { recursive: true });
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const phone = { viewport: { width: 412, height: 915 }, locale: 'en-IN', timezoneId: 'Asia/Kolkata' };
  const database = makeDatabase();
  let page;
  let count = 0;

  const step = async (name, run) => {
    count += 1;
    const shot = path.join(
      SHOTS,
      `${String(count).padStart(2, '0')}-${name.replace(/\W+/g, '-').toLowerCase()}.png`,
    );
    try {
      await run();
      await page.screenshot({ path: shot });
      console.log(`ok    ${name}`);
    } catch (error) {
      await page.screenshot({ path: shot }).catch(() => {});
      console.error(`FAIL  ${name}\n      at ${page.url()}\n      screenshot ${shot}`);
      throw error;
    }
  };
  /** A new person on a new phone. Shared text lands in `window.__shared` instead of a share sheet. */
  const newPhone = async (person) => {
    const context = await browser.newContext(phone);
    context.setDefaultTimeout(15_000);
    await context.addInitScript(() => {
      navigator.share = async (data) => void (window.__shared = data);
    });
    const seen = await standIns(context, origin, `00000000-0000-4000-8000-00000000000${person}`, database);
    page = await context.newPage();
    seen.page = page;
    page.on('dialog', (dialog) => dialog.accept());
    return seen;
  };
  // Screens underneath a modal stay in the page, so only look at what is on screen.
  const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).last();
  const text = (value) => page.getByText(value).filter({ visible: true }).last();
  const signIn = async () => {
    await page.getByTestId('google-sign-in').filter({ visible: true }).click();
    await page.waitForURL((url) => url.pathname === '/');
  };
  const until = async (what, test) => {
    for (const end = Date.now() + 15_000; !test(); await page.waitForTimeout(100))
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
  };
  const clean = (seen) => {
    if (seen.errors.length) throw new Error(`Uncaught error in the app: ${seen.errors[0]}`);
    if (seen.unexpected.length)
      throw new Error(`Requests to services nobody expected: ${[...new Set(seen.unexpected)].join(', ')}`);
  };

  try {
    const mine = await newPhone(1);
    let link;
    let invite;

    await step('First launch shows the intro', async () => {
      await page.goto(origin);
      await text('Every reel becomes a pin').waitFor();
      await button('Skip').click();
      await button('Get started').click();
      await text('Your map starts here').waitFor();
    });
    await step('Sign in with Google', async () => {
      await signIn();
      await text('To visit').waitFor();
    });
    const save = (place) =>
      step(`Save ${place.name}`, async () => {
        await page.goto(`${origin}/search-place`);
        await page.getByLabel('Place to search for').fill(place.name);
        await button('Search').click();
        await button(place.name).click();
        await text(`In ${place.city ?? 'Goa'}, India`).waitFor();
        await button('Save spot').click();
        await page.waitForURL(/\/place\//);
        await text(place.name).waitFor();
        await until(`${place.name} to be backed up`, () =>
          mine.writes.some((w) => w.to === 'places' && w.body.includes(place.name)),
        );
      });
    for (const place of PLACES) await save(place);
    await step('Plan a trip', async () => {
      await page.goto(`${origin}/trip/new`);
      await button(/^Build my \d+-day plan$/).click();
      await page.waitForURL(/\/trip\/[0-9a-f-]{36}/);
      await text('Fort Aguada').or(text('Baga Beach')).first().waitFor();
      await until('the trip to be backed up', () =>
        mine.writes.some((w) => w.to === 'rpc/save_trips' && w.body.includes('Goa getaway')),
      );
    });
    await step('Share a copy of the trip', async () => {
      await button('Share trip').click();
      await button('Share a copy').click();
      const shared = await page.waitForFunction(() => window.__shared).then((h) => h.jsonValue());
      link = /https?:\/\/\S+\/shared\?d=\S+/.exec(shared.text)?.[0];
      if (!link) throw new Error(`No link in what was shared: ${shared.text}`);
      for (const p of PLACES)
        if (!shared.text.includes(p.name)) throw new Error(`${p.name} is not in the text`);
    });
    await step('Invite friends to plan it together', async () => {
      await page.evaluate(() => delete window.__shared);
      await button('Send invite link').click();
      const shared = await page.waitForFunction(() => window.__shared).then((h) => h.jsonValue());
      invite = /https?:\/\/\S+\/join-trip\?t=\S+/.exec(shared.text)?.[0];
      if (!invite) throw new Error(`No invite in what was shared: ${shared.text}`);
      await button('See who’s on this trip').waitFor();
    });
    await step('A second trip is not blocked while nothing is for sale', async () => {
      await page.goto(`${origin}/trips`);
      await button('Plan another trip').click();
      await page.waitForURL(/\/trip\/new/);
      await button(/^Build my \d+-day plan$/).waitFor();
    });
    await step('Plans show no price while nothing is for sale', async () => {
      await page.goto(`${origin}/paywall?reason=trip`);
      await text('Paid plans aren’t open yet').waitFor();
      if (/[₹$]\d/.test(await page.locator('body').innerText())) throw new Error('A price is shown');
    });
    clean(mine);

    const friends = await newPhone(2);
    await step('A friend opens the link signed out', async () => {
      await page.goto(origin + link.slice(new URL(link).origin.length));
      await text('Goa getaway').waitFor();
      for (const p of PLACES) await text(p.name).waitFor();
    });
    await step('The friend adds the trip and signs in', async () => {
      await button('Add to my Travyy').click();
      await signIn();
    });
    await step('The trip is in the friend’s Travyy', async () => {
      await page.goto(`${origin}/trips`);
      await text('Goa getaway').click();
      await page.waitForURL(/\/trip\/[0-9a-f-]{36}/);
      await text('Fort Aguada').or(text('Baga Beach')).first().waitFor();
    });
    clean(friends);

    const guest = await newPhone(3);
    await step('A guest opens the live trip invite signed out', async () => {
      await page.goto(origin + invite.slice(new URL(invite).origin.length));
      await text('Goa getaway').waitFor();
      await text(/Asha invited you/).waitFor();
      await button('Sign in to join').click();
      await page.getByTestId('google-sign-in').filter({ visible: true }).click();
      await button('Join trip').waitFor();
    });
    await step('The guest joins and sees the plan', async () => {
      await button('Join trip').click();
      await page.waitForURL(/\/trip\/[0-9a-f-]{36}/);
      for (const p of PLACES) await text(p.name).waitFor();
    });
    await step('A stop the guest removes goes to the group', async () => {
      await button('Edit day plan').click();
      await button(/^Remove Baga Beach/).click();
      await until('the change to be sent', () =>
        guest.writes.some((w) => w.to === 'rpc/save_trips' && !w.body.includes('Baga Beach')),
      );
    });
    clean(guest);
    page = mine.page;
    await step('The organiser sees the guest’s change', async () => {
      await page.bringToFront();
      await page.goto(`${origin}/trips`);
      await text('Goa getaway').click();
      await text('Day 1 · 1 stop').waitFor();
    });
    for (const place of FAR_PLACES) await save(place);
    await step('Fill a vault', async () => {
      await page.goto(`${origin}/vaults/new`);
      await page.getByLabel('Name').fill('Beach week');
      await button('Create vault').click();
      await button('Add spots').click();
      for (const p of [...PLACES, ...FAR_PLACES])
        await page.getByRole('checkbox', { name: p.name }).filter({ visible: true }).click();
      await button('Add 3 spots').click();
      await button('Plan my 2-day trip').waitFor();
    });
    await step('One tap plans the vault, a day for each town', async () => {
      await button('Plan my 2-day trip').click();
      await page.waitForURL(/\/trip\/[0-9a-f-]{36}/);
      await text('Day 1 · 2 stops').waitFor();
      await button('Day 2').click();
      await text('Palolem Beach').waitFor();
      await until('the trip to be backed up', () =>
        mine.writes.some((w) => w.to === 'rpc/save_trips' && w.body.includes('Beach week')),
      );
    });
    await step('Back in the vault, the button opens that trip', async () => {
      await page.goBack();
      await button('Open my trip').click();
      await text('Day 1 · 2 stops').waitFor();
    });
    clean(mine);

    // What Google Play's reviewers open in a browser, without the app.
    const visitor = await newPhone(4);
    await step('The privacy policy is public', async () => {
      await page.goto(`${origin}/privacy`);
      await text('Privacy policy').waitFor();
      await text('Your location').waitFor();
    });
    await step('An account can be deleted from the web page', async () => {
      await page.goto(`${origin}/delete-account`);
      await text('Delete your Travyy account').waitFor();
      await page.getByTestId('google-sign-in').click();
      await button('Delete my account').click();
      await text('Your account is deleted, and everything in it is gone.').waitFor();
      if (!visitor.deleted) throw new Error('The server was not asked to delete the account');
    });
    clean(visitor);

    console.log(`\nWalkthrough passed. Screenshots: ${SHOTS}`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
