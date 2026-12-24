import { useState } from 'react';
import { confirm, notify } from '@/shared/lib/platform';
import { useAppStore } from '@/store';
import { deleteAccount } from './deleteAccount';
import { signOut } from './session';

/**
 * The delete-account flow behind Profile › Delete account and the public /delete-account page:
 * asks first, deletes everything on the server, then signs out and clears this phone.
 */
export function useDeleteAccount(onDeleted?: () => void) {
  const [deleting, setDeleting] = useState(false);

  const start = async () => {
    if (
      !(await confirm({
        title: 'Delete your account?',
        message:
          'This deletes your account and everything in it, on every phone: your saves, vaults, trips, costs and profile. Vaults and trips you made are deleted for the people in them too. On trips other people made, your name stays on their costs. This can’t be undone.',
        confirmText: 'Delete account',
        destructive: true,
      }))
    )
      return;
    setDeleting(true);
    try {
      await deleteAccount();
    } catch (error) {
      setDeleting(false);
      notify('Couldn’t delete your account', error instanceof Error ? error.message : undefined);
      return;
    }
    await signOut();
    useAppStore.getState().forgetOtherAccount();
    setDeleting(false);
    onDeleted?.();
    notify('Your account is deleted', 'Everything in it is gone. Thanks for trying Travyy.');
  };

  return { deleting, start };
}
