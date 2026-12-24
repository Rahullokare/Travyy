import { z } from 'zod';
import { CategorySchema, type Place } from '@/domain/models';
import { newId } from '@/shared/lib/id';
import { useAppStore, type RemoteSpot } from '@/store';

/**
 * Vaults shared with friends. Each phone keeps the vault as an ordinary vault of its own saved
 * places; this round keeps it in step with `public.vault_spots`, where every spot is a copy that
 * everyone in the vault can read (saved places themselves stay private).
 *
 * Per shared vault: refresh the name, head count and your role, download what the others added
 * or took out, then upload places added here since last time (and take out ones removed here). A
 * viewer only downloads: the server would refuse their changes, and they stay on their phone. A place
 * from someone else joins your saves, so it shows on your map and you keep your own visited and
 * ❤ marks for it.
 */
export interface SpotUpload {
  id: string;
  vault_id: string;
  name: string;
  city: string | null;
  country: string | null;
  country_code: string | null;
  category: string;
  lat: number;
  lng: number;
  address: string | null;
}

export interface SharedVaultsRemote {
  /** The signed-in account. */
  me: string;
  /** Every vault with someone besides its owner in it that you can see: yours that are shared, and ones you joined. */
  memberships(): Promise<string[]>;
  /** The vault rows you can see: yours and ones you joined. Missing means gone or you were removed. */
  info(vaultIds: string[]): Promise<unknown[]>;
  /** How many people are in each vault besides the owner. */
  memberCounts(vaultIds: string[]): Promise<Record<string, number>>;
  /** The vaults, of these, that you joined as a viewer. */
  viewerIn(vaultIds: string[]): Promise<string[]>;
  /** Insert only: a retried upload must never overwrite. */
  insertSpots(rows: SpotUpload[]): Promise<void>;
  removeSpots(spotIds: string[]): Promise<void>;
  /** One vault's spots changed at or after `since` (all when undefined), oldest change first. */
  pullSpots(vaultId: string, since: string | undefined, offset: number, limit: number): Promise<unknown[]>;
  inviteToken(vaultId: string): Promise<string | undefined>;
  join(token: string): Promise<string>;
  leave(vaultId: string): Promise<void>;
  /** The owner cancels the invite link; returns the new one's token. */
  rotateInvite(vaultId: string): Promise<string>;
  /** Removes everyone and cancels the invite link. */
  stopSharing(vaultId: string): Promise<void>;
}

const InfoRow = z.object({
  id: z.string(),
  user_id: z.string().optional(),
  name: z.string().min(1),
  emoji: z.string().nullable(),
  created_at: z.string(),
  deleted_at: z.string().nullable(),
  invite_token: z.string().optional(),
});

const SpotRow = z.object({
  id: z.string(),
  vault_id: z.string(),
  name: z.string().min(1).max(200),
  city: z.string().nullable(),
  country: z.string().nullable(),
  country_code: z.string().nullable(),
  category: CategorySchema,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  address: z.string().nullable(),
  updated_at: z.string(),
  deleted_at: z.string().nullable(),
});

export function toSpotRow(vaultId: string, place: Place, id = newId()): SpotUpload {
  return {
    id,
    vault_id: vaultId,
    name: place.name.slice(0, 200),
    city: place.city ?? null,
    country: place.country ?? null,
    country_code: place.countryCode ?? null,
    category: place.category,
    lat: place.lat,
    lng: place.lng,
    address: place.address?.slice(0, 300) ?? null,
  };
}

export function parseVaultInfo(raw: unknown) {
  const row = InfoRow.safeParse(raw);
  return row.success ? row.data : undefined;
}

const PAGE = 500;
const UPLOAD_BATCH = 200;

export async function syncSharedVaults(remote: SharedVaultsRemote): Promise<void> {
  const store = useAppStore.getState;
  await discover(remote);
  const ids = Object.keys(store().shared);
  if (ids.length === 0) return;

  // 1. Still there? Name, head count and role.
  const [rows, counts, viewing] = await Promise.all([
    remote.info(ids),
    remote.memberCounts(ids),
    remote.viewerIn(ids).then((v) => new Set(v)),
  ]);
  const info = new Map(rows.map(parseVaultInfo).flatMap((r) => (r ? [[r.id, r] as const] : [])));
  for (const id of ids) {
    const row = info.get(id);
    const share = store().shared[id];
    if (!row || row.deleted_at) {
      // Deleted by its owner, or you were taken out: it stops being shared here.
      store().unshareVault(id);
      continue;
    }
    const people = 1 + (counts[id] ?? 0);
    if (share.role === 'owner' && row.invite_token && row.invite_token !== share.inviteToken) {
      if (people === 1) {
        // You stopped sharing on another phone. The spots taken down with it are not removals: the
        // vault stays as it is here, private again.
        store().unshareVault(id);
        continue;
      }
      // Someone was removed on another phone, which made a new link.
      store().startSharing(id, row.invite_token);
    }
    store().applySharedInfo(id, {
      ...(share.role === 'member' ? { name: row.name, emoji: row.emoji ?? undefined } : {}),
      people,
      viewer: viewing.has(id),
    });
  }

  for (const id of Object.keys(store().shared)) {
    const vault = store().vaults.find((v) => v.id === id);
    if (!vault) {
      store().unshareVault(id);
      continue;
    }
    // 2. Download what the others did first. A vault already shared from another phone (or by
    // you, on another device) then links its spots to the places here, so they aren't uploaded
    // a second time. Our own uploads come back too and are recognised by id.
    await download(remote, id);

    // 3. Upload what changed here.
    const placeIds = store().vaults.find((v) => v.id === id)?.placeIds ?? [];
    if (store().shared[id]?.viewer) forgetRemoved(id, placeIds);
    else if (store().shared[id]) await upload(remote, id, placeIds);
  }
}

/**
 * Shared vaults this phone doesn't know about yet: shared, or joined, on another of your devices,
 * or before this phone was signed in. A vault of yours that friends joined becomes shared here; one
 * you joined elsewhere arrives (its spots come with the download).
 */
/** Vaults deleted for everyone that you're still listed in: looked at once per run of the app. */
const passedOver = new Set<string>();

async function discover(remote: SharedVaultsRemote) {
  const store = useAppStore.getState;
  const unknown = [...new Set(await remote.memberships())].filter(
    (id) => !store().shared[id] && !passedOver.has(`${remote.me}:${id}`),
  );
  if (!unknown.length) return;
  const rows = (await remote.info(unknown)).map(parseVaultInfo).flatMap((r) => (r ? [r] : []));
  for (const row of rows) {
    if (row.deleted_at) {
      passedOver.add(`${remote.me}:${row.id}`);
      continue;
    }
    if (row.user_id === remote.me) {
      // Yours: only once it's on this phone (a vault you deleted here stays deleted).
      if (!store().vaults.some((v) => v.id === row.id)) continue;
      const token = await remote.inviteToken(row.id);
      if (token) store().startSharing(row.id, token);
    } else {
      store().joinSharedVault({
        id: row.id,
        name: row.name,
        emoji: row.emoji ?? undefined,
        createdAt: Date.parse(row.created_at),
      });
    }
  }
}

/** Places added to the vault here become spots; ones taken out here are taken out for everyone. */
async function upload(remote: SharedVaultsRemote, id: string, placeIds: string[]) {
  const store = useAppStore.getState;
  const { links } = store().shared[id];
  const byId = new Map(store().places.map((p) => [p.id, p]));
  const fresh = placeIds.flatMap((pid) => {
    const place = byId.get(pid);
    return place && !links[pid] ? [{ pid, row: toSpotRow(id, place) }] : [];
  });
  const inVault = new Set(placeIds);
  const removed = Object.entries(links).filter(([pid]) => !inVault.has(pid));
  for (let i = 0; i < fresh.length; i += UPLOAD_BATCH) {
    await remote.insertSpots(fresh.slice(i, i + UPLOAD_BATCH).map((f) => f.row));
  }
  if (removed.length) await remote.removeSpots(removed.map(([, spot]) => spot));
  store().linkSpots(
    id,
    Object.fromEntries(fresh.map((f) => [f.pid, f.row.id])),
    removed.map(([pid]) => pid),
  );
}

/**
 * A viewer took spots out on their phone: those stop being linked, so they are never taken out for
 * everyone, not even if the viewer is later made an editor.
 */
function forgetRemoved(id: string, placeIds: string[]) {
  const store = useAppStore.getState;
  const inVault = new Set(placeIds);
  const removed = Object.keys(store().shared[id].links).filter((pid) => !inVault.has(pid));
  if (removed.length) store().linkSpots(id, {}, removed);
}

/** What the others added or took out since the last pull, in pages. */
async function download(remote: SharedVaultsRemote, id: string) {
  const store = useAppStore.getState;
  const since = store().shared[id]?.cursor;
  let cursor = since;
  for (let offset = 0; ; offset += PAGE) {
    const page = await remote.pullSpots(id, since, offset, PAGE);
    const spots = page.map((r) => SpotRow.safeParse(r)).flatMap((r) => (r.success ? [r.data] : []));
    for (const s of spots) if (!cursor || s.updated_at > cursor) cursor = s.updated_at;
    store().applyRemoteSpots(id, {
      added: spots
        .filter((s) => !s.deleted_at)
        .map((s): RemoteSpot => ({
          spotId: s.id,
          place: {
            name: s.name,
            city: s.city ?? undefined,
            country: s.country ?? undefined,
            countryCode: s.country_code ?? undefined,
            category: s.category,
            lat: s.lat,
            lng: s.lng,
            address: s.address ?? undefined,
            sourcePlatform: 'manual',
          },
        })),
      removedSpotIds: spots.filter((s) => s.deleted_at).map((s) => s.id),
      cursor,
    });
    if (page.length < PAGE) break;
  }
}
