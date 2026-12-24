import { useLocalSearchParams } from 'expo-router';
import { TripShareScreen } from '@/features/trips/screens/TripShareScreen';

export default function ShareTripRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <TripShareScreen id={id} />;
}
