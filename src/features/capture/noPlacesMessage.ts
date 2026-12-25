import type { ExtractionResult } from './api/extract';

/** What to say when a link or caption gave no places: only blame the caption when it wasn't read. */
export function noPlacesMessage(
  { platform, caption }: Pick<ExtractionResult, 'platform' | 'caption'>,
  hasApi: boolean,
): string {
  if (platform === 'instagram' && !caption) {
    return hasApi
      ? 'We couldn’t read this post’s caption. It may be private, or Instagram blocked the request. Copy the caption, or just the place names, and paste it here. Your link is kept.'
      : 'Instagram doesn’t let apps read captions. Copy the caption, or just the place names, from the post and paste it here. Your link is kept.';
  }
  if (platform === 'instagram') {
    return 'We read this post, but it doesn’t name a place we could find. If you know the place, type its name and city. Your link is kept.';
  }
  return 'We couldn’t spot a place name. Paste the caption, or type the place name and city.';
}
