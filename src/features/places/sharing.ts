import * as Linking from 'expo-linking';
import { z } from 'zod';
import { authEnabled } from '@/features/auth/session';
import { supabase } from '@/features/auth/supabase';
import { supabaseSharedVaults } from '@/features/sync/supabaseRemote';
import { parseVaultInfo, type SharedVaultsRemote } from '@/features/sync/syncSharedVaults';
import { syncNow, syncSharedVaultsNow } from '@/features/sync/useAccountSync';
import { webBase } from '@/features/trips/shareLink';
import { useAppStore } from '@/store';

/**
 * Vaults built together with friends: invite, join, leave, stop. The syncing itself is
 * `features/sync/syncSharedVaults.ts`; this is what the screens call.
 */

/** Shared vaults need an account on the server; a build without Supabase can only send copies. */
export const sharingAvailable = authEnabled;

export class SharingError extends Error {}

async function remote(): Promise<SharedVaultsRemote> {
  if (!supabase) throw new SharingError('Shared vaults aren’t available in this version of the app.');
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) throw new SharingError('Sign in to share a vault with friends.');
  return supabaseSharedVaults(supabase, userId);
}

/** The link friends open to join. On the web app when there is one, so it works without Travyy installed. */
export function inviteUrl(token: string, base = webBase()): string {
  return base
    ? `${base}/join-vault?t=${encodeURIComponent(token)}`
    : Linking.createURL('/join-vault', { queryParams: { t: token } });
}

/**
 * Makes a vault shared (the first time) and returns its invite link. Uploads the vault first: the
 * server makes the invite token when it first sees the vault.
 */
export async function inviteToVault(vaultId: string): Promise<string> {
  const api = await remote();
  // Even when it's shared already: the link changes when someone is removed, maybe on another phone,
  // and the sync is what notices that sharing was stopped there.
  await syncNow();
  const token = await api.inviteToken(vaultId);
  if (!token)
    throw new SharingError('Couldn’t reach Travyy to make the invite. Check your connection and try again.');
  // Someone who joined can pass the link on; only the owner's vault becomes "shared by me".
  if (!useAppStore.getState().shared[vaultId]) {
    useAppStore.getState().startSharing(vaultId, token);
    void syncNow();
  }
  return inviteUrl(token);
}

/** Joins a vault from an invite link and returns its id once its spots are here. */
export async function joinVault(token: string): Promise<string> {
  const api = await remote();
  let vaultId: string;
  try {
    vaultId = await api.join(token);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    throw new SharingError(
      /no longer valid/i.test(message)
        ? 'This invite link has expired. Ask for a new one.'
        : 'Couldn’t join right now. Check your connection and try again.',
    );
  }
  const store = useAppStore.getState();
  if (!store.shared[vaultId] && !store.vaults.some((v) => v.id === vaultId)) {
    const [row] = (await api.info([vaultId])).map(parseVaultInfo);
    if (!row) throw new SharingError('Couldn’t open this vault. Try the link again.');
    // Your own vault, not on this phone yet: the sync brings it, as yours, not as one you joined.
    if (row.user_id === api.me) {
      await syncNow();
      return vaultId;
    }
    store.joinSharedVault({
      id: row.id,
      name: row.name,
      emoji: row.emoji ?? undefined,
      createdAt: Date.parse(row.created_at),
    });
  }
  // A phone not yet tied to this account needs the full sync first; otherwise only the vault.
  if (store.sync.ownerId === api.me) await syncSharedVaultsNow();
  else await syncNow();
  return vaultId;
}

const InviteRow = z.object({
  vault_id: z.string().nullable(),
  name: z.string(),
  emoji: z.string().nullable(),
  owner_name: z.string().nullable(),
  owner_username: z.string().nullable(),
  spots: z.number().int().nonnegative(),
  people: z.number().int().positive(),
  you: z.enum(['owner', 'editor', 'viewer']).nullable(),
});

/** What an invite link opens, before joining. `you` is set when you're already in the vault. */
export interface InvitePreview {
  vaultId?: string;
  name: string;
  emoji?: string;
  /** The owner's name, else @username. */
  from?: string;
  fromUsername?: string;
  spots: number;
  people: number;
  you?: 'owner' | 'editor' | 'viewer';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Looks an invite link up: which vault, whose, and whether you're in it already. Undefined when the
 * link is made up, was cancelled, or its vault was deleted. Works signed out.
 */
export async function previewInvite(token: string): Promise<InvitePreview | undefined> {
  if (!supabase) throw new SharingError('Shared vaults aren’t available in this version of the app.');
  if (!UUID.test(token.trim())) return undefined;
  const { data, error } = await supabase.rpc('vault_invite', { token: token.trim() });
  if (error) throw new SharingError('Couldn’t open this invite. Check your connection and try again.');
  const row = InviteRow.safeParse(Array.isArray(data) ? data[0] : data);
  if (!row.success) return undefined;
  const r = row.data;
  return {
    vaultId: r.vault_id ?? undefined,
    name: r.name,
    emoji: r.emoji ?? undefined,
    from: r.owner_name?.trim() || (r.owner_username ? `@${r.owner_username}` : undefined),
    fromUsername: r.owner_username ?? undefined,
    spots: r.spots,
    people: r.people,
    you: r.you ?? undefined,
  };
}

/** A member leaves: the vault goes from this phone, the spots stay in their saves. */
export async function leaveVault(vaultId: string): Promise<void> {
  await (await remote()).leave(vaultId);
  useAppStore.getState().unshareVault(vaultId);
}

/**
 * Before a reset: leaves every vault you joined, so they don't come back with the next sync. Best
 * effort: offline, they come back, and leaving is still one tap.
 */
export async function leaveJoinedVaults(): Promise<void> {
  const joined = Object.entries(useAppStore.getState().shared)
    .filter(([, share]) => share.role === 'member')
    .map(([id]) => id);
  if (!joined.length) return;
  try {
    const api = await remote();
    await Promise.all(joined.map((id) => api.leave(id)));
  } catch {
    // See above.
  }
}

/** The owner stops sharing: everyone else is taken out and old invite links stop working. */
export async function stopSharingVault(vaultId: string): Promise<void> {
  await (await remote()).stopSharing(vaultId);
  useAppStore.getState().unshareVault(vaultId);
}
