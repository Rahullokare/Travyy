import { Redirect, useLocalSearchParams } from 'expo-router';
import { SharedTripScreen } from '@/features/trips/screens/SharedTripScreen';
import { useHomeHref } from '@/features/auth/home';

/** A trip someone shared as a link: /shared?d=<encoded trip>. Open to everyone, before onboarding too. */
export default function SharedTripRoute() {
  const { d } = useLocalSearchParams<{ d?: string }>();
  const home = useHomeHref();
  // Being open to everyone makes this a route the router can fall back to when a new visitor
  // opens a screen they can't see yet. Without a trip there's nothing to show: send them on.
  if (!d) return <Redirect href={home} />;
  return <SharedTripScreen data={d} />;
}
