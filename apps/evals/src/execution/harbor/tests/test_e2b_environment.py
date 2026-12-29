"""The E2B adapter caps the sandbox lifetime, labels it and adds the model-key rule."""

import asyncio
import logging
import sys
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from harbor.models.task.config import NetworkMode

registry_spec = spec_from_file_location('malm_providers', Path(__file__).parent.parent / 'harbor-providers.py')
registry = module_from_spec(registry_spec)
registry_spec.loader.exec_module(registry)
module = registry.load_provider('e2b')
shared = registry.load_settings()


class FakeSecret:
    @staticmethod
    def fill(name):
        return {'fill': name}


def synthetic_environment(*, timeout=None, labels=None, model_secret=None, network=None):
    environment = object.__new__(module.Environment)
    environment._sandbox_timeout_sec = timeout or shared.DEFAULT_SANDBOX_TIMEOUT_SEC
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


class EnvironmentUserTest(unittest.TestCase):
    def test_the_agent_runs_as_the_image_user_while_setup_stays_root(self):
        with patch.object(module.E2BEnvironment, '__init__', lambda self, *args, **kwargs: None):
            environment = module.Environment(malm_provider=None)
        # The candidate install asks for root explicitly; everything else is malm.
        self.assertEqual(environment.default_user, 'malm')


class ProviderSettingsTest(unittest.TestCase):
    def test_defaults_cap_the_lifetime(self):
        self.assertEqual(
            shared.read_provider_settings(None),
            {
                'sandbox_timeout_sec': shared.DEFAULT_SANDBOX_TIMEOUT_SEC,
                'labels': {},
                'model_secret': None,
            },
        )
        self.assertEqual(shared.DEFAULT_SANDBOX_TIMEOUT_SEC, 3600)

    def test_unknown_fields_and_bad_lifetimes_are_rejected(self):
        for value in (
            {'unexpected': True},
            {'sandbox_timeout_sec': True},
            {'sandbox_timeout_sec': '900'},
            {'sandbox_timeout_sec': 59},
            {'sandbox_timeout_sec': 86_401},
        ):
            with self.subTest(value=value), self.assertRaises(ValueError):
                shared.read_provider_settings(value)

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
                shared.read_provider_settings(value)

    def test_a_rejected_setting_names_what_to_change(self):
        with self.assertRaisesRegex(ValueError, 'unknown fields: unexpected'):
            shared.read_provider_settings({'unexpected': True})
        with self.assertRaisesRegex(ValueError, '59'):
            shared.read_provider_settings({'sandbox_timeout_sec': 59})
        with self.assertRaisesRegex(ValueError, "'bad key'"):
            shared.read_provider_settings({'labels': {'bad key': 'value'}})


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

    async def test_a_rate_limited_create_waits_and_an_uncertain_one_is_not_waited_on(self):
        class RateLimit(Exception):
            pass

        sandbox = SimpleNamespace(sandbox_id='e2b-sandbox-3')
        create = AsyncMock(side_effect=[RateLimit(), RateLimit(), sandbox])
        environment = synthetic_environment()
        with patch.object(module, 'RateLimitException', RateLimit), \
                patch.object(shared, 'ROOM_WAIT_FIRST_PAUSE_SEC', 0), \
                patch.dict(sys.modules, {'e2b': SimpleNamespace(AsyncSandbox=SimpleNamespace(create=create))}):
            await environment._create_sandbox()
        self.assertEqual((environment._sandbox, create.await_count), (sandbox, 3))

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
        self.assertEqual(create.await_args.kwargs['timeout'], shared.DEFAULT_SANDBOX_TIMEOUT_SEC)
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


class FakeTemplates:
    """E2B's template builds as a live account behaved: one name, and the newest build wins."""

    def __init__(self, *, stuck=False, broken=False, errors=(), build_sec=0.05):
        self.builds = 0
        self.errors = list(errors)
        self.build_sec = build_sec
        self.claimed = stuck
        self.ready = self.failed = False
        self.broken = broken

    async def get_info(self, _name):
        if self.claimed and self.errors:
            raise self.errors.pop(0)
        if not self.claimed:
            raise module.TemplateNotFoundException('404')
        status = 'error' if self.failed else 'ready' if self.ready else 'building'
        return SimpleNamespace(
            template_id='template-1',
            build_count=self.builds,
            build_status=module.TemplateBuildStatus(status),
            default_build=object() if self.ready else None,
        )

    async def alias_exists(self, _name):
        return self.claimed

    async def delete(self, _name):
        self.claimed = self.failed = False

    async def build(self, **_):
        unclaimed = not self.claimed
        await asyncio.sleep(0)
        if unclaimed and self.claimed:
            raise module.BuildException("403: Alias 'malm-task__abc' already used")
        self.claimed = True
        self.builds += 1
        build = self.builds
        for _ in range(5):
            await asyncio.sleep(self.build_sec / 5)
            if build != self.builds:
                raise module.BuildException('The build was canceled because it was superseded by a newer one.')
        if self.broken:
            self.failed = True
            raise module.BuildException('step 3 failed')
        self.ready = True


class SharedTemplateTest(unittest.IsolatedAsyncioTestCase):
    async def starts(self, templates, *delays):
        """Start one sandbox per delay, all from the same template; each is 'started' or its error."""

        async def create_sandbox(_self):
            if not templates.ready:
                raise RuntimeError("404: tag 'default' does not exist for template 'malm-task__abc'")

        async def start(delay):
            await asyncio.sleep(delay)
            environment = synthetic_environment()
            environment.logger = logging.getLogger('silent')
            environment._sandbox = SimpleNamespace(sandbox_id='sandbox')
            environment.task_env_config = SimpleNamespace(docker_image='image', env={})
            await environment.start(False)
            return 'started'

        harbor = sys.modules[module.E2BEnvironment.__module__]
        with (
            patch.object(module, 'AsyncTemplate', templates),
            patch.object(harbor, 'AsyncTemplate', templates),
            patch.object(module, 'TEMPLATE_POLL_SEC', 0.01, create=True),
            patch.object(module, 'TEMPLATE_BUILD_WAIT_SEC', 0.4, create=True),
            patch.object(module.E2BEnvironment, '_effective_cpus', None),
            patch.object(module.E2BEnvironment, '_effective_memory_mb', None),
            patch.object(module.Environment, '_create_sandbox', create_sandbox),
            patch.object(module.E2BEnvironment, '_mount_targets', lambda *_, **__: []),
            patch.object(module.E2BEnvironment, 'ensure_dirs', AsyncMock()),
            patch.object(module.E2BEnvironment, '_upload_environment_dir_after_start', AsyncMock()),
        ):
            results = await asyncio.gather(*map(start, delays), return_exceptions=True)
        return [str(result) for result in results]

    async def test_starts_that_share_a_new_template_all_get_a_sandbox(self):
        for name, delays in (('in the same moment', (0, 0)), ('while the first one builds', (0, 0.02))):
            with self.subTest(name):
                templates = FakeTemplates()
                self.assertEqual(await self.starts(templates, *delays), ['started', 'started'])
                self.assertEqual(templates.builds, 1)

    async def test_a_build_nobody_finishes_is_replaced(self):
        # The later starts give the replacement its full time instead of cancelling it in turn.
        templates = FakeTemplates(stuck=True, build_sec=0.3)
        self.assertEqual(await self.starts(templates, 0, 0.1, 0.2), ['started'] * 3)
        self.assertEqual(templates.builds, 1)

    async def test_a_failed_look_at_a_build_is_repeated(self):
        errors = [module.RateLimitException('429'), ConnectionError('reset')]
        templates = FakeTemplates(errors=errors)
        self.assertEqual(await self.starts(templates, 0, 0.02), ['started', 'started'])
        self.assertEqual((templates.builds, templates.errors), (1, []))

    async def test_a_rejected_key_ends_the_wait(self):
        templates = FakeTemplates(stuck=True, errors=[module.AuthenticationException('401')])
        self.assertEqual(await self.starts(templates, 0), ['E2B rejected the sandbox key.'])

    async def test_a_failed_build_keeps_its_reason(self):
        self.assertEqual(await self.starts(FakeTemplates(broken=True), 0), ['step 3 failed'])


class SandboxIdentityTest(unittest.IsolatedAsyncioTestCase):
    async def test_start_reports_the_created_sandbox_and_awaits_the_controller(self):
        environment = synthetic_environment(labels={'malm.io/intent': 'intent-1'})
        environment._sandbox = SimpleNamespace(sandbox_id='e2b-sandbox-42')
        reports = []

        async def reporter(report, session_id):
            reports.append((report, session_id))

        shared.set_sandbox_reporter(reporter)
        try:
            with patch.object(module.E2BEnvironment, 'start', AsyncMock()):
                await environment.start(False)
        finally:
            shared.set_sandbox_reporter(None)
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

        shared.set_sandbox_reporter(denied)
        try:
            with (
                patch.object(module.E2BEnvironment, 'start', AsyncMock()),
                self.assertRaisesRegex(RuntimeError, 'denied'),
            ):
                await environment.start(False)
        finally:
            shared.set_sandbox_reporter(None)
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
            found = await module.Environment.find_by_labels(
                {'malm.io/trial': 'scenario-1', 'malm.io/intent': 'intent-1'}
            )
        self.assertEqual(
            found,
            [
                {
                    'sandbox_id': 'matching',
                    'labels': {'malm.io/trial': 'scenario-1', 'malm.io/intent': 'intent-1'},
                }
            ],
        )
