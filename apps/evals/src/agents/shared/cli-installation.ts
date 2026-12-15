/**
 * One agent CLI, installed by a root shell script under /opt/malm/agents/<kind> and
 * linked onto PATH. Every platform runs the same script: Docker through `RUN`, a
 * provider by replaying the same instructions.
 */
export const cliInstallation = (options: {
  kind: 'claude' | 'codex' | 'opencode';
  version: string;
  /** The npm package spec and install flags, after `npm install --global`. */
  install: string;
  /** Shell commands run in the prefix directory after the install, before the version check. */
  after?: string;
  /** Shell commands for the agent image (not the reviewer's identity) after the CLI is linked. */
  setup?: string;
}) => {
  const { kind, version } = options;
  const prefix = `/opt/malm/agents/${kind}`;
  return {
    id: `${kind}@${version}`,
    kind,
    script: `#!/usr/bin/env bash
set -euo pipefail
npm install --global --prefix ${prefix} ${options.install}
rm -rf /root/.npm
${options.after ? `(cd ${prefix} && ${options.after})\n` : ''}${prefix}/bin/${kind} --version | grep -Fq ${version}
ln -sf ${prefix}/bin/${kind} /usr/local/bin/${kind}
${options.setup ?? ''}`,
  };
};
