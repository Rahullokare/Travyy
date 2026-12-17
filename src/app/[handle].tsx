import { useLocalSearchParams } from 'expo-router';
import { PublicProfileScreen } from '@/features/profile/screens/PublicProfileScreen';
import NotFound from './+not-found';

/**
 * Someone's profile: /@username. Open to everyone, before onboarding too, since it's the page a
 * profile link opens. Any other single-segment path that isn't a route is a page not found.
 */
export default function ProfileRoute() {
  const { handle } = useLocalSearchParams<{ handle: string }>();
  const username = decodeURIComponent(handle ?? '');
  if (!username.startsWith('@') || username.length < 2) return <NotFound />;
  return <PublicProfileScreen username={username.slice(1)} />;
}
