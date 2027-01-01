"""The provider review helper keeps the key out of the sandbox and bounds its evidence."""

import asyncio
import hashlib
import json
import os
import signal
import sys
import tempfile
import types
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from unittest import mock

spec = spec_from_file_location(
    'provider_review', Path(__file__).parents[2] / 'review/provider/execute.py'
)
review = module_from_spec(spec)
spec.loader.exec_module(review)


def snapshot(directory):
    (directory / 'evidence.txt').write_text('evidence')
    digest = hashlib.sha256((directory / 'evidence.txt').read_bytes()).hexdigest()
    manifest = {
        'sources': [
            {'path': 'evidence.txt', 'sha256': digest, 'bytes': 8, 'status': 'available'}
        ]
    }
    (directory / 'manifest.json').write_text(json.dumps(manifest))
    return hashlib.sha256((directory / 'manifest.json').read_bytes()).hexdigest()


class DefinitionTest(unittest.TestCase):
    def test_the_definition_writes_only_the_named_files(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root) / 'definition'
            review.write_definition(directory, 'FROM base\n', {'review-adapter.py': 'pass\n'})
            self.assertEqual((directory / 'Dockerfile').read_text(), 'FROM base\n')
            self.assertEqual((directory / 'review-adapter.py').read_text(), 'pass\n')
            with self.assertRaises(ValueError):
                review.write_definition(directory, 'FROM base\n', {'../escape.py': 'x'})


class EvidenceTest(unittest.TestCase):
    def test_the_inventory_matches_the_sealed_manifest(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            sha = snapshot(directory)
            inventory = review.evidence_inventory(directory, sha)
            self.assertEqual([(path.name, size) for path, _digest, size in inventory], [
                ('evidence.txt', 8),
                ('manifest.json', (directory / 'manifest.json').stat().st_size),
            ])
            with self.assertRaises(ValueError):
                review.evidence_inventory(directory, 'f' * 64)

    def test_a_changed_snapshot_is_refused(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            sha = snapshot(directory)
            (directory / 'evidence.txt').write_text('changed!')
            with self.assertRaises(ValueError):
                review.evidence_inventory(directory, sha)

    @unittest.skipIf(sys.platform == 'win32', 'symlink creation needs a POSIX platform')
    def test_a_redirected_evidence_path_is_refused(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            sha = snapshot(directory)
            (directory / 'linked').symlink_to(directory / 'evidence.txt')
            with self.assertRaises(ValueError):
                review.evidence_inventory(directory, sha)


class EnvironmentTest(unittest.TestCase):
    def test_only_reviewer_variables_are_accepted(self):
        review.assert_environment({'ANTHROPIC_API_KEY': 'placeholder'})
        for value in (
            {'not a name': 'x'},
            {'CONTROLLER_RUNTIME_DIRECTORY': '/opt/malm/eval'},
            {'DATABASE_URL': 'postgres://'},
            {'ANTHROPIC_API_KEY': 1},
        ):
            with self.subTest(value=value), self.assertRaises(ValueError):
                review.assert_environment(value)


class PlanLoginTest(unittest.TestCase):
    def test_a_plan_login_is_uploaded_for_the_reviewer_user_and_its_value_stays_out_of_commands(self):
        commands = []
        uploads = []

        class Environment:
            async def exec(self, command, **kwargs):
                commands.append((command, kwargs.get('user')))
                return types.SimpleNamespace(return_code=0, stdout='', stderr='')

            async def upload_file(self, source, target):
                uploads.append((source, target))

        with tempfile.TemporaryDirectory() as root:
            login = Path(root) / 'claude-token'
            login.write_text('plan-token-sentinel')
            asyncio.run(review.upload_plan_login(Environment(), login, '/room/login/login'))
        self.assertEqual(uploads, [(login, '/room/login/login')])
        self.assertEqual([user for _, user in commands], ['root'])
        self.assertTrue(all('plan-token-sentinel' not in command for command, _ in commands))

    def test_a_missing_login_file_fails_before_any_upload(self):
        class Environment:
            async def exec(self, command, **kwargs):
                raise AssertionError('nothing may run')

        with self.assertRaisesRegex(RuntimeError, 'plan login file is missing'):
            asyncio.run(review.upload_plan_login(Environment(), Path('/nonexistent/login'), '/room/login/login'))


class AdapterPlanLoginTest(unittest.TestCase):
    def test_an_opencode_reviewer_gets_its_api_key_from_the_mounted_plan_login(self):
        class Stub(types.ModuleType):
            def __getattr__(self, name):
                return object

        stubs = {name: Stub(name) for name in ('rewardkit', 'rewardkit.agents', 'rewardkit.models')}
        with mock.patch.dict(sys.modules, stubs):
            adapter_spec = spec_from_file_location(
                'review_adapter', Path(__file__).parents[2] / 'review/review-adapter.py'
            )
            adapter = module_from_spec(adapter_spec)
            adapter_spec.loader.exec_module(adapter)
        with tempfile.TemporaryDirectory() as root:
            login = Path(root) / 'key'
            login.write_text('go-key-sentinel\n')
            with mock.patch.dict('os.environ', {'MALM_PLAN_LOGIN': str(login)}):
                adapter.configure_plan_login({'agent': 'opencode'})
                self.assertEqual(os.environ['OPENCODE_API_KEY'], 'go-key-sentinel')
                self.assertNotIn('MALM_PLAN_LOGIN', os.environ)

    def test_an_opencode_reviewer_gets_its_workspace_from_line_two(self):
        class Stub(types.ModuleType):
            def __getattr__(self, name):
                return object

        stubs = {name: Stub(name) for name in ('rewardkit', 'rewardkit.agents', 'rewardkit.models')}
        with mock.patch.dict(sys.modules, stubs):
            adapter_spec = spec_from_file_location(
                'review_adapter', Path(__file__).parents[2] / 'review/review-adapter.py'
            )
            adapter = module_from_spec(adapter_spec)
            adapter_spec.loader.exec_module(adapter)
        with tempfile.TemporaryDirectory() as root:
            login = Path(root) / 'key'
            login.write_text('go-key-sentinel\nwrk-workspace-sentinel\n')
            with mock.patch.dict('os.environ', {'MALM_PLAN_LOGIN': str(login)}):
                adapter.configure_plan_login({'agent': 'opencode'})
                self.assertEqual(os.environ['OPENCODE_API_KEY'], 'go-key-sentinel')
                self.assertEqual(os.environ['OPENCODE_GO_WORKSPACE'], 'wrk-workspace-sentinel')


class CancellationTest(unittest.TestCase):
    def test_the_controller_cancellation_signal_cancels_the_review(self):
        loop = mock.Mock()
        task = mock.Mock()
        review.install_signal_cancellation(loop, task)
        handlers = {
            call.args[0]: call.args[1] for call in loop.add_signal_handler.call_args_list
        }
        self.assertIs(handlers[signal.SIGTERM], task.cancel)
        self.assertIs(handlers[signal.SIGINT], task.cancel)

    def test_a_cancelled_review_stops_and_deletes_its_sandbox(self):
        """A controller stop must not leave the sandbox running to its lifetime."""
        stopped = []

        class FakeEnvironment:
            def __init__(self, **kwargs):
                self.kwargs = kwargs

            async def start(self, force_build=False):
                return None

            async def exec(self, command, **kwargs):
                if 'review-adapter.py' in command:
                    # The controller's SIGTERM arrives while the adapter runs.
                    await asyncio.Event().wait()
                return types.SimpleNamespace(return_code=0, stdout='', stderr='')

            async def upload_dir(self, source, target):
                return None

            async def upload_file(self, source, target):
                return None

            async def download_dir(self, source, target):
                return None

            async def download_file(self, source, target):
                return None

            async def stop(self, delete=True):
                stopped.append(delete)

        provider = types.SimpleNamespace(Environment=FakeEnvironment, key_env=())
        settings = types.SimpleNamespace(
            read_provider_settings=lambda value: value, ROOM_WAIT_LIMIT_SEC=0
        )
        harbor = {
            'harbor.models.task.config': types.SimpleNamespace(
                EnvironmentConfig=lambda **kwargs: kwargs
            ),
            'harbor.models.trial.paths': types.SimpleNamespace(
                TrialPaths=lambda path: types.SimpleNamespace(mkdir=lambda: None)
            ),
        }

        async def cancelled_run():
            with tempfile.TemporaryDirectory() as root:
                directory = Path(root).resolve()
                snapshot_dir = directory / 'snapshot'
                snapshot_dir.mkdir()
                sha = snapshot(snapshot_dir)
                request = {
                    'directory': str(directory / 'scratch'),
                    'snapshot': str(snapshot_dir),
                    'snapshot_sha256': sha,
                    'dockerfile': 'FROM base\n',
                    'files': {},
                    'provider': {},
                    'sandbox_provider': 'e2b',
                    'session_id': 'session-1',
                    'model_environment': {'ANTHROPIC_API_KEY': 'placeholder'},
                    'request': {'agent': 'claude-code', 'model': 'm'},
                }
                (directory / 'scratch').mkdir()
                with mock.patch.object(
                    review, 'load_environment_module', return_value=(provider, settings)
                ), mock.patch.dict(sys.modules, harbor):
                    task = asyncio.ensure_future(review.run(request))
                    await asyncio.sleep(0)
                    task.cancel()
                    with self.assertRaises(asyncio.CancelledError):
                        await task

        asyncio.run(cancelled_run())
        self.assertEqual(stopped, [True])


class FailureRecordTest(unittest.TestCase):
    def test_the_helper_writes_no_failure_file_so_only_the_redacting_writer_does(self):
        import subprocess

        with tempfile.TemporaryDirectory() as root:
            request = {'directory': root, 'key_file': str(Path(root) / 'missing-key')}
            result = subprocess.run(
                [sys.executable, '-I', str(Path(review.__file__))],
                input=json.dumps(request).encode(),
                capture_output=True,
            )
            self.assertEqual(result.returncode, 1)
            self.assertEqual(list(Path(root).iterdir()), [])


if __name__ == '__main__':
    unittest.main()

