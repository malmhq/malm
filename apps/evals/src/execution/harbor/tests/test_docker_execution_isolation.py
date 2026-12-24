"""Two executions on one Docker daemon never share a trial's sandbox. Needs a real Docker daemon."""

import logging
import shutil
import subprocess
import tempfile
import unittest
import uuid
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

from harbor.environments.factory import EnvironmentFactory
from harbor.models.job.config import JobConfig
from harbor.models.task.config import EnvironmentConfig
from harbor.models.trial.paths import TrialPaths

IMAGE = 'mirror.gcr.io/library/alpine:3.22'


def load(name, filename):
    spec = spec_from_file_location(name, Path(__file__).parent.parent / filename)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


launcher = load('harbor_launcher_isolation', 'harbor-launcher.py')
control = load('sandbox_control_isolation', 'harbor-sandbox-control.py')


def docker(*args):
    return subprocess.run(['docker', *args], capture_output=True, text=True, check=True).stdout.split()


def docker_answers():
    return shutil.which('docker') is not None and subprocess.run(
        ['docker', 'info'], capture_output=True
    ).returncode == 0


@unittest.skipUnless(docker_answers(), 'needs a Docker daemon')
class DockerExecutionIsolationTest(unittest.IsolatedAsyncioTestCase):
    async def test_the_same_trial_of_two_executions_gets_two_sandboxes(self):
        # One trial position and attempt, as two executions of one evaluation have.
        trial_name = f'isolation-{uuid.uuid4().hex[:8]}__a1'
        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root, True)
        sandboxes = []
        for execution in (str(uuid.uuid4()), str(uuid.uuid4())):
            directory = root / execution
            environment_dir = directory / 'environment'
            environment_dir.mkdir(parents=True)
            (environment_dir / 'docker-compose.yaml').write_text(
                f'{{"services":{{"main":{{"image":"{IMAGE}",'
                f'"labels":{{"com.malm.evaluation-run":"{execution}"}}}}}}}}'
            )
            labels = {
                'malm.io/execution': execution,
                'malm.io/trial': trial_name.split('__')[0],
                'malm.io/attempt': '1',
            }
            config = JobConfig.model_validate(
                {'environment': {'type': 'docker', 'delete': True, 'kwargs': {'malm_provider': {'labels': labels}}}}
            )
            kind, _ = launcher.configure_environment(config)
            paths = TrialPaths(trial_dir=directory / 'trial')
            paths.mkdir()
            environment = EnvironmentFactory.create_environment_from_config(
                config=config.environment,
                environment_dir=environment_dir,
                environment_name='isolation',
                # Exactly what Harbor's Trial passes.
                session_id=f'{trial_name}__env',
                trial_paths=paths,
                task_env_config=EnvironmentConfig(docker_image=IMAGE),
                logger=logging.getLogger('isolation'),
            )
            report = launcher.trial_sandbox_report(
                kind, trial_name, launcher.stock_docker_settings(config, kind)
            )
            self.addAsyncCleanup(environment.stop, True)
            await environment.start(force_build=False)
            sandboxes.append((report['id'], labels))

        (first, first_labels), (second, second_labels) = sandboxes
        for project, labels in sandboxes:
            container = docker('ps', '-q', '--filter', f'label=com.docker.compose.project={project}')
            self.assertEqual(len(container), 1)
            # The controller finds it by the reported id, and by labels alone after a crash.
            for request in ({'sandbox_id': project, 'labels': labels}, {'labels': labels}):
                self.assertEqual(
                    control.docker_find(request),
                    {'found': True, 'sandbox_id': project, 'labels': labels},
                )

        self.assertEqual(control.docker_kill({'labels': first_labels}), {'stopped': True})
        self.assertEqual(control.docker_find({'labels': first_labels}), {'found': False})
        self.assertEqual(
            control.docker_find({'labels': second_labels}),
            {'found': True, 'sandbox_id': second, 'labels': second_labels},
        )


if __name__ == '__main__':
    unittest.main()
