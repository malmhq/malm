import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { hex, tokens } from './theme.ts';

test('the copied colours are those of the design system the web app installs', async () => {
  const css = await readFile(
    new URL('../../../../../web/node_modules/@malmhq/design-system/tokens.css', import.meta.url),
    'utf8',
  );
  const light = css.slice(css.indexOf(':root {'), css.indexOf('\n}', css.indexOf(':root {')));
  const current = Object.keys(tokens).map((name) => [
    name,
    new RegExp(`\\n\\s*${name}: ([^;]+);`, 'u').exec(light)?.[1],
  ]);

  expect(Object.fromEntries(current)).toStrictEqual(tokens);
  // As the web renders them.
  expect(hex(tokens['--foreground'])).toBe('#292929');
});
