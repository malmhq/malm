import { expect, test } from 'vitest';
import { skillConflict, skillInstallationFailed, skillPathUnsafe } from './manifest.ts';

test('Skill installer errors carry their code, message and hint', () => {
  const errors = [skillPathUnsafe, skillConflict, skillInstallationFailed].map((make) => {
    const error = make('Message.', 'Hint.');
    return { code: error.code, message: error.message, hint: error.hint };
  });
  expect(errors).toStrictEqual([
    { code: 'SKILL_PATH_UNSAFE', message: 'Message.', hint: 'Hint.' },
    { code: 'SKILL_CONFLICT', message: 'Message.', hint: 'Hint.' },
    { code: 'SKILL_INSTALLATION_FAILED', message: 'Message.', hint: 'Hint.' },
  ]);
});
