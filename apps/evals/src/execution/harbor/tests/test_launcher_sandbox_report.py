"""The launcher reports a local Docker sandbox at start and a provider's after creation."""

import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from unittest.mock import patch

from harbor.models.job.config import JobConfig

spec = spec_from_file_location(
    'harbor_launcher_report',
    Path(__file__).parent.parent / 'harbor-launcher.py',
)
module = module_from_spec(spec)
spec.loader.exec_module(module)

control_spec = spec_from_file_location(
    'sandbox_control_for_report', Path(__file__).parent.parent / 'harbor-sandbox-control.py'
)
control = module_from_spec(control_spec)
control_spec.loader.exec_module(control)


def docker_job_config(labels):
    return JobConfig.model_validate(
        {
            'job_name': 'malm-evaluation',
            'jobs_dir': '/tmp/malm-job',
            'n_attempts': 1,
            'n_concurrent_trials': 1,
            'quiet': True,
            'retry': {'max_retries': 0},
            'environment': {
                'type': 'docker',
                'delete': True,
                'kwargs': {'malm_provider': {'labels': labels}},
            },
            'verifier': {'disable': True},
            'agents': [
                {
                    'import_path': 'malm_agents:DirectClaudeCode',
                    'model_name': 'claude-haiku-4-5-20251001',
                    'kwargs': {
                        'direct_credential': {
                            'source': 'ANTHROPIC_API_KEY',
                            'target': 'ANTHROPIC_API_KEY',
                        }
                    },
                }
            ],
            'tasks': [{'path': '/tmp/malm-job/task'}],
        }
    )


class SandboxReportTest(unittest.TestCase):
    def test_a_provider_reports_no_sandbox_at_its_trial_start(self):
        # Harbor creates the sandbox after the start hook; the E2B adapter
        # reports it separately once it exists.
        self.assertIsNone(module.trial_sandbox_report('provider', 'trial-1', None))

    def test_a_stock_docker_trial_reports_the_labels_the_controller_recorded(self):
        # Harbor's own DockerEnvironment has no Malm module, so the launcher must
        # read the labels from the job config; the controller denies a start whose
        # sandbox arrives without its intent label.
        labels = {
            'malm.io/intent': 'intent-1',
            'malm.io/trial': 'scenario-1',
            'malm.io/attempt': '1',
        }
        config = docker_job_config(labels)
        kind, _ = module.configure_environment(config)
        settings = module.stock_docker_settings(config, kind)
        self.assertEqual(
            module.trial_sandbox_report(kind, 'scenario-1__a1', settings),
            {'kind': 'docker', 'id': 'scenario-1__a1__env', 'labels': labels},
        )

    def test_local_docker_reports_the_compose_project_harbor_names(self):
        report = module.trial_sandbox_report(
            'local', 'trial-1__a1', {'labels': {'malm.io/org': 'org'}}
        )
        self.assertEqual(
            report,
            {
                'kind': 'docker',
                'id': 'trial-1__a1__env',
                'labels': {'malm.io/org': 'org'},
            },
        )

    def test_docker_reports_the_compose_project_harbor_names(self):
        report = module.trial_sandbox_report(
            'docker', 'Scenario-1__a2', {'labels': {'malm.io/attempt': '2'}}
        )
        self.assertEqual(
            report,
            {
                'kind': 'docker',
                'id': 'scenario-1__a2__env',
                'labels': {'malm.io/attempt': '2'},
            },
        )


class DockerProjectNameTest(unittest.TestCase):
    def test_harbor_names_its_project_as_reported_and_as_looked_up_per_execution(self):
        from harbor.environments.docker import docker

        def project(execution):
            labels = {'malm.io/trial': 'Trial-1', 'malm.io/attempt': '1', 'malm.io/execution': execution}
            with patch.object(docker, '_sanitize_docker_compose_project_name'):
                module.name_docker_projects(labels)
                named = docker._sanitize_docker_compose_project_name('Trial-1__a1__env')
            reported = module.trial_sandbox_report('docker', 'Trial-1__a1', {'labels': labels})['id']
            self.assertEqual([named, control.compose_project(labels)], [reported, reported])
            return named

        first = project('00000000-0000-4000-8000-000000000001')
        self.assertRegex(first, r'^trial-1__a1__env-[0-9a-f]{12}$')
        self.assertNotEqual(first, project('00000000-0000-4000-8000-000000000002'))


class SandboxReportMessageTest(unittest.TestCase):
    def test_the_report_carries_the_trial_identity_the_controller_grants(self):
        scope = {
            'harbor_trial_id': '0b8f8f43-7a4e-4e2d-9d0e-7f3b1b6b3c61',
            'trial_id': 'scenario-1-coding-agent-0-repeat-0',
            'attempt': 2,
            'harbor_directory': '/malm/trials/scenario-1/attempts/2/evidence/harbor/trial',
        }
        report = {'kind': 'e2b', 'id': 'e2b-sandbox-1', 'labels': {'malm.io/intent': 'intent-1'}}
        self.assertEqual(
            module.sandbox_report_message(scope, report, '2026-12-13T10:00:00.000Z'),
            {
                'event': 'trial_sandbox',
                'timestamp': '2026-12-13T10:00:00.000Z',
                'harbor_trial_id': scope['harbor_trial_id'],
                'trial_id': scope['trial_id'],
                'attempt': 2,
                'harbor_directory': scope['harbor_directory'],
                'sandbox': report,
            },
        )
