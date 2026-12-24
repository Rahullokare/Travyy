import AsyncStorage from '@react-native-async-storage/async-storage';
import { z } from 'zod';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  ExpenseSchema,
  MemberSchema,
  SettlementSchema,
  TripLedgerHeaderSchema,
  type Expense,
  type Member,
  type Settlement,
  type TripLedger,
} from '@/domain/models';
import { applyRate, hasProvisionalRate, memberInUse } from '@/features/expenses/ledger';
import { newId } from '@/shared/lib/id';
import { followOtherTabs } from './followOtherTabs';
import { keepValid } from './keepValid';

/**
 * Each trip's shared costs, keyed by trip id. Kept apart from the app store so a new expense
 * doesn't rewrite every saved place, and so `Trip` (which old installs have persisted) is untouched.
 */

export interface LedgerState {
  ledgers: Record<string, TripLedger>;
  /** What the account's backup hasn't heard about yet. See features/sync/syncTrips.ts. */
  sync: LedgerSyncState;
}

/**
 * Changes not yet uploaded, keyed `member:<id>`, `expense:<id>`, `settlement:<id>` or
 * `currency:<tripId>`: key → when, so a change made mid-upload isn't lost.
 */
export interface LedgerSyncState {
  dirty: Record<string, number>;
  /** `member:`, `expense:` and `settlement:` keys deleted here that the backup may still have. */
  deleted: string[];
  /** Server time of the newest change already pulled, per table. */
  cursors: { members?: string; expenses?: string; settlements?: string };
}

/** A change from the backup: the record, or nothing when it was deleted there. */
export interface RemoteLedgerRecord<T> {
  id: string;
  tripId: string;
  record?: T;
}

export interface RemoteLedgerChanges {
  /** The settle currency of trips that have a money view. Creates the ledger when it's new here. */
  currencies?: { tripId: string; currency: string; createdAt: number }[];
  members?: RemoteLedgerRecord<Member>[];
  expenses?: RemoteLedgerRecord<Expense>[];
  settlements?: RemoteLedgerRecord<Settlement>[];
  cursors?: LedgerSyncState['cursors'];
}

export const ledgerKey = {
  member: (id: string) => `member:${id}`,
  expense: (id: string) => `expense:${id}`,
  settlement: (id: string) => `settlement:${id}`,
  currency: (tripId: string) => `currency:${tripId}`,
};

/** Every key a ledger's records sync under. */
function keysOf(l: TripLedger): string[] {
  return [
    ledgerKey.currency(l.tripId),
    ...l.members.map((m) => ledgerKey.member(m.id)),
    ...l.expenses.map((e) => ledgerKey.expense(e.id)),
    ...l.settlements.map((s) => ledgerKey.settlement(s.id)),
  ];
}

const emptySync = (): LedgerSyncState => ({ dirty: {}, deleted: [], cursors: {} });

function touched(sync: LedgerSyncState, keys: string[]): LedgerSyncState {
  if (!keys.length) return sync;
  const now = Date.now();
  return { ...sync, dirty: { ...sync.dirty, ...Object.fromEntries(keys.map((k) => [k, now])) } };
}

function forgotten(sync: LedgerSyncState, keys: string[]): LedgerSyncState {
  if (!keys.length) return sync;
  const gone = new Set(keys);
  return {
    ...sync,
    dirty: Object.fromEntries(Object.entries(sync.dirty).filter(([k]) => !gone.has(k))),
    deleted: [...new Set([...sync.deleted, ...keys])],
  };
}

/** Upserts or removes records by id; new ones go first, newest first. */
function merged<T extends { id: string; createdAt?: number }>(
  list: T[],
  changes: RemoteLedgerRecord<T>[],
): T[] {
  if (!changes.length) return list;
  const removed = new Set(changes.filter((c) => !c.record).map((c) => c.id));
  const incoming = new Map(changes.flatMap((c) => (c.record ? [[c.id, c.record] as const] : [])));
  const kept = list
    .filter((r) => !removed.has(r.id))
    .map((r) => {
      const next = incoming.get(r.id);
      incoming.delete(r.id);
      return next ?? r;
    });
  const fresh = [...incoming.values()].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  return [...fresh, ...kept];
}

export interface LedgerActions {
  /** Create the trip's ledger, or update its people and currency. */
  saveSetup: (tripId: string, setup: { currency: string; members: Member[] }) => void;
  /** Add or replace by id, so a repeated save can't create a duplicate. */
  saveExpense: (tripId: string, expense: Omit<Expense, 'createdAt' | 'updatedAt'>) => void;
  removeExpense: (tripId: string, expenseId: string) => void;
  /** Replace a saved rate with a looked-up one. Leaves anything edited or deleted meanwhile alone. */
  applyLookedUpRate: (tripId: string, expenseId: string, rate: number, rateDate: string) => void;
  addSettlement: (tripId: string, payment: Omit<Settlement, 'id' | 'createdAt'>) => string;
  removeSettlement: (tripId: string, settlementId: string) => void;
  /** Forgets a trip's ledger here. The trip's own deletion takes its records off the backup. */
  removeLedger: (tripId: string) => void;
  /** Takes over the currency friends already settle in. Only for a ledger with nothing entered. */
  adoptCurrency: (tripId: string, currency: string) => void;
  /** Queues every record for upload: an account was just attached to this phone. */
  queueAll: () => void;
  /** Clears what was uploaded, unless it changed again while the upload was running. */
  markPushed: (pushed: Record<string, number>, deleted: string[]) => void;
  /** Applies changes from the backup. Anything changed here and not yet uploaded is left alone. */
  applyRemote: (changes: RemoteLedgerChanges) => void;
  reset: () => void;
  /** Forgets every ledger and all sync state, without deleting anything anywhere. */
  clear: () => void;
}

export type LedgerStore = LedgerState & LedgerActions;

const hasEntries = (l: TripLedger) => l.expenses.length > 0 || l.settlements.length > 0;

export const useLedgerStore = create<LedgerStore>()(
  persist(
    (set, get) => {
      const update = (tripId: string, change: (ledger: TripLedger) => TripLedger) => {
        const ledger = get().ledgers[tripId];
        if (ledger) set({ ledgers: { ...get().ledgers, [tripId]: change(ledger) } });
      };

      return {
        ledgers: {},
        sync: emptySync(),

        saveSetup: (tripId, { currency, members }) => {
          const existing = get().ledgers[tripId];
          if (!existing) {
            const ledger: TripLedger = {
              tripId,
              currency,
              members,
              expenses: [],
              settlements: [],
              createdAt: Date.now(),
            };
            set({
              ledgers: { ...get().ledgers, [tripId]: ledger },
              sync: touched(get().sync, keysOf(ledger)),
            });
            return;
          }
          // Amounts have no rate to convert with, and anyone with entries has to stay on the trip.
          const kept = existing.members.filter(
            (m) => memberInUse(existing, m.id) && !members.some((next) => next.id === m.id),
          );
          const next = [...members, ...kept];
          const removed = existing.members.filter((m) => !next.some((n) => n.id === m.id));
          update(tripId, (l) => ({
            ...l,
            currency: hasEntries(l) ? l.currency : currency,
            members: next,
          }));
          set({
            sync: forgotten(
              touched(get().sync, [ledgerKey.currency(tripId), ...next.map((m) => ledgerKey.member(m.id))]),
              removed.map((m) => ledgerKey.member(m.id)),
            ),
          });
        },

        saveExpense: (tripId, expense) => {
          if (!get().ledgers[tripId]) return;
          update(tripId, (l) => {
            const now = Date.now();
            const previous = l.expenses.find((e) => e.id === expense.id);
            const saved: Expense = { ...expense, createdAt: previous?.createdAt ?? now, updatedAt: now };
            return {
              ...l,
              expenses: previous
                ? l.expenses.map((e) => (e.id === expense.id ? saved : e))
                : [saved, ...l.expenses],
            };
          });
          set({ sync: touched(get().sync, [ledgerKey.expense(expense.id)]) });
        },

        removeExpense: (tripId, expenseId) => {
          if (!get().ledgers[tripId]) return;
          update(tripId, (l) => ({ ...l, expenses: l.expenses.filter((e) => e.id !== expenseId) }));
          set({ sync: forgotten(get().sync, [ledgerKey.expense(expenseId)]) });
        },

        applyLookedUpRate: (tripId, expenseId, rate, rateDate) => {
          const before = get().ledgers[tripId];
          update(tripId, (l) => ({
            ...l,
            expenses: l.expenses.map((e) => {
              if (e.id !== expenseId || !hasProvisionalRate(e)) return e;
              const updated = applyRate(e, l.currency, rate, rateDate);
              return updated ? { ...updated, updatedAt: Date.now() } : e;
            }),
          }));
          if (get().ledgers[tripId] !== before) {
            set({ sync: touched(get().sync, [ledgerKey.expense(expenseId)]) });
          }
        },

        addSettlement: (tripId, payment) => {
          const id = newId();
          if (!get().ledgers[tripId]) return id;
          update(tripId, (l) => ({
            ...l,
            settlements: [{ ...payment, id, createdAt: Date.now() }, ...l.settlements],
          }));
          set({ sync: touched(get().sync, [ledgerKey.settlement(id)]) });
          return id;
        },

        removeSettlement: (tripId, settlementId) => {
          if (!get().ledgers[tripId]) return;
          update(tripId, (l) => ({
            ...l,
            settlements: l.settlements.filter((s) => s.id !== settlementId),
          }));
          set({ sync: forgotten(get().sync, [ledgerKey.settlement(settlementId)]) });
        },

        removeLedger: (tripId) => {
          const { [tripId]: removed, ...rest } = get().ledgers;
          if (!removed) return;
          const gone = new Set(keysOf(removed));
          const sync = get().sync;
          set({
            ledgers: rest,
            sync: {
              ...sync,
              dirty: Object.fromEntries(Object.entries(sync.dirty).filter(([k]) => !gone.has(k))),
              deleted: sync.deleted.filter((k) => !gone.has(k)),
            },
          });
        },

        adoptCurrency: (tripId, currency) => update(tripId, (l) => (hasEntries(l) ? l : { ...l, currency })),

        queueAll: () =>
          set({
            sync: touched(
              { ...get().sync, dirty: {}, deleted: [] },
              Object.values(get().ledgers).flatMap(keysOf),
            ),
          }),

        markPushed: (done, deleted) => {
          const sync = get().sync;
          const gone = new Set(deleted);
          set({
            sync: {
              ...sync,
              dirty: Object.fromEntries(Object.entries(sync.dirty).filter(([k, at]) => done[k] !== at)),
              deleted: sync.deleted.filter((k) => !gone.has(k)),
            },
          });
        },

        applyRemote: ({ currencies = [], members = [], expenses = [], settlements = [], cursors }) => {
          const sync = get().sync;
          const pending = (key: string) => key in sync.dirty || sync.deleted.includes(key);
          const ledgers = { ...get().ledgers };

          for (const { tripId, currency, createdAt } of currencies) {
            if (pending(ledgerKey.currency(tripId))) continue;
            const l = ledgers[tripId];
            ledgers[tripId] = l
              ? { ...l, currency }
              : { tripId, currency, members: [], expenses: [], settlements: [], createdAt };
          }

          const byTrip = <T>(changes: RemoteLedgerRecord<T>[], key: (id: string) => string) => {
            const grouped = new Map<string, RemoteLedgerRecord<T>[]>();
            for (const c of changes) {
              if (pending(key(c.id)) || !ledgers[c.tripId]) continue;
              grouped.set(c.tripId, [...(grouped.get(c.tripId) ?? []), c]);
            }
            return grouped;
          };
          for (const [tripId, changes] of byTrip(members, ledgerKey.member)) {
            ledgers[tripId] = { ...ledgers[tripId], members: merged(ledgers[tripId].members, changes) };
          }
          for (const [tripId, changes] of byTrip(expenses, ledgerKey.expense)) {
            ledgers[tripId] = { ...ledgers[tripId], expenses: merged(ledgers[tripId].expenses, changes) };
          }
          for (const [tripId, changes] of byTrip(settlements, ledgerKey.settlement)) {
            ledgers[tripId] = {
              ...ledgers[tripId],
              settlements: merged(ledgers[tripId].settlements, changes),
            };
          }

          set({ ledgers, sync: { ...sync, cursors: { ...sync.cursors, ...cursors } } });
        },

        // A local wipe. Signed in, the trips' own deletion takes all of this off the backup.
        reset: () => set({ ledgers: {}, sync: { ...emptySync(), cursors: get().sync.cursors } }),
        clear: () => set({ ledgers: {}, sync: emptySync() }),
      };
    },
    {
      name: 'travyy-ledger-v1',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ ledgers, sync }) => ({ ledgers, sync }),
      merge: (persisted, current) => ({ ...current, ...sanitizeLedgers(persisted) }),
    },
  ),
);
followOtherTabs(useLedgerStore);

const LedgerSyncSchema = z.object({
  dirty: z.record(z.string(), z.number()),
  deleted: z.array(z.string()),
  cursors: z.object({
    members: z.string().optional(),
    expenses: z.string().optional(),
    settlements: z.string().optional(),
  }),
});

/** Validate persisted ledgers record by record, like the app store. Exported for tests. */
export function sanitizeLedgers(raw: unknown): Partial<LedgerState> {
  const persisted = raw as { ledgers?: unknown; sync?: unknown } | null | undefined;
  const ledgers = persisted?.ledgers;
  if (!ledgers || typeof ledgers !== 'object') return {};
  const valid: Record<string, TripLedger> = {};
  for (const [tripId, value] of Object.entries(ledgers)) {
    const header = TripLedgerHeaderSchema.safeParse(value);
    if (!header.success || header.data.tripId !== tripId) continue;
    const record = value as Record<string, unknown>;
    const members = keepValid<Member>(record.members, MemberSchema);
    if (members.length === 0) continue;
    valid[tripId] = {
      ...header.data,
      members,
      expenses: keepValid<Expense>(record.expenses, ExpenseSchema),
      settlements: keepValid<Settlement>(record.settlements, SettlementSchema),
    };
  }
  // Saved before trips synced, or unreadable: queue everything. Uploading again is harmless.
  const sync =
    LedgerSyncSchema.safeParse(persisted?.sync).data ??
    touched(emptySync(), Object.values(valid).flatMap(keysOf));
  return { ledgers: valid, sync };
}
