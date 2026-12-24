import { useLocalSearchParams } from 'expo-router';
import { AddStopsScreen } from '@/features/trips/screens/AddStopsScreen';

export default function AddStopsRoute() {
  const { id, day } = useLocalSearchParams<{ id: string; day?: string }>();
  return <AddStopsScreen tripId={id} day={Number(day) || 1} />;
}
