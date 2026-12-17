import { describe, expect, it } from '@jest/globals';
import { darkTheme, lightTheme, resolveTheme } from '@/shared/theme';

describe('resolveTheme', () => {
  it('uses the chosen look whatever the phone is set to', () => {
    expect(resolveTheme('light', 'dark')).toBe(lightTheme);
    expect(resolveTheme('dark', 'light')).toBe(darkTheme);
  });

  it('follows the phone when set to automatic', () => {
    expect(resolveTheme('system', 'dark')).toBe(darkTheme);
    expect(resolveTheme('system', 'light')).toBe(lightTheme);
    expect(resolveTheme('system', null)).toBe(lightTheme);
  });
});
