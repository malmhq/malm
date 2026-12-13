"""The launcher reports the sandbox Harbor created with the trial's start event."""

import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace

from harbor.models.job.config import JobConfig

spec = spec_from_file_location(
    'harbor_launcher_report',
    Path(__file__).parent.parent / 'harbor-launcher.py',
)
module = module_from_spec(spec)
spec.loader.exec_module(module)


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
        kind, _, _ = module.configure_environment(config)
        settings = module.stock_docker_settings(config, kind, None)
        self.assertEqual(
            module.trial_sandbox_report(None, kind, 'scenario-1__a1', settings),
            {'kind': 'docker', 'id': 'scenario-1__a1__env', 'labels': labels},
        )

    def test_a_provider_module_reports_the_sandbox_it_created(self):
        seen = {}

        def sandbox_report(session_id):
            seen['session_id'] = session_id
            return {'kind': 'e2b', 'id': 'e2b-sandbox-1', 'labels': {'malm.io/trial': 'trial-1'}}

        environment_module = SimpleNamespace(sandbox_report=sandbox_report)
        report = module.trial_sandbox_report(environment_module, 'provider', 'trial-1', None)
        self.assertEqual(seen['session_id'], 'trial-1__env')
        self.assertEqual(
            report,
            {'kind': 'e2b', 'id': 'e2b-sandbox-1', 'labels': {'malm.io/trial': 'trial-1'}},
        )

    def test_local_docker_reports_the_compose_project_harbor_names(self):
        report = module.trial_sandbox_report(
            None, 'local', 'trial-1__a1', {'labels': {'malm.io/org': 'org'}}
        )
        self.assertEqual(
            report,
            {
                'kind': 'docker',
                'id': module._sanitize_compose_project('trial-1__a1__env'),
                'labels': {'malm.io/org': 'org'},
            },
        )

    def test_docker_reports_the_compose_project_harbor_names(self):
        report = module.trial_sandbox_report(
            SimpleNamespace(), 'docker', 'Scenario-1__a2', {'labels': {'malm.io/attempt': '2'}}
        )
        self.assertEqual(
            report,
            {
                'kind': 'docker',
                'id': 'scenario-1__a2__env',
                'labels': {'malm.io/attempt': '2'},
            },
        )

    def test_kubernetes_reports_no_provider_sandbox(self):
        self.assertIsNone(module.trial_sandbox_report(SimpleNamespace(), 'kubernetes', 'trial-1', None))
