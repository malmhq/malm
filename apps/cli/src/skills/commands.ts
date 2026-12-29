import type { Command } from 'commander';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { printProgress, printResult, startWorkflow, type OutputMode } from '../presentation.ts';
import {
  hasManagedSkills,
  restoreAbsentSkills,
  setupLifecycle,
  skillsAutoInstallOff,
} from './skill-lifecycle.ts';

/** A full install only into an account without one; after that, only what is absent. */
const ensureAccountSkills = async (packageRoot: string): Promise<boolean> => {
  if (hasManagedSkills(homedir())) {
    return restoreAbsentSkills(packageRoot);
  }
  await setupLifecycle(homedir(), packageRoot, 'global');
  return true;
};

export const registerSkillsCommands = (
  program: Command,
  mode: () => OutputMode,
  packageRoot: string,
): void => {
  // npm runs the postinstall script, but pnpm and bun skip it, and a Skill can be deleted later.
  program.hook('preAction', async (_program, action) => {
    if (action === program || (action.parent?.name() === 'skills' && action.name() === 'install')) {
      return;
    }
    if (skillsAutoInstallOff()) {
      return;
    }
    try {
      if (await ensureAccountSkills(packageRoot)) {
        printProgress(
          mode(),
          'Installed the Malm Skills for your account. Read their SKILL.md files under ~/.agents/skills and go on.',
        );
      }
    } catch {
      // A conflict or write error must never block the command; malm skills install --global reports it.
    }
  });
  program
    .command('skills')
    .description('Manage the Malm Skills for your agent')
    .command('install')
    .description(
      'Install the Malm Skills for your whole user account. The CLI already does this at install and at the first command; run this to repair them (malm eval setup --init adds them to one project). MALM_SKIP_SKILLS_INSTALL=1 turns the automatic installation and upgrades off',
    )
    .requiredOption('--global', 'Install for every project of this user account')
    .action(async () => {
      const currentMode = mode();
      startWorkflow(currentMode, 'Install Malm Skills');
      const result = await setupLifecycle(homedir(), packageRoot, 'global');
      const destinations = result.skills.destinations.map((destination) => ({
        ...destination,
        location: resolve(homedir(), destination.location.replace(/^~\//, '')),
      }));
      printResult({ ...result, skills: { ...result.skills, destinations } }, currentMode, {
        title: 'Malm Skills installed for your account',
        fields: [
          ['Skill version', result.skills.package_version],
          ...destinations.map((destination) => ['Location', destination.location] as const),
        ],
        next: 'Read the SKILL.md files under the printed locations and go on; a new agent session loads them by itself.',
      });
    });
};
