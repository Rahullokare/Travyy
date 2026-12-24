import { beforeEach, describe, expect, it } from '@jest/globals';
import type { NewPlace } from '@/domain/models';
import { entitlementsOf } from '@/features/paywall/entitlements';
import { canEditTrip, useAppStore, useLedgerStore, type TripRole } from '@/store';
import { syncPlaces } from '../syncPlaces';
import { syncTrips } from '../syncTrips';
import { ASHA, BEN, CARA, makeServer, type Server } from '../__fixtures__/sharedTripServer';

const app = useAppStore.getState;
const ledger = useLedgerStore.getState;

const spot = (name: string, lat: number): NewPlace => ({
  name,
  lat,
  lng: 73.8,
  city: 'Goa',
  countryCode: 'IN',
  category: 'sight',
  sourcePlatform: 'manual',
});

/** Everything a phone holds, so one test can pass several phones around. */
type Phone = { user: string; app: ReturnType<typeof app>; ledger: ReturnType<typeof ledger> };
let server: Server;
let blank: Omit<Phone, 'user'>;
let phones: Record<string, Phone>;
let inHand: string;

/** Picks up a phone. `name` is the user, or "user/anything" for another phone of theirs. */
function pickUp(name: string) {
  phones[inHand] = { user: inHand.split('/')[0], app: { ...app() }, ledger: { ...ledger() } };
  const next = phones[name] ?? { ...blank, user: name.split('/')[0] };
  useAppStore.setState(next.app);
  useLedgerStore.setState(next.ledger);
  inHand = name;
}
async function sync(name = inHand) {
  if (name !== inHand) pickUp(name);
  const user = name.split('/')[0];
  const remotes = server.remotes(user);
  await syncPlaces(remotes.places, user);
  return syncTrips(remotes.trips, user);
}

let tripId: string;
const plan = () => {
  const names = new Map(app().places.map((p) => [p.id, p.name]));
  return app()
    .trips.find((t) => t.id === tripId)
    ?.days.map((d) => d.placeIds.map((id) => names.get(id)));
};
const placeId = (name: string) => app().places.find((p) => p.name === name)!.id;
const add = (name: string, lat: number, day: number) =>
  app().editPlan(tripId, { type: 'add', day, placeIds: app().addPlaces([spot(name, lat)]) });

beforeEach(async () => {
  useAppStore.setState({
    sync: { dirty: {}, deleted: [] },
    vaultSync: { dirty: {}, deleted: [] },
    tripSync: { dirty: {}, deleted: [] },
    tripShares: {},
  });
  app().reset();
  ledger().clear();
  blank = { app: { ...app() }, ledger: { ...ledger() } };
  phones = {};
  inHand = ASHA;
  server = await makeServer();

  // Asha plans Fort on day 1 and Beach on day 2.
  const ids = app().addPlaces([spot('Fort', 15.49), spot('Beach', 15.9)]);
  tripId = app().createTrip({ name: 'Goa', city: 'Goa', placeIds: ids, days: 2 });
  app().editPlan(tripId, { type: 'move', day: 1, placeId: placeId('Fort') });
  app().editPlan(tripId, { type: 'move', day: 2, placeId: placeId('Beach') });
  await sync();
});

const joinAs = async (user: string, role: Exclude<TripRole, 'owner'>) => {
  await server.join(ASHA, user, tripId, role);
  await sync(user);
};

describe('a trip friends are on together', () => {
  it('arrives with its plan, as copies in the friend’s own saves', async () => {
    // Ben has been using the app: his cursor is past everything Asha did.
    pickUp(BEN);
    app().addPlaces([spot('Ben’s café', 12)]);
    await sync();
    await joinAs(BEN, 'editor');
    expect(plan()).toEqual([['Fort'], ['Beach']]);
    expect(app().tripShares[tripId]).toMatchObject({ role: 'editor', people: 2 });
    expect(phones[ASHA].app.places.some((p) => p.id === placeId('Fort'))).toBe(false);
    expect(app().tripSync.dirty).toEqual({});
    // A friend's trip doesn't use up the one free trip.
    expect(entitlementsOf(app()).tripsPlanned).toBe(0);
    await sync(ASHA);
    expect(app().tripShares[tripId]).toMatchObject({ role: 'owner', people: 2 });
  });

  it('keeps what both changed at the same time', async () => {
    await joinAs(BEN, 'editor');
    await sync(ASHA);
    // Neither has heard from the other yet.
    add('Market', 15.6, 1);
    pickUp(BEN);
    add('Café', 15.7, 1);
    app().editPlan(tripId, { type: 'remove', placeId: placeId('Beach') });
    await sync(ASHA);
    await sync(BEN);
    await sync(ASHA);
    const [day1, day2] = plan()!;
    expect([...day1].sort()).toEqual(['Café', 'Fort', 'Market']);
    expect(day2).toEqual([]);
    const asha = plan();
    await sync(BEN);
    expect(plan()).toEqual(asha);
    // And it stays that way: nothing keeps going back and forth.
    expect(app().tripSync.dirty).toEqual({});
    await sync(ASHA);
    expect(plan()).toEqual(asha);
  });

  it('carries moves and new orders across', async () => {
    await joinAs(BEN, 'editor');
    app().editPlan(tripId, { type: 'move', day: 1, placeId: placeId('Beach'), before: placeId('Fort') });
    await sync();
    await sync(ASHA);
    expect(plan()).toEqual([['Beach', 'Fort'], []]);
  });

  it('shows a place two friends both added once, and loses neither’s', async () => {
    await joinAs(BEN, 'editor');
    await sync(ASHA);
    add('Artjuna', 15.6, 1);
    pickUp(BEN);
    add('Artjuna', 15.6, 2);
    for (const who of [ASHA, BEN, ASHA, BEN, ASHA]) await sync(who);
    for (const who of [ASHA, BEN]) {
      pickUp(who);
      expect(
        plan()!
          .flat()
          .filter((n) => n === 'Artjuna'),
      ).toHaveLength(1);
    }
    // Taken out by one, it's gone for both.
    app().editPlan(tripId, { type: 'remove', placeId: placeId('Artjuna') });
    await sync();
    await sync(ASHA);
    expect(plan()!.flat()).not.toContain('Artjuna');
  });

  it('works the same on a second phone of someone who joined', async () => {
    await joinAs(BEN, 'editor');
    await sync(); // Ben's new places are backed up on the round after they arrive.
    await sync(`${BEN}/tablet`);
    expect(plan()).toEqual([['Fort'], ['Beach']]);
    expect(app().places).toHaveLength(2);
    add('Market', 15.6, 1);
    await sync();
    await sync(BEN);
    expect(plan()![0]).toEqual(['Fort', 'Market']);
  });

  it('keeps an edit made while the upload was on its way', async () => {
    await joinAs(BEN, 'editor');
    add('Market', 15.6, 1);
    const remotes = server.remotes(BEN);
    const save = remotes.trips.saveTrips;
    await syncTrips(
      {
        ...remotes.trips,
        async saveTrips(rows) {
          await save(rows);
          add('Café', 15.7, 2);
        },
      },
      BEN,
    );
    expect(Object.keys(app().tripSync.dirty)).toEqual([tripId]);
    await sync();
    await sync(ASHA);
    expect(plan()).toEqual([
      ['Fort', 'Market'],
      ['Beach', 'Café'],
    ]);
  });
});

describe('someone who joined to look', () => {
  it('follows the plan and changes nothing', async () => {
    await joinAs(CARA, 'viewer');
    expect(plan()).toEqual([['Fort'], ['Beach']]);
    expect(canEditTrip(tripId)).toBe(false);
    app().editPlan(tripId, { type: 'remove', placeId: placeId('Fort') });
    app().replanTrip(tripId);
    expect(plan()).toEqual([['Fort'], ['Beach']]);
    // Deleting a save would empty the stop here: the next sync puts the plan back as it is.
    app().removePlace(placeId('Fort'));
    await sync();
    expect(plan()).toEqual([['Fort'], ['Beach']]);
    expect(app().tripSync.dirty).toEqual({});

    pickUp(ASHA);
    add('Market', 15.6, 1);
    await sync();
    await sync(CARA);
    expect(plan()![0]).toEqual(['Fort', 'Market']);
  });
});

describe('costs on a shared trip', () => {
  const setUp = (currency = 'INR') =>
    ledger().saveSetup(tripId, { currency, members: app().tripShares[tripId]?.members ?? [] });
  const cost = (id: string, title: string, stop?: string) => {
    const me = ledger().ledgers[tripId].members.find((m) => m.isSelf)!.id;
    ledger().saveExpense(tripId, {
      id: `40000000-0000-4000-8000-00000000000${id}`,
      title,
      category: 'food',
      spentOn: '2026-12-20',
      amountMinor: 1000,
      payers: [{ memberId: me, amountMinor: 1000 }],
      splitMode: 'equal',
      shares: [{ memberId: me, amountMinor: 1000 }],
      ...(stop ? { stop: { placeId: placeId(stop), name: stop } } : {}),
    });
  };
  const titles = () =>
    ledger()
      .ledgers[tripId]?.expenses.map((e) => e.title)
      .sort();

  it('have everyone who joined on them, once, whoever sets them up', async () => {
    await joinAs(BEN, 'editor');
    await sync(ASHA);
    setUp();
    cost('1', 'Dinner', 'Fort');
    await sync();
    await sync(BEN);
    expect(titles()).toEqual(['Dinner']);
    const members = ledger().ledgers[tripId].members;
    expect(members).toHaveLength(2);
    expect(members.filter((m) => m.isSelf)).toHaveLength(1);
    // The cost is on the same stop, under the id that place has on Ben's phone.
    expect(ledger().ledgers[tripId].expenses[0].stop?.placeId).toBe(placeId('Fort'));

    cost('2', 'Scooters', 'Beach');
    // Saving the people again must not trip over the ones who have accounts.
    ledger().saveSetup(tripId, { currency: 'INR', members });
    await sync();
    await sync(ASHA);
    expect(titles()).toEqual(['Dinner', 'Scooters']);
    expect(ledger().ledgers[tripId].expenses.find((e) => e.title === 'Scooters')?.stop?.placeId).toBe(
      placeId('Beach'),
    );
  });

  it('come and go with the right to edit', async () => {
    await joinAs(BEN, 'viewer');
    await sync(ASHA);
    setUp();
    cost('1', 'Dinner');
    await sync();
    await sync(BEN);
    expect(ledger().ledgers[tripId]).toBeUndefined();
    await server.setRole(ASHA, BEN, tripId, 'editor');
    await sync(BEN);
    expect(titles()).toEqual(['Dinner']);
    await server.setRole(ASHA, BEN, tripId, 'viewer');
    await sync(BEN);
    expect(ledger().ledgers[tripId]).toBeUndefined();
    expect(plan()).toEqual([['Fort'], ['Beach']]);
  });

  it('keep the currency costs are already in', async () => {
    await joinAs(BEN, 'editor');
    await sync(ASHA);
    setUp('INR');
    cost('1', 'Dinner');
    pickUp(BEN);
    setUp('EUR');
    await sync(ASHA);
    await sync(BEN);
    expect(ledger().ledgers[tripId].currency).toBe('INR');
    await sync(ASHA);
    expect(ledger().ledgers[tripId].currency).toBe('INR');
  });
});

describe('when it ends', () => {
  it('takes the trip off the phone of someone removed, with unsent changes and all', async () => {
    await joinAs(BEN, 'editor');
    add('Market', 15.6, 1);
    await server.remove(ASHA, BEN, tripId);
    await sync();
    expect(app().trips).toEqual([]);
    expect(app().tripSync).toMatchObject({ dirty: {}, deleted: [] });
    // The places it brought stay in Ben's saves.
    expect(
      app()
        .places.map((p) => p.name)
        .sort(),
    ).toEqual(['Beach', 'Fort', 'Market']);
    await sync(ASHA);
    expect(plan()).toEqual([['Fort'], ['Beach']]);
  });

  it('leaves the owner’s plan whole, friends’ stops included, on all their phones', async () => {
    await joinAs(BEN, 'editor');
    add('Market', 15.6, 1);
    await sync();
    await sync(ASHA);
    await server.stop(ASHA, tripId);
    await sync();
    await sync();
    expect(app().tripShares).toEqual({});
    await sync(`${ASHA}/tablet`);
    expect(plan()).toEqual([['Fort', 'Market'], ['Beach']]);
  });

  it('a reset or delete by a friend never deletes the trip for the others', async () => {
    await joinAs(BEN, 'editor');
    app().removeTrip(tripId);
    expect(app().tripSync.deleted).toEqual([]);
    await sync(CARA);
    await joinAs(CARA, 'editor');
    app().reset();
    expect(app().tripSync.deleted).toEqual([]);
    await sync(ASHA);
    expect(plan()).toEqual([['Fort'], ['Beach']]);
  });

  it('deleted by its owner, it leaves everyone’s phone', async () => {
    await joinAs(BEN, 'editor');
    pickUp(ASHA);
    app().removeTrip(tripId);
    await sync();
    pickUp(BEN);
    add('Market', 15.6, 1);
    await sync();
    expect(app().trips).toEqual([]);
  });
});

it('everything else still syncs with a database that doesn’t have shared trips yet', async () => {
  const remotes = server.remotes(ASHA);
  add('Market', 15.6, 1);
  await syncPlaces(remotes.places, ASHA);
  await syncTrips({ ...remotes.trips, shares: async () => undefined }, ASHA);
  await sync(`${ASHA}/tablet`);
  expect(plan()![0]).toEqual(['Fort', 'Market']);
});
