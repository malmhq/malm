"""Provider sandbox control for the controller: find and kill by the identity Malm recorded.

Harbor 0.22.0 only stops the environment object it created in its own process, so a
controller that restarted after a crash cannot kill anything through it. This helper
is the controller's one provider boundary: it loads the provider's environment module
beside it and calls its classmethods. The provider key comes from a root-only file the
controller wrote; it is never an argument and never printed.
"""

import asyncio
import json
import os
import re
import subprocess
import sys
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

INTENT_LABEL = 'malm.io/intent'
KEY_REJECTED = 'SANDBOX_PROVIDER_KEY_REJECTED'


def load_registry():
    spec = spec_from_file_location('malm_providers', Path(__file__).with_name('harbor-providers.py'))
    module = module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def read_key(request):
    path = request.get('key_file')
    if not path:
        return None
    return json.loads(Path(path).read_text())


def configure_key(credentials):
    if credentials:
        os.environ.update(credentials)


def compose_project(labels):
    """The docker project for this attempt, exactly as Harbor names it."""
    trial = labels.get('malm.io/trial', '')
    attempt = labels.get('malm.io/attempt', '')
    execution = labels.get('malm.io/execution')
    name = f'{trial}__a{attempt}__env' + (f'__{execution}' if execution else '')
    name = name.lower()
    if not re.match(r'^[a-z0-9]', name):
        name = '0' + name
    return re.sub(r'[^a-z0-9_-]', '-', name)


def docker_matches(request):
    """The compose project plus the execution label that keeps one organization's sandbox apart."""
    project = request.get('sandbox_id') or compose_project(request.get('labels') or {})
    filters = ['--filter', f'label=com.docker.compose.project={project}']
    execution = (request.get('labels') or {}).get('malm.io/execution')
    if execution:
        filters.extend(['--filter', f'label=com.malm.evaluation-run={execution}'])
    return ['docker', 'ps', '-aq', *filters]


def docker_project_containers(request):
    """Every container in the attempt's compose project, including Harbor's own sidecars."""
    project = request.get('sandbox_id') or compose_project(request.get('labels') or {})
    return ['docker', 'ps', '-aq', '--filter', f'label=com.docker.compose.project={project}']


def docker_project_networks(request):
    """The network compose created for the project; a crash leaves it behind."""
    project = request.get('sandbox_id') or compose_project(request.get('labels') or {})
    return ['docker', 'network', 'ls', '-q', '--filter', f'label=com.docker.compose.project={project}']


def docker_find(request):
    project = request.get('sandbox_id') or compose_project(request.get('labels') or {})
    listed = subprocess.run(
        docker_matches(request),
        capture_output=True,
        text=True,
        timeout=20,
    )
    if listed.returncode != 0:
        raise RuntimeError('The Docker daemon did not answer the sandbox lookup.')
    ids = [value for value in listed.stdout.split() if value]
    if not ids:
        return {'found': False}
    return {'found': True, 'sandbox_id': project, 'labels': request.get('labels') or {}}


def docker_kill(request):
    """Stop the whole project: only `main` carries the execution label, so a sidecar needs the project filter."""
    execution = (request.get('labels') or {}).get('malm.io/execution')
    listed = subprocess.run(
        docker_project_containers(request),
        capture_output=True,
        text=True,
        timeout=20,
    )
    if listed.returncode != 0:
        raise RuntimeError('The Docker daemon did not answer the sandbox stop.')
    ids = [value for value in listed.stdout.split() if value]
    if ids and execution:
        # A project this execution's label does not appear in is another
        # organization's sandbox that happened to take the same compose name.
        owned = subprocess.run(
            docker_matches(request),
            capture_output=True,
            text=True,
            timeout=20,
        )
        if owned.returncode != 0:
            raise RuntimeError('The Docker daemon did not answer the sandbox stop.')
        if not [value for value in owned.stdout.split() if value]:
            return {'stopped': True}
    if ids:
        removed = subprocess.run(
            ['docker', 'rm', '-f', *ids], capture_output=True, text=True, timeout=60
        )
        if removed.returncode != 0:
            return {'stopped': False}
    # An attached endpoint makes this fail harmlessly, so a live sandbox keeps its network.
    networks = subprocess.run(
        docker_project_networks(request),
        capture_output=True,
        text=True,
        timeout=20,
    )
    if networks.returncode != 0:
        return {'stopped': False}
    names = [value for value in networks.stdout.split() if value]
    if names:
        subprocess.run(
            ['docker', 'network', 'rm', *names], capture_output=True, text=True, timeout=60
        )
    return {'stopped': True}


async def provider_find(request, module):
    if request.get('sandbox_id'):
        found = await module.find_by_id(request['sandbox_id'])
    else:
        labels = request.get('labels')
        if not isinstance(labels, dict) or not labels:
            raise ValueError('A sandbox lookup needs its id or its Malm labels.')
        found = next(iter(await module.find_by_labels(labels)), None)
    if found is None:
        return {'found': False}
    return {
        'found': True,
        'sandbox_id': found['sandbox_id'],
        'labels': found.get('labels') or {},
    }


async def run(request):
    provider = request.get('provider')
    action = request.get('action')
    if provider == 'docker':
        return docker_find(request) if action == 'find' else docker_kill(request)
    registry = load_registry()
    module = registry.load_provider(provider)
    if not getattr(module, 'can_find_and_delete', True):
        raise registry.load_settings().ProviderError(
            f'The {provider} sandbox provider is not supported by this runtime for find or stop.'
        )
    configure_key(read_key(request))
    if action == 'find':
        return await provider_find(request, module)
    if action == 'kill':
        sandbox_id = request.get('sandbox_id')
        if not sandbox_id:
            raise ValueError('A sandbox stop needs its provider id.')
        labels = request.get('labels')
        if not isinstance(labels, dict) or not labels:
            raise ValueError('A sandbox stop needs the Malm labels it was recorded with.')
        found = await module.find_by_id(sandbox_id)
        if found is None:
            return {'stopped': True}
        carried = found.get('labels') or {}
        if any(carried.get(key) != value for key, value in labels.items()):
            raise registry.load_settings().SandboxLabelMismatch(
                'The sandbox does not carry the Malm labels recorded for it; it was not stopped.'
            )
        # A build VM can share the attempt's labels. The intent keeps a replacement attempt's sandbox out.
        if INTENT_LABEL in carried:
            labels = {**labels, INTENT_LABEL: carried[INTENT_LABEL]}
        others = [match['sandbox_id'] for match in await module.find_by_labels(labels)]
        # The named sandbox goes last: while it exists, a retry after a failure repeats the whole stop.
        for other in [*(item for item in others if item != sandbox_id), sandbox_id]:
            if not await module.kill_by_id(other):
                return {'stopped': False}
        return {'stopped': True}
    raise ValueError(f'Unknown sandbox control action {action!r}.')


def main():
    request = json.load(sys.stdin)
    try:
        result = asyncio.run(run(request))
    except Exception as error:  # one stable line the controller maps to a code
        code = getattr(error, 'code', None)
        if code == KEY_REJECTED:
            sys.stderr.write(KEY_REJECTED + ': the provider rejected the sandbox key.\n')
            sys.exit(2)
        if code:
            sys.stderr.write(f'{code}: {str(error)[:300]}\n')
            sys.exit(1)
        sys.stderr.write(f'The sandbox provider call failed: {str(error)[:300]}\n')
        sys.exit(1)
    sys.stdout.write(json.dumps(result) + '\n')


if __name__ == '__main__':
    main()
