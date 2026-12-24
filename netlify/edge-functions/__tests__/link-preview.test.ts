import { describe, expect, it } from '@jest/globals';
import type { Place, Trip } from '@/domain/models';
import { vaultShareUrl } from '@/features/places/vaultLink';
import { tripShareUrl } from '@/features/trips/shareLink';
import linkPreview, { previewFor, withPreview } from '../link-preview';

const BASE = 'https://travyy.netlify.app';

const place = (id: string, name: string, city: string): Place => ({
  id,
  name,
  lat: 15.5,
  lng: 73.8,
  city,
  country: 'India',
  category: 'food',
  sourcePlatform: 'manual',
  savedAt: 1,
});

const PAGE = `<!doctype html><html><head>
    <title>Travyy</title>
    <meta name="description" content="old" />
    <meta property="og:title" content="Travyy: plan the trip together" />
    <meta
      property="og:description"
      content="old"
    />
    <meta property="og:image" content="/og/default.png" />
  </head><body></body></html>`;

describe('previewFor', () => {
  it('names a shared vault from the link itself', () => {
    const places = [
      place('a', 'Thalassa', 'Goa'),
      place('b', 'Baga Beach', 'Goa'),
      place('c', 'Vaishali', 'Pune'),
    ];
    const url = new URL(vaultShareUrl({ name: 'Goa weekend', emoji: '🏖️' }, places, BASE)!);
    expect(previewFor(url)).toEqual({
      title: '🏖️ Goa weekend',
      description: '3 spots in Goa and Pune, shared on Travyy. Open it on a map and save it to yours.',
      image: '/og/vault.png',
    });
  });

  it('names a shared trip from the link itself', () => {
    const places = [
      place('a', 'Thalassa', 'Goa'),
      place('b', 'Baga Beach', 'Goa'),
      place('c', 'Fort', 'Goa'),
    ];
    const trip: Trip = {
      id: 't',
      name: 'Goa in March',
      city: 'Goa',
      createdAt: 1,
      days: [
        { day: 1, placeIds: ['a', 'b'] },
        { day: 2, placeIds: ['c'] },
      ],
    };
    const url = new URL(tripShareUrl(trip, new Map(places.map((p) => [p.id, p])), BASE)!);
    const preview = previewFor(url);
    expect(preview.title).toBe('Goa in March');
    expect(preview.description).toMatch(/^2 days, 3 stops in Goa\./);
    expect(preview.image).toBe('/og/trip.png');
  });

  it('falls back to a preview for the kind of link when the data is unreadable', () => {
    expect(previewFor(new URL(`${BASE}/shared-vault?d=not*base64`)).title).toBe(
      'A vault of spots, shared on Travyy',
    );
    expect(previewFor(new URL(`${BASE}/shared?d=e30`)).title).toBe('A trip plan, shared on Travyy');
    expect(previewFor(new URL(`${BASE}/join-vault?t=abc`)).image).toBe('/og/invite.png');
    expect(previewFor(new URL(`${BASE}/join-trip?t=abc`)).title).toBe('Join my trip on Travyy');
    expect(previewFor(new URL(`${BASE}/`)).image).toBe('/og/default.png');
  });

  it('names a profile from its link', () => {
    expect(previewFor(new URL(`${BASE}/@Asha.K`)).title).toBe('@asha.k on Travyy');
    expect(previewFor(new URL(`${BASE}/%40asha`)).title).toBe('@asha on Travyy');
    expect(previewFor(new URL(`${BASE}/@<script>`)).title).toBe('Travyy: plan the trip together');
  });
});

describe('withPreview', () => {
  it('replaces the preview tags, escapes names and makes the picture address absolute', () => {
    const html = withPreview(
      PAGE,
      { title: 'Tom & "Jerry" <3', description: 'x', image: '/og/vault.png' },
      new URL(`${BASE}/shared-vault?d=abc`),
    );
    expect(html).toContain('<title>Tom &amp; &quot;Jerry&quot; &lt;3</title>');
    expect(html).toContain('<meta property="og:image" content="https://travyy.netlify.app/og/vault.png" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html.match(/property="og:title"/g)).toHaveLength(1);
    expect(html.match(/property="og:description"/g)).toHaveLength(1);
    expect(html.match(/name="description"/g)).toHaveLength(1);
    expect(html).not.toContain('content="old"');
  });
});

describe('linkPreview (edge function)', () => {
  it('rewrites pages and leaves everything else alone', async () => {
    const page = new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    const res = await linkPreview(new Request(`${BASE}/join-vault?t=x`), { next: async () => page });
    expect(await res.text()).toContain('Join my vault on Travyy');

    const image = new Response('png', { headers: { 'content-type': 'image/png' } });
    const passed = await linkPreview(new Request(`${BASE}/og/vault.png`), { next: async () => image });
    expect(passed).toBe(image);
  });
});
