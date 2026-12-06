import { useAppStore } from '@/store';
import { authEnabled, useSession } from './session';

/** Whether the app itself is open: onboarded and, in a build with accounts, signed in. */
export function useInApp(): boolean {
  const onboarded = useAppStore((s) => s.onboarded);
  const session = useSession();
  return onboarded && (!authEnabled || !!session);
}

/** Where "home" is: the map once in the app, else onboarding (the slides, or the sign-in step). */
export function useHomeHref(): '/' | '/onboarding' {
  return useInApp() ? '/' : '/onboarding';
}
