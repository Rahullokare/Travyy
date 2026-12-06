import { useEffect } from 'react';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { useSession } from '@/features/auth/session';
import { supabase } from '@/features/auth/supabase';
import { logger } from '@/shared/lib/logger';
import { useAppStore, useLedgerStore } from '@/store';
import {
  supabaseAccount,
  supabasePlaces,
  supabaseProfile,
  supabaseSharedVaults,
  supabaseTrips,
  supabaseVaults,
} from './supabaseRemote';
import { syncAccount } from './syncAccount';
import { syncProfile } from './syncProfile';
import { syncPlaces } from './syncPlaces';
import { syncSharedVaults } from './syncSharedVaults';
import { syncTrips } from './syncTrips';
import { syncVaults } from './syncVaults';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'error' | 'other-account';

/** What the profile screen shows. Not saved: it describes this run of the app. */
export const useSyncStatus = create<{ status: SyncStatus; lastSyncedAt?: number }>()(() => ({
  status: 'idle',
}));

let current: Promise<void> | undefined;
/** `current` is only the shared vaults (`syncSharedVaultsNow`), not a full round. */
let partial = false;
let again = false;

/**
 * One sync at a time. A request made while one is running causes one more round afterwards, and
 * waits for it: whoever awaits this sees everything that was on the server when they asked.
 */
export function syncNow(): Promise<void> {
  if (!supabase) return Promise.resolve();
  if (current && partial) return current.then(() => current ?? syncNow());
  if (current) {
    again = true;
    return current;
  }
  current = (async () => {
    try {
      do {
        again = false;
        await round();
      } while (again);
    } finally {
      current = undefined;
    }
  })();
  return current;
}

async function round(): Promise<void> {
  if (!supabase) return;
  try {
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user.id;
    if (!userId) return useSyncStatus.setState({ status: 'idle' });
    useSyncStatus.setState({ status: 'syncing' });
    const outcome = await syncPlaces(supabasePlaces(supabase), userId);
    // After places: a vault arriving from another phone can then find the spots it names.
    if (outcome.status === 'synced') {
      await syncVaults(supabaseVaults(supabase, userId));
      await syncSharedVaults(supabaseSharedVaults(supabase, userId));
      // After places and shared vaults: plans point at saved places. The profile and the plan
      // don't depend on anything, so they run alongside.
      await Promise.all([
        syncTrips(supabaseTrips(supabase), userId),
        syncProfile(supabaseProfile(supabase, userId)),
        syncAccount(supabaseAccount(supabase, userId)),
      ]);
    }
    useSyncStatus.setState(
      outcome.status === 'synced'
        ? { status: 'synced', lastSyncedAt: Date.now() }
        : { status: 'other-account' },
    );
  } catch (error) {
    // Offline, or the server is having a moment. Nothing is lost: the changes stay queued.
    logger.warn('Sync failed; will retry', { error: String(error) });
    useSyncStatus.setState({ status: 'error' });
  }
}

/**
 * Just the shared vaults, right now: what joining a vault waits for, so its spots are there when
 * it opens. The rest (uploading what that added to your saves) follows in the background.
 */
export async function syncSharedVaultsNow(): Promise<void> {
  if (!supabase) return;
  while (current) await current;
  const client = supabase;
  partial = true;
  current = (async () => {
    try {
      const { data } = await client.auth.getSession();
      const userId = data.session?.user.id;
      // Only once this phone's saves are this account's (the full sync settles that).
      if (!userId || useAppStore.getState().sync.ownerId !== userId) return;
      await syncSharedVaults(supabaseSharedVaults(client, userId));
    } finally {
      current = undefined;
      partial = false;
    }
  })();
  try {
    await current;
  } finally {
    // One full round follows, joined by any sync asked for meanwhile.
    if (!current) void syncNow();
  }
}

const DEBOUNCE_MS = 2_000;
const FOREGROUND_INTERVAL_MS = 30_000;

/**
 * Keeps the signed-in account's backup current: on sign-in, shortly after any change to a saved
 * place, and when the app comes back to the front (to pick up changes from another phone).
 * Does nothing when signed out or when the build has no Supabase project.
 */
export function useAccountSync(ready: boolean) {
  const session = useSession();
  const userId = session?.user.id;

  // Signed out: the account's plan and usage stop applying to this phone.
  useEffect(() => {
    if (ready && session === null) {
      // The plan and the username belong to the account; the name and bio stay on the phone.
      useAppStore.getState().applyAccount({});
      useAppStore.getState().setUsername(undefined);
    }
  }, [ready, session]);

  useEffect(() => {
    if (!ready || !userId) return;
    void syncNow();

    let timer: ReturnType<typeof setTimeout> | undefined;
    type Queue = { dirty: Record<string, number>; deleted: string[] };
    const changed = (next: Queue, previous: Queue) =>
      (next.dirty !== previous.dirty || next.deleted !== previous.deleted) &&
      (Object.keys(next.dirty).length > 0 || next.deleted.length > 0);
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void syncNow(), DEBOUNCE_MS);
    };
    const offStore = useAppStore.subscribe((state, previous) => {
      if (
        changed(state.sync, previous.sync) ||
        changed(state.vaultSync, previous.vaultSync) ||
        changed(state.tripSync, previous.tripSync) ||
        (state.profile.dirty !== previous.profile.dirty && state.profile.dirty !== undefined)
      ) {
        schedule();
      }
    });
    const offLedger = useLedgerStore.subscribe((state, previous) => {
      if (changed(state.sync, previous.sync)) schedule();
    });

    let lastForeground = Date.now();
    const appState = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || Date.now() - lastForeground < FOREGROUND_INTERVAL_MS) return;
      lastForeground = Date.now();
      void syncNow();
    });

    return () => {
      clearTimeout(timer);
      offStore();
      offLedger();
      appState.remove();
    };
  }, [ready, userId]);
}
