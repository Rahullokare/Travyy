import { beforeEach, describe, expect, it } from '@jest/globals';
import { useAppStore } from '@/store';
import { syncAccount, type AccountRemote } from '../syncAccount';

const remote = (entitlements: unknown, usage: unknown[] = []): AccountRemote => ({
  entitlements: async () => entitlements,
  aiUsage: async () => usage,
});

beforeEach(() => {
  useAppStore.setState({ account: {} });
});

describe('reading the account’s plan and AI usage', () => {
  it('keeps what the server granted and the latest month’s count', async () => {
    await syncAccount(
      remote({ is_pro: true, pro_until: '2027-01-01T00:00:00Z', trip_passes: 2, pass_until: null }, [
        { month: '2026-10', imports: 15 },
        { month: '2026-11', imports: 4 },
      ]),
    );
    expect(useAppStore.getState().account).toEqual({
      isPro: true,
      proUntil: Date.parse('2027-01-01T00:00:00Z'),
      tripPasses: 2,
      aiImports: { month: '2026-11', count: 4 },
    });
  });

  it('treats a missing row as nothing granted, and replaces an older report', async () => {
    useAppStore.setState({ account: { isPro: true } });
    await syncAccount(remote(null));
    expect(useAppStore.getState().account).toEqual({});
  });

  it('ignores rows that don’t parse', async () => {
    await syncAccount(remote({ is_pro: 'yes' }, [{ month: 'soon', imports: -1 }]));
    expect(useAppStore.getState().account).toEqual({});
  });

  it('survives a reset of this phone’s data, and is cleared by signing out', async () => {
    await syncAccount(remote({ is_pro: true, pro_until: null, trip_passes: 0, pass_until: null }));
    useAppStore.getState().reset();
    expect(useAppStore.getState().account.isPro).toBe(true);
    useAppStore.getState().applyAccount({});
    expect(useAppStore.getState().account).toEqual({});
  });
});
