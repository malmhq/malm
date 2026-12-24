/**
 * Small real packages a flow packs itself: each installs a `semver` command that prints its argument.
 * Their names say "auth" and "token", which the credential-name guard must not refuse.
 */
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const packTarball = async (directory: string, version: string) => {
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({ name: 'malm-auth-semver', version, bin: { semver: 'cli.js' } }),
  );
  await writeFile(
    join(directory, 'cli.js'),
    '#!/usr/bin/env node\nconsole.log(process.argv[2]);\n',
  );
  await run('npm', ['pack', '--silent'], { cwd: directory });
  return `malm-auth-semver-${version}.tgz`;
};

/** A wheel is a zip with a module and its metadata; no build tool or network is needed. */
const wheelScript = `
import sys, zipfile
name, version = sys.argv[1], sys.argv[2]
info = f'malm_token_semver-{version}.dist-info'
files = {
    'malm_token_semver.py': 'import sys\\ndef main():\\n    print(sys.argv[1])\\n',
    f'{info}/METADATA': f'Metadata-Version: 2.1\\nName: malm-auth-semver\\nVersion: {version}\\n',
    f'{info}/WHEEL': 'Wheel-Version: 1.0\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n',
    f'{info}/entry_points.txt': '[console_scripts]\\nsemver = malm_token_semver:main\\n',
}
files[f'{info}/RECORD'] = ''.join(f'{path},,\\n' for path in [*files, f'{info}/RECORD'])
with zipfile.ZipFile(name, 'w') as wheel:
    for path, text in files.items():
        wheel.writestr(path, text)
`;

export const buildWheel = async (directory: string, version: string) => {
  const name = `malm_token_semver-${version}-py3-none-any.whl`;
  await run('python3', ['-I', '-c', wheelScript, name, version], { cwd: directory });
  return name;
};
