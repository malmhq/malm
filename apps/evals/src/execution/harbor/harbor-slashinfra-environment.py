"""Harbor environment for SlashInfra VMs, with Malm's lifetime, labels and model-key rule.

The first part, `SlashInfraEnvironment`, knows nothing about Malm so that Harbor's
own SlashInfra class can replace it. It talks to SlashInfra over raw HTTP (no SDK):
a Dockerfile limited to FROM, COPY, RUN, ENV, WORKDIR and USER is replayed once on a
build VM and snapshotted, and each trial VM starts from that snapshot. One request may
last 30 seconds at most, so commands run as background jobs that a request starts and
waits for; only the driver's own short ones run directly.

The second part adds what only Malm needs: the lifetime cap, labels, the `malm`
agent user, the key-proxy rule for the model host and the sandbox report.
"""

import asyncio
import hashlib
import json
import logging
import math
import os
import posixpath
import re
import shlex
import stat
import sys
import tarfile
import tempfile
import time
import uuid
from string import Template
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote, urlsplit

import httpx
from harbor.environments.base import BaseEnvironment, ExecResult
from harbor.environments.capabilities import EnvironmentCapabilities
from harbor.models.task.config import NetworkMode

# The registry loads the shared module before any provider module.
settings = sys.modules['malm_provider_settings']

DEFAULT_API_URL = 'https://api.slashinfra.com'
DEFAULT_AUTH_URL = 'https://auth.slashinfra.com'
# SlashInfra refuses a file transfer above 95 MiB; larger ones travel as parts.
TRANSFER_LIMIT = 95 * 1024 * 1024
WAIT_SEC = 20  # SlashInfra ends a request at 30 seconds
INLINE_LIMIT = 256 * 1024  # SlashInfra cuts a long direct answer; larger output is fetched as files
STAGING = '/home/user/.harbor-transfer'
JOB_ROOT = '/tmp'
JOB_SCRIPTS = '/var/log/jobs'  # where SlashInfra keeps each job's script, readable by every user
BUILD_TTL_SEC = 3600
BUILD_STEP_TIMEOUT_SEC = 1800
READY_TIMEOUT_SEC = 60
SNAPSHOT_TIMEOUT_SEC = 300
SNAPSHOT_TTL_SEC = 7 * 24 * 3600  # a cached snapshot expires after a week; the next run rebuilds it
REQUEST_TRIES = 4
RETRY_MAX_SEC = 30
MEMORY_SIZES_MIB = (2048, 4096, 8192, 16384)
ENV_NAME = re.compile(r'[A-Za-z_][A-Za-z0-9_]*')
DEFAULT_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
INSTRUCTIONS = {'FROM', 'COPY', 'RUN', 'ENV', 'WORKDIR', 'USER'}
SECRET_DESCRIPTION_LIMIT = 200

key_env = ('SI_API_KEY',)


def _error(response):
    """The (code, body) of an error answer; both are empty when it is not a JSON object."""
    try:
        body = response.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    return body.get('code') or body.get('error'), body


def _fail(response):
    """Map an error answer to a typed error; the key is never part of a message."""
    code, body = _error(response)
    if response.status_code == 401:
        raise settings.ProviderKeyRejected('SlashInfra rejected the API key in SI_API_KEY.')
    if response.status_code == 409 and code == 'svm_limit':
        limit = body.get('limit')
        raise settings.ProviderQuotaExceeded(
            f'Your SlashInfra plan allows {limit} VMs and all are in use.'
            if isinstance(limit, int)
            else 'Your SlashInfra plan has no VM left; delete one or upgrade the plan.'
        )
    if response.status_code == 409 and code == 'snapshot_limit':
        raise settings.ProviderQuotaExceeded(
            'Your SlashInfra plan has no snapshot left; delete one or upgrade the plan.'
        )
    detail = body.get('message') or body.get('error') or ''
    raise settings.ProviderError(
        f'SlashInfra answered {response.status_code} {code or ""}: {str(detail)[:200]}'.rstrip(': ')
    )


class _Api:
    """HTTP with SlashInfra's bearer tokens: one for the API, one per VM host."""

    def __init__(self):
        key = os.environ.get('SI_API_KEY')
        if not key:
            raise settings.ProviderKeyRejected('SI_API_KEY is not set.')
        # Like the official SDK: an optional `si_` prefix, then client id and secret split at the first dot.
        client_id, dot, secret = key.removeprefix('si_').partition('.')
        if not client_id or not dot or not secret:
            raise settings.ProviderKeyRejected(
                'SI_API_KEY is not a SlashInfra API key; create a key in the SlashInfra console.'
            )
        self._credentials = (client_id, secret)
        self.base = os.environ.get('SI_API_URL', DEFAULT_API_URL).rstrip('/')
        self._auth = os.environ.get('SI_AUTH_URL', DEFAULT_AUTH_URL).rstrip('/')
        self._client = httpx.AsyncClient(timeout=httpx.Timeout(120, connect=15))
        self._tokens = {}

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        await self._client.aclose()

    aclose = __aexit__

    async def _send(self, method, url, *, retry, token=None, **kwargs):
        """Send once, or with `retry` again after a 429, a 503 or a connection error."""
        for left in reversed(range(REQUEST_TRIES if retry else 1)):
            if token:
                kwargs['headers'] = {'Authorization': f'Bearer {await token()}'}
            delay = 2 ** (REQUEST_TRIES - 1 - left)
            try:
                response = await self._client.request(method, url, **kwargs)
            except httpx.TransportError:
                if not left:
                    raise
            else:
                if response.status_code not in (429, 503) or not left:
                    return response
                after = response.headers.get('Retry-After', '')
                delay = int(after) if after.isdecimal() else delay
            await asyncio.sleep(min(delay, RETRY_MAX_SEC))

    async def _token(self, resource):
        cached = self._tokens.get(resource)
        if cached and cached[1] > time.monotonic() + 30:
            return cached[0]
        if resource is None:
            form = {'grant_type': 'client_credentials', 'resource': self.base}
        else:
            form = {
                'grant_type': 'urn:ietf:params:oauth:grant-type:token-exchange',
                'subject_token': await self._token(None),
                'subject_token_type': 'urn:ietf:params:oauth:token-type:access_token',
                'resource': resource,
            }
        response = await self._send(
            'POST', f'{self._auth}/oauth2/token', retry=True, data=form, auth=self._credentials
        )
        if response.status_code >= 400:
            _fail(response)
        body = response.json()
        self._tokens[resource] = (
            body['access_token'],
            time.monotonic() + int(body.get('expires_in', 300)),
        )
        return body['access_token']

    async def request(self, method, url, *, vm=None, ok=(), retry=None, **kwargs):
        """Call the API (`url` is a path) or a VM (`vm` is its https origin and `url` a full URL).

        GET and DELETE are retried; `retry` marks another request that is safe to repeat, such as a file upload.
        """
        if vm is None:
            url = self.base + url
        retry = method in ('GET', 'DELETE') if retry is None else retry
        response = await self._send(method, url, retry=retry, token=lambda: self._token(vm), **kwargs)
        if response.status_code >= 400 and response.status_code not in ok:
            _fail(response)
        return response


def _run_sync(coroutine):
    # A fresh loop in a worker thread works whether or not the caller already runs one.
    with ThreadPoolExecutor(1) as pool:
        return pool.submit(asyncio.run, coroutine).result()


def _read_dockerfile(path):
    """The Dockerfile as (INSTRUCTION, arguments) pairs, or ValueError on anything else."""
    steps = []
    pending = ''
    for line in path.read_text().splitlines():
        stripped = line.strip()
        if not pending and (not stripped or stripped.startswith('#')):
            continue
        pending += stripped
        if pending.endswith('\\'):
            pending = pending[:-1] + ' '
            continue
        word, _, args = pending.partition(' ')
        instruction = word.upper()
        if instruction not in INSTRUCTIONS:
            raise ValueError(
                f'SlashInfra builds support only {", ".join(sorted(INSTRUCTIONS))}; {path} uses {word}.'
            )
        args = args.strip()
        if args.startswith('--') and instruction != 'FROM':
            raise ValueError(f'SlashInfra builds do not support flags: {instruction} {args.split()[0]}.')
        steps.append((instruction, args))
        pending = ''
    return steps


def _walk_state(steps):
    """Replay ENV, WORKDIR and USER over the steps; yield each step with the state before it."""
    state = {'env': {}, 'workdir': None, 'user': 'root'}
    for instruction, args in steps:
        yield instruction, args, dict(state, env=dict(state['env']))
        if instruction == 'ENV':
            words = shlex.split(args)
            pairs = (
                [word.split('=', 1) for word in words]
                if '=' in words[0]
                else [[words[0], ' '.join(words[1:])]]
            )
            for key, value in pairs:  # like Docker, $PATH and ${VAR} expand from earlier ENV
                state['env'][key] = Template(value).safe_substitute({'PATH': DEFAULT_PATH, **state['env']})
        elif instruction == 'WORKDIR':
            state['workdir'] = os.path.normpath(os.path.join(state['workdir'] or '/', args))
        elif instruction == 'USER':
            state['user'] = args


class SlashInfraEnvironment(BaseEnvironment):
    snapshot_ttl_sec = SNAPSHOT_TTL_SEC

    @staticmethod
    def type():
        return 'slashinfra'

    @property
    def capabilities(self):
        return EnvironmentCapabilities(
            disable_internet=True,
            network_allowlist=True,
            network_allowlist_hostnames=True,
            network_allowlist_wildcard_hostnames=True,
        )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        steps = _read_dockerfile(self.environment_dir / 'Dockerfile')
        final = {'env': {}, 'workdir': None}
        for _, _, final in _walk_state(steps + [('RUN', 'true')]):
            pass
        self._steps = steps
        self._image_env = final['env']
        self._workdir = final['workdir']
        self._injections = []
        self._api = None
        self._vm = None
        self._staging_ready = False
        self._wait_for_room = settings.RoomWait(self.session_id)

    def _validate_definition(self):
        if not (self.environment_dir / 'Dockerfile').is_file():
            raise FileNotFoundError(f'{self.environment_dir}/Dockerfile is required.')

    # Hooks the Malm part overrides.
    def _vm_labels(self):
        return {'environment_name': self.environment_name, 'session_id': self.session_id}

    def _vm_ttl_sec(self):
        return 86_400

    def _build_labels(self):
        return {'harbor_build': 'true'}

    # ---- VM lifecycle -------------------------------------------------

    @property
    def _snapshot_name(self):
        digest = hashlib.sha256()
        for path in sorted(self.environment_dir.rglob('*')):
            # Everything an upload carries: modes, link targets and empty directories too.
            relative = path.relative_to(self.environment_dir).as_posix()
            mode = path.lstat().st_mode
            if stat.S_ISLNK(mode):
                content = os.readlink(path).encode()
            else:
                content = path.read_bytes() if stat.S_ISREG(mode) else b''
            content = self._hashed(relative, content)
            if content is not None:
                digest.update(f'{relative}\0{mode:o}\0{len(content)}\0'.encode() + content)
        return f'harbor-{digest.hexdigest()[:24]}'

    def _hashed(self, relative, content):
        """What one file adds to the snapshot name; None leaves it out."""
        return content

    async def _build_base(self):
        """The snapshot a build VM starts from, and how many steps it already holds."""
        return None, 0

    def _egress(self):
        mode = self.network_policy.network_mode
        if mode == NetworkMode.PUBLIC:
            return None
        if mode == NetworkMode.NO_NETWORK:
            return {'filtering': True, 'allowed_domains': []}
        domains = list(self.network_policy.allowed_hosts) + [rule['domain'] for rule in self._injections]
        return {'filtering': True, 'allowed_domains': list(dict.fromkeys(domains))}

    def _memory_mib(self):
        wanted = self.task_env_config.memory_mb or 0
        return next((size for size in MEMORY_SIZES_MIB if size >= wanted), MEMORY_SIZES_MIB[-1])

    async def _create_vm(self, *, snapshot, labels, ttl_sec, egress, injections):
        body = {'labels': labels, 'ttl_s': ttl_sec, 'memory_mib': self._memory_mib()}
        if snapshot:
            body['snapshot'] = snapshot
        if egress is not None:
            body['egress'] = egress
        if injections:
            body['secret_injections'] = injections
        response = await self._wait_for_room(lambda: self._api.request('POST', '/svms', json=body))
        created = response.json()
        origin = urlsplit(created['url'])
        self._staging_ready = False  # a new VM may not have the staging folder yet
        return {'id': created['id'], 'origin': f'{origin.scheme}://{origin.netloc}'}

    async def _delete_vm(self, vm):
        await self._api.request('DELETE', f'/svms/{vm["id"]}', ok=(404,))

    async def _wait_ready(self):
        deadline = time.monotonic() + READY_TIMEOUT_SEC
        while True:
            try:
                await self._run_short('true')
                return
            except (httpx.HTTPError, settings.ProviderError) as error:
                if isinstance(error, settings.ProviderKeyRejected) or time.monotonic() > deadline:
                    raise
                await asyncio.sleep(1)

    async def _ensure_snapshot(self, force_build):
        name = self._snapshot_name
        existing = await self._api.request('GET', f'/snapshots/{name}', ok=(404,))
        if existing.status_code == 200 and not force_build and existing.json().get('state') != 'failed':
            await self._wait_snapshot(name)  # another start may still be capturing it
            return name
        if existing.status_code == 200:
            await self._api.request('DELETE', f'/snapshots/{name}', ok=(404,))
        base, done = await self._build_base()
        build = await self._create_vm(
            snapshot=base, labels=self._build_labels(), ttl_sec=BUILD_TTL_SEC, egress=None, injections=[]
        )
        self._vm = build
        try:
            await self._wait_ready()
            await self._replay_dockerfile(done)
            # Another start may have captured the same name meanwhile: reuse that one.
            while True:
                captured = await self._api.request(
                    'POST', f'/svms/{build["id"]}/snapshots', json={'name': name, 'ttl_s': self.snapshot_ttl_sec}, ok=(409,)
                )
                full = captured.status_code == 409 and _error(captured)[0] == 'snapshot_limit'
                if not (full and await self._make_room()):
                    break
            if captured.status_code == 409 and _error(captured)[0] != 'name_taken':
                _fail(captured)
            await self._wait_snapshot(name)
            await self._after_capture(name)
        finally:
            self._vm = None
            try:
                await self._delete_vm(build)
            except Exception as error:
                self.logger.error(f'Could not delete build VM {build["id"]}: {type(error).__name__}')
        return name

    async def _make_room(self):
        """Free one snapshot slot when the account is full; False when nothing may go."""
        return False

    async def _after_capture(self, name):
        pass

    async def _wait_snapshot(self, name):
        deadline = time.monotonic() + SNAPSHOT_TIMEOUT_SEC
        while True:
            state = (await self._api.request('GET', f'/snapshots/{name}')).json().get('state')
            if state == 'ready':
                return
            if state == 'failed' or time.monotonic() > deadline:
                raise settings.ProviderError(f'SlashInfra snapshot {name} did not become ready ({state}).')
            await asyncio.sleep(1)

    async def _replay_dockerfile(self, done):
        for instruction, args, state in list(_walk_state(self._steps))[done:]:
            if instruction == 'RUN':
                await self._replay_run(args, state)
            elif instruction == 'WORKDIR':
                path = os.path.normpath(os.path.join(state['workdir'] or '/', args))
                await self._run_short(f'mkdir -p {shlex.quote(path)}')
            elif instruction == 'COPY':
                await self._replay_copy(args, state['workdir'])

    async def _replay_run(self, args, state):
        if args.startswith('['):
            args = shlex.join(json.loads(args))
        await self._run_ok(
            args,
            user=state['user'],
            cwd=state['workdir'],
            env=state['env'],
            timeout_sec=BUILD_STEP_TIMEOUT_SEC,
        )

    async def _replay_copy(self, args, workdir):
        *sources, destination = shlex.split(args)
        destination = os.path.join(workdir or '/', destination)
        root = self.environment_dir.resolve()
        for source in sources:
            path = (root / source).resolve()
            if not path.is_relative_to(root):
                raise ValueError(f'COPY source {source} is outside the environment directory.')
            if path.is_dir():
                await self._upload_dir(path, destination, None)
            else:
                into = destination.endswith('/') or len(sources) > 1
                await self._upload_file(path, os.path.join(destination, path.name) if into else destination, None)

    async def start(self, force_build):
        self._api = _Api()
        for again in (True, False):
            try:
                snapshot = await self._ensure_snapshot(force_build)
                self._vm = await self._create_vm(
                    snapshot=snapshot,
                    labels=self._vm_labels(),
                    ttl_sec=self._vm_ttl_sec(),
                    egress=self._egress(),
                    injections=self._injections,
                )
                break
            except settings.ProviderError as error:
                # Another trial may have deleted the snapshot for room since it was found.
                if not again or 'snapshot_not_found' not in str(error):
                    raise
                force_build = False
        await self._wait_ready()

    async def stop(self, delete):
        vm, self._vm = self._vm, None
        try:
            if vm is not None:
                await self._delete_vm(vm)
        except Exception as error:
            self.logger.error(f'Error deleting SlashInfra VM {vm["id"]}: {type(error).__name__}')
        finally:
            if self._api is not None:
                await self._api.aclose()
                self._api = None

    # ---- commands ------------------------------------------------------

    async def _vm_request(self, method, path, **kwargs):
        return await self._api.request(
            method, self._vm['origin'] + quote(path, safe='/') + kwargs.pop('query', ''),
            vm=self._vm['origin'], **kwargs,
        )

    async def _run(self, command, *, user, cwd=None, env=None, timeout_sec=None):
        """Run a command as a background job; return (exit code, stdout, stderr)."""
        directory = f'{JOB_ROOT}/harbor-job-{uuid.uuid4().hex}'
        # sudo copies its arguments into SUDO_COMMAND, which a plain `env` in the agent prints,
        # so the command and env values are piped to it. SlashInfra still saves the job script,
        # values included, so its first line deletes that file and the command runs only if it did.
        # The agent's user can read it until then.
        lines = []
        for key, value in (env or {}).items():
            if not ENV_NAME.fullmatch(key):
                raise ValueError(f'{key!r} is not a valid environment variable name.')
            lines.append(f'export {key}={shlex.quote(value)}')
        lines += ['unset SUDO_COMMAND', 'exec </dev/null', f'exec bash -c {shlex.quote(command)}']
        if user is None or str(user) == 'root' or str(user) == '0':
            prefix = 'sudo'
        else:
            prefix = f'sudo -u {shlex.quote(str(user))} -H'
        quoted = shlex.quote(directory)
        # A job reports the exit code of its last line, so the command writes its own result files.
        # `printf` is a shell builtin, so the piped text is in no process's arguments.
        # The job number is unknown here, so the script finds itself by its own directory name.
        script = (
            f'f=$(sudo grep -lF {posixpath.basename(directory)} {JOB_SCRIPTS}/*.sh) && sudo rm -f -- $f; gone=$?\n'
            f'mkdir -p {quoted}\n'
            f'[ $gone = 0 ] || {{ echo kept >{quoted}/code; exit 1; }}\n'
            f'printf %s {shlex.quote(chr(10).join(lines))} | '
            f'{prefix} bash -c \'eval "$(cat)"\' >{quoted}/stdout 2>{quoted}/stderr\n'
            f'echo $? >{quoted}/code.tmp; mv {quoted}/code.tmp {quoted}/code\n'
        )
        # One request starts the job, waits for it and answers with its result. The key makes a
        # repeat of that request find the same job instead of running the command again.
        # Only `job --help` in the VM describes --key; SlashInfra's public docs do not.
        key = posixpath.basename(directory)
        # Inside `$( )`, bash 5.2 drops some control bytes of a here-document, so it is opened before.
        begin = f"exec 3<<'{key}'\n{script}{key}\nn=$(/usr/bin/job -q --key {key} <&3 3<&-) || exit"
        deadline = None if timeout_sec is None else time.monotonic() + timeout_sec
        job = None
        timed_out = False
        while True:
            wait = WAIT_SEC if deadline is None else min(WAIT_SEC, max(1, math.ceil(deadline - time.monotonic())))
            # Only the start needs the folder; the command may remove it while it runs.
            answer = await self._vm_request(
                'POST', '/bin/bash', query=f'?cwd={quote(cwd)}' if cwd and not job else '', retry=True,
                content=(
                    f'{begin}\nexec 2>/dev/null; timeout {wait} /usr/bin/job wait $n >/dev/null; ended=$?\n'
                    f'cd {quoted} && [ -e code ] || {{ echo $n $ended; exit 0; }}\n'
                    'set -- $(cat code) $(wc -c <stdout) $(wc -c <stderr); echo $n $ended $*\n'
                    f'[ $((${{2:-0}} + ${{3:-0}})) -gt {INLINE_LIMIT} ] || cat stdout stderr; exit 0\n'
                ).encode(),
            )
            result, output = [], b''
            if answer.headers.get('X-Timeout') != '1':  # a busy VM can hold a request until it is cut
                if answer.headers.get('X-Exit-Code', '0') != '0':
                    raise settings.ProviderError(f'SlashInfra could not run the command: {answer.text[-500:]}')
                head, _, output = answer.content.partition(b'\n')
                job, ended, *result = head.decode().split()
                if result or ended != '124':
                    break  # without a result the job ended before its code file, e.g. the VM restarted
                begin = f'n={job}'
            if job and deadline is not None and time.monotonic() >= deadline:
                await self._vm_request('POST', '/usr/bin/job', query=f'?arg=kill&arg={job}')
                timed_out = True
                break
        if len(result) == 3 and int(result[1]) + int(result[2]) == len(output):
            size = int(result[1])
            files = {'code': result[0].encode(), 'stdout': output[:size], 'stderr': output[size:]}
        else:
            files = {}
            for name in ('stdout', 'stderr', 'code'):
                response = await self._vm_request('GET', f'{directory}/{name}', ok=(404,))
                files[name] = response.content if response.status_code == 200 else b''
        if files['code'].strip() == b'kept':
            raise settings.ProviderError(
                'SlashInfra kept the job script, which holds the env values, so the command was not run.'
            )
        code = 124 if timed_out else int(files['code'].strip() or ended)
        return code, files['stdout'].decode(errors='replace'), files['stderr'].decode(errors='replace')

    async def _run_ok(self, command, *, user='root', cwd=None, env=None, timeout_sec=120):
        code, stdout, stderr = await self._run(command, user=user, cwd=cwd, env=env, timeout_sec=timeout_sec)
        if code != 0:
            raise settings.ProviderError(f'SlashInfra command failed with exit code {code}: {(stderr or stdout)[-500:]}')
        return stdout

    async def _run_short(self, command, **variables):
        """Run one of the driver's own commands as root in a single request and return its output.

        Only for commands that end well within 30 seconds: SlashInfra kills a direct
        one there, and merges its stderr into stdout. Everything else runs as a job.
        """
        script = ''.join(f'{name}={shlex.quote(value)}\n' for name, value in variables.items()) + command
        response = await self._vm_request('POST', '/bin/bash', query='?user=root', content=script.encode())
        code = int(response.headers.get('X-Exit-Code', 1))
        if code != 0:
            raise settings.ProviderError(f'SlashInfra command failed with exit code {code}: {response.text[-500:]}')
        return response.text

    async def exec(self, command, cwd=None, env=None, timeout_sec=None, user=None):
        user = self._resolve_user(user)
        env = {**self._image_env, **(self._merge_env(env) or {})}
        cwd = cwd or self.task_env_config.workdir or self._workdir
        code, stdout, stderr = await self._run(command, user=user, cwd=cwd, env=env, timeout_sec=timeout_sec)
        return ExecResult(stdout=stdout, stderr=stderr, return_code=code)

    # ---- files ---------------------------------------------------------

    async def _stage(self):
        if not self._staging_ready:
            await self._run_short(f'mkdir -p {shlex.quote(STAGING)} && chown user: {shlex.quote(STAGING)}')
            self._staging_ready = True

    async def _send(self, source):
        """Upload a local file to a temporary path as `user`, in parts when it is large."""
        await self._stage()
        temporary = f'{STAGING}/{uuid.uuid4().hex}'
        with open(source, 'rb') as handle:
            if source.stat().st_size <= TRANSFER_LIMIT:
                await self._vm_request('PUT', temporary, content=handle.read(), retry=True)
                return temporary
            number = 0
            while chunk := handle.read(TRANSFER_LIMIT):
                await self._vm_request('PUT', f'{temporary}.part{number:05d}', content=chunk, retry=True)
                number += 1
        await self._run_ok(f'cat {shlex.quote(temporary)}.part* >{shlex.quote(temporary)} && rm -f {shlex.quote(temporary)}.part*', user='user')
        return temporary

    async def _fetch(self, remote, local):
        """Download a (possibly root-only) remote file by copying it where `user` can read it."""
        await self._stage()
        temporary = f'{STAGING}/{uuid.uuid4().hex}'
        quoted = shlex.quote(temporary)
        size = int(
            await self._run_ok(
                f'cp {shlex.quote(remote)} {quoted} && chown user: {quoted} && wc -c <{quoted}'
            )
        )
        try:
            if size <= TRANSFER_LIMIT:
                names = [temporary]
            else:
                await self._run_ok(
                    f'split -b {TRANSFER_LIMIT} -d -a 5 {quoted} {quoted}.part && chown user: {quoted}.part*'
                )
                names = [f'{temporary}.part{number:05d}' for number in range(math.ceil(size / TRANSFER_LIMIT))]
            with open(local, 'wb') as handle:
                for name in names:
                    handle.write((await self._vm_request('GET', name)).content)
        finally:
            await self._run_short(f'rm -f {quoted} {quoted}.part*')

    async def _upload_file(self, source, target, owner):
        temporary = await self._send(Path(source))
        command = 'mkdir -p "$(dirname "$target")" && mv "$temporary" "$target"' + (
            f' && chown {shlex.quote(str(owner))}: "$target"' if owner is not None else ''
        )
        # The move copies when the target is on another filesystem; only one transfer's worth is surely quick.
        if Path(source).stat().st_size <= TRANSFER_LIMIT:
            await self._run_short(command, temporary=temporary, target=target)
        else:
            await self._run_ok(command, env={'temporary': temporary, 'target': target})

    async def _upload_dir(self, source, target, owner):
        with tempfile.NamedTemporaryFile(suffix='.tar') as archive:
            with tarfile.open(archive.name, 'w') as tar:
                for path in sorted(Path(source).rglob('*')):
                    tar.add(path, arcname=path.relative_to(source).as_posix(), recursive=False)
            temporary = await self._send(Path(archive.name))
        await self._run_ok(
            'mkdir -p "$target" && tar -xf "$temporary" -C "$target" && rm -f "$temporary"'
            + (f' && chown -R {shlex.quote(str(owner))}: "$target"' if owner is not None else ''),
            env={'temporary': temporary, 'target': target},
        )

    async def upload_file(self, source_path, target_path):
        await self._upload_file(source_path, target_path, self.default_user)

    async def upload_dir(self, source_dir, target_dir):
        await self._upload_dir(source_dir, target_dir, self.default_user)

    async def download_file(self, source_path, target_path):
        await self._fetch(source_path, target_path)

    async def download_dir(self, source_dir, target_dir):
        temporary = f'{STAGING}/{uuid.uuid4().hex}.tar'
        target = Path(target_dir)
        await self._stage()
        try:
            await self._run_ok(
                f'tar -cf {shlex.quote(temporary)} -C {shlex.quote(source_dir)} . && chown user: {shlex.quote(temporary)}'
            )
            with tempfile.NamedTemporaryFile(suffix='.tar') as archive:
                await self._fetch(temporary, archive.name)
                target.mkdir(parents=True, exist_ok=True)
                with tarfile.open(archive.name) as tar:
                    members, skipped = [], set()
                    for member in tar.getmembers():
                        # A hard link to a file is that file's content; one to a skipped entry is not.
                        if member.isreg() or member.isdir() or (member.islnk() and member.linkname not in skipped):
                            members.append(member)
                        else:
                            skipped.add(member.name)
                    tar.extractall(target, members, filter='data')
        finally:
            await self._run_short(f'rm -f {shlex.quote(temporary)}')
        # Grading reads this beside the copy: a path at or under a skipped entry is unknown, not absent.
        sidecar = target.with_name(f'{target.name}.skipped.json')
        sidecar.unlink(missing_ok=True)
        if skipped:
            sidecar.write_text(json.dumps(sorted(posixpath.normpath(name) for name in skipped)))


# ---- Malm -----------------------------------------------------------------

SLASHINFRA_METADATA = {**settings.MALM_METADATA, 'malm_sandbox_provider': 'slashinfra'}


SECRET_NAME = re.compile(r'[a-z][a-z0-9-]{0,31}')

# The candidate install, when cached-install.ts appends it to the task's Dockerfile: the text
# from INSTALL_MARKER on, with its files in INSTALL_FILES. Its steps run from INSTALL_BEGIN
# to INSTALL_RUN.
INSTALL_MARKER = b'# candidate install\n'
INSTALL_FILES = 'malm-install/'
INSTALL_BEGIN = 'mkdir -p /opt/malm/install/upload'
INSTALL_RUN = 'sh /opt/malm/install/install.sh 2>&1'
INSTALL_CACHED = '/opt/malm/install-cached'  # marks a snapshot that holds the install
# Snapshots named from a Dockerfile with an install; runtime names are hex, so never match.
INSTALL_PREFIX = 'harbor-i-'
# A plan holds 50 or 200 snapshots, and every new install version takes one.
INSTALL_SNAPSHOT_LIMIT = 10
# A failed install may be a passing fault, so its plain snapshot is retried soon.
FAILED_INSTALL_TTL_SEC = 3600
# Every process but kernel threads, this listing's own, and sshd, which SlashInfra starts on demand.
PROCESSES = (
    "ps -eo pid=,ppid=,stat=,comm= | awk -v me=$$ "
    "'$1!=2 && $2!=0 && $2!=2 && $2!=me && $3!~/^Z/ && $4!=\"sshd\" {print $1\":\"$4}'"
)
PROCESS_SETTLE_SEC = 10


class _InstallNotCached(Exception):
    """This install cannot live in a snapshot, so the trial runs it itself."""

    def __init__(self, reason, ttl_sec):
        super().__init__(reason)
        self.ttl_sec = ttl_sec


def secret_name(name):
    """Malm's secret name is used as is; SlashInfra takes 32 lowercase letters, digits and hyphens."""
    if not SECRET_NAME.fullmatch(name):
        raise ValueError(
            f'Secret name {name!r} must be 1 to 32 lowercase letters, digits or hyphens, starting with a letter.'
        )
    return name


class Environment(SlashInfraEnvironment):
    # Provider VMs run Malm's one runtime image, which already carries the agent.
    prepared_agent_image = True
    # True once this VM started with the candidate install already applied.
    install_cached = False
    _runtime_only = _skip_install = _force_build = False
    _runtime_snapshot = None

    def __init__(self, *args, malm_provider=None, **kwargs):
        provider = settings.read_provider_settings(malm_provider)
        self._sandbox_timeout_sec = provider['sandbox_timeout_sec']
        self._labels = provider['labels']
        self._model_secret = provider['model_secret']
        super().__init__(*args, **kwargs)
        # The candidate install runs as root; the agent runs as `malm`.
        self.default_user = 'malm'

    def with_default_user(self, user):
        # A task naming no user would otherwise drop to root, which can read the install directory.
        return super().with_default_user('malm' if user is None else user)

    def _vm_labels(self):
        return {**self._labels, **super()._vm_labels(), **SLASHINFRA_METADATA}

    def _vm_ttl_sec(self):
        return self._sandbox_timeout_sec

    def _build_labels(self):
        # With the attempt's labels, recovery finds a build VM left by a killed process.
        return {**self._labels, **super()._build_labels(), **SLASHINFRA_METADATA}

    def _hashed(self, relative, content):
        # Without the install, the name is the one every eval's runtime snapshot has.
        if not self._runtime_only:
            return content
        if f'{relative}/'.startswith(INSTALL_FILES):
            return None
        return content.split(INSTALL_MARKER)[0] if relative == 'Dockerfile' else content

    @property
    def _snapshot_name(self):
        name = super()._snapshot_name
        if ('RUN', INSTALL_RUN) not in self._steps:
            return name
        return INSTALL_PREFIX + name.removeprefix('harbor-')[: 31 - len(INSTALL_PREFIX)]

    async def _install_snapshots(self):
        """Names of the install snapshots that may be deleted, newest first."""
        listed = (await self._api.request('GET', '/snapshots')).json()
        return [
            item['name']
            for item in listed
            if item['name'].startswith(INSTALL_PREFIX) and item['state'] != 'creating' and not item.get('used_by')
        ]

    async def _delete_snapshot(self, name):
        response = await self._api.request('DELETE', f'/snapshots/{name}', ok=(404, 409))
        return response.status_code != 409

    async def _make_room(self):
        try:
            for name in reversed(await self._install_snapshots()):
                if await self._delete_snapshot(name):
                    return True
        except (httpx.HTTPError, settings.ProviderError) as error:
            self.logger.warning(f'Could not delete an install snapshot: {error}')
        return False

    async def _after_capture(self, name):
        if not name.startswith(INSTALL_PREFIX):
            return
        try:
            for old in (await self._install_snapshots())[INSTALL_SNAPSHOT_LIMIT:]:
                await self._delete_snapshot(old)
        except (httpx.HTTPError, settings.ProviderError) as error:
            self.logger.warning(f'Could not delete old install snapshots: {error}')

    async def _build_base(self):
        """An install builds on the runtime snapshot the evals share, not from nothing."""
        if ('RUN', INSTALL_RUN) not in self._steps:
            return None, 0
        steps, ttl_sec = self._steps, self.snapshot_ttl_sec
        begin = steps.index(('RUN', INSTALL_BEGIN))
        self._steps, self._runtime_only, self.snapshot_ttl_sec = steps[:begin], True, SNAPSHOT_TTL_SEC
        try:
            base = await super()._ensure_snapshot(self._force_build)
        finally:
            self._steps, self._runtime_only, self.snapshot_ttl_sec = steps, False, ttl_sec
        self._runtime_snapshot = base
        return base, len(steps) if self._skip_install else begin

    async def _ensure_snapshot(self, force_build):
        self._force_build = force_build
        try:
            return await super()._ensure_snapshot(force_build)
        except _InstallNotCached as error:
            # The same name without the install and its marker, so later trials skip the attempt.
            self.logger.warning(f'The candidate install is not cached: {error}')
            self._skip_install, self._force_build = True, False
            self.snapshot_ttl_sec = error.ttl_sec
            return await self._ensure_snapshot(False)
        except settings.ProviderQuotaExceeded as error:
            # No room for one more snapshot must not fail a trial that the shared runtime can run.
            if self._runtime_snapshot is None:
                raise
            self.logger.warning(f'The candidate install is not cached: {error}')
            return self._runtime_snapshot

    async def _processes(self):
        return set((await self._run_short(PROCESSES)).split())

    async def _replay_run(self, args, state):
        if args != INSTALL_RUN:
            return await super()._replay_run(args, state)
        before = await self._processes()
        try:
            await super()._replay_run(args, state)
        except settings.ProviderError as error:
            # The trial runs the same install and reports the failure with its log.
            raise _InstallNotCached('the install failed', FAILED_INSTALL_TTL_SEC) from error
        # A snapshot keeps the disk, not the processes.
        deadline = time.monotonic() + PROCESS_SETTLE_SEC
        while left := await self._processes() - before:
            if time.monotonic() > deadline:
                names = ', '.join(sorted(entry.partition(':')[2] for entry in left))
                raise _InstallNotCached(f'it left processes running: {names}', SNAPSHOT_TTL_SEC)
            await asyncio.sleep(1)
        await self._run_short(f'touch {shlex.quote(INSTALL_CACHED)}')

    async def _model_key_rules(self):
        # The key rule applies on every mode that can reach the model host.
        if self._model_secret is None or self.network_policy.network_mode == NetworkMode.NO_NETWORK:
            return []
        secret = self._model_secret
        async with _Api() as api:
            found = await _find_secret(api, secret['name'])
        if found is None:
            raise settings.ProviderError('The model key secret is not stored in SlashInfra.')
        return [
            {
                'domain': secret['host'],
                'secret_id': found['id'],
                'header': secret['header'].lower(),
                'value_prefix': secret['prefix'],
                'value_format': 'raw',
            }
        ]

    async def start(self, force_build):
        """Create the VM, then report its identity before the agent may run."""
        self._injections = await self._model_key_rules()
        await super().start(force_build)
        await self._run_short('id malm >/dev/null 2>&1 || useradd -m -s /bin/bash malm')
        if ('RUN', INSTALL_RUN) in self._steps:
            marked = await self._run_short(f'test -e {shlex.quote(INSTALL_CACHED)} && echo yes || true')
            self.install_cached = marked.strip() == 'yes'
        # A denial raises here: Harbor records the trial failure and its
        # finalization stops (deletes) the VM this call created.
        await settings.report_sandbox(
            {'kind': 'slashinfra', 'id': self._vm['id'], 'labels': dict(self._labels)},
            self.session_id,
        )


async def find_by_labels(labels):
    """Every VM carrying all the Malm labels, as SlashInfra reports them."""
    matches = []
    async with _Api() as api:
        cursor = None
        while True:
            params = {'limit': '200', **{f'label.{key}': value for key, value in labels.items()}}
            if cursor:
                params['cursor'] = cursor
            page = (await api.request('GET', '/svms', params=params)).json()
            for vm in page['svms']:
                found = vm.get('labels') or {}
                if all(found.get(key) == value for key, value in labels.items()):
                    matches.append({'sandbox_id': vm['id'], 'labels': found})
            cursor = page.get('next_cursor')
            if not cursor:
                return matches


async def find_by_id(sandbox_id):
    """The VM with this id, or None when SlashInfra no longer holds it."""
    async with _Api() as api:
        response = await api.request('GET', f'/svms/{quote(sandbox_id, safe="")}', ok=(404,))
    if response.status_code == 404:
        return None
    return {'sandbox_id': response.json()['id'], 'labels': response.json().get('labels') or {}}


async def kill_by_id(sandbox_id):
    """Delete a VM by id; one SlashInfra no longer knows (404) is already gone."""
    async with _Api() as api:
        await api.request('DELETE', f'/svms/{quote(sandbox_id, safe="")}', ok=(404,))
    return True


async def _find_secret(api, name):
    """SlashInfra has no read by name; the project's list (a bare array, unpaginated) is the only lookup."""
    listed = (await api.request('GET', '/secrets')).json()
    return next((item for item in listed if item.get('name') == secret_name(name)), None)


class _SecretStore:
    """Project secrets for the key proxy; Malm's metadata lives in the description as JSON."""

    @staticmethod
    def _description(metadata):
        text = json.dumps(metadata, separators=(',', ':'), sort_keys=True)
        if len(text) > SECRET_DESCRIPTION_LIMIT:
            raise ValueError('Secret metadata must fit in 200 characters.')
        return text

    @staticmethod
    async def _call(method, name, **kwargs):
        async with _Api() as api:
            path = '/secrets' if method == 'POST' else f'/secrets/{secret_name(name)}'
            return await api.request(method, path, **kwargs)

    @staticmethod
    async def _find(name):
        async with _Api() as api:
            return await _find_secret(api, name)

    def get(self, name):
        found = _run_sync(self._find(name))
        if found is None:
            return None
        try:
            metadata = json.loads(found.get('description') or '{}')
        except ValueError:
            metadata = {}
        return {'name': name, 'secret_id': found['id'], 'metadata': metadata}

    def create(self, name, value, metadata):
        """Create the value; a 409 for a listed name means replace it, a limit code means quota."""
        body = {'name': secret_name(name), 'value': value, 'description': self._description(metadata)}
        response = _run_sync(self._call('POST', name, json=body, ok=(409,)))
        if response.status_code == 409:
            if self.get(name) is not None:
                return self.update(name, value, metadata)
            if 'limit' in str((response.json() or {}).get('code') or ''):
                raise settings.ProviderQuotaExceeded('SlashInfra holds its maximum number of secrets for the project.')
            _fail(response)
        return {'secret_id': response.json()['id'], 'version': response.json()['version']}

    def update(self, name, value, metadata):
        replaced = _run_sync(self._call('PUT', name, json={'value': value})).json()
        _run_sync(self._call('PATCH', name, json={'description': self._description(metadata)}))
        return {'secret_id': replaced['id'], 'version': replaced['version']}

    def delete(self, name):
        _run_sync(self._call('DELETE', name, ok=(404,)))


secret_store = _SecretStore()
