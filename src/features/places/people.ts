import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useSession } from '@/features/auth/session';
import { supabase } from '@/features/auth/supabase';
import { useAppStore } from '@/store';
import { supabaseSharedVaults } from '@/features/sync/supabaseRemote';
import { syncNow } from '@/features/sync/useAccountSync';

/**
 * The people in a shared vault: who they are, what they may do, what they added. Read from the
 * server when a vault screen needs it (`vault_people` in 20261203000000_vault_people.sql), never
 * synced into the app store: it's other people's data, and it changes on their phones.
 */

export type VaultRole = 'owner' | 'editor' | 'viewer';

export interface VaultPerson {
  userId: string;
  /** Shown name: their name, else @username, else a placeholder. */
  name: string;
  username?: string;
  role: VaultRole;
  joinedAt: string;
  spots: number;
  isYou: boolean;
}

export interface VaultPeople {
  people: VaultPerson[];
  /** `vault_spots` id → the person who added it. */
  addedBy: Record<string, string>;
}

const PersonRow = z.object({
  user_id: z.string(),
  display_name: z.string().nullable(),
  username: z.string().nullable(),
  role: z.enum(['owner', 'editor', 'viewer']),
  joined_at: z.string(),
  spots: z.number().int().nonnegative(),
});
const AuthorRow = z.object({ id: z.string(), added_by: z.string() });

export const SOMEONE = 'Someone new';

export function toPerson(row: z.infer<typeof PersonRow>, me: string | undefined): VaultPerson {
  return {
    userId: row.user_id,
    name: row.display_name?.trim() || (row.username ? `@${row.username}` : SOMEONE),
    username: row.username ?? undefined,
    role: row.role,
    joinedAt: row.joined_at,
    spots: row.spots,
    isYou: row.user_id === me,
  };
}

export async function fetchVaultPeople(vaultId: string, me: string | undefined): Promise<VaultPeople> {
  if (!supabase) return { people: [], addedBy: {} };
  const [people, authors] = await Promise.all([
    supabase.rpc('vault_people', { vault: vaultId }),
    supabase.from('vault_spots').select('id, added_by').eq('vault_id', vaultId).is('deleted_at', null),
  ]);
  if (people.error) throw people.error;
  if (authors.error) throw authors.error;
  return {
    people: z
      .array(PersonRow)
      .parse(people.data ?? [])
      .map((row) => toPerson(row, me)),
    addedBy: Object.fromEntries(
      z
        .array(AuthorRow)
        .parse(authors.data ?? [])
        .map((r) => [r.id, r.added_by]),
    ),
  };
}

export const vaultPeopleKey = (vaultId: string) => ['vault-people', vaultId] as const;

/** Everyone in a shared vault, for as long as a screen shows it. Off when the vault isn't shared. */
export function useVaultPeople(vaultId: string, shared: boolean) {
  const session = useSession();
  const me = session?.user.id;
  return useQuery({
    queryKey: vaultPeopleKey(vaultId),
    queryFn: () => fetchVaultPeople(vaultId, me),
    enabled: shared && !!session && !!supabase,
    staleTime: 30_000,
  });
}

export class PeopleError extends Error {}

/** The owner makes someone an editor or a viewer. */
export async function setRole(vaultId: string, userId: string, role: 'editor' | 'viewer'): Promise<void> {
  if (!supabase) throw new PeopleError('Shared vaults aren’t available in this version of the app.');
  const { data, error } = await supabase
    .from('vault_members')
    .update({ role })
    .eq('vault_id', vaultId)
    .eq('user_id', userId)
    .select('user_id');
  if (error) throw new PeopleError('Couldn’t change that. Check your connection and try again.');
  if (!data?.length) throw new PeopleError('Only the vault’s owner can change what people can do.');
}

/**
 * The owner takes someone out of the vault, and the invite link changes so they can't walk back in
 * with the old one. Their spots stay in it, and in their own saves.
 */
export async function removePerson(vaultId: string, userId: string): Promise<void> {
  if (!supabase) throw new PeopleError('Shared vaults aren’t available in this version of the app.');
  try {
    // First, so a failure never leaves someone removed but still holding a link that works.
    const token = await supabaseSharedVaults(supabase, '').rotateInvite(vaultId);
    useAppStore.getState().startSharing(vaultId, token);
  } catch {
    throw new PeopleError('Couldn’t remove them. Check your connection and try again.');
  }
  const { data, error } = await supabase
    .from('vault_members')
    .delete()
    .eq('vault_id', vaultId)
    .eq('user_id', userId)
    .select('user_id');
  if (error) throw new PeopleError('Couldn’t remove them. Check your connection and try again.');
  if (!data?.length) throw new PeopleError('They may have left already.');
  void syncNow();
}

/** Refetch after a change made here. */
export function useRefreshPeople(vaultId: string) {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: vaultPeopleKey(vaultId) });
}

/** "Asha", "Asha and Ben", "Asha, Ben and 3 others": you last, as "you". */
export function peopleSummary(people: VaultPerson[]): string {
  const others = people.filter((p) => !p.isYou).map((p) => p.name);
  const you = people.some((p) => p.isYou);
  if (!others.length) return you ? 'Just you so far' : '';
  const shown = others.length > 3 ? [...others.slice(0, 2), `${others.length - 2} others`] : others;
  const all = you ? [...shown, 'you'] : shown;
  return all.length === 1 ? all[0] : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;
}

/** "Added by Ben", or nothing for your own spots and people no longer in the vault. */
export function addedByLine(spotId: string | undefined, data: VaultPeople | undefined): string | undefined {
  if (!spotId || !data) return undefined;
  const by = data.addedBy[spotId];
  const person = data.people.find((p) => p.userId === by);
  return person && !person.isYou ? `Added by ${person.name}` : undefined;
}
