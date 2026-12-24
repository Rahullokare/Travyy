import { Redirect, useLocalSearchParams } from 'expo-router';
import { useHomeHref } from '@/features/auth/home';
import { JoinTripScreen } from '@/features/trips/screens/JoinTripScreen';

/** An invite to a shared trip: /join-trip?t=<invite token>. Open before onboarding too. */
export default function JoinTripRoute() {
  const { t } = useLocalSearchParams<{ t?: string }>();
  const home = useHomeHref();
  if (!t) return <Redirect href={home} />;
  return <JoinTripScreen token={t} />;
}
