/**
 * Travyy's privacy policy, in plain words. It has to match what the app really does: when a
 * feature starts sending something new somewhere, update this and `PRIVACY_UPDATED`.
 */
export const PRIVACY_UPDATED = '24 December 2026';

export interface PolicySection {
  title: string;
  /** Paragraphs; a line starting with "• " is shown as a list item. */
  body: string[];
}

export function privacySections(contactEmail: string | undefined): PolicySection[] {
  const writeTo = contactEmail
    ? `email ${contactEmail}`
    : 'contact us through the store page where you got Travyy';
  return [
    {
      title: 'The short version',
      body: [
        'Travyy keeps the places, vaults and trips you save so you can see them on every phone. We don’t sell your data, we don’t show ads, and we don’t share your saves with anyone you didn’t share them with.',
      ],
    },
    {
      title: 'What we keep',
      body: [
        '• Your account: the name, email address and picture Google gives us when you sign in. We never see your Google password.',
        '• Your saves: places, vaults, trips, stops, expenses and settle-ups you add, and the links you saved them from.',
        '• Your profile: the name, username and bio you choose.',
        '• Usage counts: how many AI imports you used this month, so the free limit works.',
      ],
    },
    {
      title: 'What others can see',
      body: [
        '• Your profile (name, username, bio) is public to anyone with your profile link.',
        '• A vault or trip you share as a link can be seen by anyone with that link.',
        '• In a vault you build with friends, everyone in it sees its spots, who added them, and each person’s name and role.',
        '• On a trip you plan with friends, everyone on it sees the plan and who’s on it. People who can edit it see the costs too.',
        'Everything else you save is private to your account.',
      ],
    },
    {
      title: 'Services that help run Travyy',
      body: [
        'Some features send a little data to other services. Each only gets what it needs:',
        '• Supabase stores your account and saves, and handles sign-in.',
        '• Google signs you in.',
        '• When you share a reel or link to Travyy, our server reads the link’s public caption and asks an AI service (Google Gemini, Groq or Anthropic Claude) to find the places in it. We send the caption and link, not your account details.',
        '• OpenStreetMap (Nominatim) finds a place’s address and map pin from its name, or the name of a spot you drop a pin on.',
        '• Wikipedia supplies photos of well-known places.',
        '• OpenFreeMap draws the map.',
        '• Frankfurter and jsDelivr supply exchange rates for trip expenses.',
        '• PostHog counts how the app is used (for example “a spot was saved”), with a random ID instead of your name or email, so we can see what works.',
        'Our server is hosted on Render and the website on Netlify, which see ordinary request details such as IP addresses.',
      ],
    },
    {
      title: 'Your location',
      body: [
        'If you allow it, Travyy uses your location on your phone to show where you are on the map and which saved spots are near you. It isn’t sent to us or stored in your account.',
        'When you search for a place, OpenStreetMap gets the rough area you’re in (to about 10 km), so results near you come first. The part of the map you look at is loaded from OpenFreeMap.',
      ],
    },
    {
      title: 'Payments',
      body: [
        'If you buy a paid plan, the App Store or Google Play handles the payment. We never see your card details; we only learn which plan you have.',
      ],
    },
    {
      title: 'How long we keep it',
      body: [
        'We keep your saves while you have an account, and delete them when you delete it. Something you delete is removed from your account and your other phones. Signing out clears this phone; your saves stay in your account for when you sign back in.',
      ],
    },
    {
      title: 'Your choices',
      body: [
        '• Profile › Reset all data deletes your saves from this phone and your account.',
        '• Leave or stop sharing a vault or a trip at any time.',
        '• Profile › Delete account, or the /delete-account page on our website, deletes your account and everything in it straight away: your saves, vaults, trips, costs, profile and usage counts, on every phone. Vaults and trips you made are deleted for the people in them too. On trips other people made, your name stays on their costs as a plain name, no longer linked to you.',
        `• To get a copy of your data, or if you can’t sign in to delete your account, ${writeTo}. We’ll do it within 30 days.`,
      ],
    },
    {
      title: 'Children',
      body: ['Travyy isn’t meant for children under 13, and we don’t knowingly keep their data.'],
    },
    {
      title: 'Changes',
      body: [
        'If this policy changes in a way that matters, we’ll tell you in the app before it takes effect. The date at the top shows the latest version.',
      ],
    },
    {
      title: 'Contact',
      body: [
        contactEmail
          ? `Questions about your data? Email ${contactEmail}.`
          : 'Questions about your data? Contact us through the store page where you got Travyy.',
      ],
    },
  ];
}
