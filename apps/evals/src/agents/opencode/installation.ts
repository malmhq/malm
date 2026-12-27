import { opencodeVersion } from '@malm/eval-contracts';
import { cliInstallation } from '../shared/cli-installation.ts';
export { opencodeVersion } from '@malm/eval-contracts';
export const opencodeInstallation = cliInstallation({
  kind: 'opencode',
  version: opencodeVersion,
  install: `--libc=glibc --no-audit --no-fund opencode-ai@${opencodeVersion}`,
  // On amd64 npm installs two platform packages; keep only the one the postinstall linked.
  after:
    'cd lib/node_modules/opencode-ai && for package in node_modules/opencode-linux-*; do [ "$package/bin/opencode" -ef bin/opencode.exe ] || rm -rf "$package"; done',
  // With a plugin configured, OpenCode installs its SDK on first start, which needs the whole
  // memory of a trial sandbox. Install it in the image so that start has nothing to fetch.
  setup: `npm install --prefix /home/malm/.config/opencode --ignore-scripts --no-audit --no-fund @opencode-ai/plugin@${opencodeVersion}
rm -rf /root/.npm
chown -R malm:malm /home/malm/.config`,
});
