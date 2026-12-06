import { describe, expect, it } from '@jest/globals';
import { privacySections } from '@/features/legal/privacyPolicy';

const text = (email?: string) =>
  privacySections(email)
    .flatMap((s) => [s.title, ...s.body])
    .join('\n');

describe('privacy policy', () => {
  it('names every outside service the app sends data to', () => {
    for (const service of [
      'Supabase',
      'Google',
      'Gemini',
      'Groq',
      'Claude',
      'Nominatim',
      'Wikipedia',
      'OpenFreeMap',
      'Frankfurter',
      'PostHog',
      'Render',
      'Netlify',
    ])
      expect(text()).toContain(service);
  });

  it('points to the in-app way to delete your account', () => {
    expect(text()).toContain('Profile › Delete account');
  });

  it('says where to write when a contact email is set', () => {
    expect(text('help@example.com')).toContain('email help@example.com');
  });

  it('still says how to reach us without one, and never shows "undefined"', () => {
    expect(text()).toContain('store page');
    expect(text()).not.toContain('undefined');
  });
});
