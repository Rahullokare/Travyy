import { describe, expect, it, jest } from '@jest/globals';

jest.mock('@/features/auth/supabase', () => ({ supabase: { rpc: jest.fn() } }));

// eslint-disable-next-line import/first
import { supabase } from '@/features/auth/supabase';
// eslint-disable-next-line import/first
import { fetchPublicProfile } from '../username';

type Rpc = (name: string, args: object) => Promise<{ data: unknown; error: unknown }>;
const mockRpc = supabase!.rpc as unknown as jest.Mock<Rpc>;

describe('fetchPublicProfile', () => {
  it('is null, not undefined, for someone who doesn’t exist (React Query fails on undefined)', async () => {
    mockRpc.mockResolvedValueOnce({ data: [], error: null });
    await expect(fetchPublicProfile('@Nobody')).resolves.toBeNull();
    expect(mockRpc).toHaveBeenCalledWith('public_profile', { handle: 'nobody' });
  });

  it('reads a profile row', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ username: 'asha', display_name: 'Asha', bio: null, joined_at: '2026-11-20T00:00:00Z' }],
      error: null,
    });
    await expect(fetchPublicProfile('asha')).resolves.toEqual({
      username: 'asha',
      name: 'Asha',
      bio: undefined,
      joinedAt: '2026-11-20T00:00:00Z',
    });
  });

  it('throws when the server fails, so the page can offer to retry', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: new Error('offline') });
    await expect(fetchPublicProfile('asha')).rejects.toThrow('offline');
  });
});
