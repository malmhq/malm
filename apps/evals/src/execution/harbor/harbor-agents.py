"""Reuse Harbor's OpenCode execution; preparation already installed its exact version."""
from harbor.agents.installed.base import NonZeroAgentExitCodeError
from harbor.agents.installed.opencode import OpenCode
from harbor.agents.installed.codex import Codex
from harbor.agents.installed.claude_code import ClaudeCode
import os
import shlex
import hashlib
import json
import re
import stat
import tempfile
from pathlib import Path
from types import SimpleNamespace
from harbor.models.trajectories.trajectory import Trajectory


# The private plan login a delivered run uploads before the agent starts.
PLAN_LOGIN_DIRECTORY = '/run/malm-plan'

# The candidate install: the script, its uploads and a log the evidence keeps.
MALM_INSTALL_DIRECTORY = '/opt/malm/install'
MALM_UPLOAD_DIRECTORY = f'{MALM_INSTALL_DIRECTORY}/upload'
# The marker the launcher turns into a trial setup failure, never a grade.
MALM_SETUP_FAILED = 'MALM_SETUP_FAILED'


async def agent_user(environment):
    """The user that runs the agent in the sandbox, as a name or numeric id."""
    if environment.default_user is not None:
        return str(environment.default_user)
    # A Docker trial runs as the compose user, not as the environment's default user.
    who = await environment.exec('id -u')
    owner = (who.stdout or '').strip() if who.return_code == 0 else ''
    if not owner.isdigit():
        raise RuntimeError('Could not tell which user runs the agent in the sandbox.')
    return owner


async def upload_plan_login(environment, source, target):
    """Upload the controller's private plan login and keep it private to the agent user."""
    path = Path(source)
    if not path.is_file():
        raise RuntimeError('The plan login file is missing from the controller.')
    owner = await agent_user(environment)
    directory = str(Path(target).parent)
    prepared = await environment.exec(
        'mkdir -p ' + shlex.quote(directory)
        # chmod before chown: once the agent user owns it, root (no FOWNER) cannot chmod.
        + ' && chmod 700 ' + shlex.quote(directory)
        + ' && chown ' + shlex.quote(owner) + ' ' + shlex.quote(directory),
        user='root',
    )
    if prepared.return_code != 0:
        raise RuntimeError('Could not create the plan login directory in the sandbox.')
    await environment.upload_file(path, target)
    protected = await environment.exec(
        'chmod 600 ' + shlex.quote(target)
        + ' && chown ' + shlex.quote(owner) + ' ' + shlex.quote(target),
        user='root',
    )
    if protected.return_code != 0:
        raise RuntimeError('Could not protect the plan login in the sandbox.')


def _redact(text, secrets):
    """Keep trial secret values out of the setup log the trial record carries."""
    for value in secrets:
        if isinstance(value, str) and len(value) >= 4:
            text = text.replace(value, '[redacted]')
    return text


def with_mounted_codex_auth(path, command):
    """Link Codex's auth.json to the mounted plan file; its content never enters argv, env or stdin."""
    return (
        'if [ -d "$CODEX_HOME" ]; then ln -sf ' + shlex.quote(path) + ' "$CODEX_HOME/auth.json"; fi; '
        + command
    )


def direct_agent_environment(import_path, target, base_url):
    """The endpoint env a direct agent gets from its TypeScript-written binding.

    The assignment writer owns `credential_env` and `base_url`; this side maps
    the target to the CLI's provider variable and keeps OpenCode on its native
    provider config.
    """
    if import_path == 'malm_agents:PreinstalledOpenCode':
        return {}
    if target == 'ANTHROPIC_API_KEY':
        return {'ANTHROPIC_BASE_URL': base_url}
    return {'OPENAI_BASE_URL': base_url.rstrip('/') + '/v1'}


def prepared_agent_image(environment):
    """True when the sandbox image already carries the agent at its exact version.

    Malm's provider images are prepared, so Harbor's install
    step, which needs network access, is replaced by a version check. Any other
    sandbox keeps Harbor's own behaviour.
    """
    return bool(getattr(environment, 'prepared_agent_image', False))


def with_mounted_oauth_token(path, command):
    """Read the plan token inside the sandbox; its value never enters argv, env or stdin."""
    return 'export CLAUDE_CODE_OAUTH_TOKEN="$(cat ' + shlex.quote(path) + ')"; ' + command


def mcp_header_value(auth, reference):
    """The header value an agent expands from its own environment at connect time.

    The config file holds only the variable's name, never its value.
    """
    if re.search(r'[${}]', auth['prefix']):
        raise ValueError('An MCP header prefix cannot contain variable syntax.')
    return auth['prefix'] + reference.replace('NAME', auth['key_env'])


class DirectModelCredential:
    def __init__(
        self,
        *args,
        direct_credential=None,
        plugin=None,
        mcp_http_auth=None,
        malm_install=None,
        **kwargs,
    ):
        self._direct_credential = direct_credential
        self._plugin = plugin
        # {header, key_env, prefix}: with no MCP forwarder, the agent sends the header itself.
        self._mcp_http_auth = mcp_http_auth
        # The candidate install every trial runs before the agent starts.
        self._malm_install = malm_install
        super().__init__(*args, **kwargs)

    def _env_sources(self):
        # Direct runs must not inherit a host's proxy URL or alternative auth.
        return (self._extra_env,)

    async def install_candidate(self, environment):
        """Install the candidate inside this sandbox, after the agent install and
        before the agent's timer starts.

        The script runs as root with the trial's own secrets in its environment and
        with no model or sandbox secret: it is the same script ``malm eval setup``
        checked once. A non-zero exit raises, so the trial is recorded as a setup
        failure with the install log instead of a graded run.
        """
        install = self._malm_install
        # A sandbox started from a snapshot that already holds the install skips it.
        if not install or getattr(environment, 'install_cached', False):
            return
        script = install.get('script')
        uploads = install.get('uploads') or []
        env_carriers = install.get('env_carriers') or {}
        if not isinstance(script, str) or not os.path.isfile(script):
            raise RuntimeError(
                f'{MALM_SETUP_FAILED}: prepared install script missing; run malm eval setup again'
            )
        env = {name: os.environ[carrier] for name, carrier in env_carriers.items() if os.environ.get(carrier)}
        try:
            await environment.exec(
                command=f'mkdir -p {MALM_INSTALL_DIRECTORY} {MALM_UPLOAD_DIRECTORY}',
                user='root',
            )
            await environment.upload_file(Path(script), f'{MALM_INSTALL_DIRECTORY}/install.sh')
            for upload in uploads:
                source = Path(str(upload.get('source')))
                target = str(upload.get('target'))
                if not source.exists():
                    raise RuntimeError(
                        f'{MALM_SETUP_FAILED}: prepared upload {target} is missing; run malm eval setup again'
                    )
                if source.is_dir():
                    await environment.exec(command=f'mkdir -p {shlex.quote(target)}', user='root')
                    await environment.upload_dir(source, target)
                else:
                    await environment.exec(
                        command=f'mkdir -p {shlex.quote(os.path.dirname(target))}', user='root'
                    )
                    await environment.upload_file(source, target)
            # The run's output is the log: nothing is written to the sandbox, so a
            # setup that prints a secret leaves no raw copy in evidence.
            result = await environment.exec(
                command=f'sh {MALM_INSTALL_DIRECTORY}/install.sh 2>&1',
                user='root',
                env=env,
                timeout_sec=None,
            )
        except RuntimeError as exc:
            if MALM_SETUP_FAILED in str(exc):
                raise
            raise RuntimeError(
                f'{MALM_SETUP_FAILED}: sandbox setup failed: {_redact(str(exc), env.values())}'
            ) from exc
        except Exception as exc:  # noqa: BLE001 - re-raised with the setup marker
            raise RuntimeError(
                f'{MALM_SETUP_FAILED}: sandbox setup failed: {_redact(str(exc), env.values())}'
            ) from exc
        if result.return_code != 0:
            log = ((result.stdout or '') + (result.stderr or '')).strip()
            raise RuntimeError(f'{MALM_SETUP_FAILED}: {_redact(log[-4096:], env.values())}')

    async def run(self, instruction, environment, context):
        # A sandbox without a bind mount empties /logs/agent before each step, after the
        # install. An existing empty recorder directory means zero commands; an absent one is a setup fault.
        if (self._malm_install or {}).get('records_cli'):
            await environment.exec(
                command='mkdir -p /logs/agent/cli-invocations && chown -R malm:malm /logs/agent',
                user='root',
            )
        return await super().run(instruction, environment, context)

    async def _upload_config_text(self, environment, *, content, remote_path, filename):
        # A sandbox that runs the agent as an unprivileged user has no root, so
        # the file is made private from the host and its mode fixed as that user. A sandbox whose agent user is root keeps Harbor's upload.
        default_user = getattr(environment, 'default_user', None)
        if default_user in (None, 'root'):
            await super()._upload_config_text(environment, content=content, remote_path=remote_path, filename=filename)
            if default_user is None:
                # Harbor only chowns when the environment has a default user, so a
                # Docker upload stays root-owned and the agent user cannot read it.
                owner = await agent_user(environment)
                result = await environment.exec(
                    f'chmod 600 {shlex.quote(remote_path)} && chown {shlex.quote(owner)} {shlex.quote(remote_path)}',
                    user='root',
                )
                if result.return_code != 0:
                    raise RuntimeError('Could not protect the prepared agent configuration.')
            return
        with tempfile.TemporaryDirectory(prefix='malm-agent-config-') as directory:
            source = Path(directory) / filename
            source.write_text(content)
            source.chmod(0o600)
            await environment.upload_file(source, remote_path)
        # The upload lands owned by the sandbox's own user, which may be a name
        # (E2B) or a numeric id rather than the agent's constant.
        result = await environment.exec(f'chmod 600 {shlex.quote(remote_path)}', user=default_user)
        if result.return_code != 0:
            raise RuntimeError('Could not protect the prepared agent configuration.')

    def _classify_exec_error(self, command, result):
        """Harbor names the error after any matching text in the agent's whole output.

        Claude Code reports its plan's state in routine `rate_limit_event` lines, so
        those never name the error. And when a signal ended the agent, nothing it
        printed did.
        """
        output = '\n'.join(
            line for line in (result.stdout or '').splitlines() if '"type":"rate_limit_event"' not in line
        )
        error = super()._classify_exec_error(
            command,
            SimpleNamespace(return_code=result.return_code, stdout=output, stderr=result.stderr),
        )
        # A shell reports a signal as 128 plus its number; some sandboxes report a negative code.
        if result.return_code < 0 or 128 < result.return_code <= 192:
            return NonZeroAgentExitCodeError(str(error))
        return error

    async def _exec(self, environment, command, user=None, env=None, cwd=None, timeout_sec=None):
        # A plugin candidate needs its root even on a plan execution, which has no
        # direct credential and returns early below.
        if self._plugin and isinstance(self, ClaudeCode):
            env = {**(env or {}), 'CLAUDE_CODE_PLUGIN_DIRS': self._plugin['root']}
        if not self._direct_credential:
            return await super()._exec(environment, command, user=user, env=env, cwd=cwd, timeout_sec=timeout_sec)
        credential = os.environ.get(self._direct_credential['source'])
        if not credential:
            raise RuntimeError('The selected direct model credential is unavailable.')
        env = {**(env or {}), self._direct_credential['target']: credential}
        # Harbor's trial scope overrides per-command env, including its placeholder.
        with environment.scoped_exec_env({self._direct_credential['target']: credential}):
            return await super()._exec(environment, command, user=user, env=env, cwd=cwd, timeout_sec=timeout_sec)


class DirectClaudeCode(DirectModelCredential, ClaudeCode):
    def __init__(
        self, *args, mounted_oauth_token_path=None, plan_login_file=None, **kwargs
    ):
        self._mounted_oauth_token_path = mounted_oauth_token_path
        # Every sandbox uploads this host file.
        self._plan_login_file = plan_login_file
        self._workdir = None
        super().__init__(*args, **kwargs)

    async def run(self, instruction, environment, context):
        # The agent's `claude` runs in the task workdir; a nested `claude`
        # elsewhere adds a second session project directory.
        self._workdir = environment.task_env_config.workdir
        return await super().run(instruction, environment, context)

    def _get_session_dir(self):
        session_dirs = self._session_dirs(self.logs_dir)
        if len(session_dirs) > 1 and self._workdir:
            # Claude Code names a project directory after its cwd, as Harbor's handoff does.
            project = re.sub(r'[^A-Za-z0-9-]', '-', self._workdir)
            task_dir = self.logs_dir / 'sessions' / 'projects' / project
            if task_dir in session_dirs:
                return task_dir
        return super()._get_session_dir()

    def _should_force_oauth(self):
        # Harbor's native headless path moves the CLI from the API key to the
        # subscription token; Claude Code then reads CLAUDE_CODE_OAUTH_TOKEN.
        return self._mounted_oauth_token_path is not None

    def _get_env(self, key, *alternatives):
        if self._mounted_oauth_token_path is not None and key == 'CLAUDE_CODE_OAUTH_TOKEN':
            # The command reads the mounted file inside the trial container.
            return None
        return super()._get_env(key, *alternatives)

    def _resolve_auth_env(self):
        if self._mounted_oauth_token_path is not None:
            return {}
        return super()._resolve_auth_env()

    def acp_env(self):
        if self._mounted_oauth_token_path is not None:
            return {}
        return super().acp_env()

    async def _exec(self, environment, command, user=None, env=None, cwd=None, timeout_sec=None):
        if self._mounted_oauth_token_path is not None:
            # The token value must never enter exec argv or its stdin export
            # lines; the inner shell reads the mounted 0400 file instead.
            env = {
                key: value
                for key, value in (env or {}).items()
                if key != 'CLAUDE_CODE_OAUTH_TOKEN'
            }
            # Export (not a one-command prefix) so every later command in the
            # `;`-joined Harbor run shape, including the final pipe to `claude`,
            # inherits the token read from the mounted file.
            command = with_mounted_oauth_token(self._mounted_oauth_token_path, command)
        return await super()._exec(
            environment, command, user=user, env=env, cwd=cwd, timeout_sec=timeout_sec
        )

    def _build_register_mcp_servers_command(self):
        auth = self._mcp_http_auth
        if not auth:
            return super()._build_register_mcp_servers_command()
        servers = {
            server.name: {
                'type': 'http', 'url': server.url,
                'headers': {auth['header']: mcp_header_value(auth, '${NAME}')},
            }
            for server in self.mcp_servers
        }
        return f"echo {shlex.quote(json.dumps({'mcpServers': servers}, indent=2))} > $CLAUDE_CONFIG_DIR/.claude.json"

    async def setup(self, environment):
        if not prepared_agent_image(environment):
            await super().setup(environment)
        else:
            (self.logs_dir / 'setup').mkdir(parents=True, exist_ok=True)
            if not await self._installed_claude_satisfies_version(environment):
                raise RuntimeError('Prepared Claude Code version differs from the requested version. Run malm eval setup again.')
        await self.install_candidate(environment)
        # Upload the login last: the candidate's install step must never be able to read it.
        if self._plan_login_file is not None and self._mounted_oauth_token_path is not None:
            await upload_plan_login(
                environment, self._plan_login_file, self._mounted_oauth_token_path
            )


class PreparedCodex(DirectModelCredential, Codex):
    def __init__(
        self, *args, mcp_env_vars=None, mounted_auth_json_path=None, plan_login_file=None, **kwargs
    ):
        # A ChatGPT plan run reads the access-token-only auth.json mounted in the pod,
        # or uploaded into the sandbox from this host file.
        self._mounted_auth_json_path = mounted_auth_json_path
        self._plan_login_file = plan_login_file
        super().__init__(*args, **kwargs)
        self.mcp_env_vars = mcp_env_vars or []

    async def _exec(self, environment, command, user=None, env=None, cwd=None, timeout_sec=None):
        if self._mounted_auth_json_path is None:
            return await super()._exec(environment, command, user=user, env=env, cwd=cwd, timeout_sec=timeout_sec)
        # Harbor's API-key setup links a placeholder auth.json; every later command
        # relinks the mounted plan file first, so `codex exec` reads the plan login.
        command = with_mounted_codex_auth(self._mounted_auth_json_path, command)
        return await super()._exec(environment, command, user=user, env=env, cwd=cwd, timeout_sec=timeout_sec)

    async def setup(self, environment):
        if not prepared_agent_image(environment):
            await super().setup(environment)
        else:
            (self.logs_dir / 'setup').mkdir(parents=True, exist_ok=True)
            if not await self._installed_codex_satisfies_version(environment):
                raise RuntimeError('Prepared Codex version differs from the requested version. Run malm eval setup again.')
        await self.install_candidate(environment)
        # Upload the login last: the candidate's install step must never be able to read it.
        if self._plan_login_file is not None and self._mounted_auth_json_path is not None:
            await upload_plan_login(
                environment, self._plan_login_file, self._mounted_auth_json_path
            )

    def _resolve_auth_json_path(self):
        # Ignore ambient Codex login configuration on API-key runs.
        return None

    def _build_effective_config(self, openai_base_url=None):
        config = super()._build_effective_config(openai_base_url)
        if openai_base_url:
            # Pinned Codex ignores OPENAI_BASE_URL; use its native HTTP provider config.
            config.pop('openai_base_url', None)
            config['model_provider'] = 'malm'
            provider = {
                'name': 'Malm model endpoint', 'base_url': openai_base_url,
                'wire_api': 'responses', 'supports_websockets': False,
                'request_max_retries': 0, 'stream_max_retries': 0,
            }
            if self._mounted_auth_json_path is None:
                provider['env_key'] = 'OPENAI_API_KEY'
            else:
                # The ChatGPT login sends its own bearer and account header.
                provider['requires_openai_auth'] = True
            config.setdefault('model_providers', {})['malm'] = provider
        for server in self.mcp_servers:
            entry = config['mcp_servers'][server.name]
            entry['required'] = True
            if server.transport == 'stdio':
                entry['env_vars'] = self.mcp_env_vars
            elif self._mcp_http_auth:
                entry.update(self._http_auth_entry(self._mcp_http_auth))
        return config

    @staticmethod
    def _http_auth_entry(auth):
        # Codex reads the whole header value from the variable, so a prefix only
        # works for its native Bearer form.
        if auth['header'].lower() == 'authorization' and auth['prefix'] == 'Bearer ':
            return {'bearer_token_env_var': auth['key_env']}
        if auth['prefix'] == '':
            return {'env_http_headers': {auth['header']: auth['key_env']}}
        raise ValueError(
            'MCP_HEADER_AUTH_UNSUPPORTED: Codex can send an environment variable only as an '
            'Authorization Bearer token or as a header value without a prefix.'
        )

    async def _upload_effective_config(self, environment, config, remote_path):
        await super()._upload_effective_config(environment, config, remote_path)
        if self._plugin:
            selector = shlex.quote(self._plugin['name'] + '@malm-evaluation')
            result = await self.exec_as_agent(
                environment,
                command=f'codex plugin marketplace add /opt/malm && codex plugin add {selector} --json',
                env={'CODEX_HOME': str(self._REMOTE_CODEX_HOME)},
                timeout_sec=60,
            )
            if result.return_code != 0:
                raise RuntimeError('Codex could not install the prepared plugin through its native marketplace loader.')
        if not self.mcp_servers:
            return
        await environment.upload_file(
            Path(__file__).with_name('codex-mcp-readiness.mjs'),
            '/tmp/malm-codex-mcp-readiness.mjs',
        )
        result = await self.exec_as_agent(
            environment,
            command='node /tmp/malm-codex-mcp-readiness.mjs',
            env={'CODEX_HOME': str(self._REMOTE_CODEX_HOME)},
            timeout_sec=90,
        )
        if result.return_code != 0:
            raise RuntimeError(
                f'Codex MCP tool discovery failed before the task (Harbor exit {result.return_code}). '
                'Check codex-mcp-readiness.json if present, then check the server command, '
                'connection and forwarded environment variable names.'
            )


def read_interrupted_output(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as source:
        before = os.fstat(source.fileno())
        if not stat.S_ISREG(before.st_mode) or before.st_uid != os.geteuid() or before.st_nlink != 1 or before.st_size > 1024 * 1024:
            raise ValueError('Interrupted OpenCode output is not a bounded owned regular file')
        body = source.read(1024 * 1024 + 1)
        after = os.fstat(source.fileno())
        if len(body) != before.st_size or (before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (after.st_size, after.st_mtime_ns, after.st_ctime_ns):
            raise ValueError('Interrupted OpenCode output changed during capture')
        return body


def interrupted_opencode_trajectory(snapshot, session_id, model, version, source_sha256):
    if snapshot['info']['id'] != session_id:
        raise ValueError('Interrupted OpenCode export belongs to another session')
    steps, calls = [], set()
    for message in snapshot['messages']:
        info, parts = message['info'], message['parts']
        if info['sessionID'] != session_id or info['role'] not in ('user', 'assistant'):
            raise ValueError('Interrupted OpenCode message scope differs')
        if info['role'] == 'assistant' and f"{info['providerID']}/{info['modelID']}" != model:
            raise ValueError('Interrupted OpenCode model differs')
        text, tools, results = [], [], []
        for part in parts:
            if part['sessionID'] != session_id or part['messageID'] != info['id']:
                raise ValueError('Interrupted OpenCode part scope differs')
            if part['type'] == 'text':
                if not isinstance(part['text'], str):
                    raise ValueError('Interrupted OpenCode text is invalid')
                text.append(part['text'])
            elif part['type'] == 'tool':
                state, call_id = part['state'], part['callID']
                if info['role'] != 'assistant' or call_id in calls or state['status'] not in ('pending', 'running', 'completed', 'error'):
                    raise ValueError('Interrupted OpenCode tool state is invalid')
                calls.add(call_id)
                tools.append({'tool_call_id': call_id, 'function_name': part['tool'],
                              'arguments': state['input'], 'extra': {'native_status': state['status']}})
                if state['status'] in ('completed', 'error') and isinstance(state.get('output'), str):
                    results.append({'source_call_id': call_id, 'content': state['output']})
        if text or tools:
            steps.append({'step_id': len(steps) + 1, 'source': 'agent' if info['role'] == 'assistant' else 'user',
                          'message': '\n'.join(text), **({'tool_calls': tools} if tools else {}),
                          **({'observation': {'results': results}} if results else {}),
                          'extra': {'native_message_id': info['id']}})
    if not any(step['source'] == 'agent' for step in steps):
        raise ValueError('Interrupted OpenCode export has no recorded agent interaction')
    return Trajectory.model_validate({
        'schema_version': 'ATIF-v1.7', 'session_id': session_id,
        'agent': {'name': 'opencode', 'version': version, 'model_name': model}, 'steps': steps,
        'extra': {'interrupted': True, 'native_export': 'opencode-session.json', 'native_export_sha256': source_sha256},
    })


class PreinstalledOpenCode(DirectModelCredential, OpenCode):
    def __init__(self, *args, mounted_api_key_path=None, plan_login_file=None, **kwargs):
        self._mounted_api_key_path = mounted_api_key_path
        # Every sandbox uploads this host file.
        self._plan_login_file = plan_login_file
        super().__init__(*args, **kwargs)
        auth = self._mcp_http_auth
        if auth:
            headers = {auth['header']: mcp_header_value(auth, '{env:NAME}')}
            self._opencode_config = self._deep_merge(
                self._opencode_config,
                {'mcp': {server.name: {'headers': headers} for server in self.mcp_servers}},
            )

    async def setup(self, environment):
        if not prepared_agent_image(environment):
            await super().setup(environment)
        else:
            # The image is prepared already; Harbor's root installation setup is unnecessary.
            (self.logs_dir / 'setup').mkdir(parents=True, exist_ok=True)
            await self.install(environment)
        await self.install_candidate(environment)
        # Upload the login last: the candidate's install step must never be able to read it.
        if self._plan_login_file is not None and self._mounted_api_key_path is not None:
            await upload_plan_login(environment, self._plan_login_file, self._mounted_api_key_path)
            # OpenCode reads the key from a file named in its config, so it is in no env variable
            # a tool command inherits. `{file:}` takes a whole file, so each line gets its own.
            login = shlex.quote(self._mounted_api_key_path)
            key_file = str(Path(self._mounted_api_key_path).with_name('api-key'))
            workspace_file = str(Path(self._mounted_api_key_path).with_name('workspace'))
            split = await environment.exec(
                f'umask 077 && sed -n 1p {login} > {shlex.quote(key_file)}'
                f' && sed -n 2p {login} > {shlex.quote(workspace_file)}',
                user=environment.default_user,
            )
            if split.return_code != 0:
                raise RuntimeError('Could not prepare the plan login files in the sandbox.')
            options = {'apiKey': f'{{file:{key_file}}}'}
            # Line 2 is the workspace the sign-in belongs to (empty when none).
            lines = Path(self._plan_login_file).read_text().splitlines()
            if len(lines) > 1 and lines[1].strip():
                options['headers'] = {'x-opencode-org-id': f'{{file:{workspace_file}}}'}
            self._opencode_config = self._deep_merge(
                self._opencode_config, {'provider': {'opencode-go': {'options': options}}})

    async def capture_interrupted_context(self, environment):
        with tempfile.TemporaryDirectory(dir=self.logs_dir) as temporary:
            stream = Path(temporary) / 'stream.jsonl'
            await environment.download_file('/logs/agent/opencode.txt', stream)
            sessions = set()
            for line in read_interrupted_output(stream).splitlines():
                try:
                    event = json.loads(line)
                except (ValueError, UnicodeDecodeError):
                    continue
                if isinstance(event, dict) and event.get('sessionID'):
                    sessions.add(event['sessionID'])
            if len(sessions) != 1:
                raise ValueError('Interrupted OpenCode stream has no unique session')
            session_id = sessions.pop()
            if not isinstance(session_id, str) or not re.fullmatch(r'ses_[A-Za-z0-9]+', session_id):
                raise ValueError('Interrupted OpenCode session identity is invalid')
            result = await self.exec_as_agent(
                environment,
                command=f'opencode export {shlex.quote(session_id)} > /logs/agent/opencode-interrupted-export.json',
                env={'XDG_DATA_HOME': '/logs/agent/opencode/xdg-data',
                     'XDG_STATE_HOME': '/logs/agent/opencode/xdg-state', 'OPENCODE_DISABLE_MODELS_FETCH': '1'},
                timeout_sec=8,
            )
            if result.return_code != 0:
                raise RuntimeError('Interrupted OpenCode session export failed')
            snapshot = Path(temporary) / 'session.json'
            await environment.download_file('/logs/agent/opencode-interrupted-export.json', snapshot)
            body = read_interrupted_output(snapshot)
            trajectory = interrupted_opencode_trajectory(json.loads(body), session_id, self.model_name,
                                                         self.version(), hashlib.sha256(body).hexdigest())
            for name, content in [('opencode-session.json', body),
                                  ('trajectory.json', (json.dumps(trajectory.to_json_dict()) + '\n').encode())]:
                fd = os.open(self.logs_dir / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
                with os.fdopen(fd, 'wb') as output:
                    output.write(content)
                    output.flush()
                    os.fsync(output.fileno())

    async def exec_as_agent(self, environment, command, env=None, **kwargs):
        # Fake Git snapshots write to a missing .git and crash OpenCode with EPIPE.
        # Let the native client detect real repositories instead.
        if env:
            env = {name: value for name, value in env.items() if name != 'OPENCODE_FAKE_VCS'}
        return await super().exec_as_agent(environment, command, env=env, **kwargs)

    async def install(self, environment):
        result = await self.exec_as_agent(environment, command="opencode --version")
        if result.return_code != 0 or (result.stdout or "").strip() != self.version():
            raise RuntimeError("Prepared OpenCode version differs from the requested version. Run malm eval setup again.")
