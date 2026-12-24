import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { confirm, haptics, notify } from '@/shared/lib/platform';
import { makeStyles, radius, spacing } from '@/shared/theme';
import {
  Avatar,
  Button,
  Card,
  EmptyState,
  IconButton,
  Pill,
  PressableScale,
  ScreenScroll,
  Segmented,
  Text,
} from '@/shared/ui';
import { useAppStore } from '@/store';
import {
  PeopleError,
  removePerson,
  setRole,
  useRefreshPeople,
  useVaultPeople,
  type VaultPerson,
} from '../people';
import { leaveVault, SharingError } from '../sharing';
import { plural } from '../vault';

const ROLES = [
  { value: 'editor', label: 'Can add spots' },
  { value: 'viewer', label: 'View only' },
] as const;

const joined = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Who's in a shared vault: faces, names, Owner and You, what each person added. The owner decides
 * who can add spots and can take people out; anyone else can leave.
 */
export function VaultPeopleScreen({ id }: { id: string }) {
  const styles = useStyles();
  const vault = useAppStore((s) => s.vaults.find((v) => v.id === id));
  const share = useAppStore((s) => s.shared[id]);
  const query = useVaultPeople(id, !!share);
  const refresh = useRefreshPeople(id);
  const [busy, setBusy] = useState<string>();

  if (!vault || !share) {
    return (
      <EmptyState
        icon="people-outline"
        title="Not shared"
        body="This vault isn’t shared, or you’re no longer in it."
      />
    );
  }
  const isOwner = share.role === 'owner';

  const run = async (key: string, action: () => Promise<void>, failed: string) => {
    setBusy(key);
    try {
      await action();
      haptics.success();
      await refresh();
    } catch (error) {
      notify(
        failed,
        error instanceof PeopleError || error instanceof SharingError
          ? error.message
          : 'Check your connection and try again.',
      );
    } finally {
      setBusy(undefined);
    }
  };

  const changeRole = (person: VaultPerson, role: 'editor' | 'viewer') =>
    run(person.userId, () => setRole(id, person.userId, role), 'Couldn’t change that');

  const remove = async (person: VaultPerson) => {
    const ok = await confirm({
      title: `Remove ${person.name}?`,
      message:
        'They leave the vault and stop seeing new spots. The spots they added stay. The invite link changes, so send the new one to anyone who hasn’t joined yet.',
      confirmText: 'Remove',
      destructive: true,
    });
    if (ok) await run(person.userId, () => removePerson(id, person.userId), 'Couldn’t remove them');
  };

  const leave = async () => {
    const ok = await confirm({
      title: `Leave ${vault.name}?`,
      message: 'The vault goes from your phone. Spots from it stay in your saves.',
      confirmText: 'Leave',
      destructive: true,
    });
    if (!ok) return;
    setBusy('leave');
    try {
      await leaveVault(id);
      haptics.success();
      router.replace('/vaults');
    } catch (error) {
      notify(
        'Couldn’t leave',
        error instanceof SharingError ? error.message : 'Check your connection and try again.',
      );
      setBusy(undefined);
    }
  };

  const people = query.data?.people ?? [];

  return (
    <ScreenScroll contentStyle={styles.content}>
      <Stack.Screen options={{ title: 'People' }} />

      {query.isPending ? (
        <Text variant="callout" color="textMuted" align="center">
          Loading who’s here…
        </Text>
      ) : query.isError ? (
        <EmptyState
          icon="cloud-offline"
          title="Couldn’t load people"
          body="Check your connection and try again."
          action={<Button title="Try again" variant="secondary" size="md" onPress={() => query.refetch()} />}
        />
      ) : (
        <>
          <Text variant="caption" color="textMuted">
            {plural(people.length, 'person', 'people')} in {vault.name}
          </Text>
          {people.map((person) => (
            <PersonRow
              key={person.userId}
              person={person}
              canManage={isOwner && person.role !== 'owner'}
              busy={busy === person.userId}
              onRole={(role) => changeRole(person, role)}
              onRemove={() => remove(person)}
            />
          ))}
        </>
      )}

      <View style={styles.actions}>
        <Button
          title="Invite friends"
          iconName="person-add"
          variant={isOwner ? 'primary' : 'secondary'}
          onPress={() => router.push({ pathname: '/vaults/[id]/share', params: { id } })}
        />
        {!isOwner ? (
          <Button
            title="Leave vault"
            variant="ghost"
            size="md"
            loading={busy === 'leave'}
            disabled={!!busy}
            onPress={leave}
          />
        ) : null}
      </View>
    </ScreenScroll>
  );
}

function PersonRow({
  person,
  canManage,
  busy,
  onRole,
  onRemove,
}: {
  person: VaultPerson;
  canManage: boolean;
  busy: boolean;
  onRole: (role: 'editor' | 'viewer') => void;
  onRemove: () => void;
}) {
  const styles = useStyles();
  const details = [
    person.username ? `@${person.username}` : undefined,
    plural(person.spots, 'spot'),
    person.role === 'owner' ? `since ${joined(person.joinedAt)}` : `joined ${joined(person.joinedAt)}`,
  ].filter(Boolean);
  const open = person.username
    ? () => router.push({ pathname: '/[handle]', params: { handle: `@${person.username}` } })
    : undefined;

  return (
    <Card style={styles.card}>
      <PressableScale
        scale={0.98}
        disabled={!open}
        onPress={open}
        accessibilityRole={open ? 'link' : undefined}
        accessibilityLabel={`${person.name}${person.isYou ? ', you' : ''}, ${
          person.role === 'owner' ? 'owner' : person.role === 'viewer' ? 'view only' : 'can add spots'
        }`}
        style={styles.row}
      >
        <Avatar name={person.name} seed={person.username ?? person.userId} size={44} />
        <View style={styles.flex}>
          <View style={styles.nameRow}>
            <Text variant="bodyStrong" numberOfLines={1} style={styles.shrink}>
              {person.name}
            </Text>
            {person.role === 'owner' ? <Pill tone="brand" label="Owner" /> : null}
            {person.isYou ? <Pill label="You" /> : null}
          </View>
          <Text variant="caption" color="textMuted" numberOfLines={1}>
            {details.join(' · ')}
          </Text>
          {!canManage && person.role !== 'owner' ? (
            <Text variant="caption" color="textSubtle">
              {person.role === 'viewer' ? 'View only' : 'Can add spots'}
            </Text>
          ) : null}
        </View>
      </PressableScale>
      {canManage ? (
        <View style={styles.manage}>
          <View style={styles.flex}>
            <Segmented
              options={ROLES}
              value={person.role === 'viewer' ? 'viewer' : 'editor'}
              onChange={(role) => role !== person.role && !busy && onRole(role)}
              accessibilityLabel={`What ${person.name} can do`}
            />
          </View>
          <IconButton
            icon="person-remove-outline"
            variant="tinted"
            color="danger"
            accessibilityLabel={`Remove ${person.name}`}
            disabled={busy}
            onPress={onRemove}
          />
        </View>
      ) : null}
    </Card>
  );
}

const useStyles = makeStyles(() => ({
  content: { gap: spacing.md, paddingTop: spacing.lg },
  card: { gap: spacing.md, borderRadius: radius.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  manage: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  actions: { gap: spacing.sm, paddingTop: spacing.sm },
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
}));
