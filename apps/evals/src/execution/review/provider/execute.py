"""Run the reviewer adapter in a sandbox of the organization's provider.

Harbor's provider environment creates the sandbox with Malm's labels, lifetime and
model-key rule, so the provider's proxy adds an API key and the sandbox only holds a
placeholder. A plan login has no proxy: it is uploaded into the sandbox, where the
reviewer can read it.

`Machine` is one sandbox with three operations: open, review, close. An analysis runs all
three in its own process. `--serve <socket>` keeps the machine open for every review of a
run: the controller starts that process and ends it by closing its stdin, and each review's
child connects to the socket, sends one request and hangs up to cancel it.

Each review runs in a room: its own folder, mounted at the paths of the local Docker
reviewer so the same adapter runs unchanged, and its own mount, process and IPC namespaces.
"""

import asyncio
import hashlib
import importlib.util
import json
import os
import re
import signal
import sys
import tempfile
import time
import uuid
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


def load_environment_module(name):
    # The provider registry lives beside the harbor launcher, not beside this review helper.
    spec = importlib.util.spec_from_file_location(
        'malm_providers', Path(__file__).parents[2] / 'harbor' / 'harbor-providers.py'
    )
    registry = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = registry
    spec.loader.exec_module(registry)
    return registry.load_provider(name), registry.load_settings()


def read_provider_key(path):
    credentials = json.loads(Path(path).read_text())
    if not credentials:
        raise ValueError('The provider key file holds no value.')
    return credentials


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


# What a provider plan that refuses larger sandboxes still gives, and the reviews that fit in it.
SMALL_MEMORY_MB = 2048
SMALL_REVIEWS_AT_ONCE = 2
ROOMS = '/tmp/malm-reviews'
PLAN_LOGIN_TARGET = '/run/malm-plan/login'
# Longest wait for the sandbox to answer a trivial command before it counts as lost.
ALIVE_LIMIT_SEC = 60

# `enter <room> <command>` runs the command as malm in the room. With namespaces it is the
# first process of the room's own process namespace, so killing it ends the whole room. A
# sandbox that refuses namespaces links the fixed paths to the room instead, and takes one
# review at a time.
# `end <room>` kills what still runs in the room and prints the processes that are left.
ROOM_SCRIPT = r"""
set -eu
rooms=/tmp/malm-reviews
action=$1 id=$2 room=$rooms/$2
shift 2
members() {
  if [ -e $rooms/isolated ]; then
    # Every process of a room has the room's folders among its mounts.
    grep -lF "/$id" /proc/[0-9]*/mountinfo 2>/dev/null | cut -d/ -f3 || true
  else
    for process in /proc/[0-9]*; do
      # A process may end while it is being read.
      [ "$(stat -c %U "$process" 2>/dev/null)" = malm ] && ! grep -q '^State:.*Z' "$process/status" 2>/dev/null \
        && echo "${process#/proc/}"
    done || true
  fi
}
case $action in
enter)
  cd "$room"
  if [ -e $rooms/isolated ]; then
    exec unshare --mount --pid --ipc --fork --kill-child --propagation private \
      bash "$rooms/room.sh" inside "$id" "$@"
  fi
  for name in evidence request review; do rm -rf "/$name"; ln -s "$room/$name" "/$name"; done
  rm -rf /run/malm-plan
  ln -s "$room/login" /run/malm-plan
  cd /review
  exec setpriv --reuid malm --regid malm --clear-groups --no-new-privs --bounding-set=-all --inh-caps=-all "$@"
  ;;
inside)
  for name in evidence request review; do mount --bind "$room/$name" "/$name"; done
  mount --bind "$room/login" /run/malm-plan
  # The provider's own folders hold other reviews' uploads, scripts and output.
  for path in /home /root /var/log /var/tmp; do mount --bind "$room/empty" "$path"; done
  if [ -e /run/docker.sock ]; then mount --bind /dev/null /run/docker.sock; fi
  mount --bind "$room/tmp" /tmp
  mount -t tmpfs -o mode=1777,size=64m shm /dev/shm
  mount -t proc proc /proc
  findmnt -rno TARGET | grep -vE '^/(proc|dev|evidence|request|review|tmp|run/malm-plan)(/|$)' \
    | while read -r path; do mount -o remount,bind,ro "$path"; done
  cd /review
  exec setpriv --reuid malm --regid malm --clear-groups --no-new-privs --bounding-set=-all --inh-caps=-all "$@"
  ;;
end)
  # Renamed first, so a launch that is still on its way finds no room.
  if [ -d "$room" ]; then mv "$room" "$room.ended"; fi
  for _ in $(seq 50); do
    left=$(members)
    [ -n "$left" ] || break
    kill -KILL $left 2>/dev/null || true
    sleep 0.1
  done
  members
  ;;
remove)
  rm -rf "$room.ended"
  # Without namespaces the reviewer could write anywhere malm may; a change time cannot be forged.
  if [ ! -e $rooms/isolated ]; then
    find / /tmp /var/tmp /run /dev/shm -xdev -user malm -cnewer $rooms/room.sh -delete 2>/dev/null || true
  fi
  ;;
esac
"""


async def upload_plan_login(environment, source, target):
    """Place the plan login where only the reviewer user can read it."""
    if not source.is_file():
        raise RuntimeError('The plan login file is missing from the controller.')
    await environment.upload_file(source, target)
    protected = await environment.exec(
        f'chmod 600 {target} && chown malm:malm {target}', user='root', cwd='/'
    )
    if protected.return_code != 0:
        raise RuntimeError('Could not protect the plan login in the sandbox.')


class Machine:
    """One reviewer sandbox: open it, run reviews in it, close it."""

    def __init__(self, environment, home):
        self._environment = environment
        self._home = home
        # When it takes its last new review.
        self.last_start = float('inf')
        self._broken = False
        self._reviews = 0
        self.idle = asyncio.Event()
        self.idle.set()
        self.slots = asyncio.Semaphore(1)

    @classmethod
    async def open(cls, request):
        """The caller's size, or the small one where the provider's plan does not allow that."""
        module, settings = load_environment_module(request['sandbox_provider'])
        memory_mb = request.get('memory_mb', SMALL_MEMORY_MB)
        reviews_at_once = request.get('reviews_at_once', 1)
        try:
            return await cls._open(module, settings, request, memory_mb, reviews_at_once)
        except Exception as error:
            if memory_mb <= SMALL_MEMORY_MB or not isinstance(error, settings.ProviderSizeNotAllowed):
                raise
        reviews_at_once = min(reviews_at_once, SMALL_REVIEWS_AT_ONCE)
        return await cls._open(module, settings, request, SMALL_MEMORY_MB, reviews_at_once)

    @classmethod
    async def _open(cls, module, settings, request, memory_mb, reviews_at_once):
        from harbor.models.task.config import EnvironmentConfig
        from harbor.models.trial.paths import TrialPaths

        provider = request['provider']
        settings.read_provider_settings(provider)
        # The controller queues such a review again, so it never waits beside a trial.
        refuse_when_full = provider.get('labels', {}).get('malm.io/room-wait') == 'none'
        home = tempfile.TemporaryDirectory(prefix='malm-review-machine-')
        definition = Path(home.name) / 'definition'
        write_definition(definition, request['dockerfile'], request['files'])
        paths = TrialPaths(Path(home.name) / 'harbor')
        paths.mkdir()
        # A template is named after its definition and memory, so another reviewer kind's or
        # size's template is never reused for this one.
        definition_digest = hashlib.sha256(
            f'{memory_mb}{request["dockerfile"]}{json.dumps(request["files"], sort_keys=True)}'.encode()
        ).hexdigest()[:12]
        room_wait, settings.ROOM_WAIT_LIMIT_SEC = (
            settings.ROOM_WAIT_LIMIT_SEC,
            0 if refuse_when_full else settings.ROOM_WAIT_LIMIT_SEC,
        )
        try:
            environment = module.Environment(
                environment_dir=definition,
                environment_name=f'reviewer-{definition_digest}',
                session_id=request['session_id'],
                trial_paths=paths,
                task_env_config=EnvironmentConfig(
                    docker_image=None, cpus=2, memory_mb=memory_mb, workdir='/review'
                ),
                malm_provider=provider,
            )
        finally:
            settings.ROOM_WAIT_LIMIT_SEC = room_wait
        machine = cls(environment, home)
        try:
            await environment.start(force_build=False)
            await machine._prepare(reviews_at_once)
        except BaseException:
            await machine.close()
            raise
        return machine

    async def _root(self, command, failure):
        result = await self._environment.exec(command, user='root', cwd='/')
        if result.return_code != 0:
            raise RuntimeError(f'{failure} {(result.stderr or "")[-1024:]}'.strip())
        return result.stdout or ''

    async def _prepare(self, reviews_at_once):
        script = Path(self._home.name) / 'room.sh'
        script.write_text(ROOM_SCRIPT)
        await self._environment.upload_file(script, '/tmp/malm-room.sh')
        await self._root(
            f'mkdir -p {ROOMS} /evidence /request /review /run/malm-plan'
            f' && chown root:root {ROOMS} && chmod 711 {ROOMS}'
            f' && mv /tmp/malm-room.sh {ROOMS}/room.sh && chown root:root {ROOMS}/room.sh'
            f' && chmod 600 {ROOMS}/room.sh && touch {ROOMS}/isolated',
            'The reviewer sandbox could not be prepared.',
        )
        room = str(uuid.uuid4())
        await self._make_room(room)
        tried = await self._environment.exec(
            f'bash {ROOMS}/room.sh enter {room} true', user='root', cwd='/'
        )
        if tried.return_code != 0:
            await self._root(f'rm {ROOMS}/isolated', 'The reviewer sandbox could not be prepared.')
            reviews_at_once = 1
            print('The sandbox refuses namespaces; it takes one review at a time.', file=sys.stderr)
        await self._end(room)
        await self._remove(room)
        self.slots = asyncio.Semaphore(reviews_at_once)

    def accepts(self):
        return not self._broken and time.monotonic() < self.last_start

    def enter(self):
        self._reviews += 1
        self.idle.clear()

    def leave(self):
        self._reviews -= 1
        if self._reviews == 0:
            self.idle.set()

    async def _make_room(self, room):
        await self._root(
            f'mkdir -p {ROOMS}/{room} && cd {ROOMS}/{room}'
            ' && mkdir -p evidence request review/logs review/home login tmp empty'
            ' && chown -R malm:malm evidence request review login tmp && chmod 700 login',
            'The reviewer sandbox could not prepare its evidence directories.',
        )

    async def _end(self, room):
        """Kill everything in the room; a sandbox where something survives takes no more reviews."""
        try:
            left = await self._root(
                f'bash {ROOMS}/room.sh end {room}', 'The review could not be ended.'
            )
            if left.strip():
                raise RuntimeError(f'{len(left.split())} processes of an ended review still run.')
        except BaseException:
            self._broken = True
            raise

    async def _remove(self, room):
        try:
            await self._root(
                f'bash {ROOMS}/room.sh remove {room}', 'The review files could not be removed.'
            )
        except BaseException:
            self._broken = True
            raise

    async def _alive(self):
        try:
            async with asyncio.timeout(ALIVE_LIMIT_SEC):
                return (await self._environment.exec('true', user='root', cwd='/')).return_code == 0
        except Exception:  # noqa: BLE001 - any failure means the sandbox does not answer.
            return False

    async def review(self, request):
        """Run one review in a room of its own; nothing of it is left afterwards."""
        scratch = Path(request['directory'])
        snapshot = Path(request['snapshot'])
        for path in (scratch, snapshot):
            if not path.is_absolute() or path.resolve() != path or not path.is_dir():
                raise ValueError('The reviewer scratch and snapshot must be absolute directories.')
        evidence_inventory(snapshot, request['snapshot_sha256'])
        assert_environment(request['model_environment'])
        room = str(uuid.uuid4())
        ended = False
        try:
            await self._make_room(room)
            result = await self._run_adapter(request, room, scratch, snapshot)
            # Ended before anything is read, so nothing can swap a file under the download.
            await self._end(room)
            ended = True
            return await self._read_result(request, f'{ROOMS}/{room}.ended/review', result, scratch)
        except Exception:
            if not await self._alive():
                self._broken = True
            raise
        finally:
            # A cancelled review ends here too, before its slot is free again. A failure only
            # closes the sandbox: the review keeps the result or error it already has.
            if not self._broken:
                try:
                    if not ended:
                        await self._end(room)
                    await self._remove(room)
                except Exception as error:  # noqa: BLE001
                    print(f'The sandbox takes no more reviews: {type(error).__name__}', file=sys.stderr)

    async def _run_adapter(self, request, room, scratch, snapshot):
        environment = self._environment
        target = f'{ROOMS}/{room}'
        await environment.upload_dir(snapshot, f'{target}/evidence')
        for name, value in [
            ('request.json', request['request']),
            ('review-schema.json', (request.get('submissions') or {}).get('schema')),
        ]:
            if value is None:
                continue
            file = scratch / name
            file.write_text(json.dumps(value))
            file.chmod(0o600)
            await environment.upload_file(file, f'{target}/request/{name}')
        plan_login = request.get('plan_login_file')
        if plan_login:
            await upload_plan_login(environment, Path(plan_login), f'{target}/login/login')
        await self._root(
            f'cd {target} && chmod -R a+rX evidence request && chmod -R a-w evidence',
            'The reviewer sandbox could not seal its evidence.',
        )
        result = await environment.exec(
            # A driver that runs the command through `su` resets HOME, so it is set in the command itself.
            f'HOME=/review/home bash {ROOMS}/room.sh enter {room} python /opt/malm/review-adapter.py',
            # E2B does not carry the template's ENV into an exec; the reviewer's Claude settings live in HOME.
            env={
                **request['model_environment'],
                'HOME': '/review/home',
                'REWARDKIT_LOG_DIR': '/review/logs',
                'LITELLM_LOCAL_MODEL_COST_MAP': 'True',
                'LANG': 'C.UTF-8',
                **({'MALM_PLAN_LOGIN': PLAN_LOGIN_TARGET} if plan_login else {}),
            },
            user='root',
            cwd='/',
        )
        if result.return_code != 0:
            raise RuntimeError(
                'The reviewer adapter exited unsuccessfully'
                + (f': {result.stderr[-4096:]}' if result.stderr else '.')
            )
        if not result.stdout or len(result.stdout.encode()) > 16 * 1024**2:
            raise RuntimeError('The reviewer adapter returned no bounded result.')
        return result

    async def _read_result(self, request, source, result, scratch):
        review = scratch / 'review'
        review.mkdir(mode=0o700, exist_ok=True)

        async def present(kind, path):
            # A link could name another review's files, and the download would follow it.
            found = await self._environment.exec(
                f'test {kind} {path} && test ! -L {path}', user='root', cwd='/'
            )
            return found.return_code == 0

        # Only the native logs and the fixed submission names leave the sandbox; the
        # reviewer's home may hold links that a recursive download would follow. `test`
        # keeps this to the exec call every Harbor environment answers.
        if await present('-d', f'{source}/logs'):
            await self._environment.download_dir(f'{source}/logs', review / 'logs')
        for index in range((request.get('submissions') or {}).get('count', 0)):
            name = f'submission-{index}.json'
            if await present('-f', f'{source}/{name}'):
                await self._environment.download_file(f'{source}/{name}', review / name)
        return json.loads(result.stdout)

    async def close(self):
        try:
            await self._environment.stop(delete=True)
        finally:
            self._home.cleanup()


def failure(error, credentials):
    """What the controller may read about a failure; the provider key never leaves."""
    message = str(error)
    for value in credentials.values():
        message = message.replace(value, '[redacted]')
    # A typed provider error's code lets the controller show the user its reason.
    code = getattr(error, 'code', None)
    return {'error': message[-8192:], **({'code': code} if isinstance(code, str) else {})}


class Server:
    """Keeps one machine open for the reviews of a run, and opens a new one when it is used up."""

    def __init__(self, credentials):
        # The provider key the open machine uses; a new machine takes the one its review brings.
        self._credentials = credentials
        self._machine = None
        self._changing = asyncio.Lock()
        self._work = set()

    async def _current(self, request):
        async with self._changing:
            if self._machine and not self._machine.accepts():
                await self._machine.idle.wait()
                await self._close()
            if self._machine is None:
                self._credentials.update(read_provider_key(request['key_file']))
                os.environ.update(self._credentials)
                opening = time.monotonic()
                self._machine = await Machine.open(request)
                # A review may need the rest of the sandbox's lifetime, so the second half takes no new one.
                self._machine.last_start = opening + request['provider']['sandbox_timeout_sec'] / 2
            return self._machine

    async def _close(self):
        machine, self._machine = self._machine, None
        if machine:
            await machine.close()

    async def review(self, request):
        while True:
            machine = await self._current(request)
            machine.enter()
            try:
                async with machine.slots:
                    if machine.accepts():
                        return await machine.review(request)
            finally:
                machine.leave()
                if not machine.accepts() and machine.idle.is_set():
                    async with self._changing:
                        if self._machine is machine and machine.idle.is_set():
                            await self._close()

    async def connected(self, reader, writer):
        try:
            request = json.loads(await reader.readuntil(b'\n'))
            work = asyncio.create_task(self.review(request))
            self._work.add(work)
            # The child sends nothing more: the end of its stream means the review was cancelled.
            gone = asyncio.create_task(reader.read())
            await asyncio.wait({work, gone}, return_when=asyncio.FIRST_COMPLETED)
            gone.cancel()
            if not work.done():
                work.cancel()
            try:
                answer = {'reply': await work}
            except asyncio.CancelledError:
                return
            except Exception as error:  # noqa: BLE001 - the child reports every runtime failure.
                answer = failure(error, self._credentials)
            finally:
                self._work.discard(work)
            writer.write(json.dumps(answer).encode() + b'\n')
            await writer.drain()
        except (ConnectionError, asyncio.IncompleteReadError):
            pass
        finally:
            writer.close()

    async def stop(self):
        for work in self._work:
            work.cancel()
        await asyncio.gather(*self._work, return_exceptions=True)
        async with self._changing:
            await self._close()


async def serve(path, credentials):
    server = Server(credentials)
    listener = await asyncio.start_unix_server(server.connected, path, limit=MAX_INPUT)
    print('ready', flush=True)
    # The controller closes stdin to end this process, and so does the controller's own death.
    await asyncio.to_thread(sys.stdin.buffer.read)
    listener.close()
    await server.stop()


async def run(request):
    machine = await Machine.open(request)
    try:
        reply = await machine.review(request)
    finally:
        await machine.close()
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


if __name__ == '__main__':
    credentials = {}
    try:
        if sys.argv[1:2] == ['--serve']:
            asyncio.run(serve(sys.argv[2], credentials))
            sys.exit(0)
        raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        if len(raw) > MAX_INPUT:
            raise ValueError('The provider review request exceeds its bound.')
        request = json.loads(raw)
        credentials = read_provider_key(request['key_file'])
        os.environ.update(credentials)
        asyncio.run(main_async(request))
    except asyncio.CancelledError:
        # The controller's TypeScript side writes the one, redacted, failure record.
        sys.exit(130)
    except Exception as error:  # noqa: BLE001 - the helper reports every runtime failure.
        print(json.dumps(failure(error, credentials)), file=sys.stderr)
        sys.exit(1)
