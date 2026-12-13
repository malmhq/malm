"""The E2B adapter caps the sandbox lifetime, labels it and adds the model-key rule."""

import sys
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from harbor.models.task.config import NetworkMode

spec = spec_from_file_location(
    'e2b_environment',
    Path(__file__).parent.parent / 'harbor-e2b-environment.py',
)
module = module_from_spec(spec)
spec.loader.exec_module(module)


class FakeSecret:
    @staticmethod
    def fill(name):
        return {'fill': name}


def synthetic_environment(*, timeout=None, labels=None, model_secret=None, network=None):
    environment = object.__new__(module.MalmE2BEnvironment)
    environment._sandbox_timeout_sec = timeout or module.DEFAULT_SANDBOX_TIMEOUT_SEC
    environment._labels = labels or {}
    environment._model_secret = model_secret
    environment._template_name = 'malm-task__abc'
    environment._persistent_env = {}
    environment.task_env_config = SimpleNamespace(env={})
    environment.environment_name = 'malm-task'
    environment.session_id = 'session-1'
    environment._network_policy = network or SimpleNamespace(network_mode=NetworkMode.PUBLIC)
    environment._sandbox = None
    return environment


class RuntimeImageTest(unittest.TestCase):
    def test_the_runtime_image_installs_harbors_e2b_dependencies(self):
        # Harbor's e2b extra names both packages, and nothing else supplies
        # them to the controller image, so a missing pin fails every E2B run.
        dockerfile = (
            Path(__file__).parents[6] / 'infra/kubernetes/trials/runtime/Dockerfile'
        ).read_text()
        install = next(line for line in dockerfile.splitlines() if 'pip install' in line)
        self.assertIn('harbor==0.22.0', install)
        self.assertIn('e2b==2.67.1', install)
        self.assertIn('dockerfile-parse==2.0.1', install)


class EnvironmentUserTest(unittest.TestCase):
    def test_the_agent_runs_as_the_image_user_while_setup_stays_root(self):
        with patch.object(module.E2BEnvironment, '__init__', lambda self, *args, **kwargs: None):
            environment = module.MalmE2BEnvironment(malm_provider=None)
        # The candidate install asks for root explicitly; everything else is malm.
        self.assertEqual(environment.default_user, 'malm')


class ProviderSettingsTest(unittest.TestCase):
    def test_defaults_cap_the_lifetime(self):
        self.assertEqual(
            module.read_provider_settings(None),
            {
                'sandbox_timeout_sec': module.DEFAULT_SANDBOX_TIMEOUT_SEC,
                'labels': {},
                'model_secret': None,
            },
        )
        self.assertEqual(module.DEFAULT_SANDBOX_TIMEOUT_SEC, 3600)

    def test_settings_are_read_and_the_host_is_normalised(self):
        settings = module.read_provider_settings(
            {
                'sandbox_timeout_sec': 900,
                'labels': {'malm_execution_id': 'execution-1'},
                'model_secret': {'name': 'malm-model', 'host': 'API.Anthropic.com', 'header': 'x-api-key'},
            }
        )
        self.assertEqual(settings['sandbox_timeout_sec'], 900)
        self.assertEqual(settings['labels'], {'malm_execution_id': 'execution-1'})
        self.assertEqual(
            settings['model_secret'],
            {'name': 'malm-model', 'host': 'api.anthropic.com', 'header': 'x-api-key'},
        )

    def test_unknown_fields_and_bad_lifetimes_are_rejected(self):
        for value in (
            {'unexpected': True},
            {'sandbox_timeout_sec': True},
            {'sandbox_timeout_sec': '900'},
            {'sandbox_timeout_sec': 59},
            {'sandbox_timeout_sec': 86_401},
        ):
            with self.subTest(value=value), self.assertRaises(ValueError):
                module.read_provider_settings(value)

    def test_labels_and_the_model_secret_are_validated(self):
        for value in (
            {'labels': {'bad key': 'value'}},
            {'labels': {'ok': ''}},
            {'labels': {'ok': 'line\nbreak'}},
            {'labels': ['not', 'a', 'mapping']},
            {'model_secret': {'name': 'malm-model', 'host': 'https://api.anthropic.com', 'header': 'x-api-key'}},
            {'model_secret': {'name': 'malm-model', 'host': 'api.anthropic.com', 'header': 'bad header'}},
            {'model_secret': {'name': 'malm-model', 'host': 'api.anthropic.com'}},
        ):
            with self.subTest(value=value), self.assertRaises(ValueError):
                module.read_provider_settings(value)

    def test_a_rejected_setting_names_what_to_change(self):
        with self.assertRaisesRegex(ValueError, 'unknown fields: unexpected'):
            module.read_provider_settings({'unexpected': True})
        with self.assertRaisesRegex(ValueError, '59'):
            module.read_provider_settings({'sandbox_timeout_sec': 59})
        with self.assertRaisesRegex(ValueError, "'bad key'"):
            module.read_provider_settings({'labels': {'bad key': 'value'}})


class ModelKeyRuleTest(unittest.IsolatedAsyncioTestCase):
    async def test_creation_caps_the_lifetime_labels_the_sandbox_and_rules_the_model_host(self):
        sandbox = SimpleNamespace(sandbox_id='e2b-sandbox-1')
        create = AsyncMock(return_value=sandbox)
        environment = synthetic_environment(
            timeout=900,
            labels={'malm_execution_id': 'execution-1'},
            model_secret={'name': 'malm-model', 'host': 'api.anthropic.com', 'header': 'x-api-key'},
        )
        fake = SimpleNamespace(AsyncSandbox=SimpleNamespace(create=create), Secret=FakeSecret)
        with patch.dict(sys.modules, {'e2b': fake}):
            await environment._create_sandbox()
        self.assertIs(environment._sandbox, sandbox)
        self.assertEqual(
            create.await_args.kwargs,
            {
                'template': 'malm-task__abc',
                'metadata': {
                    'malm_execution_id': 'execution-1',
                    'environment_name': 'malm-task',
                    'session_id': 'session-1',
                    'malm_managed': 'true',
                    'malm_sandbox_provider': 'e2b',
                },
                'envs': {},
                'timeout': 900,
                'allow_internet_access': True,
                'network': {
                    'rules': {
                        'api.anthropic.com': [
                            {'transform': {'headers': {'x-api-key': {'fill': 'malm-model'}}}}
                        ]
                    }
                },
            },
        )

    async def test_malm_labels_cannot_be_overwritten_and_the_lifetime_is_short(self):
        create = AsyncMock(return_value=SimpleNamespace(sandbox_id='e2b-sandbox-2'))
        environment = synthetic_environment(
            labels={'malm_managed': 'false', 'session_id': 'spoofed'},
        )
        fake = SimpleNamespace(AsyncSandbox=SimpleNamespace(create=create), Secret=FakeSecret)
        with patch.dict(sys.modules, {'e2b': fake}):
            await environment._create_sandbox()
        metadata = create.await_args.kwargs['metadata']
        self.assertEqual(metadata['malm_managed'], 'true')
        self.assertEqual(metadata['session_id'], 'session-1')
        self.assertEqual(create.await_args.kwargs['timeout'], module.DEFAULT_SANDBOX_TIMEOUT_SEC)
        self.assertEqual(create.await_args.kwargs['network'], None)

    async def test_a_restricted_network_keeps_its_allowlist_and_gains_the_rule(self):
        environment = synthetic_environment(
            model_secret={'name': 'malm-model', 'host': 'api.anthropic.com', 'header': 'x-api-key'},
            network=SimpleNamespace(
                network_mode=NetworkMode.ALLOWLIST,
                allowed_hosts=['api.anthropic.com', 'registry.example.com'],
            ),
        )
        allowlist = {'allow_out': ['api.anthropic.com', 'registry.example.com'], 'deny_out': ['*']}
        with (
            patch.object(module.E2BEnvironment, '_sandbox_create_network_options', return_value=allowlist),
            patch.dict(sys.modules, {'e2b': SimpleNamespace(Secret=FakeSecret)}),
        ):
            options = environment._sandbox_create_network_options(environment.network_policy)
        self.assertEqual(
            options,
            {
                **allowlist,
                'rules': {
                    'api.anthropic.com': [
                        {'transform': {'headers': {'x-api-key': {'fill': 'malm-model'}}}}
                    ]
                },
            },
        )

    def test_the_rule_is_absent_when_the_sandbox_has_no_network(self):
        environment = synthetic_environment(
            model_secret={'name': 'malm-model', 'host': 'api.anthropic.com', 'header': 'x-api-key'},
            network=SimpleNamespace(network_mode=NetworkMode.NO_NETWORK),
        )
        self.assertIsNone(environment._sandbox_create_network_options())

    def test_the_rule_only_names_the_model_host(self):
        rule = module.secret_rule(
            {'name': 'malm-model', 'host': 'api.anthropic.com', 'header': 'x-api-key'},
            FakeSecret.fill,
        )
        self.assertEqual(
            rule,
            {
                'api.anthropic.com': [
                    {'transform': {'headers': {'x-api-key': {'fill': 'malm-model'}}}}
                ]
            },
        )


class SandboxIdentityTest(unittest.IsolatedAsyncioTestCase):
    async def test_start_reports_the_created_sandbox_and_awaits_the_controller(self):
        environment = synthetic_environment(labels={'malm.io/intent': 'intent-1'})
        environment._sandbox = SimpleNamespace(sandbox_id='e2b-sandbox-42')
        reports = []

        async def reporter(report, session_id):
            reports.append((report, session_id))

        module.set_sandbox_reporter(reporter)
        try:
            with patch.object(module.E2BEnvironment, 'start', AsyncMock()):
                await environment.start(False)
        finally:
            module.set_sandbox_reporter(None)
        # Harbor's start hook runs before any sandbox exists, so the identity
        # reaches the controller only after creation, before the agent runs.
        self.assertEqual(
            reports,
            [
                (
                    {
                        'kind': 'e2b',
                        'id': 'e2b-sandbox-42',
                        'labels': {'malm.io/intent': 'intent-1'},
                    },
                    'session-1',
                )
            ],
        )

    async def test_a_denied_report_keeps_the_sandbox_for_finalization_to_delete(self):
        environment = synthetic_environment(labels={'malm.io/intent': 'intent-1'})
        environment._sandbox = SimpleNamespace(sandbox_id='e2b-denied')

        async def denied(_report, _session_id):
            raise RuntimeError('The controller denied the provider sandbox.')

        module.set_sandbox_reporter(denied)
        try:
            with (
                patch.object(module.E2BEnvironment, 'start', AsyncMock()),
                self.assertRaisesRegex(RuntimeError, 'denied'),
            ):
                await environment.start(False)
        finally:
            module.set_sandbox_reporter(None)
        self.assertEqual(environment._sandbox.sandbox_id, 'e2b-denied')

    async def test_a_sandbox_is_found_by_every_malm_label(self):
        class Paginator:
            def __init__(self, items):
                self._items = items
                self.has_next = bool(items)

            async def next_items(self):
                items, self._items = self._items, []
                self.has_next = bool(self._items)
                return items

        class AsyncSandbox:
            @staticmethod
            def list(query=None, limit=None):
                return Paginator(
                    [
                        SimpleNamespace(
                            sandbox_id='other',
                            metadata={'malm.io/trial': 'scenario-1', 'malm.io/intent': 'other'},
                        ),
                        SimpleNamespace(
                            sandbox_id='matching',
                            metadata={'malm.io/trial': 'scenario-1', 'malm.io/intent': 'intent-1'},
                        ),
                    ]
                )

        fake = SimpleNamespace(
            AsyncSandbox=AsyncSandbox,
            SandboxQuery=lambda metadata: SimpleNamespace(metadata=metadata),
        )
        with patch.dict(sys.modules, {'e2b': fake}):
            found = await module.MalmE2BEnvironment.find_by_labels(
                {'malm.io/trial': 'scenario-1', 'malm.io/intent': 'intent-1'}
            )
        self.assertEqual(
            found,
            {
                'sandbox_id': 'matching',
                'labels': {'malm.io/trial': 'scenario-1', 'malm.io/intent': 'intent-1'},
            },
        )

    async def test_a_kill_is_true_only_when_the_provider_confirms_it(self):
        class AsyncSandbox:
            @staticmethod
            async def kill(sandbox_id):
                return sandbox_id == 'e2b-present'

        exceptions = SimpleNamespace(SandboxNotFoundException=type('NotFound', (Exception,), {}))
        fake = SimpleNamespace(AsyncSandbox=AsyncSandbox, exceptions=exceptions)
        with patch.dict(sys.modules, {'e2b': fake, 'e2b.exceptions': exceptions}):
            self.assertTrue(await module.MalmE2BEnvironment.kill_by_id('e2b-present'))
            self.assertFalse(await module.MalmE2BEnvironment.kill_by_id('e2b-absent'))
