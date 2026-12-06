import type { Expense, Member, Settlement, Trip } from '@/domain/models';
import { ledgerKey, useAppStore, useLedgerStore, type RemoteLedgerRecord } from '@/store';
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

  // 1. Trips and their plans. First, because everything else on the server hangs off a trip.
  {
    const { dirty, deleted } = app().tripSync;
    const places = new Map(app().places.map((p) => [p.id, p]));
    const changed = app().trips.filter((t) => t.id in dirty);
    await inBatches(
      changed.map((t) => toTripUpload(t, places)),
      (b) => remote.saveTrips(b),
    );
    if (deleted.length) await remote.softDelete('trips', deleted);
    app().markTripsPushed(dirty, deleted);
    uploaded += changed.length + deleted.length;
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
    const expenses = pick((l) => l.expenses, ledgerKey.expense, toExpenseUpload);
    const settlements = pick((l) => l.settlements, ledgerKey.settlement, toSettlementUpload);

    for (const l of currencies) await remote.setCurrency(l.tripId, l.currency);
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
      const live = changes.filter((c) => !c.row.deleted_at).map((c) => c.row);
      const stops = new Map<string, StopRow[]>();
      for (let i = 0; i < live.length; i += UPLOAD_BATCH) {
        const raw = await remote.stops(live.slice(i, i + UPLOAD_BATCH).map((t) => t.id));
        for (const s of raw.map(parseStopRow)) {
          if (s) stops.set(s.trip_id, [...(stops.get(s.trip_id) ?? []), s]);
        }
      }
      const known = new Set(app().places.map((p) => p.id));
      const upserts = live.flatMap((row): Trip[] => {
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
          row.currency && here.has(row.id)
            ? [{ tripId: row.id, currency: row.currency, createdAt: Date.parse(row.created_at) }]
            : [],
        ),
      });
    },
  );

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
    expenseFromRow,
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

  return { uploaded, downloaded };
}
