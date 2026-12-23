"""A failing install inside the sandbox is reported as a trial setup failure, not a grade."""

import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace

spec = spec_from_file_location(
    'harbor_launcher_setup_failure',
    Path(__file__).parent.parent / 'harbor-launcher.py',
)
module = module_from_spec(spec)
spec.loader.exec_module(module)


def error(message):
    return SimpleNamespace(exception_message=message)


class TrialSetupFailureTest(unittest.TestCase):
    def test_an_install_failure_carries_its_log(self):
        failure = module.trial_setup_failure(
            [None, error('MALM_SETUP_FAILED: npm ERR! 404 tool@1.4.2')]
        )
        self.assertEqual(failure, {'code': 'TRIAL_SETUP_FAILED', 'log': 'npm ERR! 404 tool@1.4.2'})

    def test_an_unrelated_execution_exception_is_not_a_setup_failure(self):
        self.assertIsNone(module.trial_setup_failure([error('agent crashed')]))
        self.assertIsNone(module.trial_setup_failure([None, None]))

    def test_a_missing_log_still_names_the_setup_failure(self):
        self.assertEqual(
            module.trial_setup_failure([error('MALM_SETUP_FAILED')]),
            {'code': 'TRIAL_SETUP_FAILED', 'log': 'No install log was returned.'},
        )

    def test_a_trial_with_no_sandbox_names_the_provider_code_and_message(self):
        line = module.sandbox_launch_failure(SimpleNamespace(
            exception_type='ProviderQuotaExceeded', exception_message='No VM left;\ndelete one.'
        ))
        self.assertEqual(
            line, 'sandbox launch failed: SANDBOX_PROVIDER_QUOTA_EXCEEDED: No VM left; delete one.'
        )


if __name__ == '__main__':
    unittest.main()
