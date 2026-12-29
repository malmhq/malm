"""The candidate install runs inside the trial sandbox before the agent starts."""

import os
import tempfile
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace

spec = spec_from_file_location(
    'harbor_agents_install',
    Path(__file__).parent.parent / 'harbor-agents.py',
)
module = module_from_spec(spec)
spec.loader.exec_module(module)


class FakeEnvironment:
    def __init__(self, fail_upload=False, result=None, fail_exec=False):
        self.calls = []
        self.fail_upload = fail_upload
        self.fail_exec = fail_exec
        self.result = result or SimpleNamespace(return_code=0, stdout='installed\n', stderr='')

    async def exec(self, command, user=None, env=None, timeout_sec=None):
        self.calls.append(
            {'kind': 'exec', 'command': command, 'user': user, 'env': env, 'timeout': timeout_sec}
        )
        if self.fail_exec:
            raise RuntimeError('sandbox exec unavailable')
        return self.result

    async def upload_file(self, source, target):
        self.calls.append({'kind': 'file', 'source': Path(source), 'target': target})
        if self.fail_upload:
            raise RuntimeError('upload refused')

    async def upload_dir(self, source, target):
        self.calls.append({'kind': 'dir', 'source': Path(source), 'target': target})


class InstallCandidateTest(unittest.IsolatedAsyncioTestCase):
    def install(self, environment, env_names, uploads=()):
        agent = SimpleNamespace(
            _malm_install={
                'script': self.script,
                'uploads': list(uploads),
                'env_carriers': {name: f'MALM_TRIAL_ENV_{name}' for name in env_names},
                'log': '/logs/agent/setup-install.log',
            }
        )
        return module.DirectModelCredential.install_candidate(agent, environment)

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.script = os.path.join(self.directory.name, 'install.sh')
        Path(self.script).write_text('#!/bin/sh\nnpm install --global tool@1.4.2\n')

    def tearDown(self):
        self.directory.cleanup()

    async def test_an_upload_failure_is_a_setup_failure(self):
        environment = FakeEnvironment(fail_upload=True)
        with self.assertRaises(RuntimeError) as raised:
            await self.install(environment, [])
        self.assertIn(module.MALM_SETUP_FAILED, str(raised.exception))

    async def test_an_install_already_in_the_sandbox_is_not_run_again(self):
        environment = FakeEnvironment()
        environment.install_cached = True
        await self.install(environment, [])
        self.assertEqual(environment.calls, [])

    async def test_the_agent_config_is_made_private_as_the_sandbox_user(self):
        # E2B names users, so a hardcoded numeric id would fail its exec.
        environment = FakeEnvironment()
        environment.default_user = 'malm'
        agent = object.__new__(module.DirectModelCredential)
        await module.DirectModelCredential._upload_config_text(
            agent,
            environment,
            content='{}',
            remote_path='/home/malm/.claude.json',
            filename='config.json',
        )
        chmod = [call for call in environment.calls if call['kind'] == 'exec'][-1]
        self.assertEqual(chmod['user'], 'malm')
        self.assertEqual(chmod['command'], "chmod 600 /home/malm/.claude.json")

    async def test_a_sandbox_exec_failure_is_a_setup_failure(self):
        environment = FakeEnvironment(fail_exec=True)
        with self.assertRaises(RuntimeError) as raised:
            await self.install(environment, [])
        self.assertIn(module.MALM_SETUP_FAILED, str(raised.exception))


if __name__ == '__main__':
    unittest.main()
