import { createContext, useContext, useEffect, type ReactNode } from 'react';
import {
  Appearance,
  Platform,
  StyleSheet,
  useColorScheme,
  type ImageStyle,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { darkTheme, lightTheme, type Theme } from './tokens';

/** What the person picked: a fixed look, or whatever the phone is set to. */
export type ThemePreference = 'light' | 'dark' | 'system';

const ThemeContext = createContext<Theme>(lightTheme);

/** The theme for a preference, given the phone's own setting. Exported for tests. */
export function resolveTheme(preference: ThemePreference, system: string | null | undefined): Theme {
  const dark = preference === 'dark' || (preference === 'system' && system === 'dark');
  return dark ? darkTheme : lightTheme;
}

export function AppThemeProvider({
  preference = 'light',
  children,
}: {
  preference?: ThemePreference;
  children: ReactNode;
}) {
  // Telling the phone too makes native parts match: alerts, the keyboard, date pickers.
  // `unspecified` hands control back to the phone's setting, which useColorScheme then reports.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    Appearance.setColorScheme(preference === 'system' ? 'unspecified' : preference);
  }, [preference]);
  const system = useColorScheme();
  return <ThemeContext value={resolveTheme(preference, system)}>{children}</ThemeContext>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

/**
 * Theme-aware StyleSheet factory. Styles are created once per theme and cached,
 * so components get static StyleSheet performance with dark-mode support.
 *
 *   const useStyles = makeStyles((t) => ({ root: { backgroundColor: t.colors.background } }));
 *   const styles = useStyles();
 */
type NamedStyles = Record<string, ViewStyle | TextStyle | ImageStyle>;

export function makeStyles<S extends NamedStyles>(factory: (theme: Theme) => S & NamedStyles) {
  const cache = new WeakMap<Theme, Readonly<S>>();
  return function useStyles(): Readonly<S> {
    const theme = useTheme();
    let styles = cache.get(theme);
    if (!styles) {
      styles = StyleSheet.create(factory(theme));
      cache.set(theme, styles);
    }
    return styles;
  };
}
