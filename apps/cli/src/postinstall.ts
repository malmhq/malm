import { homedir } from 'node:os';
import { sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repairSkills } from './api-client/management/lifecycle.ts';
import {
  hasManagedSkills,
  setupLifecycle,
  skillsAutoInstallOff,
  skillsAutoInstallOffNotice,
} from './skills/skill-lifecycle.ts';
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const workspace = process.env['INIT_CWD'];
if (workspace && hasManagedSkills(workspace)) {
  try {
    await repairSkills(workspace, packageRoot);
    process.stderr.write('Malm: project Skills repaired. Read their SKILL.md files and go on.\n');
  } catch {
    process.stderr.write(
      'Malm: CLI installed, but project Skills were not repaired. Run malm eval setup --config ./eval.json in that project to inspect the conflict.\n',
    );
  }
}
// The workspace's own `pnpm install` runs this script from the checkout, not from node_modules.
if (packageRoot.includes(`${sep}node_modules${sep}`)) {
  if (skillsAutoInstallOff()) {
    process.stderr.write(
      `Malm: Skills for your account not installed or updated. ${skillsAutoInstallOffNotice}\n`,
    );
  } else {
    try {
      await setupLifecycle(homedir(), packageRoot, 'global');
      process.stderr.write(
        'Malm: Skills installed for your account. Read their SKILL.md files under ~/.agents/skills and go on.\n',
      );
    } catch {
      process.stderr.write(
        'Malm: CLI installed, but the Skills were not. Run malm skills install --global to retry.\n',
      );
    }
  }
}
