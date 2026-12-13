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


class UploadingAgent(module.DirectModelCredential):
    """Only the config upload is under test, so Harbor's own upload is stubbed."""

    async def _upload_config_text(self, environment, *, content, remote_path, filename):
        return None


class InstallCandidateTest(unittest.IsolatedAsyncioTestCase):
    def install(self, environment, env_names, uploads=()):
        agent = SimpleNamespace(
            _malm_install={
                'script': self.script,
                'uploads': list(uploads),
                'env_names': list(env_names),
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

    async def test_the_script_runs_as_root_with_the_trial_secret_and_no_model_key(self):
        os.environ['MALM_TEST_TOOL_TOKEN'] = 'synthetic-value'
        self.addCleanup(os.environ.pop, 'MALM_TEST_TOOL_TOKEN', None)
        environment = FakeEnvironment()
        await self.install(environment, ['MALM_TEST_TOOL_TOKEN', 'MALM_MODEL_KEY'])
        upload = [call for call in environment.calls if call['kind'] == 'file']
        self.assertEqual(
            upload[0]['target'], f'{module.MALM_INSTALL_DIRECTORY}/install.sh'
        )
        install = [call for call in environment.calls if call['kind'] == 'exec'][-1]
        self.assertEqual(install['user'], 'root')
        # Only names the prepared plan selected reach the root install.
        self.assertEqual(install['env'], {'MALM_TEST_TOOL_TOKEN': 'synthetic-value'})
        self.assertIsNone(install['timeout'])
        # The run's output is the log; nothing is written inside the sandbox.
        self.assertEqual(install['command'], 'sh /opt/malm/install/install.sh 2>&1')

    async def test_a_failed_install_raises_the_setup_marker_with_a_redacted_log(self):
        os.environ['MALM_TEST_TOOL_TOKEN'] = 'synthetic-value'
        self.addCleanup(os.environ.pop, 'MALM_TEST_TOOL_TOKEN', None)
        environment = FakeEnvironment(
            result=SimpleNamespace(
                return_code=1,
                stdout='npm ERR! token synthetic-value rejected\n',
                stderr='',
            )
        )
        with self.assertRaises(RuntimeError) as raised:
            await self.install(environment, ['MALM_TEST_TOOL_TOKEN'])
        message = str(raised.exception)
        self.assertIn(module.MALM_SETUP_FAILED, message)
        self.assertIn('npm ERR! token', message)
        self.assertNotIn('synthetic-value', message)

    async def test_an_upload_failure_is_a_setup_failure(self):
        environment = FakeEnvironment(fail_upload=True)
        with self.assertRaises(RuntimeError) as raised:
            await self.install(environment, [])
        self.assertIn(module.MALM_SETUP_FAILED, str(raised.exception))

    async def test_the_agent_config_is_made_private_as_the_sandbox_user(self):
        # E2B names users, so a hardcoded numeric id would fail its exec.
        environment = FakeEnvironment()
        environment.default_user = 'malm'
        agent = object.__new__(UploadingAgent)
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
