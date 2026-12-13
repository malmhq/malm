"""The controller's provider boundary finds and kills sandboxes by Malm's own identity."""

import io
import json
import os
import sys
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

spec = spec_from_file_location(
    'sandbox_control',
    Path(__file__).parent.parent / 'harbor-sandbox-control.py',
)
module = module_from_spec(spec)
spec.loader.exec_module(module)


class FakeNotFound(Exception):
    pass


def fake_e2b(sandboxes=None, killed=True):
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
            return Paginator(sandboxes or [])

        @staticmethod
        async def get_info(sandbox_id):
            for sandbox in sandboxes or []:
                if sandbox.sandbox_id == sandbox_id:
                    return sandbox
            raise FakeNotFound(sandbox_id)

        @staticmethod
        async def kill(sandbox_id):
            return killed

    exceptions = SimpleNamespace(SandboxNotFoundException=FakeNotFound)
    return SimpleNamespace(
        AsyncSandbox=AsyncSandbox,
        SandboxQuery=lambda metadata: SimpleNamespace(metadata=metadata),
        exceptions=exceptions,
    )


class ComposeProjectTest(unittest.TestCase):
    def test_the_project_matches_how_harbor_names_it(self):
        self.assertEqual(
            module.compose_project({'malm.io/trial': 'Scenario-1', 'malm.io/attempt': '2'}),
            'scenario-1__a2__env',
        )
        self.assertEqual(module.compose_project({}), '0__a__env')


class ProviderFindTest(unittest.IsolatedAsyncioTestCase):
    async def test_a_sandbox_is_found_by_its_labels(self):
        sandbox = SimpleNamespace(
            sandbox_id='e2b-sandbox-1', metadata={'malm.io/trial': 'scenario-1'}
        )
        with patch.dict(sys.modules, {'e2b': fake_e2b([sandbox]), 'e2b.exceptions': fake_e2b().exceptions}):
            found = await module.run(
                {
                    'provider': 'e2b',
                    'action': 'find',
                    'labels': {'malm.io/trial': 'scenario-1'},
                }
            )
        self.assertEqual(found, {'sandbox_id': 'e2b-sandbox-1', 'labels': {'malm.io/trial': 'scenario-1'}})

    async def test_a_missing_sandbox_is_reported_absent(self):
        with patch.dict(sys.modules, {'e2b': fake_e2b([]), 'e2b.exceptions': fake_e2b().exceptions}):
            self.assertIsNone(
                await module.run(
                    {
                        'provider': 'e2b',
                        'action': 'find',
                        'labels': {'malm.io/intent': 'intent-1'},
                    }
                )
            )
            self.assertIsNone(
                await module.run(
                    {'provider': 'e2b', 'action': 'find', 'sandbox_id': 'e2b-gone'}
                )
            )

    async def test_a_kill_is_confirmed_only_by_the_provider(self):
        with patch.dict(sys.modules, {'e2b': fake_e2b(), 'e2b.exceptions': fake_e2b().exceptions}):
            self.assertEqual(
                await module.run(
                    {'provider': 'e2b', 'action': 'kill', 'sandbox_id': 'e2b-sandbox-1'}
                ),
                {'stopped': True},
            )
        with patch.dict(
            sys.modules, {'e2b': fake_e2b(killed=False), 'e2b.exceptions': fake_e2b().exceptions}
        ):
            self.assertEqual(
                await module.run(
                    {'provider': 'e2b', 'action': 'kill', 'sandbox_id': 'e2b-sandbox-1'}
                ),
                {'stopped': False},
            )


class ProviderKeyTest(unittest.IsolatedAsyncioTestCase):
    async def test_the_key_is_read_from_the_root_only_file(self):
        import tempfile

        with tempfile.NamedTemporaryFile('w', delete=False) as file:
            file.write('provider-key-value')
            path = Path(file.name)
        try:
            self.assertEqual(module.read_key({'key_file': str(path)}), 'provider-key-value')
        finally:
            path.unlink()

    async def test_the_provider_sdk_reads_the_key_from_its_environment(self):
        with patch.dict(os.environ, {}, clear=True):
            module.configure_key('e2b', 'provider-key-value')
            self.assertEqual(os.environ['E2B_API_KEY'], 'provider-key-value')

    async def test_a_rejected_key_keeps_its_stable_marker(self):
        def rejected(_request):
            raise RuntimeError('Unauthorized: 401')

        error = io.StringIO()
        with patch.object(module, 'run', rejected), patch('sys.stdin', io.StringIO('{}')), patch(
            'sys.stderr', error
        ):
            with self.assertRaises(SystemExit) as raised:
                module.main()
        self.assertEqual(raised.exception.code, 2)
        self.assertIn(module.KEY_REJECTED, error.getvalue())


class DockerFindTest(unittest.TestCase):
    @staticmethod
    def fake_docker(project_ids, execution_ids, network_ids=()):
        """Answer each docker command by the labels it filters on, as the daemon would."""

        def run(command, **_kwargs):
            text = ' '.join(command)
            if 'docker network ls' in text:
                ids = network_ids
            elif 'com.malm.evaluation-run' in text:
                ids = execution_ids
            else:
                ids = project_ids
            return SimpleNamespace(returncode=0, stdout=''.join(f'{value}\n' for value in ids), stderr='')

        return run

    def test_a_crash_recovery_stop_removes_sidecars_and_the_project_network(self):
        # Only `main` carries the execution label, so a project-wide stop is the
        # only way to remove a sidecar and the network a crash left behind.
        with patch.object(
            module.subprocess,
            'run',
            side_effect=self.fake_docker(['main-1', 'sidecar-1'], ['main-1'], ['network-1']),
        ) as run:
            self.assertEqual(
                module.docker_kill(
                    {
                        'labels': {
                            'malm.io/trial': 'scenario-1',
                            'malm.io/attempt': '1',
                            'malm.io/execution': 'execution-1',
                        }
                    }
                ),
                {'stopped': True},
            )
        commands = [' '.join(call.args[0]) for call in run.call_args_list]
        self.assertIn('docker rm -f main-1 sidecar-1', commands)
        self.assertIn('docker network rm network-1', commands)

    def test_another_executions_project_of_the_same_name_is_left_alone(self):
        with patch.object(
            module.subprocess,
            'run',
            side_effect=self.fake_docker(['main-1'], []),
        ) as run:
            self.assertEqual(
                module.docker_kill(
                    {
                        'labels': {
                            'malm.io/trial': 'scenario-1',
                            'malm.io/attempt': '1',
                            'malm.io/execution': 'execution-1',
                        }
                    }
                ),
                {'stopped': True},
            )
        commands = [' '.join(call.args[0]) for call in run.call_args_list]
        self.assertFalse([command for command in commands if command.startswith('docker rm')])

    def test_the_project_is_looked_up_and_removed(self):
        listed = SimpleNamespace(returncode=0, stdout='container-1\n', stderr='')
        with patch.object(module.subprocess, 'run', return_value=listed):
            self.assertEqual(
                module.docker_find(
                    {'labels': {'malm.io/trial': 'scenario-1', 'malm.io/attempt': '1'}}
                ),
                {
                    'found': True,
                    'sandbox_id': 'scenario-1__a1__env',
                    'labels': {'malm.io/trial': 'scenario-1', 'malm.io/attempt': '1'},
                },
            )
        empty = SimpleNamespace(returncode=0, stdout='', stderr='')
        with patch.object(module.subprocess, 'run', return_value=empty) as run:
            self.assertEqual(
                module.docker_find({'sandbox_id': 'scenario-1__a1__env'}), {'found': False}
            )
            module.docker_find(
                {
                    'labels': {
                        'malm.io/trial': 'scenario-1',
                        'malm.io/attempt': '1',
                        'malm.io/execution': 'execution-1',
                    }
                }
            )
            self.assertIn(
                'label=com.malm.evaluation-run=execution-1', run.call_args.args[0]
            )
            self.assertEqual(module.docker_kill({'sandbox_id': 'scenario-1__a1__env'}), {'stopped': True})
        removed = SimpleNamespace(returncode=0, stdout='', stderr='')
        with patch.object(module.subprocess, 'run', side_effect=[listed, removed, removed]):
            self.assertEqual(
                module.docker_kill({'sandbox_id': 'scenario-1__a1__env'}), {'stopped': True}
            )

    def test_the_daemon_is_never_assumed(self):
        failed = SimpleNamespace(returncode=1, stdout='', stderr='')
        with patch.object(module.subprocess, 'run', return_value=failed):
            with self.assertRaisesRegex(RuntimeError, 'did not answer'):
                module.docker_find({'sandbox_id': 'scenario-1__a1__env'})


class UnsupportedProviderTest(unittest.TestCase):
    def test_an_unwired_provider_is_refused_by_name(self):
        with self.assertRaisesRegex(RuntimeError, 'not supported'):
            module.asyncio.run(module.run({'provider': 'daytona', 'action': 'find'}))
