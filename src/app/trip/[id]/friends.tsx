import { useLocalSearchParams } from 'expo-router';
import { TripFriendsScreen } from '@/features/trips/screens/TripFriendsScreen';

export default function TripFriendsRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <TripFriendsScreen id={id} />;
}
