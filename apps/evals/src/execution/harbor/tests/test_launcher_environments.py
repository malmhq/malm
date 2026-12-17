"""The launcher accepts Harbor's stock environments by name and keeps the model key out."""

import signal
from collections import deque
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

from harbor.models.environment_type import EnvironmentType
from harbor.models.trial.config import AgentConfig

spec = spec_from_file_location(
    'harbor_launcher',
    Path(__file__).parent.parent / 'harbor-launcher.py',
)
module = module_from_spec(spec)
spec.loader.exec_module(module)


def job_config(environment, agents=None):
    return module.read_job_config(raw_job(environment, agents))[0]


def raw_job(environment, agents=None):
    return {
            'job_name': 'malm-evaluation',
            'jobs_dir': '/tmp/malm-job',
            'n_attempts': 1,
            'n_concurrent_trials': 1,
            'quiet': True,
            'retry': {'max_retries': 0},
            'environment': environment,
            'verifier': {'disable': True},
            'agents': agents
            or [
                {
                    'import_path': 'malm_agents:DirectClaudeCode',
                    'model_name': 'claude-haiku-4-5-20251001',
                    'resume_trajectory': False,
                    'env': {},
                    'kwargs': {'direct_credential': {'source': 'ANTHROPIC_API_KEY', 'target': 'ANTHROPIC_API_KEY'}},
                }
            ],
            'tasks': [{'path': '/tmp/malm-job/task'}],
    }


class EnvironmentSelectionTest(unittest.TestCase):
    def test_a_registered_provider_runs_malms_subclass_from_the_raw_job_shape(self):
        for name, key_env in (('e2b', ('E2B_API_KEY',)), ('slashinfra', None)):
            with self.subTest(name):
                raw = raw_job(
                    {
                        'type': name,
                        'delete': True,
                        'kwargs': {
                            'malm_provider': {
                                'sandbox_timeout_sec': 900,
                                'model_secret': {'name': 'malm-model', 'host': 'api.anthropic.com', 'header': 'x-api-key'},
                            }
                        },
                    }
                )
                config, provider_name = module.read_job_config(raw)
                kind, provider = module.configure_environment(config, provider_name)
                self.assertEqual(kind, 'provider')
                if key_env:
                    self.assertEqual(provider.key_env, key_env)
                self.assertEqual(config.environment.import_path, f'malm_provider_{name}:Environment')
                self.assertIsNone(config.environment.type)
                self.assertEqual(
                    config.environment.kwargs['malm_provider']['model_secret']['host'],
                    'api.anthropic.com',
                )

    def test_a_stock_docker_environment_runs_harbors_own_class(self):
        config = job_config(
            {
                'type': 'docker',
                'delete': True,
                'kwargs': {'malm_http_probe': 'http://127.0.0.1:8788/mcp'},
            }
        )
        self.assertEqual(module.configure_environment(config), ('local', None))
        self.assertIsNone(config.environment.import_path)
        self.assertEqual(config.environment.type, EnvironmentType.DOCKER)
        self.assertEqual(config.environment.kwargs['malm_http_probe'], 'http://127.0.0.1:8788/mcp')


class ProviderCredentialTest(unittest.TestCase):
    def test_a_provider_run_without_a_proxy_rule_is_refused(self):
        settings = {
            'sandbox_timeout_sec': 3600,
            'labels': {},
            'model_secret': {'name': 'malm-model', 'host': 'api.anthropic.com', 'header': 'x-api-key'},
        }
        api_key = AgentConfig(
            import_path='malm_agents:DirectClaudeCode',
            model_name='m',
            kwargs={'direct_credential': {'source': 'K', 'target': 'K'}},
        )
        module.require_provider_model_rule(settings, [api_key])
        with self.assertRaisesRegex(RuntimeError, 'model secret rule'):
            module.require_provider_model_rule({**settings, 'model_secret': None}, [api_key])

    def test_a_mixed_job_needs_a_rule_only_when_this_attempt_runs_the_api_key_agent(self):
        settings = {'sandbox_timeout_sec': 3600, 'labels': {}, 'model_secret': None}
        plan = AgentConfig(
            import_path='malm_agents:DirectClaudeCode',
            model_name='m',
            kwargs={'mounted_oauth_token_path': '/run/malm-plan/claude/oauth-token'},
        )
        api_key = AgentConfig(
            import_path='malm_agents:DirectCodex',
            model_name='m',
            kwargs={'direct_credential': {'source': 'K', 'target': 'K'}},
        )
        agents = [plan, api_key]
        plan_attempt = {('task', 0): deque([{}]), ('task', 1): deque()}
        module.require_provider_model_rule(settings, module.assigned_agents(agents, plan_attempt))
        key_attempt = {('task', 0): deque(), ('task', 1): deque([{}])}
        with self.assertRaisesRegex(RuntimeError, 'model secret rule'):
            module.require_provider_model_rule(settings, module.assigned_agents(agents, key_attempt))

    def test_a_plan_only_provider_run_needs_no_proxy_rule(self):
        settings = {'sandbox_timeout_sec': 3600, 'labels': {}, 'model_secret': None}
        plan = AgentConfig(
            import_path='malm_agents:DirectClaudeCode',
            model_name='m',
            kwargs={'mounted_oauth_token_path': '/run/malm-plan/claude/oauth-token'},
        )
        module.require_provider_model_rule(settings, [plan])

    def test_a_provider_agent_gets_the_placeholder_not_the_controller_key(self):
        agent = AgentConfig(
            import_path='malm_agents:DirectClaudeCode',
            model_name='claude-haiku-4-5-20251001',
            kwargs={
                'direct_credential': {'source': 'ANTHROPIC_API_KEY', 'target': 'ANTHROPIC_API_KEY'},
                'opencode_config': {'provider': {'deepseek': {'options': {'baseURL': 'https://model.invalid/v1'}}}},
            },
        )
        bound = module.provider_agent_binding(agent)
        self.assertEqual(
            bound.kwargs['direct_credential'],
            {'source': module.SANDBOX_PROXY_KEY_ENV, 'target': 'ANTHROPIC_API_KEY'},
        )
        self.assertEqual(
            agent.kwargs['direct_credential'],
            {'source': 'ANTHROPIC_API_KEY', 'target': 'ANTHROPIC_API_KEY'},
        )
        self.assertEqual(bound.env, {})
        self.assertEqual(agent.env, {})

    def test_a_malformed_binding_is_refused(self):
        agent = AgentConfig(
            import_path='malm_agents:DirectClaudeCode',
            model_name='claude-haiku-4-5-20251001',
            kwargs={'direct_credential': 'not-a-binding'},
        )
        with self.assertRaisesRegex(RuntimeError, 'supported API-key agent'):
            module.provider_agent_binding(agent)

    def test_a_plan_agent_keeps_its_login_and_gets_no_proxy_key_on_a_provider(self):
        claude = AgentConfig(
            import_path='malm_agents:DirectClaudeCode',
            model_name='claude-haiku-4-5-20251001',
            kwargs={
                'mounted_oauth_token_path': '/run/malm-plan/claude/oauth-token',
                'plan_login_file': '/controller/claude-token',
            },
        )
        chatgpt = AgentConfig(
            import_path='malm_agents:PreparedCodex',
            model_name='gpt-5.5',
            kwargs={
                'mounted_auth_json_path': '/run/malm-plan/chatgpt/auth.json',
                'plan_login_file': '/controller/chatgpt-auth.json',
            },
        )
        for plan in (claude, chatgpt):
            bound = module.provider_agent_binding(plan)
            self.assertEqual(bound.kwargs, plan.kwargs)
            self.assertNotIn('direct_credential', bound.kwargs)

    def test_a_plan_agent_without_a_delivered_login_is_refused_on_a_provider(self):
        plan = AgentConfig(
            import_path='malm_agents:DirectClaudeCode',
            model_name='m',
            kwargs={'mounted_oauth_token_path': '/run/malm-plan/claude/oauth-token'},
        )
        with self.assertRaisesRegex(RuntimeError, 'needs a delivered login'):
            module.provider_agent_binding(plan)

    def test_an_unsupported_agent_is_rejected_on_a_provider(self):
        unsupported = AgentConfig(import_path='harbor.agents.installed.claude_code:ClaudeCode', model_name='m')
        with self.assertRaisesRegex(RuntimeError, 'supported API-key agent'):
            module.provider_agent_binding(unsupported)


class StopTest(unittest.TestCase):
    def test_sigterm_interrupts_the_job_so_harbor_stops_the_sandbox(self):
        previous = signal.getsignal(signal.SIGTERM)
        try:
            module.install_sigterm_handler()
            handler = signal.getsignal(signal.SIGTERM)
            with self.assertRaises(KeyboardInterrupt):
                handler(signal.SIGTERM, None)
        finally:
            signal.signal(signal.SIGTERM, previous)


class OpenCodeEndpointTests(unittest.TestCase):
    def opencode(self, model):
        return AgentConfig(
            import_path='malm_agents:PreinstalledOpenCode',
            model_name=model,
            kwargs={'opencode_config': {'enabled_providers': [model.split('/')[0]]}},
        )

    def test_a_delivered_opencode_go_trial_keeps_opencodes_own_endpoints(self):
        agent = self.opencode('opencode-go/deepseek-v4.1-flash')
        config = module.opencode_config_for_endpoint(agent, 'https://opencode.ai')
        self.assertEqual(config, {'enabled_providers': ['opencode-go']})

    def test_a_delivered_deepseek_trial_gets_its_provider_url(self):
        agent = self.opencode('deepseek/deepseek-v4-pro')
        config = module.opencode_config_for_endpoint(agent, 'https://api.deepseek.com')
        self.assertEqual(config['provider'], {'deepseek': {'options': {'baseURL': 'https://api.deepseek.com/v1'}}})

    def test_an_opencode_go_trial_with_a_local_model_url_gets_that_url(self):
        agent = self.opencode('opencode-go/deepseek-v4.1-flash')
        config = module.opencode_config_for_endpoint(agent, 'http://model.invalid:8080')
        self.assertEqual(config['provider'], {'opencode-go': {'options': {'baseURL': 'http://model.invalid:8080/v1'}}})
