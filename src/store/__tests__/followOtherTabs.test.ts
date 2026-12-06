import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { useAppStore } from '@/store';
import { followOtherTabs } from '../followOtherTabs';

/** What `persist` saves for the app store, as another tab would write it. */
const saved = (state: object, version = useAppStore.persist.getOptions().version) =>
  JSON.stringify({ state, version });

function otherTabSaves(tab: EventTarget, newValue: string | null, key = 'travyy-store-v1') {
  tab.dispatchEvent(Object.assign(new Event('storage'), { key, newValue }));
}

describe('another tab saving', () => {
  let tab: EventTarget;
  let stop: () => void;

  beforeEach(() => {
    useAppStore.setState({ onboarded: false });
    useAppStore.getState().reset();
    tab = new EventTarget();
    stop = followOtherTabs(useAppStore, tab);
  });
  afterEach(() => stop());

  it('is taken in, so an old tab no longer writes over it', () => {
    // This tab still thinks onboarding isn't done; another tab finished it.
    otherTabSaves(tab, saved({ ...useAppStore.getState(), onboarded: true, profile: { name: 'Rahul' } }));
    expect(useAppStore.getState().onboarded).toBe(true);
    expect(useAppStore.getState().profile.name).toBe('Rahul');

    // This tab's own next change keeps what the other tab saved.
    useAppStore.getState().setBio('Cafés first');
    expect(useAppStore.getState().onboarded).toBe(true);
    expect(useAppStore.getState().profile).toMatchObject({ name: 'Rahul', bio: 'Cafés first' });
  });

  it('is cleaned like a launch would clean it', () => {
    otherTabSaves(tab, saved({ onboarded: 'yes', places: [{ broken: true }] }));
    expect(useAppStore.getState().onboarded).toBe(false);
    expect(useAppStore.getState().places).toEqual([]);
  });

  it('is ignored when it is another store, cleared, unreadable or from another version', () => {
    const before = useAppStore.getState();
    otherTabSaves(tab, saved({ onboarded: true }), 'travyy-ledger-v1');
    otherTabSaves(tab, null);
    otherTabSaves(tab, '{not json');
    otherTabSaves(tab, saved({ onboarded: true }, 99));
    expect(useAppStore.getState()).toBe(before);
  });

  it('stops being followed once stopped', () => {
    stop();
    otherTabSaves(tab, saved({ ...useAppStore.getState(), onboarded: true }));
    expect(useAppStore.getState().onboarded).toBe(false);
  });
});
