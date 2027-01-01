"""The SlashInfra driver against a fake SlashInfra HTTP server.

The fake runs posted job scripts for real, with a `sudo` shim, so the driver's
shell wrapper is exercised, not only its HTTP calls.
"""

import asyncio
import base64
import hashlib
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from threading import Thread
from unittest.mock import patch
from urllib.parse import parse_qs, unquote, urlsplit

from harbor.models.task.config import EnvironmentConfig, NetworkMode, NetworkPolicy
from harbor.models.trial.paths import TrialPaths

registry_spec = spec_from_file_location('malm_providers', Path(__file__).parent.parent / 'harbor-providers.py')
registry = module_from_spec(registry_spec)
registry_spec.loader.exec_module(registry)
settings = registry.load_settings()
# The wiring PR adds the registry line; until then load the module the way the registry does.
spec = spec_from_file_location(
    'malm_provider_slashinfra',
    Path(__file__).parent.parent / 'harbor-slashinfra-environment.py',
)
module = module_from_spec(spec)
spec.loader.exec_module(module)

SHIMS = {
    'sudo': 'echo "$*" >>"$(dirname "$0")/sudo.log"\n'
    'while :; do case "$1" in -u) shift 2;; -H|-E) shift;; *) break;; esac; done\n'
    # The job directory belongs to the job's user: another user cannot write or delete in it.
    'for a; do case "$a" in /tmp/harbor-job-*/*) d=$(dirname "$a"); chmod a-w "$d";; esac; done\n'
    'export SUDO_COMMAND="$*"\n'
    '[ -n "$d" ] || exec "$@"\n'
    '"$@"; code=$?; chmod u+w "$d"; exit $code\n',
    'chown': 'exit 0\n',
    'useradd': 'exit 0\n',
    # Like SlashInfra: a job outlives its request, keeps its script in a file and has one number per key.
    'job': 'cd "$JOB_STATE"\n'
    'if [ "$1" = wait ]; then until [ -e "$2.code" ]; do sleep 0.02; done; exit "$(cat "$2.code")"; fi\n'
    'until mkdir lock 2>/dev/null; do sleep 0.01; done\n'
    'if [ ! -e "$3.key" ]; then\n'
    '  n=$(($(cat next 2>/dev/null || echo 0) + 1)); echo $n >next; echo $n >"$3.key"; cat >"$JOB_SCRIPTS/$n.sh"\n'
    '  set -m; (cd "$OLDPWD"; bash "$JOB_SCRIPTS/$n.sh"; echo $? >"$JOB_STATE/$n.code") >/dev/null 2>&1 & echo $! >$n.pid\n'
    'fi\n'
    'rmdir lock; cat "$3.key"\n',
    # A wait ends after half a second, whatever the driver asked for.
    'timeout': 'echo "$1" >>"$JOB_STATE/waits"; shift; "$@" & i=0\n'
    'while kill -0 $! 2>/dev/null; do i=$((i + 1)); [ $i -lt 25 ] || { kill $!; exit 124; }; sleep 0.02; done; wait $!\n',
}


class Fake(ThreadingHTTPServer):
    def __init__(self, shims):
        super().__init__(('127.0.0.1', 0), Handler)
        self.shims = shims
        self.vms = {}
        self.secrets = {}
        self.created = []
        self.requests = []
        self.token_requests = []
        self.transfers = []
        self.job_scripts = None  # the directory that holds each job's script file
        self.direct = []  # the scripts run in one request
        self.direct_timeout = False
        self.cut = 0  # cut this many job requests at SlashInfra's own limit
        self.full = False
        self.full_times = 0  # refuse this many creates, then have room
        self.creates = 0
        self.snapshots = {}  # name -> the states successive reads report; the last one stays
        self.capture_code = None
        self.snapshot_limit = None  # refuse a capture once this many are stored
        self.root = None  # stands in for the VM's /opt/malm and /workspace
        self.captures = []  # the body of each snapshot create
        self.failures = []  # (method, path part, status); None drops the connection, 'late' after the work
        self.origin = f'http://127.0.0.1:{self.server_address[1]}'

    def state(self, name):
        path = self.shims / 'state' / name
        return path.read_text().split() if path.exists() else []

    @property
    def jobs(self):
        return int((self.state('next') or [0])[0])


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status=200, body=b'', headers=None):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_any(self):
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        length = int(self.headers.get('Content-Length') or 0)
        body = self.rfile.read(length)
        server = self.server
        if server.root and url.path in ('/usr/bin/job', '/bin/bash'):
            for prefix in ('/opt/malm', '/workspace'):
                body = body.replace(prefix.encode(), f'{server.root}{prefix}'.encode())
                query = {
                    key: [value.replace(prefix, f'{server.root}{prefix}') for value in values]
                    for key, values in query.items()
                }
        if url.path == '/oauth2/token':
            basic = self.headers.get('Authorization', '')
            expected = 'Basic ' + base64.b64encode(b'id:pw').decode()
            server.token_requests.append((basic, self.headers.get('Content-Type')))
            if basic != expected:
                return self.reply(401, {'error': 'invalid_client'})
            return self.reply(200, {'access_token': 'token', 'expires_in': 300})
        if self.headers.get('Authorization') != 'Bearer token':
            return self.reply(401, {'error': 'unauthorized'})
        server.requests.append((self.command, self.path, body))
        for failure in server.failures:
            method, part, status = failure
            if method == self.command and part in self.path:
                server.failures.remove(failure)
                if status == 'late':
                    self.shell(query, body, lost=True)
                if status in (None, 'late'):
                    self.close_connection = True
                    return None
                return self.reply(status, {'code': 'svm_unreachable'}, {'Retry-After': '0'})
        parts = url.path.strip('/').split('/')
        if parts[0] == 'snapshots':
            if len(parts) == 1:  # newest first, as documented
                return self.reply(200, [{'name': name, 'state': 'ready', 'used_by': []} for name in reversed(server.snapshots)])
            if self.command == 'DELETE':
                server.snapshots.pop(parts[1], None)
                return self.reply(204)
            states = server.snapshots.get(parts[1])
            if states is None:
                return self.reply(404, {'code': 'snapshot_not_found'})
            return self.reply(200, {'state': states.pop(0) if len(states) > 1 else states[0]})
        if parts[0] == 'svms':
            return self.svms(parts, query, body)
        if parts[0] == 'secrets':
            return self.secrets(parts, body)
        if url.path == '/usr/bin/job':
            return self.job(query, body)
        if url.path == '/bin/bash':
            return self.shell(query, body)
        return self.file(url.path, body)

    def secrets(self, parts, body):
        # The documented API: list, create, replace value, describe, delete; no read by name.
        secrets = self.server.secrets
        if len(parts) == 1:
            if self.command == 'GET':
                return self.reply(200, list(secrets.values()))
            request = json.loads(body)
            if request['name'] in secrets:
                return self.reply(409, {'code': 'name_taken'})
            secrets[request['name']] = {
                'id': f'sec_{len(secrets) + 1}',
                'name': request['name'],
                'description': request.get('description', ''),
                'version': 1,
            }
            return self.reply(200, secrets[request['name']])
        secret = secrets.get(parts[1])
        if secret is None or self.command == 'GET':
            return self.reply(404, {'code': 'secret_not_found'})
        request = json.loads(body or b'{}')
        if self.command == 'DELETE':
            del secrets[parts[1]]
            return self.reply(204)
        if self.command == 'PUT':
            secret['version'] += 1
        else:
            secret['description'] = request['description']
        return self.reply(200, secret)

    def svms(self, parts, query, body):
        server = self.server
        if len(parts) == 1 and self.command == 'POST':
            server.creates += 1
            if server.full or server.creates <= server.full_times:
                return self.reply(409, {'code': 'svm_limit', 'limit': 5})
            request = json.loads(body)
            server.created.append(request)
            vm_id = f'vm{len(server.created)}'
            server.vms[vm_id] = {'id': vm_id, 'labels': request.get('labels', {})}
            return self.reply(200, {'id': vm_id, 'url': f'{server.origin}/bin/bash'})
        if len(parts) == 1:
            wanted = {key[6:]: values[0] for key, values in query.items() if key.startswith('label.')}
            vms = [vm for vm in server.vms.values() if all(vm['labels'].get(k) == v for k, v in wanted.items())]
            return self.reply(200, {'svms': vms, 'next_cursor': None})
        if parts[2:] == ['snapshots']:
            if server.capture_code:
                return self.reply(409, {'code': server.capture_code})
            if server.snapshot_limit is not None and len(server.snapshots) >= server.snapshot_limit:
                return self.reply(409, {'code': 'snapshot_limit'})
            server.captures.append(json.loads(body))
            server.snapshots[json.loads(body)['name']] = ['ready']
            return self.reply(200, {})
        vm = server.vms.get(parts[1])
        if vm is None:
            return self.reply(404, {'code': 'svm_not_found'})
        if self.command == 'DELETE':
            del server.vms[parts[1]]
            return self.reply(204)
        return self.reply(200, vm)

    def job(self, query, body):
        args = query['arg']
        assert args[0] == 'kill', args
        os.killpg(int(self.server.state(f'{args[1]}.pid')[0]), signal.SIGKILL)
        return self.reply(200)

    def shell(self, query, body, lost=False):
        # The direct exec: stderr arrives with stdout, and a command over the limit is killed.
        server = self.server
        root = query.pop('user', None)
        cwd = query.pop('cwd', [None])[0]
        assert root in (None, ['root']) and not query, query
        if root:
            server.direct.append(body.decode())
        if cwd and not os.path.isdir(cwd):
            return self.reply(404, {'error': 'no such directory'})
        if server.direct_timeout:
            return self.reply(200, headers={'X-Timeout': '1', 'X-Exit-Code': '124'})
        body = body.replace(b'/usr/bin/job', f'{server.shims}/job'.encode())
        # COPYFILE_DISABLE keeps macOS tar from adding `._*` files.
        env = {
            **os.environ, 'PATH': f'{server.shims}:{os.environ["PATH"]}', 'COPYFILE_DISABLE': '1',
            'JOB_STATE': str(server.shims / 'state'), 'JOB_SCRIPTS': str(server.job_scripts),
        }
        done = subprocess.run(['bash'], input=body, env=env, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        if lost:
            return None
        if not root and server.cut:
            server.cut -= 1
            return self.reply(200, headers={'X-Timeout': '1', 'X-Exit-Code': '124'})
        return self.reply(200, done.stdout, {'X-Exit-Code': str(done.returncode)})

    def file(self, path, body):
        server = self.server
        if self.command == 'PUT':
            Path(path).parent.mkdir(parents=True, exist_ok=True)
            Path(path).write_bytes(body)
            server.transfers.append(('PUT', len(body)))
            return self.reply(200)
        if not Path(path).is_file():
            return self.reply(404, {'code': 'not_found'})
        data = Path(path).read_bytes()
        if not path.startswith(('/tmp/harbor-job-',)):
            server.transfers.append(('GET', len(data)))
        return self.reply(200, data)

    do_GET = do_PUT = do_PATCH = do_POST = do_DELETE = handle_any


class SlashInfraTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        shims = self.tmp / 'shims'
        (shims / 'state').mkdir(parents=True)
        for name, text in SHIMS.items():
            (shims / name).write_text('#!/bin/bash\n' + text)
            (shims / name).chmod(0o755)
        self.fake = Fake(shims)
        self.fake.job_scripts = self.tmp / 'jobs'
        self.fake.job_scripts.mkdir()
        scripts = patch.object(module, 'JOB_SCRIPTS', str(self.fake.job_scripts))
        scripts.start()
        self.addCleanup(scripts.stop)
        Thread(target=self.fake.serve_forever, daemon=True).start()
        patcher = patch.dict(
            os.environ,
            {'SI_API_KEY': 'si_id.pw', 'SI_API_URL': self.fake.origin, 'SI_AUTH_URL': self.fake.origin},
        )
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.fake.server_close)
        self.addCleanup(self.fake.shutdown)
        staging = patch.object(module, 'STAGING', str(self.tmp / 'staging'))
        staging.start()
        self.addCleanup(staging.stop)

    def environment(self, cls=module.SlashInfraEnvironment, network=None, directory=None, **kwargs):
        if directory is None:
            directory = self.tmp / 'environment'
            directory.mkdir(exist_ok=True)
            (directory / 'Dockerfile').write_text('FROM debian\nENV A=1\nWORKDIR /w\n')
        environment = cls(
            environment_dir=directory,
            environment_name='task',
            session_id='task__abc__env',
            trial_paths=TrialPaths(trial_dir=self.tmp / 'trial'),
            task_env_config=EnvironmentConfig(),
            network_policy=network,
            **kwargs,
        )
        environment._api = module._Api()
        self.addAsyncCleanup(environment._api.aclose)
        environment._vm = {'id': 'vm1', 'origin': self.fake.origin}
        return environment

    async def test_exec_polls_past_one_wait_and_returns_the_real_exit_code(self):
        environment = self.environment()
        result = await environment.exec(
            'echo out $TOKEN $A; echo err >&2; sleep 1.3; exit 7',
            user='malm',
            cwd=str(self.tmp),
            env={'TOKEN': 's3cr3t value'},
        )
        self.assertEqual((result.stdout, result.stderr, result.return_code), ('out s3cr3t value 1\n', 'err\n', 7))
        # Env values can be credentials: none may appear in a URL the provider logs.
        self.assertFalse([path for _, path, _ in self.fake.requests if 's3cr3t' in path or 's3cr3t' in unquote(path)])
        self.assertGreaterEqual(len(self.fake.state('waits')), 2)
        self.assertEqual(set(self.fake.state('waits')), {'20'})

    async def test_exec_keeps_the_command_and_env_out_of_sudo(self):
        # sudo copies its arguments into SUDO_COMMAND, which a plain `env` in the agent prints.
        result = await self.environment().exec(
            "env | grep -E '^(SUDO_COMMAND|OPENAI_API_KEY)=|launch-marker'",
            user='malm', cwd=str(self.tmp), env={'OPENAI_API_KEY': 's3cr3t-key'},
        )
        self.assertEqual(
            (result.stdout, result.stderr, result.return_code), ('OPENAI_API_KEY=s3cr3t-key\n', '', 0)
        )
        sudo = (self.tmp / 'shims/sudo.log').read_text()
        self.assertNotIn('s3cr3t-key', sudo)
        self.assertNotIn('launch-marker', sudo)

    async def test_a_job_script_is_gone_before_its_command_runs(self):
        environment = self.environment()
        jobs = self.fake.job_scripts
        (jobs / '9.sh').write_text('another job')
        for _ in range(2):
            result = await environment.exec(
                f'ls {jobs}; grep -r s3cr3t {jobs}; true', cwd=str(self.tmp), env={'TOKEN': 's3cr3t'}
            )
            self.assertEqual((result.stdout, result.return_code), ('9.sh\n', 0))

    async def test_a_command_does_not_run_when_its_job_script_cannot_be_removed(self):
        environment = self.environment()
        marker = self.tmp / 'ran'
        with patch.object(module, 'JOB_SCRIPTS', str(self.tmp / 'elsewhere')):
            with self.assertRaisesRegex(settings.ProviderError, 'was not run'):
                await environment.exec(f'touch {marker}', cwd=str(self.tmp))
        self.assertFalse(marker.exists())

    async def test_a_start_request_sent_again_runs_the_command_once(self):
        environment = self.environment()
        log = self.tmp / 'ran'
        # Refused before any work, then lost after the command ran to its end, then lost while it runs.
        for failures, pause in [([503], 0), (['late'], 0), (['late', 503, 'late'], 1)]:
            log.unlink(missing_ok=True)
            self.fake.failures = [('POST', '/bin/bash', status) for status in failures]
            with patch.object(module, 'RETRY_MAX_SEC', 0):
                result = await environment.exec(
                    f'echo ran >>{log}; sleep {pause}; echo out; echo err >&2; exit 7', cwd=str(self.tmp)
                )
            self.assertEqual((result.stdout, result.stderr, result.return_code), ('out\n', 'err\n', 7))
            self.assertEqual((log.read_text(), self.fake.failures), ('ran\n', []))

    async def test_output_around_the_inline_limit_is_whole(self):
        environment = self.environment()
        for size, fetched in [(module.INLINE_LIMIT - 4, False), (module.INLINE_LIMIT - 3, True)]:
            self.fake.requests.clear()
            result = await environment.exec(
                f"head -c {size} /dev/zero | tr '\\0' x; echo err >&2; exit 3", cwd=str(self.tmp)
            )
            self.assertEqual(
                (result.stdout == 'x' * size, result.stderr, result.return_code), (True, 'err\n', 3)
            )
            self.assertEqual(any(path.endswith('/stdout') for _, path, _ in self.fake.requests), fetched)

    async def test_output_that_is_not_utf8_keeps_stdout_and_stderr_apart(self):
        result = await self.environment().exec(
            "printf 'a\\377\\n\\303'; printf '\\251b' >&2", cwd=str(self.tmp)
        )
        self.assertEqual((result.stdout, result.stderr), ('a\ufffd\n\ufffd', '\ufffdb'))

    async def test_a_secret_in_the_output_is_in_no_url_or_log(self):
        environment = self.environment()
        with self.assertLogs(level='DEBUG') as logs:
            result = await environment.exec('echo $TOKEN', cwd=str(self.tmp), env={'TOKEN': 's3cr3t'})
        self.assertEqual(result.stdout, 's3cr3t\n')
        self.assertNotIn('s3cr3t', '\n'.join(logs.output))
        self.assertFalse([path for _, path, _ in self.fake.requests if 's3cr3t' in path])
        self.assertNotIn('s3cr3t', (self.tmp / 'shims/sudo.log').read_text())

    async def test_a_timeout_ends_the_command_and_keeps_its_output(self):
        marker = self.tmp / 'finished'
        result = await self.environment().exec(
            f'echo early; sleep 3; touch {marker}', cwd=str(self.tmp), timeout_sec=1
        )
        self.assertEqual((result.stdout, result.return_code), ('early\n', 124))
        await asyncio.sleep(2.5)
        self.assertFalse(marker.exists())

    async def test_a_request_cut_at_the_limit_is_sent_again(self):
        self.fake.cut = 2
        log = self.tmp / 'ran'
        result = await self.environment().exec(f'echo ran >>{log}; echo out', cwd=str(self.tmp))
        self.assertEqual((result.stdout, result.return_code, log.read_text()), ('out\n', 0, 'ran\n'))

    async def test_a_folder_removed_during_the_command_does_not_lose_its_result(self):
        folder = self.tmp / 'workspace'
        folder.mkdir()
        result = await self.environment().exec(f'rm -rf {folder}; sleep 1.3; echo done; exit 7', cwd=str(folder))
        self.assertEqual((result.stdout, result.return_code), ('done\n', 7))
        self.assertGreaterEqual(len(self.fake.state('waits')), 2)

    async def test_control_bytes_reach_the_command_unchanged(self):
        # Bash 5 drops some of these from a here-document inside a command substitution.
        value = 'a\x01\x7fb\x01\x01c'
        result = await self.environment().exec(
            f"printf %s \"$VALUE\"; printf %s '{value}' >&2", cwd=str(self.tmp), env={'VALUE': value}
        )
        self.assertEqual((result.stdout, result.stderr), (value, value))

    async def test_a_job_that_does_not_start_is_an_error_with_its_reason(self):
        (self.tmp / 'shims/job').write_text('#!/bin/bash\necho no space left >&2; exit 3\n')
        with self.assertRaisesRegex(settings.ProviderError, 'could not run the command: no space left'):
            await self.environment().exec('true', cwd=str(self.tmp))

    async def test_a_job_that_ends_without_its_result_is_not_a_success(self):
        # Kill the job's own shell; the pattern does not match the command that holds it.
        find = f"ps -eo pid=,args= | awk '/{self.tmp.name}.[j]obs.1.sh$/ {{print $1}}'"
        result = await self.environment().exec(f'echo early; kill -9 $({find}); sleep 1', cwd=str(self.tmp))
        self.assertEqual((result.stdout, result.return_code), ('early\n', 137))

    async def test_a_vm_that_dies_during_the_wait_is_an_error(self):
        environment = self.environment()
        running = asyncio.create_task(environment.exec('sleep 2', cwd=str(self.tmp)))
        await asyncio.sleep(0.2)
        self.fake.failures = [('POST', '/bin/bash', 404)]
        with self.assertRaisesRegex(settings.ProviderError, 'answered 404'):
            await running

    async def test_a_cancelled_command_ends_at_once_and_its_vm_is_deleted(self):
        environment = self.environment()
        self.fake.vms['vm1'] = {'id': 'vm1', 'labels': {}}
        running = asyncio.create_task(environment.exec('sleep 2', cwd=str(self.tmp)))
        await asyncio.sleep(0.2)
        started = time.monotonic()
        running.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await running
        await environment.stop(True)
        self.assertLess(time.monotonic() - started, 1)
        self.assertEqual(self.fake.vms, {})

    async def test_files_over_the_limit_move_in_parts(self):
        environment = self.environment()
        payload = bytes(range(35))
        source = self.tmp / 'source.bin'
        source.write_bytes(payload)
        target = self.tmp / 'deep' / 'target.bin'
        with patch.object(module, 'TRANSFER_LIMIT', 10):
            await environment.upload_file(source, str(target))
            self.assertEqual(target.read_bytes(), payload)
            self.assertEqual([size for kind, size in self.fake.transfers if kind == 'PUT'], [10, 10, 10, 5])
            self.fake.transfers.clear()
            fetched = self.tmp / 'fetched.bin'
            await environment.download_file(str(target), fetched)
            self.assertEqual(fetched.read_bytes(), payload)
            self.assertEqual([size for kind, size in self.fake.transfers if kind == 'GET'], [10, 10, 10, 5])

    async def test_an_upload_refused_with_429_is_sent_again(self):
        environment = self.environment()
        payload = bytes(range(25))
        source = self.tmp / 'source.bin'
        source.write_bytes(payload)
        target = self.tmp / 'target.bin'
        # A whole file, then the second part of a split one.
        for limit, part in [(100, str(self.tmp / 'staging')), (10, '.part00001')]:
            self.fake.failures = [('PUT', part, 429)] * 2
            with patch.object(module, 'TRANSFER_LIMIT', limit):
                await environment.upload_file(source, str(target))
            self.assertEqual((target.read_bytes(), self.fake.failures), (payload, []))

    async def test_short_driver_commands_run_in_one_request_and_the_rest_as_jobs(self):
        environment = self.environment()
        source = self.tmp / 'source.bin'
        source.write_bytes(bytes(range(25)))
        # A path with a space and a quote, through the direct shell.
        target = self.tmp / "a 'dir'" / 'target.bin'
        await environment._wait_ready()
        await environment.upload_file(source, str(target))
        self.assertEqual(target.read_bytes(), source.read_bytes())
        self.assertEqual((len(self.fake.direct), self.fake.jobs), (3, 0))  # ready, staging, move
        # A file over one transfer may take long to move, and caller commands always may.
        with patch.object(module, 'TRANSFER_LIMIT', 10):
            await environment.upload_file(source, str(target))
        await environment.exec('true', cwd=str(self.tmp))
        self.assertEqual((len(self.fake.direct), self.fake.jobs), (3, 3))  # join, move, exec

    async def test_a_failed_or_cut_short_command_is_an_error(self):
        environment = self.environment()
        with self.assertRaisesRegex(settings.ProviderError, 'exit code 3: why'):
            await environment._run_short('echo why >&2; exit 3')
        self.fake.direct_timeout = True
        with self.assertRaisesRegex(settings.ProviderError, 'exit code 124'):
            await environment._run_short('true')

    async def test_find_and_kill_by_label_and_id(self):
        self.fake.vms['a1'] = {'id': 'a1', 'labels': {'x': '1', 'y': '2'}}
        self.fake.vms['b2'] = {'id': 'b2', 'labels': {'x': '1'}}
        self.assertEqual(
            await module.find_by_labels({'x': '1', 'y': '2'}),
            [{'sandbox_id': 'a1', 'labels': {'x': '1', 'y': '2'}}],
        )
        self.assertEqual([vm['sandbox_id'] for vm in await module.find_by_labels({'x': '1'})], ['a1', 'b2'])
        self.assertEqual(await module.find_by_labels({'x': '9'}), [])
        self.assertEqual(await module.find_by_id('b2'), {'sandbox_id': 'b2', 'labels': {'x': '1'}})
        self.assertIsNone(await module.find_by_id('gone'))
        self.assertTrue(await module.kill_by_id('a1'))
        self.assertNotIn('a1', self.fake.vms)
        self.assertTrue(await module.kill_by_id('a1'))  # 404 means already gone

    async def test_create_carries_labels_ttl_egress_and_the_model_host_rule_only(self):
        self.fake.secrets['model-key'] = {'id': 'sec_7', 'name': 'model-key'}
        environment = self.environment(
            module.Environment,
            network=NetworkPolicy(network_mode=NetworkMode.ALLOWLIST, allowed_hosts=['github.com']),
            malm_provider={
                'sandbox_timeout_sec': 600,
                'labels': {'malm.attempt': 'a1'},
                'model_secret': {'name': 'model-key', 'host': 'api.example.com', 'header': 'Authorization', 'prefix': 'Bearer '},
            },
        )
        environment._injections = await environment._model_key_rules()
        await environment._create_vm(
            snapshot='harbor-snap',
            labels=environment._vm_labels(),
            ttl_sec=environment._vm_ttl_sec(),
            egress=environment._egress(),
            injections=environment._injections,
        )
        self.assertEqual(
            self.fake.created,
            [
                {
                    'labels': {
                        'malm.attempt': 'a1',
                        'environment_name': 'task',
                        'session_id': 'task__abc__env',
                        'malm_managed': 'true',
                        'malm_sandbox_provider': 'slashinfra',
                    },
                    'ttl_s': 600,
                    'memory_mib': 2048,
                    'snapshot': 'harbor-snap',
                    'egress': {'filtering': True, 'allowed_domains': ['github.com', 'api.example.com']},
                    'secret_injections': [
                        {
                            'domain': 'api.example.com',
                            'secret_id': 'sec_7',
                            'header': 'authorization',
                            'value_prefix': 'Bearer ',
                            'value_format': 'raw',
                        }
                    ],
                }
            ],
        )
        self.assertNotIn('sk-live', json.dumps([self.fake.created, [r[1] for r in self.fake.requests]]))

    async def test_secret_store_finds_by_list_and_create_twice_updates(self):
        store = module.secret_store
        self.assertIsNone(await asyncio.to_thread(store.get, 'k1'))
        first = await asyncio.to_thread(store.create, 'k1', 'v1', {'a': 1})
        second = await asyncio.to_thread(store.create, 'k1', 'v2', {'a': 2})
        self.assertEqual((second['secret_id'], second['version']), (first['secret_id'], 2))
        self.assertEqual(
            await asyncio.to_thread(store.get, 'k1'),
            {'name': 'k1', 'secret_id': first['secret_id'], 'metadata': {'a': 2}},
        )

    async def test_no_network_blocks_everything_and_injects_nothing(self):
        environment = self.environment(
            module.Environment,
            network=NetworkPolicy(network_mode=NetworkMode.NO_NETWORK),
            malm_provider={'model_secret': {'name': 'k', 'host': 'api.example.com', 'header': 'x-api-key'}},
        )
        self.assertEqual(await environment._model_key_rules(), [])
        self.assertEqual(environment._egress(), {'filtering': True, 'allowed_domains': []})

    async def test_token_requests_carry_basic_client_id_and_secret(self):
        await module.kill_by_id('vm1')
        expected = 'Basic ' + base64.b64encode(b'id:pw').decode()
        self.assertEqual(
            self.fake.token_requests[0], (expected, 'application/x-www-form-urlencoded')
        )

    async def test_key_without_a_dot_is_rejected_before_any_request(self):
        with patch.dict(os.environ, {'SI_API_KEY': 'nodotsecret'}):
            with self.assertRaises(settings.ProviderKeyRejected) as raised:
                await module.kill_by_id('vm1')
        self.assertNotIn('nodotsecret', str(raised.exception))
        self.assertEqual(self.fake.token_requests, [])

    def short_room_wait(self, limit=0.05):
        for name, value in [('ROOM_WAIT_LIMIT_SEC', limit), ('ROOM_WAIT_FIRST_PAUSE_SEC', 0.01),
                            ('ROOM_WAIT_MAX_PAUSE_SEC', 0.02)]:
            patcher = patch.object(settings, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def review_request(self):
        snapshot = self.tmp / 'snapshot'
        snapshot.mkdir()
        (snapshot / 'manifest.json').write_text('{"sources": []}')
        key = self.tmp / 'key'
        key.write_text(json.dumps(
            {'SI_API_KEY': 'si_id.pw', 'SI_API_URL': self.fake.origin, 'SI_AUTH_URL': self.fake.origin}
        ))
        scratch = self.tmp / 'scratch'
        scratch.mkdir()
        return {
            'sandbox_provider': 'slashinfra',
            'provider': {'sandbox_timeout_sec': 60, 'labels': {}, 'model_secret': None},
            'key_file': str(key),
            'session_id': 'review',
            'directory': str(scratch.resolve()),
            'snapshot': str(snapshot.resolve()),
            'snapshot_sha256': hashlib.sha256((snapshot / 'manifest.json').read_bytes()).hexdigest(),
            'dockerfile': 'FROM debian\n',
            'files': {},
            'request': {},
            'model_environment': {},
        }

    def review_command(self, limit):
        """The review helper as the controller runs it, with a test-sized room wait."""
        helper = Path(__file__).parents[2] / 'review/provider/execute.py'
        wrapper = (
            'import runpy, sys\n'
            'from importlib.util import module_from_spec, spec_from_file_location\n'
            f'spec = spec_from_file_location("malm_providers", {str(Path(__file__).parent.parent / "harbor-providers.py")!r})\n'
            'registry = module_from_spec(spec); spec.loader.exec_module(registry)\n'
            'settings = registry.load_settings()\n'
            f'settings.ROOM_WAIT_LIMIT_SEC = {limit}\n'
            'settings.ROOM_WAIT_FIRST_PAUSE_SEC = settings.ROOM_WAIT_MAX_PAUSE_SEC = 0.05\n'
            f'runpy.run_path({str(helper)!r}, run_name="__main__")\n'
        )
        return [sys.executable, '-c', wrapper]

    async def test_a_trial_waits_for_room_and_then_creates_one_vm(self):
        self.short_room_wait(limit=10)
        self.fake.full_times = 3
        reports = []

        async def report(record, session_id):
            reports.append(record['id'])

        environment = self.environment(module.Environment)
        with patch.object(settings, 'SANDBOX_REPORTER', report), \
                patch.object(environment, '_ensure_snapshot', return_value='snap'), \
                patch.object(environment, '_run_short'):
            await environment.start(force_build=False)
        self.assertEqual((self.fake.creates, len(self.fake.created), reports), (4, 1, ['vm1']))
        self.assertGreater(settings.ROOM_WAITED[environment.session_id], 0)

    async def test_a_provider_that_stays_full_ends_the_wait_with_its_quota_message(self):
        self.short_room_wait()
        self.fake.full = True
        environment = self.environment()
        environment._api = module._Api()
        with self.assertRaisesRegex(settings.ProviderQuotaExceeded, 'allows 5 VMs and all are in use'):
            await environment._create_vm(snapshot=None, labels={}, ttl_sec=60, egress=None, injections=[])
        self.assertGreater(self.fake.creates, 2)
        self.assertEqual(self.fake.created, [])

    async def start_with_install(self, install, snapshots_full=False, stored=(), limit=None):
        """A cold start of a task whose Dockerfile carries `install` as its candidate install."""
        listing = self.tmp / 'processes'
        listing.write_text('1:init\n')
        begin, marker = f'mkdir -p {self.tmp / "install"}', self.tmp / 'cached'
        run = install.format(listing=listing)
        for name, value in [('INSTALL_BEGIN', begin), ('INSTALL_RUN', run), ('INSTALL_CACHED', str(marker)),
                            ('PROCESSES', f'cat {listing}'), ('PROCESS_SETTLE_SEC', 0.1)]:
            patcher = patch.object(module, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        environment = self.environment(module.Environment)
        # As cached-install.ts writes it: the runtime, then the marked install and its files.
        dockerfile = environment.environment_dir / 'Dockerfile'
        dockerfile.write_text('FROM debian\n')
        runtime_name = environment._snapshot_name
        with dockerfile.open('a') as handle:
            handle.write(f'{module.INSTALL_MARKER.decode()}RUN {begin}\nRUN {run}\n')
        files = environment.environment_dir / module.INSTALL_FILES
        files.mkdir()
        (files / 'install.sh').write_text('#!/bin/sh\n')
        environment._steps = module._read_dockerfile(dockerfile)
        environment._staging_ready = True  # left by an earlier VM; a new one must stage again
        if snapshots_full:  # only the shared runtime is stored already
            self.fake.snapshots[runtime_name] = ['ready']
            self.fake.capture_code = 'snapshot_limit'
        self.fake.snapshots.update({name: ['ready'] for name in stored})
        self.fake.snapshot_limit = limit

        async def report(record, session_id):
            pass

        with patch.object(settings, 'SANDBOX_REPORTER', report):
            await environment.start(force_build=False)
        self.assertFalse(environment._staging_ready)
        if snapshots_full:
            return self.fake.created[-1]['snapshot'] == runtime_name
        # The runtime every eval shares is captured once, and the install builds on it.
        self.assertEqual(
            [capture['name'] for capture in self.fake.captures], [runtime_name, environment._snapshot_name]
        )
        self.assertEqual([vm.get('snapshot') for vm in self.fake.created if vm.get('snapshot')][0], runtime_name)
        return environment.install_cached, marker.exists(), self.fake.captures[-1]['ttl_s']

    async def test_an_install_is_cached_in_the_snapshot(self):
        self.assertEqual(await self.start_with_install('true'), (True, True, module.SNAPSHOT_TTL_SEC))

    async def test_an_install_that_leaves_a_process_running_is_not_cached(self):
        self.assertEqual(
            await self.start_with_install('echo 2:redis-server >>{listing}'),
            (False, False, module.SNAPSHOT_TTL_SEC),
        )

    async def test_a_full_snapshot_store_still_starts_the_trial_on_the_runtime(self):
        # The fake's VMs share one disk, so only the snapshot the trial starts from tells them apart.
        self.assertTrue(await self.start_with_install('true', snapshots_full=True))

    async def test_old_install_snapshots_are_deleted_past_the_bound(self):
        old = [f'{module.INSTALL_PREFIX}{number:02d}' for number in range(12)]
        await self.start_with_install('true', stored=['mine', *old])
        kept = list(self.fake.snapshots)
        new = self.fake.captures[-1]['name']
        self.assertTrue(new.startswith(module.INSTALL_PREFIX) and len(new) <= 31, new)
        # The newest ten, the new one among them; other snapshots are never touched.
        runtime = self.fake.captures[0]['name']
        self.assertEqual(kept, ['mine', *old[3:], runtime, new])

    async def test_a_full_account_gives_up_old_install_snapshots(self):
        old = [f'{module.INSTALL_PREFIX}{number:02d}' for number in range(2)]
        # Neither the runtime nor the install is stored, and both need a slot.
        self.assertEqual(
            await self.start_with_install('true', stored=['mine', *old], limit=3),
            (True, True, module.SNAPSHOT_TTL_SEC),
        )
        self.assertEqual(list(self.fake.snapshots), ['mine', *[capture['name'] for capture in self.fake.captures]])

    async def test_a_snapshot_deleted_before_the_start_is_built_again(self):
        environment = self.environment(module.Environment)
        environment._steps = []  # nothing to replay
        create, refused = environment._create_vm, []

        async def create_once_gone(**kwargs):
            if kwargs['snapshot'] and not refused:
                refused.append(kwargs['snapshot'])
                self.fake.snapshots.clear()
                raise settings.ProviderError('SlashInfra answered 404 snapshot_not_found')
            return await create(**kwargs)

        async def report(record, session_id):
            pass

        with patch.object(environment, '_create_vm', create_once_gone), \
                patch.object(settings, 'SANDBOX_REPORTER', report):
            await environment.start(force_build=False)
        self.assertEqual([capture['name'] for capture in self.fake.captures], refused * 2)

    async def test_a_snapshot_deleted_before_the_wait_is_built_again(self):
        environment = self.environment(module.Environment)
        environment._steps = []  # nothing to replay
        name = environment._snapshot_name
        self.fake.snapshots[name] = ['ready']
        wait, deleted = environment._wait_snapshot, []

        async def wait_after_eviction(found):
            if not deleted:
                deleted.append(found)
                self.fake.snapshots.clear()
            await wait(found)

        async def report(record, session_id):
            pass

        with patch.object(environment, '_wait_snapshot', wait_after_eviction), \
                patch.object(settings, 'SANDBOX_REPORTER', report):
            await environment.start(force_build=False)
        self.assertEqual([capture['name'] for capture in self.fake.captures], [name])

    async def test_the_snapshot_name_follows_modes_links_and_empty_directories(self):
        environment = self.environment(module.Environment)
        directory = environment.environment_dir
        (directory / 'tool').write_text('#!/bin/sh\n')
        (directory / 'tool').chmod(0o644)
        (directory / 'link').symlink_to('missing')
        names = [environment._snapshot_name]
        (directory / 'tool').chmod(0o755)
        names.append(environment._snapshot_name)
        (directory / 'link').unlink()
        (directory / 'link').symlink_to('elsewhere')
        names.append(environment._snapshot_name)
        (directory / 'empty').mkdir()
        names.append(environment._snapshot_name)
        (directory / 'empty').chmod(0o700)
        names.append(environment._snapshot_name)
        self.assertEqual(len(set(names)), 5, names)

    @unittest.skipUnless(os.environ.get('MALM_TEST_CACHED_TASKS'), 'write-job-config.test.ts runs this')
    async def test_the_install_that_typescript_writes_is_cached(self):
        tasks = Path(os.environ['MALM_TEST_CACHED_TASKS'])
        self.fake.root = self.tmp / 'vm'
        (self.fake.root / 'workspace').mkdir(parents=True)
        original = module.Environment._replay_run

        async def replay(environment, args, state):
            # The runtime's own steps need its real image; only the install's run here.
            if '/opt/malm/install' in args:
                await original(environment, args, dict(state, env={}, workdir=None))

        async def report(record, session_id):
            pass

        plain = self.environment(module.Environment, directory=tasks / 'secret/environment')
        environment = self.environment(module.Environment, directory=tasks / 'cached/environment')
        with patch.object(module.Environment, '_replay_run', replay), \
                patch.object(module, 'PROCESSES', 'echo 1:init'), \
                patch.object(settings, 'SANDBOX_REPORTER', report):
            await environment.start(force_build=False)
        self.assertTrue(environment.install_cached)
        self.assertEqual((self.fake.root / 'opt/malm/install/installed').read_text(), 'binary')
        # The runtime it builds on is the one an eval without the install would use.
        self.assertEqual(
            [capture['name'] for capture in self.fake.captures], [plain._snapshot_name, environment._snapshot_name]
        )

    async def test_a_failed_install_is_left_to_the_trial(self):
        self.assertEqual(
            await self.start_with_install('exit 3'), (False, False, module.FAILED_INSTALL_TTL_SEC)
        )

    async def test_cancel_ends_the_wait_at_once(self):
        self.short_room_wait(limit=60)
        self.fake.full = True
        environment = self.environment()
        environment._api = module._Api()
        with patch.object(settings, 'ROOM_WAIT_FIRST_PAUSE_SEC', 30), \
                patch.object(settings, 'ROOM_WAIT_MAX_PAUSE_SEC', 30):
            task = asyncio.create_task(
                environment._create_vm(snapshot=None, labels={}, ttl_sec=60, egress=None, injections=[])
            )
            while not self.fake.creates:
                await asyncio.sleep(0.01)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await asyncio.wait_for(task, 5)
        self.assertEqual(self.fake.creates, 1)

    async def test_a_create_with_an_uncertain_answer_is_not_repeated(self):
        self.short_room_wait(limit=10)
        for status, expected in [(503, settings.ProviderError), (500, settings.ProviderError), (None, module.httpx.TransportError)]:
            self.fake.failures = [('POST', '/svms', status)]
            self.fake.requests.clear()
            environment = self.environment()
            environment._api = module._Api()
            with self.assertRaises(expected):
                await environment._create_vm(snapshot=None, labels={}, ttl_sec=60, egress=None, injections=[])
            self.assertEqual([path for _, path, _ in self.fake.requests], ['/svms'])

    async def test_a_review_waits_for_room_and_then_uses_one_vm(self):
        """The analysis runs through this same helper."""
        self.short_room_wait(limit=10)
        self.fake.full_times = 2
        helper_spec = spec_from_file_location('provider_review', Path(__file__).parents[2] / 'review/provider/execute.py')
        helper = module_from_spec(helper_spec)
        helper_spec.loader.exec_module(helper)
        provider = registry.load_provider('slashinfra')

        async def run(environment, command, **kwargs):
            return 0, '{"status":"completed"}' if 'review-adapter.py' in command else '', ''

        async def transfer(*args):
            return None

        with patch.dict(os.environ, {'SI_API_KEY': 'si_id.pw'}), \
                patch.object(helper, 'load_environment_module', return_value=(provider, settings)), \
                patch.object(provider.Environment, '_ensure_snapshot', return_value='snap'), \
                patch.object(provider.Environment, '_run', run), \
                patch.object(provider.Environment, 'upload_file', transfer), \
                patch.object(provider.Environment, 'upload_dir', transfer), \
                patch.object(provider.Environment, 'download_dir', transfer), \
                patch.object(provider.Environment, 'download_file', transfer):
            await helper.run(self.review_request())
        self.assertEqual((self.fake.creates, len(self.fake.created), self.fake.vms), (3, 1, {}))

    def test_a_cancelled_review_stops_waiting_for_room(self):
        self.fake.full = True
        process = subprocess.Popen(
            self.review_command(limit=600), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE
        )
        self.addCleanup(process.kill)
        process.stdin.write(json.dumps(self.review_request()).encode())
        process.stdin.close()
        deadline = time.monotonic() + 60
        while not self.fake.creates:
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.05)
        process.terminate()
        self.assertEqual(process.wait(timeout=10), 130)
        process.stdout.close()
        process.stderr.close()
        self.assertEqual(self.fake.created, [])

    async def test_rejected_key_and_full_account_raise_typed_errors(self):
        with patch.dict(os.environ, {'SI_API_KEY': 'si_other.wrong'}):
            with self.assertRaises(settings.ProviderKeyRejected) as raised:
                await module.kill_by_id('vm1')
        self.assertNotIn('wrong', str(raised.exception))
        self.fake.full = True
        self.short_room_wait()
        environment = self.environment()
        environment._api = module._Api()
        with self.assertRaisesRegex(settings.ProviderQuotaExceeded, 'allows 5 VMs'):
            await environment._create_vm(snapshot=None, labels={}, ttl_sec=60, egress=None, injections=[])

    def test_a_refused_review_sandbox_answers_with_its_code_and_reason(self):
        self.fake.full = True
        self.fake.snapshots = {}
        result = subprocess.run(
            self.review_command(limit=0.1), input=json.dumps(self.review_request()),
            capture_output=True, text=True, timeout=60,
        )
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(json.loads(result.stderr.splitlines()[-1]), {
            'error': 'Your SlashInfra plan allows 5 VMs and all are in use.',
            'code': 'SANDBOX_PROVIDER_QUOTA_EXCEEDED',
        })

    def test_an_automatic_review_leaves_a_full_provider_at_once(self):
        """The controller queues it again, so it never competes with a waiting trial."""
        self.fake.full_times = 1
        self.fake.snapshots = {}
        request = self.review_request()
        request['provider']['labels'] = {'malm.io/room-wait': 'none'}
        result = subprocess.run(
            self.review_command(limit=30), input=json.dumps(request),
            capture_output=True, text=True, timeout=60,
        )
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn('SANDBOX_PROVIDER_QUOTA_EXCEEDED', result.stderr.splitlines()[-1])
        self.assertEqual(self.fake.creates, 1)

    async def test_directory_download_skips_links_and_special_files_and_lists_them(self):
        environment = self.environment()
        source = self.tmp / 'workspace'
        (source / 'bin').mkdir(parents=True)
        (source / 'report.md').write_text('output')
        os.link(source / 'report.md', source / 'same.md')
        os.symlink('/usr/bin/python3', source / 'bin' / 'python')
        os.link(source / 'bin' / 'python', source / 'bin' / 'python3', follow_symlinks=False)
        os.symlink('../../outside', source / 'escape')
        os.mkfifo(source / 'pipe')
        target = self.tmp / 'copy'
        await environment.download_dir(str(source), target)
        self.assertEqual(
            sorted(path.relative_to(target).as_posix() for path in target.rglob('*')),
            ['bin', 'report.md', 'same.md'],
        )
        self.assertEqual((target / 'same.md').read_text(), 'output')
        self.assertEqual(
            json.loads((self.tmp / 'copy.skipped.json').read_text()),
            ['bin/python', 'bin/python3', 'escape', 'pipe'],
        )
        self.assertEqual(list((self.tmp / 'staging').iterdir()), [])

    async def test_failed_directory_download_removes_the_remote_tar(self):
        environment = self.environment()
        source = self.tmp / 'workspace'
        source.mkdir()
        with patch.object(module.tarfile, 'open', side_effect=module.tarfile.ReadError('broken')):
            with self.assertRaises(module.tarfile.ReadError):
                await environment.download_dir(str(source), self.tmp / 'copy')
        self.assertEqual(list((self.tmp / 'staging').iterdir()), [])

    async def test_repeatable_requests_survive_transient_errors_and_creates_are_sent_once(self):
        environment = self.environment()
        self.fake.failures = [('GET', '/code', 429), ('GET', '/stdout', None)]
        with patch.object(module, 'RETRY_MAX_SEC', 0):
            with patch.object(module, 'INLINE_LIMIT', 0):
                result = await environment.exec('echo out', cwd=str(self.tmp))
            self.assertEqual((result.stdout, result.return_code, self.fake.failures), ('out\n', 0, []))
            self.fake.vms['a1'] = {'id': 'a1', 'labels': {}}
            self.fake.failures = [('DELETE', '/svms/a1', 503)]
            self.assertTrue(await module.kill_by_id('a1'))
            self.assertNotIn('a1', self.fake.vms)
            self.fake.failures = [('GET', '/svms/b2', 503)] * 9
            with self.assertRaisesRegex(settings.ProviderError, '503'):
                await module.find_by_id('b2')
            self.assertEqual(len(self.fake.failures), 9 - module.REQUEST_TRIES)
            self.fake.failures = [('POST', '/svms', 503)]
            with self.assertRaisesRegex(settings.ProviderError, '503'):
                await environment._create_vm(snapshot=None, labels={}, ttl_sec=60, egress=None, injections=[])
        self.assertEqual(self.fake.created, [])

    async def test_build_vm_carries_the_attempt_labels(self):
        environment = self.environment(module.Environment, malm_provider={'labels': {'malm.attempt': 'a1'}})
        environment._steps = []
        name = await environment._ensure_snapshot(False)
        self.assertEqual(self.fake.snapshots, {name: ['ready']})
        self.assertEqual(self.fake.captures, [{'name': name, 'ttl_s': 604800}])
        self.assertEqual(
            self.fake.created[0]['labels'],
            {
                'malm.attempt': 'a1',
                'harbor_build': 'true',
                'malm_managed': 'true',
                'malm_sandbox_provider': 'slashinfra',
            },
        )
        self.assertEqual(self.fake.vms, {})

    async def test_snapshot_limit_is_a_quota_error_and_a_taken_name_is_reused(self):
        environment = self.environment()
        environment._steps = []
        self.fake.capture_code = 'snapshot_limit'
        with self.assertRaisesRegex(settings.ProviderQuotaExceeded, 'no snapshot left'):
            await environment._ensure_snapshot(False)
        self.assertEqual(self.fake.vms, {})
        self.fake.capture_code = 'name_taken'
        name = environment._snapshot_name

        async def captured_meanwhile(done):
            self.fake.snapshots[name] = ['ready']

        with patch.object(environment, '_replay_dockerfile', captured_meanwhile):
            self.assertEqual(await environment._ensure_snapshot(False), name)

    async def test_a_snapshot_still_being_captured_is_awaited(self):
        environment = self.environment()
        states = self.fake.snapshots[environment._snapshot_name] = ['creating', 'creating', 'ready']
        await environment._ensure_snapshot(False)
        self.assertEqual((states, self.fake.created), (['ready'], []))


if __name__ == '__main__':
    unittest.main()
