"""Run one preparation step in a sandbox of the organization's provider.

Preparation on a provider organization never touches the controller's Docker
daemon. The controller's local preparation child calls this helper to fetch a pinned
Git checkout or to run the install script once, in a sandbox Harbor's provider
environment creates from the same runtime definition every trial uses.
"""

import asyncio
import importlib.util
import json
import os
import shlex
import shutil
import signal
import sys
from pathlib import Path

MAX_INPUT = 2 * 1024**2
INSTALL_DIRECTORY = '/opt/malm/install'
LOG_LIMIT = 4000


def load_environment_module(name):
    spec = importlib.util.spec_from_file_location(
        'malm_providers', Path(__file__).parents[2] / 'execution' / 'harbor' / 'harbor-providers.py'
    )
    registry = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = registry
    spec.loader.exec_module(registry)
    return registry.load_provider(name), registry.load_settings()


def write_definition(directory, request):
    """The trials' task environment directory: one Dockerfile, the readiness check and the recorder."""
    definition = directory / 'definition'
    definition.mkdir(mode=0o700)
    (definition / 'Dockerfile').write_text(request['dockerfile'])
    shutil.copytree(request['readiness'], definition / 'mcp-readiness-check')
    (definition / 'cli-recorder.mjs').write_text(request['recorder'])
    for name, script in request['scripts'].items():
        (definition / name).write_text(script)
    return definition


async def start_environment(request, directory):
    # One working directory per operation: a git preparation runs the fetch and then the install check.
    directory = directory / request['operation']
    directory.mkdir(mode=0o700, exist_ok=True)
    module, shared = load_environment_module(request['sandbox_provider'])
    from harbor.models.task.config import EnvironmentConfig
    from harbor.models.trial.paths import TrialPaths

    settings = shared.read_provider_settings(
        {
            'sandbox_timeout_sec': request['provider']['sandbox_timeout_sec'],
            'labels': request['provider']['labels'],
        }
    )
    paths = TrialPaths(directory / 'harbor')
    paths.mkdir()
    environment = module.Environment(
        environment_dir=write_definition(directory, request),
        # The trials' own template name, so the template one trial built serves this too.
        environment_name='eval',
        session_id=request['session_id'],
        trial_paths=paths,
        task_env_config=EnvironmentConfig(docker_image=None, cpus=2, memory_mb=2048, workdir='/workspace'),
        malm_provider=settings,
    )
    await environment.start(force_build=False)
    return environment


async def exec_ok(environment, command, **options):
    result = await environment.exec(command, **options)
    if result.return_code != 0:
        log = ((result.stdout or '') + (result.stderr or '')).strip()
        raise RuntimeError(log[-LOG_LIMIT:] or f'exit {result.return_code}')
    return result


async def fetch_git(environment, request, directory):
    revision = request['revision']
    await exec_ok(
        environment,
        'mkdir -p /checkout && cd /checkout && git init . '
        f'&& git -c protocol.file.allow=never -c protocol.ext.allow=never fetch --depth=1 {shlex.quote(request["url"])} {shlex.quote(revision)} '
        '&& git -c advice.detachedHead=false checkout --detach FETCH_HEAD',
        user='root',
        env={'HOME': '/tmp', 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_TERMINAL_PROMPT': '0', 'GIT_LFS_SKIP_SMUDGE': '1'},
    )
    head = await exec_ok(environment, 'git -C /checkout rev-parse HEAD', user='root')
    checkout = directory / 'checkout'
    await environment.download_dir('/checkout', checkout)
    return {'revision': head.stdout.strip()}


async def install_check(environment, request, directory):
    """The install script and uploads every trial runs as root, then the author's readiness probe as the agent."""
    env = request['env']
    await exec_ok(environment, f'mkdir -p {INSTALL_DIRECTORY}/upload', user='root')
    await environment.upload_file(Path(request['script']), f'{INSTALL_DIRECTORY}/install.sh')
    for upload in request['uploads']:
        source, target = Path(upload['source']), upload['target']
        if source.is_dir():
            await exec_ok(environment, f'mkdir -p {shlex.quote(target)}', user='root')
            await environment.upload_dir(source, target)
        else:
            await exec_ok(environment, f'mkdir -p {shlex.quote(os.path.dirname(target))}', user='root')
            await environment.upload_file(source, target)
    installed = await exec_ok(
        environment, f'sh {INSTALL_DIRECTORY}/install.sh 2>&1', user='root', env=env, timeout_sec=None
    )
    log = (installed.stdout or '') + (installed.stderr or '')
    if request['probe']:
        probe = await exec_ok(environment, shlex.join(request['probe']), cwd='/workspace')
        log += (probe.stdout or '') + (probe.stderr or '')
    return {'log': log}


OPERATIONS = {'fetch-git': fetch_git, 'install-check': install_check}


async def run(request):
    directory = Path(request['directory'])
    environment = await start_environment(request, directory)
    try:
        reply = await OPERATIONS[request['operation']](environment, request, directory)
    finally:
        await environment.stop(delete=True)
    print(json.dumps(reply))


async def main_async(request):
    # The controller cancels with SIGTERM; cancelling the task lets run's finally delete the sandbox.
    task = asyncio.current_task()
    for name in ('SIGTERM', 'SIGINT'):
        asyncio.get_running_loop().add_signal_handler(getattr(signal, name), task.cancel)
    await run(request)


if __name__ == '__main__':
    key = ''
    try:
        raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        if len(raw) > MAX_INPUT:
            raise ValueError('The provider preparation request exceeds its bound.')
        request = json.loads(raw)
        if request['operation'] not in OPERATIONS:
            raise ValueError('Unknown provider preparation operation.')
        key = Path(request['key_file']).read_text().strip()
        if not key:
            raise ValueError('The provider key file holds no value.')
        for variable in load_environment_module(request['sandbox_provider'])[0].key_env:
            os.environ[variable] = key
        asyncio.run(main_async(request))
    except asyncio.CancelledError:
        print(json.dumps({'error': 'Preparation was cancelled; its sandbox was deleted.'}), file=sys.stderr)
        sys.exit(130)
    except Exception as error:  # noqa: BLE001 - the helper reports every runtime failure.
        message = str(error).replace(key, '[redacted]') if key else str(error)
        print(json.dumps({'error': message[-8192:]}), file=sys.stderr)
        sys.exit(1)
