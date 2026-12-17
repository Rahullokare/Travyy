import { useAppStore } from './appStore';
import { useLedgerStore } from './ledgerStore';

type Queue = { dirty: Record<string, number>; deleted: string[] };
const waiting = (q: Queue) => Object.keys(q.dirty).length > 0 || q.deleted.length > 0;

/**
 * Changes made on this phone that its account doesn't have yet: places, vaults, trips, costs, the
 * name and bio. Clearing the phone now would lose them. Always false before an account is attached
 * (nothing is backed up then, and everything counts as changed).
 */
export function hasUnsyncedChanges(): boolean {
  const app = useAppStore.getState();
  if (!app.sync.ownerId) return false;
  return (
    waiting(app.sync) ||
    waiting(app.vaultSync) ||
    waiting(app.tripSync) ||
    app.profile.dirty !== undefined ||
    waiting(useLedgerStore.getState().sync)
  );
}
