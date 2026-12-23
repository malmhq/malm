"""A local Docker plan trial uploads its login and never receives the model nonce as a key."""

import asyncio
import json
import os
import shutil
import subprocess
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import AsyncMock, patch

from harbor.models.agent.context import AgentContext
from harbor.models.trial.config import AgentConfig

agents_spec = spec_from_file_location('agents', Path(__file__).parent.parent / 'harbor-agents.py')
agents = module_from_spec(agents_spec)
agents_spec.loader.exec_module(agents)

launcher_spec = spec_from_file_location(
    'harbor_launcher', Path(__file__).parent.parent / 'harbor-launcher.py'
)
launcher = module_from_spec(launcher_spec)
launcher_spec.loader.exec_module(launcher)

TOKEN = 'sk-ant-oat01-' + 'a' * 80 + '-plan-token-sentinel'
AUTH_JSON = '{"auth_mode":"chatgpt","tokens":{"access_token":"plan-auth-sentinel"}}'


class Result:
    return_code = 0


class UploadEnvironment:
    default_user = '1000'

    def __init__(self):
        self.uploaded = []
        self.commands = []

    async def upload_file(self, source, target):
        self.uploaded.append((Path(source), target))

    async def exec(self, command, user=None):
        self.commands.append((command, user))
        return Result()


class UploadPlanLoginTest(unittest.TestCase):
    def test_the_login_is_uploaded_and_only_its_path_reaches_commands(self):
        with TemporaryDirectory() as directory:
            source = Path(directory) / 'claude-token'
            source.write_text(TOKEN)
            source.chmod(0o600)
            environment = UploadEnvironment()
            asyncio.run(
                agents.upload_plan_login(
                    environment, str(source), '/run/malm-plan/claude/oauth-token'
                )
            )
        self.assertEqual(
            environment.uploaded, [(source, '/run/malm-plan/claude/oauth-token')]
        )
        self.assertEqual([user for _, user in environment.commands], ['root', 'root'])
        self.assertIn('chmod 600 /run/malm-plan/claude/oauth-token', environment.commands[1][0])
        for command, _ in environment.commands:
            self.assertNotIn(TOKEN, command)

    def test_a_missing_login_file_fails_before_any_upload(self):
        environment = UploadEnvironment()
        with self.assertRaisesRegex(RuntimeError, 'plan login file is missing'):
            asyncio.run(
                agents.upload_plan_login(environment, '/nonexistent/login', '/run/malm-plan/x')
            )
        self.assertEqual(environment.uploaded, [])


class LocalPlanBindingTest(unittest.TestCase):
    def test_a_delivered_claude_plan_agent_keeps_its_login_and_no_key(self):
        planned = AgentConfig(
            import_path='malm_agents:DirectClaudeCode',
            model_name='claude-sonnet-5-5',
            env={},
            kwargs={
                'mounted_oauth_token_path': '/run/malm-plan/claude/oauth-token',
                'plan_login_file': '/controller/executions/plan-login/claude-token',
            },
        )
        bound = launcher.plan_agent_for_trial(planned)
        self.assertEqual(bound.env, {})
        self.assertNotIn('direct_credential', bound.kwargs)
        self.assertEqual(
            bound.kwargs['mounted_oauth_token_path'], '/run/malm-plan/claude/oauth-token'
        )

    def test_a_delivered_chatgpt_plan_agent_keeps_its_login_and_no_key(self):
        planned = AgentConfig(
            import_path='malm_agents:PreparedCodex',
            model_name='gpt-5.5',
            env={},
            kwargs={
                'mounted_auth_json_path': '/run/malm-plan/chatgpt/auth.json',
                'plan_login_file': '/controller/executions/plan-login/chatgpt-auth.json',
            },
        )
        bound = launcher.plan_agent_for_trial(planned)
        self.assertEqual(bound.env, {})
        self.assertNotIn('direct_credential', bound.kwargs)

    def test_a_chatgpt_plan_agent_without_a_delivered_login_is_refused(self):
        planned = AgentConfig(
            import_path='malm_agents:PreparedCodex',
            model_name='gpt-5.5',
            env={},
            kwargs={'mounted_auth_json_path': '/run/malm-plan/chatgpt/auth.json'},
        )
        with self.assertRaisesRegex(RuntimeError, 'delivered login'):
            launcher.plan_agent_for_trial(planned)


OPENCODE_KEY = 'opencode-go-plan-key-sentinel'
OPENCODE_WORKSPACE = 'wrk-workspace-sentinel'


class OpenCodePlanTest(unittest.TestCase):
    def agent(self):
        return agents.PreinstalledOpenCode(
            logs_dir=Path('/tmp'),
            model_name='opencode-go/glm-5',
            mounted_api_key_path='/run/malm-plan/opencode-go/key',
            plan_login_file='/controller/executions/plan-login/opencode-go-key',
        )

    def test_a_delivered_opencode_plan_agent_keeps_its_login_and_no_key(self):
        planned = AgentConfig(
            import_path='malm_agents:PreinstalledOpenCode',
            model_name='opencode-go/glm-5',
            env={},
            kwargs={
                'mounted_api_key_path': '/run/malm-plan/opencode-go/key',
                'plan_login_file': '/controller/executions/plan-login/opencode-go-key',
            },
        )
        self.assertTrue(launcher.is_plan_agent(planned))
        bound = launcher.plan_agent_for_trial(planned)
        self.assertEqual(bound.env, {})
        self.assertNotIn('direct_credential', bound.kwargs)

    def run_command(self, agent):
        with patch.object(
            agents.OpenCode, 'exec_as_agent', new_callable=AsyncMock
        ) as parent:
            asyncio.run(agent.exec_as_agent(object(), command='opencode run', env={'A': '1'}))
        self.assertEqual(parent.await_args.kwargs['env'], {'A': '1'})
        return parent.await_args.args[1]

    def upload(self, agent, login):
        exec_result = type('Result', (), {'return_code': 0})()
        environment = type('Environment', (), {
            'prepared_agent_image': True, 'default_user': '1000',
            'exec': AsyncMock(return_value=exec_result),
        })()
        with (
            patch.object(agent, 'install', new=AsyncMock()),
            patch.object(agent, 'install_candidate', new=AsyncMock()),
            patch.object(agents, 'upload_plan_login', new=AsyncMock()),
            TemporaryDirectory() as logs,
        ):
            agent.logs_dir = Path(logs)
            agent._plan_login_file = str(Path(logs) / 'login')
            Path(agent._plan_login_file).write_text(login)
            asyncio.run(agent.setup(environment))

    def test_the_login_is_uploaded_after_the_candidate_install_and_before_any_workspace_read(self):
        events = []

        async def record(name, *_):
            events.append(name)

        agent = self.agent()
        exec_result = type('Result', (), {'return_code': 0})()
        environment = type('Environment', (), {
            'prepared_agent_image': True, 'default_user': '1000',
            'exec': AsyncMock(return_value=exec_result),
        })()
        with (
            patch.object(agent, 'install', new=lambda *_: record('agent install')),
            patch.object(agent, 'install_candidate', new=lambda *_: record('candidate install')),
            patch.object(agents, 'upload_plan_login', new=lambda *_: record('login upload')),
            TemporaryDirectory() as logs,
        ):
            agent.logs_dir = Path(logs)
            agent._plan_login_file = str(Path(logs) / 'login')
            Path(agent._plan_login_file).write_text(OPENCODE_KEY)
            asyncio.run(agent.setup(environment))
        self.assertEqual(events, ['agent install', 'candidate install', 'login upload'])

    def options(self, agent):
        return agent._opencode_config['provider']['opencode-go']['options']

    def test_the_config_names_the_key_file_and_the_command_exports_nothing(self):
        agent = self.agent()
        self.upload(agent, OPENCODE_KEY + '\n')
        self.assertEqual(self.run_command(agent), 'opencode run')
        self.assertEqual(self.options(agent), {'apiKey': '{file:/run/malm-plan/opencode-go/api-key}'})

    def test_a_workspace_on_line_two_is_named_in_the_config_not_stored(self):
        agent = self.agent()
        self.upload(agent, OPENCODE_KEY + '\n' + OPENCODE_WORKSPACE + '\n')
        self.assertEqual(self.run_command(agent), 'opencode run')
        self.assertEqual(
            self.options(agent),
            {
                'apiKey': '{file:/run/malm-plan/opencode-go/api-key}',
                'headers': {'x-opencode-org-id': '{file:/run/malm-plan/opencode-go/workspace}'},
            },
        )


class ShellResult:
    def __init__(self, completed):
        self.return_code = completed.returncode
        # Harbor's Docker environment merges stderr into stdout.
        self.stdout = completed.stdout
        self.stderr = None


class RealShellEnvironment:
    """Runs every command through a real `sh -c`; the sandbox paths live under a temp directory."""

    default_user = '1000'
    prepared_agent_image = True

    def __init__(self, root, version):
        self.root = Path(root)
        self.commands = []
        self.stubs = self.root / 'bin'
        self.stubs.mkdir(parents=True)
        self.received = self.root / 'received'
        stub = self.stubs / 'opencode'
        stub.write_text(
            '#!/bin/sh\n'
            f'if [ "$1" = "--version" ]; then echo {version}; exit 0; fi\n'
            'env > "$RECEIVED"\n'
        )
        for name, body in (('chown', 'exit 0\n'), ('stdbuf', 'shift; exec "$@"\n')):
            (self.stubs / name).write_text('#!/bin/sh\n' + body)
        for tool in self.stubs.iterdir():
            tool.chmod(0o755)
        (self.root / 'logs/agent').mkdir(parents=True)

    def host(self, text):
        return text.replace('/run/malm-plan', str(self.root / 'run/malm-plan')).replace(
            '/logs/agent', str(self.root / 'logs/agent')
        )

    async def upload_file(self, source, target):
        destination = Path(self.host(target))
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(source, destination)

    async def exec(self, command, user=None, env=None, cwd=None, timeout_sec=None):
        self.commands.append(command)
        shell_env = {
            'PATH': f'{self.stubs}:{os.environ["PATH"]}',
            'HOME': str(self.root),
            'RECEIVED': str(self.received),
            **(env or {}),
        }
        return ShellResult(
            subprocess.run(
                ['sh', '-c', self.host(command)],
                env=shell_env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            )
        )


class OpenCodeRealShellTest(unittest.TestCase):
    def test_setup_then_run_deliver_the_login_as_files_and_not_env(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            login = root / 'login'
            login.write_text(OPENCODE_KEY + '\n' + OPENCODE_WORKSPACE + '\n')
            login.chmod(0o600)
            environment = RealShellEnvironment(root / 'sandbox', '1.19.4')
            agent = agents.PreinstalledOpenCode(
                logs_dir=root / 'logs',
                model_name='opencode-go/glm-5',
                version='1.19.4',
                mounted_api_key_path='/run/malm-plan/opencode-go/key',
                plan_login_file=str(login),
            )
            asyncio.run(agent.setup(environment))
            asyncio.run(agent.run('do the task', environment, AgentContext()))
            received = environment.received.read_text()
            config = (root / 'sandbox/.config/opencode/opencode.json').read_text()
            options = json.loads(config)['provider']['opencode-go']['options']
            read = [
                Path(value.removeprefix('{file:').removesuffix('}')).read_text().strip()
                for value in (options['apiKey'], options['headers']['x-opencode-org-id'])
            ]
        self.assertEqual(read, [OPENCODE_KEY, OPENCODE_WORKSPACE])
        for text in [received, config, *environment.commands]:
            self.assertNotIn(OPENCODE_KEY, text)
            self.assertNotIn(OPENCODE_WORKSPACE, text)


if __name__ == '__main__':
    unittest.main()
