"""A local Docker plan trial uploads its login and never receives the model nonce as a key."""

import asyncio
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import AsyncMock, patch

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


class DeliveredPlanSetupTest(unittest.TestCase):
    def test_a_delivered_claude_login_is_uploaded_before_the_agent_is_installed(self):
        order = []
        with TemporaryDirectory() as directory:
            source = Path(directory) / 'claude-token'
            source.write_text(TOKEN)
            agent = agents.DirectClaudeCode(
                logs_dir=Path(directory),
                model_name='claude-sonnet-5-5',
                mounted_oauth_token_path='/run/malm-plan/claude/oauth-token',
                plan_login_file=str(source),
            )
            environment = UploadEnvironment()

            real_upload = agents.upload_plan_login

            async def upload(target_environment, host_file, remote):
                order.append('upload')
                await real_upload(target_environment, host_file, remote)

            async def install(_self, _environment):
                order.append('install')

            with (
                patch.object(agents, 'upload_plan_login', side_effect=upload),
                patch.object(agents.ClaudeCode, 'setup', new_callable=AsyncMock),
                patch.object(agents, 'prepared_agent_image', return_value=True),
                patch.object(
                    agents.DirectClaudeCode,
                    '_installed_claude_satisfies_version',
                    new_callable=AsyncMock,
                    return_value=True,
                ),
                patch.object(agents.DirectClaudeCode, 'install_candidate', install),
            ):
                asyncio.run(agent.setup(environment))
        self.assertEqual(order, ['upload', 'install'])
        self.assertEqual(
            environment.uploaded,
            [(source, '/run/malm-plan/claude/oauth-token')],
        )

    def test_a_delivered_chatgpt_login_is_uploaded_before_the_agent_is_installed(self):
        order = []
        with TemporaryDirectory() as directory:
            source = Path(directory) / 'chatgpt-auth.json'
            source.write_text(AUTH_JSON)
            agent = agents.PreparedCodex(
                logs_dir=Path(directory),
                model_name='gpt-5.5',
                mounted_auth_json_path='/run/malm-plan/chatgpt/auth.json',
                plan_login_file=str(source),
            )
            environment = UploadEnvironment()

            real_upload = agents.upload_plan_login

            async def upload(target_environment, host_file, remote):
                order.append('upload')
                await real_upload(target_environment, host_file, remote)

            async def install(_self, _environment):
                order.append('install')

            with (
                patch.object(agents, 'upload_plan_login', side_effect=upload),
                patch.object(agents.Codex, 'setup', new_callable=AsyncMock),
                patch.object(agents, 'prepared_agent_image', return_value=True),
                patch.object(
                    agents.PreparedCodex,
                    '_installed_codex_satisfies_version',
                    new_callable=AsyncMock,
                    return_value=True,
                ),
                patch.object(agents.PreparedCodex, 'install_candidate', install),
            ):
                asyncio.run(agent.setup(environment))
        self.assertEqual(order, ['upload', 'install'])
        self.assertEqual(
            environment.uploaded,
            [(source, '/run/malm-plan/chatgpt/auth.json')],
        )


class LocalPlanBindingTest(unittest.TestCase):
    binding = {'credential_env': 'TRIAL_MODEL_KEY', 'base_url': 'https://api.anthropic.com'}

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
        bound = launcher.plan_agent_for_trial(planned, self.binding)
        self.assertEqual(bound.env, {})
        self.assertNotIn('direct_credential', bound.kwargs)
        self.assertNotIn('plan_grant_env', bound.kwargs)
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
        bound = launcher.plan_agent_for_trial(planned, self.binding)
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
            launcher.plan_agent_for_trial(planned, self.binding)


if __name__ == '__main__':
    unittest.main()
