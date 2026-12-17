import { z } from 'zod';
import {
  ExpenseSchema,
  MemberSchema,
  SettlementSchema,
  TripSchema,
  type Expense,
  type Member,
  type Place,
  type Settlement,
  type Trip,
} from '@/domain/models';

/**
 * Rows of `public.trips`, `trip_stops`, `trip_members`, `expenses` and `settlements`
 * (supabase/migrations), and what the phone sends to the `save_*` functions. Times are ISO
 * strings there, milliseconds here. Text is cut to what the columns accept, so one long name
 * can't fail a whole upload.
 */

const iso = (ms: number) => new Date(ms).toISOString();
/** The tables allow 1–60 days and 1–N characters. */
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));
const cut = (text: string, max: number) => text.slice(0, max);

// ---------------------------------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------------------------------

export interface StopUpload {
  place_id: string;
  day: number;
  position: number;
  name: string;
  city: string | null;
  country_code: string | null;
  category: string;
  lat: number;
  lng: number;
}

export interface TripUpload {
  id: string;
  name: string;
  city: string;
  day_count: number;
  from_link: boolean;
  created_at: string;
  stops: StopUpload[];
}

/** A trip and its whole plan. Each stop carries a copy of its place: saved places are private. */
export function toTripUpload(trip: Trip, places: ReadonlyMap<string, Place>): TripUpload {
  const seen = new Set<string>();
  const stops: StopUpload[] = [];
  for (const { day, placeIds } of trip.days) {
    placeIds.forEach((pid, position) => {
      const place = places.get(pid);
      // One place appears once per trip on the server; a place since deleted has nothing to copy.
      if (!place || seen.has(pid)) return;
      seen.add(pid);
      stops.push({
        place_id: pid,
        day: clamp(day, 1, 60),
        position,
        name: cut(place.name, 200),
        city: place.city ?? null,
        country_code: place.countryCode ?? null,
        category: place.category,
        lat: place.lat,
        lng: place.lng,
      });
    });
  }
  return {
    id: trip.id,
    name: cut(trip.name, 120),
    city: trip.city,
    day_count: clamp(trip.days.length, 1, 60),
    from_link: trip.shared === true,
    created_at: iso(trip.createdAt),
    stops,
  };
}

export interface MemberUpload {
  id: string;
  trip_id: string;
  name: string;
  is_self: boolean;
}

export const toMemberUpload = (tripId: string, m: Member): MemberUpload => ({
  id: m.id,
  trip_id: tripId,
  name: cut(m.name, 80) || '?',
  is_self: m.isSelf === true,
});

export interface ExpenseUpload {
  id: string;
  trip_id: string;
  title: string;
  category: string;
  spent_on: string;
  amount_minor: number;
  original: Expense['original'] | null;
  payers: Expense['payers'];
  split_mode: string;
  shares: Expense['shares'];
  stop: Expense['stop'] | null;
  created_at: string;
}

export const toExpenseUpload = (tripId: string, e: Expense): ExpenseUpload => ({
  id: e.id,
  trip_id: tripId,
  title: cut(e.title, 200),
  category: e.category,
  spent_on: e.spentOn,
  amount_minor: e.amountMinor,
  original: e.original ?? null,
  payers: e.payers,
  split_mode: e.splitMode,
  shares: e.shares,
  stop: e.stop ?? null,
  created_at: iso(e.createdAt),
});

export interface SettlementUpload {
  id: string;
  trip_id: string;
  from_member: string;
  to_member: string;
  amount_minor: number;
  paid_on: string;
  created_at: string;
}

export const toSettlementUpload = (tripId: string, s: Settlement): SettlementUpload => ({
  id: s.id,
  trip_id: tripId,
  from_member: s.fromId,
  to_member: s.toId,
  amount_minor: s.amountMinor,
  paid_on: s.paidOn,
  created_at: iso(s.createdAt),
});

// ---------------------------------------------------------------------------------------------
// Downloads. Untrusted like anything off the network: a row that doesn't parse is skipped.
// ---------------------------------------------------------------------------------------------

/** A change to one record: the record, or nothing when it was deleted. */
export interface RemoteRecord<T> {
  id: string;
  tripId: string;
  updatedAt: string;
  record?: T;
}

const Changed = { updated_at: z.string(), deleted_at: z.string().nullable() };
// Postgres `bigint` may arrive as a string.
const Amount = z.coerce.number();

const TripRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string().nullable(),
  day_count: z.number().int(),
  currency: z.string().nullable(),
  from_link: z.boolean().optional(),
  created_at: z.string(),
  ...Changed,
});
export type TripRow = z.infer<typeof TripRowSchema>;

export const parseTripRow = (raw: unknown): TripRow | undefined => TripRowSchema.safeParse(raw).data;

const StopRowSchema = z.object({
  id: z.string(),
  trip_id: z.string(),
  place_id: z.string().nullable(),
  day: z.number().int(),
  position: z.number().int(),
});
export type StopRow = z.infer<typeof StopRowSchema>;

export const parseStopRow = (raw: unknown): StopRow | undefined => StopRowSchema.safeParse(raw).data;

/**
 * Rebuilds a trip's days from its live stops. Stops whose place isn't saved on this phone are
 * left out: places sync first, so those are places deleted since.
 */
export function tripFromRow(
  row: TripRow,
  stops: StopRow[],
  hasPlace: (id: string) => boolean,
): Trip | undefined {
  const dayCount = Math.max(1, row.day_count, ...stops.map((s) => s.day));
  const days = Array.from({ length: dayCount }, (_, i) => ({
    day: i + 1,
    placeIds: stops
      .filter((s) => s.day === i + 1 && s.place_id && hasPlace(s.place_id))
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
      .map((s) => s.place_id as string),
  }));
  return TripSchema.safeParse({
    id: row.id,
    name: row.name,
    city: row.city ?? '',
    days,
    createdAt: Date.parse(row.created_at),
    ...(row.from_link ? { shared: true } : {}),
  }).data;
}

const MemberRowSchema = z.object({
  id: z.string(),
  trip_id: z.string(),
  name: z.string(),
  user_id: z.string().nullable(),
  ...Changed,
});

export function memberFromRow(raw: unknown, userId: string): RemoteRecord<Member> | undefined {
  const row = MemberRowSchema.safeParse(raw).data;
  if (!row) return undefined;
  const base = { id: row.id, tripId: row.trip_id, updatedAt: row.updated_at };
  if (row.deleted_at) return base;
  const member = MemberSchema.safeParse({
    id: row.id,
    name: row.name,
    ...(row.user_id === userId ? { isSelf: true } : {}),
  }).data;
  return member ? { ...base, record: member } : undefined;
}

const ExpenseRowSchema = z.object({
  id: z.string(),
  trip_id: z.string(),
  title: z.string(),
  category: z.string(),
  spent_on: z.string(),
  amount_minor: Amount,
  original: z.unknown().nullable(),
  payers: z.unknown(),
  split_mode: z.string(),
  shares: z.unknown(),
  stop: z.unknown().nullable(),
  created_at: z.string(),
  ...Changed,
});

export function expenseFromRow(raw: unknown): RemoteRecord<Expense> | undefined {
  const row = ExpenseRowSchema.safeParse(raw).data;
  if (!row) return undefined;
  const base = { id: row.id, tripId: row.trip_id, updatedAt: row.updated_at };
  if (row.deleted_at) return base;
  const expense = ExpenseSchema.safeParse({
    id: row.id,
    title: row.title,
    category: row.category,
    spentOn: row.spent_on,
    amountMinor: row.amount_minor,
    ...(row.original ? { original: row.original } : {}),
    payers: row.payers,
    splitMode: row.split_mode,
    shares: row.shares,
    ...(row.stop ? { stop: row.stop } : {}),
    createdAt: Date.parse(row.created_at),
    updatedAt: Date.parse(row.updated_at),
  }).data;
  return expense ? { ...base, record: expense } : undefined;
}

const SettlementRowSchema = z.object({
  id: z.string(),
  trip_id: z.string(),
  from_member: z.string(),
  to_member: z.string(),
  amount_minor: Amount,
  paid_on: z.string(),
  created_at: z.string(),
  ...Changed,
});

export function settlementFromRow(raw: unknown): RemoteRecord<Settlement> | undefined {
  const row = SettlementRowSchema.safeParse(raw).data;
  if (!row) return undefined;
  const base = { id: row.id, tripId: row.trip_id, updatedAt: row.updated_at };
  if (row.deleted_at) return base;
  const settlement = SettlementSchema.safeParse({
    id: row.id,
    fromId: row.from_member,
    toId: row.to_member,
    amountMinor: row.amount_minor,
    paidOn: row.paid_on,
    createdAt: Date.parse(row.created_at),
  }).data;
  return settlement ? { ...base, record: settlement } : undefined;
}
