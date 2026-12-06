import type { StyleSpecification } from 'maplibre-gl';
import { env } from '@/shared/config/env';
import darkStyleJson from './darkMapStyle.json';

const darkMapStyle = darkStyleJson as unknown as StyleSpecification;

/**
 * The map's look for the app's theme: a style URL, or the night style bundled with the app.
 * MapLibre on the web and on phones takes either. The same object every time, so a re-render
 * doesn't reload the map.
 */
export function mapStyleFor(dark: boolean): string | StyleSpecification {
  if (!dark) return env.mapStyleUrl;
  return env.mapStyleUrlDark ?? darkMapStyle;
}
