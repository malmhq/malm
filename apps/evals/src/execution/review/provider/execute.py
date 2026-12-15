"""Run the reviewer adapter in a sandbox of the organization's provider.

The controller's local review child calls this helper. Harbor's provider environment
creates the sandbox with Malm's labels, lifetime and model-key rule, so the provider's
proxy adds an API key and the sandbox only holds a placeholder. A plan login has no
proxy: it is uploaded into the sandbox, where the reviewer can read it. The evidence,
request and review directories match the local Docker reviewer's mounts, so the same
adapter runs unchanged.
"""

import asyncio
import hashlib
import importlib.util
import json
import os
import re
import signal
import sys
from pathlib import Path

MAX_INPUT = 2 * 1024**2
MAX_EVIDENCE_BYTES = 64 * 1024**2
MAX_EVIDENCE_TOTAL = 128 * 1024**2
MAX_EVIDENCE_FILES = 512
CONTROLLER_ENVIRONMENT = re.compile(
    r'^(CONTROLLER_|DATABASE|S3_|HCLOUD|LINEAR_|SECRET_KEYS_FILE)'
)
ENVIRONMENT_NAME = re.compile(r'[A-Za-z_][A-Za-z0-9_]*')
FILE_NAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]{0,63}')


def load_environment_module(filename):
    # The provider adapter lives beside the harbor launcher, not beside this review helper.
    spec = importlib.util.spec_from_file_location(
        'malm_e2b', Path(__file__).parents[2] / 'harbor' / filename
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def read_provider_key(path):
    key = Path(path).read_text().strip()
    if not key:
        raise ValueError('The provider key file holds no value.')
    return key


def write_definition(directory, dockerfile, files):
    """The provider's builder reads one Dockerfile and its context files."""
    directory.mkdir(mode=0o700, exist_ok=True)
    (directory / 'Dockerfile').write_text(dockerfile)
    (directory / 'Dockerfile').chmod(0o600)
    for name, content in files.items():
        if not FILE_NAME.fullmatch(name) or '/' in name:
            raise ValueError('The reviewer definition names an unsafe file.')
        (directory / name).write_text(content)
        (directory / name).chmod(0o600)


def evidence_inventory(snapshot, evidence_sha256):
    """The exact evidence bytes the snapshot manifest names, bounded like the local review."""
    manifest = snapshot / 'manifest.json'
    if hashlib.sha256(manifest.read_bytes()).hexdigest() != evidence_sha256:
        raise ValueError('The evidence snapshot changed after it was sealed.')
    sources = json.loads(manifest.read_bytes())
    inventory = []
    total = 0
    for path in sorted(snapshot.rglob('*')):
        if path.is_symlink():
            raise ValueError('The evidence snapshot contains a redirected path.')
        if path.is_dir():
            continue
        size = path.stat().st_size
        total += size
        if (
            size > MAX_EVIDENCE_BYTES
            or total > MAX_EVIDENCE_TOTAL
            or len(inventory) >= MAX_EVIDENCE_FILES
        ):
            raise ValueError('The evidence snapshot exceeds its bounded budget.')
        inventory.append((path, hashlib.sha256(path.read_bytes()).hexdigest(), size))
    for source in sources['sources']:
        if source['status'] != 'available':
            continue
        path = snapshot / source['path']
        if not path.resolve().is_relative_to(snapshot.resolve()):
            raise ValueError('The evidence manifest names a path outside the snapshot.')
        if (path, source['sha256'], source['bytes']) not in inventory:
            raise ValueError('The evidence manifest differs from the snapshot bytes.')
    return inventory


def assert_environment(environment):
    if not isinstance(environment, dict):
        raise ValueError('The reviewer environment must be a mapping.')
    for name, value in environment.items():
        if (
            not isinstance(name, str)
            or not ENVIRONMENT_NAME.fullmatch(name)
            or not isinstance(value, str)
            or CONTROLLER_ENVIRONMENT.match(name)
        ):
            raise ValueError('The reviewer environment names an unusable variable.')


PLAN_LOGIN_TARGET = '/run/malm-plan/login'


async def upload_plan_login(environment, source):
    """Place the plan login where only the reviewer user can read it."""
    if not source.is_file():
        raise RuntimeError('The plan login file is missing from the controller.')
    prepared = await environment.exec(
        'mkdir -p /run/malm-plan && chmod 700 /run/malm-plan && chown malm:malm /run/malm-plan',
        user='root',
    )
    if prepared.return_code != 0:
        raise RuntimeError('Could not create the plan login directory in the sandbox.')
    await environment.upload_file(source, PLAN_LOGIN_TARGET)
    protected = await environment.exec(
        f'chmod 600 {PLAN_LOGIN_TARGET} && chown malm:malm {PLAN_LOGIN_TARGET}', user='root'
    )
    if protected.return_code != 0:
        raise RuntimeError('Could not protect the plan login in the sandbox.')


async def run(request):
    module = load_environment_module('harbor-e2b-environment.py')
    from harbor.models.task.config import EnvironmentConfig
    from harbor.models.trial.paths import TrialPaths

    scratch = Path(request['directory'])
    snapshot = Path(request['snapshot'])
    for path in (scratch, snapshot):
        if not path.is_absolute() or path.resolve() != path or not path.is_dir():
            raise ValueError('The reviewer scratch and snapshot must be absolute directories.')
    inventory = evidence_inventory(snapshot, request['snapshot_sha256'])
    assert_environment(request['model_environment'])
    module.read_provider_settings(request['provider'])
    definition = scratch / 'definition'
    write_definition(definition, request['dockerfile'], request['files'])
    paths = TrialPaths(scratch / 'harbor')
    paths.mkdir()
    # A template is named after its definition, so another reviewer kind's template is
    # never reused for this one.
    definition_digest = hashlib.sha256(
        (request['dockerfile'] + json.dumps(request['files'], sort_keys=True)).encode()
    ).hexdigest()[:12]
    environment = module.MalmE2BEnvironment(
        environment_dir=definition,
        environment_name=f'reviewer-{definition_digest}',
        session_id=request['session_id'],
        trial_paths=paths,
        task_env_config=EnvironmentConfig(
            docker_image=None, cpus=2, memory_mb=2048, workdir='/review'
        ),
        malm_provider=request['provider'],
    )
    try:
        await environment.start(force_build=False)
        # The environment's default user is malm; root owns the setup, malm owns only what it writes.
        setup = await environment.exec(
            'mkdir -p /evidence /request /review/logs /review/home'
            ' && chown malm:malm /evidence /request',
            user='root',
        )
        if setup.return_code != 0:
            raise RuntimeError('The reviewer sandbox could not prepare its evidence directories.')
        await environment.upload_dir(snapshot, '/evidence')
        for name, value in [
            ('request.json', request['request']),
            ('judgment-schema.json', (request.get('submissions') or {}).get('schema')),
        ]:
            if value is None:
                continue
            file = scratch / name
            file.write_text(json.dumps(value))
            file.chmod(0o600)
            await environment.upload_file(file, '/request/' + name)
        plan_login = request.get('plan_login_file')
        if plan_login:
            await upload_plan_login(environment, Path(plan_login))
        sealed = await environment.exec(
            'chown -R malm:malm /review'
            ' && chmod -R a+rX /evidence /request'
            ' && chmod -R a-w /evidence',
            user='root',
        )
        if sealed.return_code != 0:
            raise RuntimeError('The reviewer sandbox could not seal its evidence.')
        result = await environment.exec(
            'python /opt/malm/review-adapter.py',
            # E2B does not carry the template's ENV into an exec; the reviewer's Claude settings live in HOME.
            env={
                **request['model_environment'],
                'HOME': '/review/home',
                'REWARDKIT_LOG_DIR': '/review/logs',
                'LITELLM_LOCAL_MODEL_COST_MAP': 'True',
                'LANG': 'C.UTF-8',
                **({'MALM_PLAN_LOGIN': PLAN_LOGIN_TARGET} if plan_login else {}),
            },
            user='malm',
            cwd='/review',
        )
        if result.return_code != 0:
            raise RuntimeError(
                'The reviewer adapter exited unsuccessfully'
                + (f': {result.stderr[-4096:]}' if result.stderr else '.')
            )
        if not result.stdout or len(result.stdout.encode()) > 16 * 1024**2:
            raise RuntimeError('The reviewer adapter returned no bounded result.')
        review = scratch / 'review'
        review.mkdir(mode=0o700, exist_ok=True)
        # Only the native logs and the fixed submission names leave the sandbox; the
        # reviewer's home may hold links that a recursive download would follow. `test`
        # keeps this to the exec call every Harbor environment answers.
        if (await environment.exec('test -d /review/logs')).return_code == 0:
            await environment.download_dir('/review/logs', review / 'logs')
        for index in range((request.get('submissions') or {}).get('count', 0)):
            name = f'submission-{index}.json'
            if (await environment.exec(f'test -f /review/{name}')).return_code == 0:
                await environment.download_file('/review/' + name, review / name)
        reply = json.loads(result.stdout)
    finally:
        await environment.stop(delete=True)
    print(json.dumps(reply))


def install_signal_cancellation(event_loop, task):
    """The controller cancels a review with SIGTERM. Cancelling the task keeps the
    process alive long enough for run's finally to stop and delete the sandbox,
    instead of leaking it until the sandbox lifetime ends."""
    for name in ('SIGTERM', 'SIGINT'):
        event_loop.add_signal_handler(getattr(signal, name), task.cancel)


async def main_async(request):
    task = asyncio.current_task()
    install_signal_cancellation(asyncio.get_running_loop(), task)
    await run(request)


def report(error, request):
    directory = request.get('directory') if isinstance(request, dict) else None
    if isinstance(directory, str):
        try:
            log = Path(directory) / 'provider-review-error.txt'
            log.write_text(str(error)[-65536:])
            log.chmod(0o600)
        except OSError:
            pass


if __name__ == '__main__':
    request = None
    key = ''
    try:
        raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        if len(raw) > MAX_INPUT:
            raise ValueError('The provider review request exceeds its bound.')
        request = json.loads(raw)
        key = read_provider_key(request['key_file'])
        os.environ['E2B_API_KEY'] = key
        asyncio.run(main_async(request))
    except asyncio.CancelledError:
        report('The review was cancelled; its sandbox was stopped and deleted.', request)
        sys.exit(130)
    except Exception as error:  # noqa: BLE001 - the helper reports every runtime failure.
        message = str(error).replace(key, '[redacted]') if key else str(error)
        report(message, request)
        print(json.dumps({'error': message[-8192:]}), file=sys.stderr)
        sys.exit(1)
