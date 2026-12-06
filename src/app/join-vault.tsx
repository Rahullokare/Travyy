import { Redirect, useLocalSearchParams } from 'expo-router';
import { JoinVaultScreen } from '@/features/places/screens/JoinVaultScreen';
import { useHomeHref } from '@/features/auth/home';

/** An invite to a shared vault: /join-vault?t=<invite token>. Open before onboarding too. */
export default function JoinVaultRoute() {
  const { t } = useLocalSearchParams<{ t?: string }>();
  const home = useHomeHref();
  if (!t) return <Redirect href={home} />;
  return <JoinVaultScreen token={t} />;
}
