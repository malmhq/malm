"""The model-key helper stores one value per model secret revision through the provider's secret store."""

import io
import json
import sys
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

spec = spec_from_file_location(
    'model_secret_helper',
    Path(__file__).parent.parent / 'harbor-model-secret.py',
)
module = module_from_spec(spec)
spec.loader.exec_module(module)
provider = module.load_provider('e2b')

METADATA = {'malm_secret_id': 'secret-1', 'malm_secret_revision': '2'}


class SecretException(Exception):
    pass


class SecretNotFoundException(SecretException):
    pass


class AuthenticationException(Exception):
    pass


class FakeSecret:
    info = None
    calls = []

    @classmethod
    def get_info(cls, name):
        cls.calls.append(('get_info', name))
        if cls.info is None:
            raise SecretNotFoundException(f'Secret {name} not found')
        return SimpleNamespace(secret_id='sec_1', name=name, version=2, metadata=cls.info)

    @classmethod
    def create(cls, name, value, metadata=None):
        cls.calls.append(('create', name, value, metadata))
        return SimpleNamespace(secret_id='sec_1', name=name, version=1, metadata=metadata)

    @classmethod
    def update(cls, name, value, metadata=None):
        cls.calls.append(('update', name, value, metadata))
        return SimpleNamespace(secret_id='sec_1', name=name, version=3, metadata=metadata)


def fake_sdk(test, **overrides):
    """Run E2B's secret store against the fake SDK below."""
    for name, value in {
        'Secret': FakeSecret,
        'SecretException': SecretException,
        'SecretNotFoundException': SecretNotFoundException,
        'AuthenticationException': AuthenticationException,
        **overrides,
    }.items():
        test.enterContext(patch.object(provider, name, value))
    return provider.secret_store


class HandleTest(unittest.TestCase):
    def setUp(self):
        self.store = fake_sdk(self)
        FakeSecret.info = None
        FakeSecret.calls = []

    def test_a_missing_secret_is_reported_without_creating_one(self):
        self.assertEqual(
            module.handle({'action': 'get', 'name': 'malm-model-key'}, self.store),
            {'action': 'get', 'found': False},
        )
        self.assertEqual(FakeSecret.calls, [('get_info', 'malm-model-key')])

    def test_a_stored_secret_reports_the_metadata_malm_recorded(self):
        FakeSecret.info = METADATA
        self.assertEqual(
            module.handle({'action': 'get', 'name': 'malm-model-key'}, self.store),
            {
                'action': 'get',
                'found': True,
                'secret_id': 'sec_1',
                'metadata': METADATA,
            },
        )

    def test_the_first_push_creates_the_value_and_its_metadata(self):
        answer = module.handle(
            {
                'action': 'create',
                'name': 'malm-model-key',
                'value': 'sk-model',
                'metadata': METADATA,
            },
            self.store,
        )
        self.assertEqual(answer, {'action': 'write', 'secret_id': 'sec_1', 'version': 1})
        self.assertEqual(FakeSecret.calls, [('create', 'malm-model-key', 'sk-model', METADATA)])

    def test_a_replaced_model_secret_updates_the_stored_value(self):
        answer = module.handle(
            {
                'action': 'update',
                'name': 'malm-model-key',
                'value': 'sk-replaced',
                'metadata': {**METADATA, 'malm_secret_revision': '3'},
            },
            self.store,
        )
        self.assertEqual(answer['version'], 3)
        self.assertEqual(
            FakeSecret.calls,
            [
                (
                    'update',
                    'malm-model-key',
                    'sk-replaced',
                    {**METADATA, 'malm_secret_revision': '3'},
                )
            ],
        )

    def test_a_concurrent_first_push_updates_the_secret_the_other_controller_created(self):
        calls = []

        class RacingSecret(FakeSecret):
            @classmethod
            def create(cls, name, value, metadata=None):
                calls.append('create')
                raise SecretException('409: Secret already exists')

            @classmethod
            def update(cls, name, value, metadata=None):
                calls.append('update')
                return SimpleNamespace(secret_id='sec_1', version=2)

        answer = module.handle(
            {
                'action': 'create',
                'name': 'malm-model-key',
                'value': 'sk-model',
                'metadata': METADATA,
            },
            fake_sdk(self, Secret=RacingSecret),
        )
        self.assertEqual(calls, ['create', 'update'])
        self.assertEqual(answer, {'action': 'write', 'secret_id': 'sec_1', 'version': 2})

    def test_a_bad_request_is_rejected_before_the_provider_is_called(self):
        for request in (
            {'action': 'get'},
            {'action': 'get', 'name': 'bad name'},
            {'action': 'create', 'name': 'malm-model-key', 'value': ''},
            {'action': 'create', 'name': 'malm-model-key', 'value': 'sk-model', 'metadata': []},
        ):
            with self.subTest(request=request), self.assertRaises(ValueError):
                module.handle(request, self.store)
        self.assertEqual(FakeSecret.calls, [])


class MainTest(unittest.TestCase):
    def run_main(self, request):
        request = {'provider': 'e2b', **request}
        stdout = io.StringIO()
        stderr = io.StringIO()
        fake_sdk(self)
        with (
            patch.object(sys, 'stdin', io.StringIO(json.dumps(request))),
            patch.object(sys, 'stdout', stdout),
            patch.object(sys, 'stderr', stderr),
        ):
            try:
                module.main()
            except SystemExit as exit_code:
                return exit_code.code, stdout.getvalue(), stderr.getvalue()
        return 0, stdout.getvalue(), stderr.getvalue()

    def setUp(self):
        FakeSecret.info = None
        FakeSecret.calls = []

    def test_a_missing_key_is_the_only_rejection_marker(self):
        with patch.object(
            FakeSecret, 'get_info', side_effect=AuthenticationException('401: Unauthorized')
        ):
            code, stdout, stderr = self.run_main({'action': 'get', 'name': 'malm-model-key'})
        self.assertEqual(code, 3)
        self.assertEqual(stdout, '')
        self.assertIn('SANDBOX_PROVIDER_KEY_REJECTED', stderr)

    def test_a_successful_answer_is_one_json_line_without_the_key(self):
        code, stdout, stderr = self.run_main(
            {
                'action': 'create',
                'name': 'malm-model-key',
                'value': 'sk-model',
                'metadata': METADATA,
            }
        )
        self.assertEqual((code, stderr), (0, ''))
        self.assertEqual(
            json.loads(stdout), {'action': 'write', 'secret_id': 'sec_1', 'version': 1}
        )
        self.assertNotIn('sk-model', stdout)

    def test_a_runtime_without_the_sdk_is_a_permanent_failure(self):
        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            patch.object(module, 'load_provider', side_effect=ImportError),
            patch.object(sys, 'stdin', io.StringIO('{"provider": "e2b"}')),
            patch.object(sys, 'stdout', stdout),
            patch.object(sys, 'stderr', stderr),
            self.assertRaises(SystemExit) as exit_code,
        ):
            module.main()
        self.assertEqual(exit_code.exception.code, 4)
        self.assertIn('e2b SDK is not installed', stderr.getvalue())


if __name__ == '__main__':
    unittest.main()
