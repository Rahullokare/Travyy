import type { Expense, Member, Settlement, Trip, TripLedger } from '@/domain/models';
import { ledgerKey, useAppStore, useLedgerStore, type RemoteLedgerRecord } from '@/store';
import {
  applySharedRow,
  localPlaceOf,
  pushSharedTrips,
  refreshSharedTrips,
  refreshTripShares,
  stopIdOf,
} from './syncSharedTrips';
import {
  expenseFromRow,
  memberFromRow,
  parseStopRow,
  parseTripRow,
  settlementFromRow,
  toExpenseUpload,
  toMemberUpload,
  toSettlementUpload,
  toTripUpload,
  tripFromRow,
  type ExpenseUpload,
  type MemberUpload,
  type RemoteRecord,
  type SettlementUpload,
  type StopRow,
  type TripUpload,
} from './tripRows';

/**
 * Backs up trips (with their plans) and their costs, and brings in changes from the person's
 * other phones. Same round as `syncPlaces`: upload what changed here, then download what changed
 * elsewhere, last write wins per record. A trip and its plan are one record; each person,
 * expense and payment is its own, so costs added on two phones at once both survive.
 *
 * Trips shared with friends take a detour through `syncSharedTrips`, which merges plans stop by stop
 * and gives each phone its own copy of the places.
 *
 * Runs after places, which has already checked the account and brought in the places the plans
 * point at.
 */
export type TripTable = 'trips' | 'trip_members' | 'expenses' | 'settlements';

export interface TripsRemote {
  /** Insert or replace by id. A trip's stops are replaced with the plan sent. */
  saveTrips(rows: TripUpload[]): Promise<void>;
  saveMembers(rows: MemberUpload[]): Promise<void>;
  saveExpenses(rows: ExpenseUpload[]): Promise<void>;
  saveSettlements(rows: SettlementUpload[]): Promise<void>;
  setCurrency(tripId: string, currency: string): Promise<void>;
  /** Marks rows deleted, so the person's other phones hear about it. */
  softDelete(table: TripTable, ids: string[]): Promise<void>;
  /** Rows changed at or after `since` (all rows when undefined), oldest change first. */
  pull(table: TripTable, since: string | undefined, offset: number, limit: number): Promise<unknown[]>;
  /**
   * The trips friends are on together, and your role on each. Undefined when the server doesn't
   * know about shared trips yet.
   */
  shares(): Promise<unknown[] | undefined>;
  /** These trips' own rows, whenever they changed. */
  trips(ids: string[]): Promise<unknown[]>;
  /** Everything in one table for these trips, whenever it changed. */
  ofTrips(table: Exclude<TripTable, 'trips'>, tripIds: string[]): Promise<unknown[]>;
  /** Every live stop of these trips. */
  stops(tripIds: string[]): Promise<unknown[]>;
}

const UPLOAD_BATCH = 100;
const PAGE = 500;

async function inBatches<T>(rows: T[], send: (batch: T[]) => Promise<void>) {
  for (let i = 0; i < rows.length; i += UPLOAD_BATCH) await send(rows.slice(i, i + UPLOAD_BATCH));
}

/** Pages through one table's changes since `since`, handing each page over with the new cursor. */
async function pullAll<T extends { updatedAt: string }>(
  remote: TripsRemote,
  table: TripTable,
  since: string | undefined,
  parse: (raw: unknown) => T | undefined,
  apply: (changes: T[], cursor: string | undefined) => Promise<void> | void,
): Promise<number> {
  let cursor = since;
  let count = 0;
  for (let offset = 0; ; offset += PAGE) {
    const rows = await remote.pull(table, since, offset, PAGE);
    const changes = rows.map(parse).filter((c) => c !== undefined);
    for (const c of changes) if (!cursor || c.updatedAt > cursor) cursor = c.updatedAt;
    count += changes.length;
    await apply(changes, cursor);
    if (rows.length < PAGE) break;
  }
  return count;
}

const asLedgerChange = <T>({ id, tripId, record }: RemoteRecord<T>): RemoteLedgerRecord<T> => ({
  id,
  tripId,
  record,
});

export async function syncTrips(
  remote: TripsRemote,
  userId: string,
): Promise<{ uploaded: number; downloaded: number }> {
  const app = useAppStore.getState;
  const ledger = useLedgerStore.getState;
  let uploaded = 0;
  await refreshTripShares(remote);

  // 1. Trips and their plans. First, because everything else on the server hangs off a trip.
  {
    const { dirty, deleted } = app().tripSync;
    const places = new Map(app().places.map((p) => [p.id, p]));
    const shares = app().tripShares;
    const changed = app().trips.filter((t) => t.id in dirty && !shares[t.id]);
    await inBatches(
      changed.map((t) => toTripUpload(t, places)),
      (b) => remote.saveTrips(b),
    );
    if (deleted.length) await remote.softDelete('trips', deleted);
    // Shared trips clear their own mark, once the merged plan is up.
    const mine = Object.fromEntries(Object.entries(dirty).filter(([id]) => !shares[id]));
    app().markTripsPushed(mine, deleted);
    uploaded += changed.length + deleted.length + (await pushSharedTrips(remote));
  }

  // 2. Costs. Only for trips this phone has: a ledger left behind by a deleted trip has nowhere to go.
  {
    const { dirty, deleted } = ledger().sync;
    const trips = new Set(app().trips.map((t) => t.id));
    const ledgers = Object.values(ledger().ledgers).filter((l) => trips.has(l.tripId));
    const pick = <T extends { id: string }, U>(
      list: (l: (typeof ledgers)[number]) => T[],
      key: (id: string) => string,
      row: (tripId: string, r: T) => U,
    ) => ledgers.flatMap((l) => list(l).flatMap((r) => (key(r.id) in dirty ? [row(l.tripId, r)] : [])));

    const currencies = ledgers.filter((l) => ledgerKey.currency(l.tripId) in dirty);
    const members = pick((l) => l.members, ledgerKey.member, toMemberUpload);
    const expenses = pick(
      (l) => l.expenses,
      ledgerKey.expense,
      (tripId, e) =>
        toExpenseUpload(
          tripId,
          withStopId(e, (pid) => stopIdOf(tripId, pid)),
        ),
    );
    const settlements = pick((l) => l.settlements, ledgerKey.settlement, toSettlementUpload);

    for (const l of currencies) {
      if (!(await friendsCurrencyStands(remote, l))) await remote.setCurrency(l.tripId, l.currency);
    }
    // People before what they paid: payments point at them.
    await inBatches(members, (b) => remote.saveMembers(b));
    await inBatches(expenses, (b) => remote.saveExpenses(b));
    await inBatches(settlements, (b) => remote.saveSettlements(b));

    const ids = (prefix: string) =>
      deleted.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
    const gone: [TripTable, string[]][] = [
      ['settlements', ids('settlement:')],
      ['expenses', ids('expense:')],
      ['trip_members', ids('member:')],
    ];
    for (const [table, list] of gone) if (list.length) await remote.softDelete(table, list);

    ledger().markPushed(dirty, deleted);
    uploaded += currencies.length + members.length + expenses.length + settlements.length + deleted.length;
  }

  const hadLedger = new Set(Object.keys(ledger().ledgers));

  // 3. Download trips, rebuilding the plan of each one that changed from its stops.
  let downloaded = await pullAll(
    remote,
    'trips',
    app().tripSync.cursor,
    (raw) => {
      const row = parseTripRow(raw);
      return row && { row, updatedAt: row.updated_at };
    },
    async (changes, cursor) => {
      // Joined on another phone since this round began: find out before reading its plan.
      const unknown = changes.some(
        ({ row }) => row.owner_id && row.owner_id !== userId && !row.deleted_at && !app().tripShares[row.id],
      );
      if (unknown) await refreshTripShares(remote);
      const live = changes.filter((c) => !c.row.deleted_at).map((c) => c.row);
      const stops = new Map<string, StopRow[]>();
      for (let i = 0; i < live.length; i += UPLOAD_BATCH) {
        const raw = await remote.stops(live.slice(i, i + UPLOAD_BATCH).map((t) => t.id));
        for (const s of raw.map(parseStopRow)) {
          if (s) stops.set(s.trip_id, [...(stops.get(s.trip_id) ?? []), s]);
        }
      }
      for (const row of live) applySharedRow(row, stops.get(row.id) ?? []);
      const known = new Set(app().places.map((p) => p.id));
      const upserts = live.flatMap((row): Trip[] => {
        // Shared trips were just applied. Someone else's that isn't shared with you (you left it a
        // moment ago) isn't yours to show.
        if (app().tripShares[row.id] || (row.owner_id && row.owner_id !== userId)) return [];
        const trip = tripFromRow(row, stops.get(row.id) ?? [], (id) => known.has(id));
        return trip ? [trip] : [];
      });
      app().applyRemoteTrips({
        upserts,
        deletedIds: changes.filter((c) => c.row.deleted_at).map((c) => c.row.id),
        cursor,
      });
      // The settle currency lives on the trip row. A new one here starts the trip's ledger.
      const here = new Set(app().trips.map((t) => t.id));
      ledger().applyRemote({
        currencies: live.flatMap((row) =>
          row.currency && here.has(row.id) && app().tripShares[row.id]?.role !== 'viewer'
            ? [{ tripId: row.id, currency: row.currency, createdAt: Date.parse(row.created_at) }]
            : [],
        ),
      });
    },
  );

  await refreshSharedTrips(remote);

  // 4. Download costs: people first, so what they paid has someone to belong to.
  downloaded += await pullAll(
    remote,
    'trip_members',
    ledger().sync.cursors.members,
    (raw) => memberFromRow(raw, userId),
    (changes, cursor) =>
      ledger().applyRemote({
        members: changes.map(asLedgerChange<Member>),
        cursors: { members: cursor },
      }),
  );
  downloaded += await pullAll(
    remote,
    'expenses',
    ledger().sync.cursors.expenses,
    expenseChange,
    (changes, cursor) =>
      ledger().applyRemote({
        expenses: changes.map(asLedgerChange<Expense>),
        cursors: { expenses: cursor },
      }),
  );
  downloaded += await pullAll(
    remote,
    'settlements',
    ledger().sync.cursors.settlements,
    settlementFromRow,
    (changes, cursor) =>
      ledger().applyRemote({
        settlements: changes.map(asLedgerChange<Settlement>),
        cursors: { settlements: cursor },
      }),
  );

  await fillSharedLedgers(remote, userId, hadLedger);
  return { uploaded, downloaded };
}

/** An expense row, with the stop it paid for under the id that place has on this phone. */
function expenseChange(raw: unknown): RemoteRecord<Expense> | undefined {
  const change = expenseFromRow(raw);
  if (!change?.record) return change;
  return { ...change, record: withStopId(change.record, (id) => localPlaceOf(change.tripId, id)) };
}

function withStopId(e: Expense, map: (id: string) => string): Expense {
  return e.stop ? { ...e, stop: { ...e.stop, placeId: map(e.stop.placeId) } } : e;
}

/**
 * Two friends may each set up a trip's costs before hearing from the other. The first currency
 * stands when this phone has nothing entered in its own: takes it over instead of replacing it.
 */
async function friendsCurrencyStands(remote: TripsRemote, mine: TripLedger): Promise<boolean> {
  if (!useAppStore.getState().tripShares[mine.tripId]) return false;
  if (mine.expenses.length || mine.settlements.length) return false;
  const row = (await remote.trips([mine.tripId])).map(parseTripRow)[0];
  if (!row?.currency || row.currency === mine.currency) return false;
  const costs = await remote.ofTrips('expenses', [mine.tripId]);
  if (!costs.some((raw) => expenseFromRow(raw)?.record)) return false;
  useLedgerStore.getState().adoptCurrency(mine.tripId, row.currency);
  return true;
}

/**
 * The cursors only bring what changed since the last pull, and costs that arrive before their trip
 * has a ledger here are passed over. So a shared trip whose ledger is new on this phone gets all of
 * its costs, and the people are read in full every time: someone can join before costs are set up.
 */
async function fillSharedLedgers(remote: TripsRemote, userId: string, hadLedger: ReadonlySet<string>) {
  const app = useAppStore.getState;
  const ledger = useLedgerStore.getState;
  const ids = Object.entries(app().tripShares).flatMap(([id, s]) => (s.role === 'viewer' ? [] : [id]));
  if (!ids.length) return;
  const members = (await remote.ofTrips('trip_members', ids)).flatMap((raw) => {
    const change = memberFromRow(raw, userId);
    return change ? [change] : [];
  });
  ledger().applyRemote({ members: members.map(asLedgerChange<Member>) });
  for (const id of ids) {
    app().setTripMembers(
      id,
      members.flatMap((m) => (m.tripId === id && m.record ? [m.record] : [])),
    );
  }
  const fresh = ids.filter((id) => ledger().ledgers[id] && !hadLedger.has(id));
  if (!fresh.length) return;
  const expenses = (await remote.ofTrips('expenses', fresh)).flatMap((raw) => expenseChange(raw) ?? []);
  const settlements = (await remote.ofTrips('settlements', fresh)).flatMap(
    (raw) => settlementFromRow(raw) ?? [],
  );
  ledger().applyRemote({
    expenses: expenses.map(asLedgerChange<Expense>),
    settlements: settlements.map(asLedgerChange<Settlement>),
  });
}
