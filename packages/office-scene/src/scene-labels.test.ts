import { describe, expect, test } from 'bun:test';
import { defaultLabelMode, shouldShowMemberLabel } from './scene-labels.ts';
import { resolveReducedMotion } from './use-motion-preference.ts';

describe('nameplate visibility', () => {
  test('all mode shows everyone', () => {
    expect(shouldShowMemberLabel('all', 'a', null)).toBe(true);
  });

  test('focus mode keeps only the selected member visible without hovering', () => {
    expect(shouldShowMemberLabel('focus', 'a', null)).toBe(false);
    expect(shouldShowMemberLabel('focus', 'a', 'a')).toBe(true);
    expect(shouldShowMemberLabel('focus', 'a', 'b')).toBe(false);
  });

  test('starts decluttered', () => {
    expect(defaultLabelMode()).toBe('focus');
  });
});

describe('motion preference', () => {
  test('follows the system unless overridden', () => {
    expect(resolveReducedMotion('system', true)).toBe(true);
    expect(resolveReducedMotion('system', false)).toBe(false);
    expect(resolveReducedMotion('normal', true)).toBe(false);
    expect(resolveReducedMotion('reduce', false)).toBe(true);
  });
});
