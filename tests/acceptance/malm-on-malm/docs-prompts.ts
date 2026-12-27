import { readFile } from 'node:fs/promises';

// The docs and the web app own their "Copy prompt" setup prompts. The malm-on-malm eval pastes
// them word for word, so it derives them from those files instead of keeping its own copies.
export const docsPrompts = async (): Promise<Record<string, string>> => {
  // A JSX template literal: escaped characters such as \` belong to the text, not its end.
  const prompt = /const prompt = `((?:\\[\s\S]|[^\\`])*)`/u
    .exec(await readFile('docs/site/snippets/copy-agent-prompt.jsx', 'utf8'))?.[1]
    ?.replaceAll('\\`', '`');
  if (prompt === undefined) {
    throw new Error(
      'The copy-agent-prompt snippet changed shape; update tests/acceptance/malm-on-malm.',
    );
  }
  const webPrompt = /`(Onboard me[^`]*\$\{guide\}[^`]*)`/u.exec(
    await readFile('apps/web/src/components/agent-prompt.ts', 'utf8'),
  )?.[1];
  if (webPrompt === undefined) {
    throw new Error('The web agent prompt changed shape; update tests/acceptance/malm-on-malm.');
  }
  return {
    'onboarding-snippet': prompt,
    // The Cloud prompt: a trial sandbox has no Docker, so the local guide stops at its first step.
    'one-prompt-setup': webPrompt.replace('${guide}', 'onboarding-cloud.md'),
  };
};
