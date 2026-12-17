import { Redirect, useLocalSearchParams } from 'expo-router';
import { SharedVaultScreen } from '@/features/places/screens/SharedVaultScreen';
import { useHomeHref } from '@/features/auth/home';

/** A vault someone shared as a link: /shared-vault?d=<encoded vault>. Open to everyone, before onboarding too. */
export default function SharedVaultRoute() {
  const { d } = useLocalSearchParams<{ d?: string }>();
  const home = useHomeHref();
  if (!d) return <Redirect href={home} />;
  return <SharedVaultScreen data={d} />;
}
