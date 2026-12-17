import { Platform } from 'react-native';

/** The parts of a zustand store with `persist` that this needs. */
type PersistedStore = {
  getState: () => object;
  setState: (state: object) => void;
  persist: {
    getOptions: () => {
      name?: string;
      version?: number;
      merge?: (persisted: unknown, current: never) => object;
    };
  };
};

/**
 * On web each open tab has its own copy of the state and saves all of it on every change, so a tab
 * left open in the background writes its old copy over what another tab just saved. Signing in
 * showed it: every tab picks up the new session and syncs, and an old tab turned onboarding back
 * off. This takes in another tab's save as it happens, cleaned by the store's own `merge`, so each
 * tab saves on top of the latest state. Returns a function that stops listening.
 */
export function followOtherTabs(
  store: PersistedStore,
  target: EventTarget | undefined = Platform.OS === 'web' && typeof window !== 'undefined'
    ? window
    : undefined,
): () => void {
  if (!target || typeof target.addEventListener !== 'function') return () => {};
  const { name, version = 0, merge } = store.persist.getOptions();
  const onStorage = (event: Event) => {
    const { key, newValue } = event as StorageEvent;
    if (key !== name || !newValue) return;
    let saved: { state?: unknown; version?: number };
    try {
      saved = JSON.parse(newValue);
    } catch {
      return;
    }
    // A tab running a newer or older build saves a different shape: leave it to the next launch.
    if (!saved || saved.version !== version || !saved.state) return;
    const current = store.getState();
    store.setState(merge ? merge(saved.state, current as never) : { ...current, ...(saved.state as object) });
  };
  target.addEventListener('storage', onStorage);
  return () => target.removeEventListener('storage', onStorage);
}
