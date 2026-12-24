import type { SupabaseClient } from '@supabase/supabase-js';
import type { PlaceUpload } from './placeRows';
import type { PlacesRemote } from './syncPlaces';
import type { AccountRemote } from './syncAccount';
import type { ProfileRemote } from './syncProfile';
import type { SharedVaultsRemote } from './syncSharedVaults';
import type { TripsRemote } from './syncTrips';
import type { VaultsRemote } from './syncVaults';
import type { VaultUpload } from './vaultRows';
import { newId } from '@/shared/lib/id';

/**
 * `public.places` and `public.vaults` over Supabase's API. Row-level security scopes every call to
 * the signed-in account, and the owner column defaults to it, so nothing here names a user.
 */
export function supabasePlaces(client: SupabaseClient): PlacesRemote {
  return rowsRemote<PlaceUpload>(client, 'places');
}

/** Only your own rows: vaults you joined are readable too, but they sync as shared spots. */
export function supabaseVaults(client: SupabaseClient, userId: string): VaultsRemote {
  return rowsRemote<VaultUpload>(client, 'vaults', userId);
}

/** `vaults`, `vault_members`, `vault_spots` and `join_vault`, for vaults shared with friends. */
export function supabaseSharedVaults(client: SupabaseClient, userId: string): SharedVaultsRemote {
  return {
    me: userId,
    async memberships() {
      const { data, error } = await client.from('vault_members').select('vault_id');
      if (error) throw error;
      return ((data ?? []) as { vault_id: string }[]).map((row) => row.vault_id);
    },
    async info(ids) {
      const { data, error } = await client
        .from('vaults')
        .select('id, user_id, name, emoji, created_at, deleted_at, invite_token')
        .in('id', ids);
      if (error) throw error;
      return data ?? [];
    },
    async memberCounts(ids) {
      const { data, error } = await client.from('vault_members').select('vault_id').in('vault_id', ids);
      if (error) throw error;
      const counts: Record<string, number> = {};
      for (const row of (data ?? []) as { vault_id: string }[]) {
        counts[row.vault_id] = (counts[row.vault_id] ?? 0) + 1;
      }
      return counts;
    },
    async viewerIn(ids) {
      const { data, error } = await client
        .from('vault_members')
        .select('vault_id')
        .in('vault_id', ids)
        .eq('user_id', userId)
        .eq('role', 'viewer');
      if (error) throw error;
      return ((data ?? []) as { vault_id: string }[]).map((row) => row.vault_id);
    },
    async insertSpots(rows) {
      const { error } = await client
        .from('vault_spots')
        .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
      if (error) throw error;
    },
    async removeSpots(ids) {
      const { error } = await client
        .from('vault_spots')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', ids);
      if (error) throw error;
    },
    async pullSpots(vaultId, since, offset, limit) {
      let query = client.from('vault_spots').select('*').eq('vault_id', vaultId);
      if (since) query = query.gte('updated_at', since);
      const { data, error } = await query
        .order('updated_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + limit - 1);
      if (error) throw error;
      return data ?? [];
    },
    // Anyone in the vault can read the link, so friends can bring their friends.
    async inviteToken(vaultId) {
      const { data, error } = await client
        .from('vaults')
        .select('invite_token')
        .eq('id', vaultId)
        .maybeSingle();
      if (error) throw error;
      return (data as { invite_token?: string } | null)?.invite_token;
    },
    async join(token) {
      const { data, error } = await client.rpc('join_vault', { token });
      if (error) throw error;
      return data as string;
    },
    async leave(vaultId) {
      const { error } = await client
        .from('vault_members')
        .delete()
        .eq('vault_id', vaultId)
        .eq('user_id', userId);
      if (error) throw error;
    },
    async rotateInvite(vaultId) {
      const token = newToken();
      const { data, error } = await client
        .from('vaults')
        .update({ invite_token: token })
        .eq('id', vaultId)
        .select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Only the owner can change the invite link');
      return token;
    },
    async stopSharing(vaultId) {
      // The new token goes first: it tells the owner's other phones that sharing stopped, so they
      // don't take the spots coming down below for friends' removals.
      await this.rotateInvite(vaultId);
      const { error } = await client.from('vault_members').delete().eq('vault_id', vaultId);
      if (error) throw error;
      // Sharing again later starts from what's in the vault then, not from these.
      const { error: spots } = await client
        .from('vault_spots')
        .update({ deleted_at: new Date().toISOString() })
        .eq('vault_id', vaultId)
        .is('deleted_at', null);
      if (spots) throw spots;
    },
  };
}

/**
 * Trips, their plans and their costs. Writes go through the `save_*` functions
 * (supabase/migrations/20261127000000_trip_sync.sql), which never move a row to another trip;
 * reads are plain selects, scoped by row-level security to the trips you're on.
 */
export function supabaseTrips(client: SupabaseClient): TripsRemote {
  const rpc = async (fn: string, payload: unknown[]) => {
    const { error } = await client.rpc(fn, { payload });
    if (error) throw error;
  };
  return {
    saveTrips: (rows) => rpc('save_trips', rows),
    saveMembers: (rows) => rpc('save_trip_members', rows),
    saveExpenses: (rows) => rpc('save_expenses', rows),
    saveSettlements: (rows) => rpc('save_settlements', rows),
    async setCurrency(tripId, currency) {
      const { error } = await client.from('trips').update({ currency }).eq('id', tripId);
      if (error) throw error;
    },
    async softDelete(table, ids) {
      const { error } = await client
        .from(table)
        .update({ deleted_at: new Date().toISOString() })
        .in('id', ids);
      if (error) throw error;
    },
    async pull(table, since, offset, limit) {
      let query = client.from(table).select('*');
      if (since) query = query.gte('updated_at', since);
      const { data, error } = await query
        .order('updated_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + limit - 1);
      if (error) throw error;
      return data ?? [];
    },
    async shares() {
      const { data, error } = await client.rpc('my_shared_trips');
      // The database doesn't have live trips yet (20261224000000): everything else still syncs.
      if (error?.code === 'PGRST202') return undefined;
      if (error) throw error;
      return data ?? [];
    },
    async trips(ids) {
      const { data, error } = await client.from('trips').select('*').in('id', ids);
      if (error) throw error;
      return data ?? [];
    },
    async ofTrips(table, tripIds) {
      const all: unknown[] = [];
      for (let offset = 0; ; offset += STOPS_PAGE) {
        const { data, error } = await client
          .from(table)
          .select('*')
          .in('trip_id', tripIds)
          .order('id', { ascending: true })
          .range(offset, offset + STOPS_PAGE - 1);
        if (error) throw error;
        all.push(...(data ?? []));
        if ((data ?? []).length < STOPS_PAGE) return all;
      }
    },
    async stops(tripIds) {
      const all: unknown[] = [];
      for (let offset = 0; ; offset += STOPS_PAGE) {
        const { data, error } = await client
          .from('trip_stops')
          .select('id, trip_id, place_id, day, position, name, city, country_code, category, lat, lng')
          .in('trip_id', tripIds)
          .is('deleted_at', null)
          .order('id', { ascending: true })
          .range(offset, offset + STOPS_PAGE - 1);
        if (error) throw error;
        all.push(...(data ?? []));
        if ((data ?? []).length < STOPS_PAGE) return all;
      }
    },
  };
}

const STOPS_PAGE = 1000;

/** Your plan and AI usage. Read only: row-level security lets you see your own rows and write none. */
export function supabaseAccount(client: SupabaseClient, userId: string): AccountRemote {
  return {
    async entitlements() {
      const { data, error } = await client
        .from('entitlements')
        .select('is_pro, pro_until, trip_passes, pass_until')
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    async aiUsage() {
      const { data, error } = await client
        .from('ai_usage')
        .select('month, imports')
        .eq('user_id', userId)
        .order('month', { ascending: false })
        .limit(2);
      if (error) throw error;
      return data ?? [];
    },
  };
}

/** Your row of `public.profiles`, which every account gets when it's created. */
export function supabaseProfile(client: SupabaseClient, userId: string): ProfileRemote {
  return {
    async get() {
      const { data, error } = await client
        .from('profiles')
        .select('display_name, bio, username, updated_at')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    async save({ name, bio }) {
      const { data, error } = await client
        .from('profiles')
        .update({ display_name: name, bio })
        .eq('id', userId)
        .select('updated_at')
        .maybeSingle();
      if (error) throw error;
      return (data as { updated_at?: string } | null)?.updated_at;
    },
  };
}

function rowsRemote<Upload extends { id: string }>(
  client: SupabaseClient,
  table: 'places' | 'vaults',
  ownerId?: string,
) {
  const rows = () => client.from(table);
  return {
    async upsert(batch: Upload[]) {
      const { error } = await rows().upsert(batch, { onConflict: 'id' });
      if (error) throw error;
    },
    async softDelete(ids: string[]) {
      const { error } = await rows().update({ deleted_at: new Date().toISOString() }).in('id', ids);
      if (error) throw error;
    },
    async pull(since: string | undefined, offset: number, limit: number): Promise<unknown[]> {
      let query = rows().select('*');
      if (ownerId) query = query.eq('user_id', ownerId);
      if (since) query = query.gte('updated_at', since);
      const { data, error } = await query
        .order('updated_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + limit - 1);
      if (error) throw error;
      return data ?? [];
    },
  };
}

/** A fresh invite token. Cancels every link made with the old one. */
const newToken = () => newId();
