/**
 * Link previews for shared Travyy links (Netlify Edge Function, runs before the page is served).
 *
 * The web app is one page, so every link would otherwise preview as "Travyy: plan the trip
 * together" with an icon. Shared vaults and trips carry their whole content in the link
 * (`?d=…`, see src/features/places/vaultLink.ts and src/features/trips/shareLink.ts), so the
 * preview can name what was shared, "🏖️ Goa weekend · 12 spots in Goa", without a database.
 * The picture is one per kind of link, drawn by scripts/make-link-previews.js.
 *
 * Self-contained on purpose: Netlify runs it on Deno, and Jest tests it as plain TypeScript.
 */

export interface LinkPreview {
  title: string;
  description: string;
  /** Path of the picture, e.g. /og/vault.png. */
  image: string;
}

const DEFAULT_PREVIEW: LinkPreview = {
  title: 'Travyy: plan the trip together',
  description: 'Save spots from reels, plan the days together and split the costs. Free, no account needed.',
  image: '/og/default.png',
};

const MAX_TITLE = 90;

/** What a link should preview as. Anything unreadable falls back to a preview for its kind. */
export function previewFor(url: URL): LinkPreview {
  const profile = /^\/@([a-z0-9._]{3,20})$/i.exec(decodeURIComponent(url.pathname.replace(/\/+$/, '')));
  if (profile) {
    const username = profile[1].toLowerCase();
    return {
      title: `@${username} on Travyy`,
      description: `See where @${username} saves spots and plans trips. Save spots from reels, plan with friends.`,
      image: '/og/default.png',
    };
  }
  switch (url.pathname.replace(/\/+$/, '')) {
    case '/shared-vault':
      return vaultPreview(readLinkData(url.searchParams.get('d')));
    case '/shared':
      return tripPreview(readLinkData(url.searchParams.get('d')));
    case '/join-vault':
      return {
        title: 'Join my vault on Travyy',
        description: 'Save spots together and see them all on one map. Tap to join.',
        image: '/og/invite.png',
      };
    case '/join-trip':
      return {
        title: 'Join my trip on Travyy',
        description: 'See the plan on a map and follow it as it changes. Tap to join.',
        image: '/og/trip.png',
      };
    default:
      return DEFAULT_PREVIEW;
  }
}

function vaultPreview(data: unknown): LinkPreview {
  const fallback = {
    title: 'A vault of spots, shared on Travyy',
    description: 'Open it on a map and save it to your own Travyy.',
    image: '/og/vault.png',
  };
  if (!isRecord(data) || !Array.isArray(data.p)) return fallback;
  const name = text(data.n);
  if (!name) return fallback;
  const emoji = text(data.e);
  const spots = data.p.length;
  const cities = Array.isArray(data.c)
    ? data.c.map((c) => (Array.isArray(c) ? text(c[0]) : undefined)).filter((c): c is string => !!c)
    : [];
  return {
    title: clip(`${emoji ? `${emoji} ` : ''}${name}`),
    description: `${plural(spots, 'spot')}${where(cities)}, shared on Travyy. Open it on a map and save it to yours.`,
    image: '/og/vault.png',
  };
}

function tripPreview(data: unknown): LinkPreview {
  const fallback = {
    title: 'A trip plan, shared on Travyy',
    description: 'See every stop on a map, add it to your own trip, and split the costs.',
    image: '/og/trip.png',
  };
  if (!isRecord(data) || !Array.isArray(data.d)) return fallback;
  const name = text(data.n);
  if (!name) return fallback;
  const days = data.d.length;
  const stops = data.d.reduce((sum: number, day) => sum + (Array.isArray(day) ? day.length : 0), 0);
  const city = text(data.c);
  return {
    title: clip(name),
    description: `${plural(days, 'day')}, ${plural(stops, 'stop')}${where(city ? [city] : [])}. See the plan on a map and split the costs together.`,
    image: '/og/trip.png',
  };
}

/** The page with its preview tags replaced. `origin` makes the picture's address absolute. */
export function withPreview(html: string, preview: LinkPreview, pageUrl: URL): string {
  const image = new URL(preview.image, pageUrl.origin).toString();
  const tags = [
    meta('og:type', 'website'),
    meta('og:site_name', 'Travyy'),
    meta('og:title', preview.title),
    meta('og:description', preview.description),
    meta('og:url', pageUrl.toString()),
    meta('og:image', image),
    meta('og:image:width', '1200'),
    meta('og:image:height', '630'),
    meta('og:image:alt', preview.title),
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="description" content="${escape(preview.description)}" />`,
  ].join('\n    ');
  return html
    .replace(/<meta\s+property="og:[^"]*"[\s\S]*?\/>\s*/g, '')
    .replace(/<meta\s+name="(?:description|twitter:card)"[\s\S]*?\/>\s*/g, '')
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escape(preview.title)}</title>`)
    .replace('</head>', `    ${tags}\n  </head>`);
}

export default async function linkPreview(
  request: Request,
  context: { next: () => Promise<Response> },
): Promise<Response> {
  const response = await context.next();
  if (!response.headers.get('content-type')?.includes('text/html')) return response;
  const url = new URL(request.url);
  const html = withPreview(await response.text(), previewFor(url), url);
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(html, { status: response.status, headers });
}

export const config = { path: ['/', '/shared-vault', '/shared', '/join-vault', '/join-trip', '/@*'] };

// ---------------------------------------------------------------------------------------------

/** base64url JSON, as the app writes it. Undefined for anything else. */
function readLinkData(encoded: string | null): unknown {
  if (!encoded || encoded.length > 20_000 || !/^[A-Za-z0-9_-]+$/.test(encoded)) return undefined;
  try {
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A short single line of text, or undefined. Control characters are dropped. */
function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const clean = value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean ? clean.slice(0, 120) : undefined;
}

const clip = (s: string) => (s.length > MAX_TITLE ? `${s.slice(0, MAX_TITLE - 1)}…` : s);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function where(cities: string[]): string {
  const unique = [...new Set(cities)];
  if (unique.length === 0) return '';
  if (unique.length === 1) return ` in ${unique[0]}`;
  if (unique.length === 2) return ` in ${unique[0]} and ${unique[1]}`;
  return ` in ${unique[0]}, ${unique[1]} and ${plural(unique.length - 2, 'more place')}`;
}

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const meta = (property: string, content: string) =>
  `<meta property="${property}" content="${escape(content)}" />`;
