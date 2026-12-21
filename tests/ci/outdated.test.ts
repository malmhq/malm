import { isOverCap, newestEligible } from '../../.github/scripts/check-outdated.rule.ts';
import { expect, test } from 'vitest';

const now = new Date('2026-12-21T12:00:00Z');
const times = {
  '1.0.0': '2026-01-01T00:00:00Z',
  '1.1.0': '2026-12-10T00:00:00Z',
  '1.2.0': '2026-12-19T00:00:00Z',
  '2.0.0-beta.1': '2026-12-01T00:00:00Z',
};

test('counts the newest stable version that is at least 3 days old', () => {
  expect(newestEligible('1.0.0', times, now)).toBe('1.1.0');
});

test('does not count when only a younger release is newer', () => {
  expect(newestEligible('1.1.0', times, now)).toBeUndefined();
});

test('keeps the cap boundary: equal passes, one over fails', () => {
  expect(isOverCap(45, 45)).toBe(false);
  expect(isOverCap(46, 45)).toBe(true);
});
