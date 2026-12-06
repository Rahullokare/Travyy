import { useLocalSearchParams } from 'expo-router';
import { VaultPeopleScreen } from '@/features/places/screens/VaultPeopleScreen';

export default function VaultPeopleRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <VaultPeopleScreen id={id} />;
}
