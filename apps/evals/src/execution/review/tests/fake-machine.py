"""Runs execute.py with a provider whose sandbox is a privileged local Linux container.

MALM_FAKE_LOG gets one line per sandbox opened and closed. MALM_FAKE_FULL names a file; while
it exists the provider has no room. MALM_FAKE_LARGEST_MB is the largest
sandbox the plan allows. MALM_FAKE_SURVIVOR names a review file whose room cannot be emptied.
"""

import asyncio
import os
import runpy
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace

HARBOR = Path(__file__).parents[2] / 'harbor'
IMAGE = 'mirror.gcr.io/library/python:3.12.16-slim-bookworm'


async def docker(*args, stdin=None):
    process = await asyncio.create_subprocess_exec(
        'docker', *args, stdin=asyncio.subprocess.PIPE if stdin else asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    stdout, stderr = await process.communicate(stdin)
    return SimpleNamespace(return_code=process.returncode, stdout=stdout.decode(), stderr=stderr.decode())


async def need(*args, stdin=None):
    result = await docker(*args, stdin=stdin)
    if result.return_code != 0:
        raise RuntimeError(result.stderr)
    return result.stdout


def log(text):
    with open(os.environ['MALM_FAKE_LOG'], 'a') as file:
        file.write(text + '\n')


class Environment:
    def __init__(self, *, session_id, malm_provider, task_env_config, **_kwargs):
        self.memory_mb = task_env_config.memory_mb
        self.labels = malm_provider['labels']
        self.name = f'malm-fake-machine-{session_id}'
        self.opened = False

    async def start(self, force_build):
        full = os.environ.get('MALM_FAKE_FULL')
        if full and os.path.exists(full):
            raise sys.modules['malm_provider_settings'].ProviderQuotaExceeded('Your plan has no VM left.')
        if self.memory_mb > int(os.environ.get('MALM_FAKE_LARGEST_MB', '4096')):
            raise sys.modules['malm_provider_settings'].ProviderSizeNotAllowed('size_not_allowed')
        privileges = [] if os.environ.get('MALM_FAKE_NO_NAMESPACES') else ['--privileged']
        await need('run', '-d', '--rm', '--init', '--network', 'none', *privileges, '--label', 'malm.test=review-machine',
                   '--name', self.name, IMAGE, 'sleep', '600')
        self.opened = True
        log(f'open {self.name} {self.memory_mb}')
        adapter = Path(__file__).with_name('fake-adapter.py').read_bytes()
        await need('exec', '-i', self.name, 'sh', '-c',
                   'useradd --create-home malm; mkdir -p /opt/malm /review/home; cat >/opt/malm/review-adapter.py', stdin=adapter)

    async def stop(self, delete):
        if self.opened:
            await docker('rm', '-f', self.name)
            log(f'close {self.name}')

    async def exec(self, command, cwd=None, env=None, user=None):
        survivor = os.environ.get('MALM_FAKE_SURVIVOR')
        if survivor and 'room.sh end' in command:
            room = command.split()[-1]
            if (await docker('exec', self.name, 'test', '-e', f'/tmp/malm-reviews/{room}/review/{survivor}')).return_code == 0:
                return SimpleNamespace(return_code=0, stdout='1\n', stderr='')
        variables = [part for key, value in (env or {}).items() for part in ('-e', f'{key}={value}')]
        return await docker('exec', '-u', user or 'malm', '-w', cwd or '/', *variables, self.name, 'bash', '-c', command)

    async def upload_dir(self, source, target):
        await need('exec', self.name, 'mkdir', '-p', target)
        await need('cp', f'{source}/.', f'{self.name}:{target}')
        await need('exec', self.name, 'chown', '-R', 'malm:malm', target)

    async def upload_file(self, source, target):
        await need('cp', str(source), f'{self.name}:{target}')
        await need('exec', self.name, 'chown', 'malm:malm', target)

    async def download_dir(self, source, target):
        await need('cp', f'{self.name}:{source}/.', str(target))

    async def download_file(self, source, target):
        await need('cp', f'{self.name}:{source}', str(target))


module = ModuleType('malm_provider_fake')
module.Environment = Environment
sys.modules[module.__name__] = module
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0], run_name='__main__')
