import { beforeEach, describe, expect, it } from '@jest/globals';
import { useAppStore, useLedgerStore } from '@/store';
import { syncProfile, type ProfileRemote } from '../syncProfile';

/** Your `profiles` row, stamping each write with its own clock as the database does. */
function fakeServer(displayName: string | null = null) {
  let tick = 0;
  const stamp = () => new Date(Date.UTC(2026, 10, 27, 0, 0, ++tick)).toISOString();
  const row = {
    display_name: displayName,
    bio: null as string | null,
    username: null as string | null,
    updated_at: stamp(),
  };
  const calls = { set: 0 };
  const remote: ProfileRemote & { beforeSet?: () => void } = {
    async get() {
      return { ...row };
    },
    async save({ name, bio }) {
      calls.set++;
      remote.beforeSet?.();
      row.display_name = name;
      row.bio = bio;
      row.updated_at = stamp();
      return row.updated_at;
    },
  };
  return { remote, row, calls };
}

const app = useAppStore.getState;

beforeEach(() => {
  useAppStore.setState({ profile: {} });
  useLedgerStore.setState({ ledgers: {}, sync: { dirty: {}, deleted: [], cursors: {} } });
});

describe('your name', () => {
  it('is trimmed, capped and only queued when it changes', () => {
    app().setDisplayName('  Asha  ');
    expect(app().profile).toMatchObject({ name: 'Asha' });
    const queued = app().profile.dirty;
    expect(queued).toBeDefined();
    app().setDisplayName('Asha');
    expect(app().profile.dirty).toBe(queued);
    app().setDisplayName('x'.repeat(200));
    expect(app().profile.name).toHaveLength(80);
    app().setDisplayName('   ');
    expect(app().profile.name).toBeUndefined();
  });

  it('goes up when changed here', async () => {
    const server = fakeServer('Old name');
    app().setDisplayName('Asha');
    expect(await syncProfile(server.remote)).toBe('uploaded');
    expect(server.row.display_name).toBe('Asha');
    expect(app().profile).toMatchObject({ name: 'Asha', updatedAt: server.row.updated_at });
    expect(app().profile.dirty).toBeUndefined();
  });

  it('clearing it clears it on the server', async () => {
    const server = fakeServer('Asha');
    await syncProfile(server.remote);
    app().setDisplayName('');
    await syncProfile(server.remote);
    expect(server.row.display_name).toBeNull();
  });

  it('comes down when changed on another phone, and nothing goes back up', async () => {
    const server = fakeServer('Asha K');
    expect(await syncProfile(server.remote)).toBe('downloaded');
    expect(app().profile).toMatchObject({ name: 'Asha K', updatedAt: server.row.updated_at });
    expect(await syncProfile(server.remote)).toBe('unchanged');
    expect(server.calls.set).toBe(0);
  });

  it('fills in an account with no name from what you called yourself on a trip', async () => {
    const server = fakeServer(null);
    useLedgerStore.setState({
      ledgers: {
        t1: {
          tripId: 't1',
          currency: 'INR',
          createdAt: 1,
          members: [{ id: 'm1', name: 'Asha', isSelf: true }],
          expenses: [],
          settlements: [],
        },
      },
    });
    expect(await syncProfile(server.remote)).toBe('uploaded');
    expect(server.row.display_name).toBe('Asha');
    expect(app().profile).toMatchObject({ name: 'Asha', updatedAt: server.row.updated_at });
    expect(app().profile.dirty).toBeUndefined();
  });

  it('keeps a rename made while the upload was in flight queued for next time', async () => {
    const server = fakeServer(null);
    app().setDisplayName('Asha');
    server.remote.beforeSet = () => {
      server.remote.beforeSet = undefined;
      const realNow = Date.now;
      Date.now = () => realNow() + 5;
      app().setDisplayName('Asha K');
      Date.now = realNow;
    };
    await syncProfile(server.remote);
    expect(app().profile.dirty).toBeDefined();
    await syncProfile(server.remote);
    expect(server.row.display_name).toBe('Asha K');
    expect(app().profile.dirty).toBeUndefined();
  });

  it('survives a reset of this phone’s data', () => {
    app().setDisplayName('Asha');
    app().reset();
    expect(app().profile.name).toBe('Asha');
  });
});

describe('bio and username', () => {
  it('the bio is tidied, capped and goes up with the name', async () => {
    const server = fakeServer('Asha');
    app().setBio('  Cafés   first,\n sights later ');
    expect(app().profile.bio).toBe('Cafés first, sights later');
    app().setBio('x'.repeat(300));
    expect(app().profile.bio).toHaveLength(160);
    app().setBio('Cafés first');
    await syncProfile(server.remote);
    // A new phone that hadn't pulled yet kept the name it didn't know, and now learns it.
    expect(server.row).toMatchObject({ display_name: 'Asha', bio: 'Cafés first' });
    await syncProfile(server.remote);
    expect(app().profile).toMatchObject({ name: 'Asha', bio: 'Cafés first' });
  });

  it('a bio changed on another phone comes down', async () => {
    const server = fakeServer('Asha');
    server.row.bio = 'Night owl';
    expect(await syncProfile(server.remote)).toBe('downloaded');
    expect(app().profile.bio).toBe('Night owl');
  });

  it('the username comes from the server, even while a name change waits to go up', async () => {
    const server = fakeServer('Asha');
    server.row.username = 'asha.k';
    await syncProfile(server.remote);
    expect(app().profile.username).toBe('asha.k');

    server.row.username = 'asha.travels';
    app().setDisplayName('Asha K');
    app().applyRemoteProfile({ name: 'Asha', username: 'asha.travels' }, 'later');
    expect(app().profile).toMatchObject({ name: 'Asha K', username: 'asha.travels' });
    expect(app().profile.dirty).toBeDefined();
  });

  it('is never sent up by sync, so it can only change through the server', async () => {
    const server = fakeServer('Asha');
    app().setUsername('made.up');
    app().setDisplayName('Asha K');
    await syncProfile(server.remote);
    expect(server.row.username).toBeNull();
    // And the next pull puts back what the server says.
    await syncProfile(server.remote);
    expect(app().profile.username).toBeUndefined();
  });
});
