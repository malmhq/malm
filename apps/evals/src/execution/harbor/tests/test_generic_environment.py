"""Any Harbor environment loads by name behind Malm's provider contract."""

import os
import re
import tempfile
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from unittest.mock import patch

from harbor.models.task.config import EnvironmentConfig
from harbor.models.trial.paths import TrialPaths

spec = spec_from_file_location('malm_providers', Path(__file__).parent.parent / 'harbor-providers.py')
registry = module_from_spec(spec)
spec.loader.exec_module(registry)
shared = registry.load_settings()


PROFILES = Path(__file__).parents[6] / 'packages/contracts/src/sandbox-profiles.ts'
# The profile table's names are the one list; Malm's own modules are the ones with a registry entry.
OFFERED = re.search(r'sandboxProviderNames = \[(.*?)\]', PROFILES.read_text(), re.S).group(1)
GENERIC = [n for n in re.findall(r"'([a-z-]+)'", OFFERED) if n != 'docker' and n not in registry.PROVIDERS]


# Every credential variable in the table, filled with a fake value so no driver reaches for the network.
FAKE_CREDENTIALS = {name: 'fake' for name in re.findall(r"credential\(\s*'([A-Z_]+)'", PROFILES.read_text())}


class GenericEnvironmentTest(unittest.TestCase):
    def test_every_generic_provider_in_the_profile_table_constructs_an_environment(self):
        self.assertEqual(len(GENERIC), 13)
        for name in GENERIC:
            with self.subTest(provider=name), tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, FAKE_CREDENTIALS):
                directory = Path(tmp)
                (directory / 'Dockerfile').write_text('FROM scratch\n')
                paths = TrialPaths(directory / 'harbor')
                paths.mkdir()
                # The arguments preparation's sandbox.py passes: a Dockerfile and no prebuilt image.
                environment = registry.load_provider(name).Environment(
                    environment_dir=directory,
                    environment_name='eval',
                    session_id='session-1',
                    trial_paths=paths,
                    task_env_config=EnvironmentConfig(docker_image=None, cpus=2, memory_mb=2048, workdir='/workspace'),
                    malm_provider=None,
                )
                self.assertEqual(environment.default_user, 'malm')
                self.assertIs(environment.prepared_agent_image, True)

    def test_an_environment_without_a_module_loads_by_name_as_malm_user_with_no_proxy_or_find(self):
        module = registry.load_provider('openshift')
        self.assertEqual(module.Environment.__module__, 'malm_provider_openshift')
        self.assertFalse(module.keeps_key_out)
        self.assertFalse(module.can_find_and_delete)
        self.assertIs(registry.load_provider('openshift'), module)

    def test_settings_are_validated_before_the_driver_starts(self):
        module = registry.load_provider('openshift')
        with self.assertRaisesRegex(ValueError, 'unknown fields'):
            module.Environment(malm_provider={'region': 'x'})

    def test_the_agent_runs_as_malm_not_the_drivers_root(self):
        module = registry.load_provider('openshift')
        with patch.object(module.Environment.__mro__[1], '__init__', lambda self, *args, **kwargs: None):
            environment = module.Environment(malm_provider=None)
        self.assertEqual(environment.default_user, 'malm')

    def test_a_missing_sdk_is_a_typed_error_naming_the_provider_and_the_fix(self):
        generic = registry._load('malm_generic_environment', registry.GENERIC_FILE)
        with (
            patch.object(generic.importlib, 'import_module', side_effect=ModuleNotFoundError('no sdk', name='modal')),
            self.assertRaises(shared.ProviderSdkMissing) as caught,
        ):
            generic.load_generic('modal')
        self.assertEqual(caught.exception.code, 'SANDBOX_PROVIDER_SDK_MISSING')
        self.assertIn('modal', str(caught.exception))
        self.assertIn('harbor[modal]==0.22.0', str(caught.exception))

    def test_any_other_import_error_propagates(self):
        generic = registry._load('malm_generic_environment', registry.GENERIC_FILE)
        with patch.object(generic.importlib, 'import_module', side_effect=ImportError('broken')):
            with self.assertRaises(ImportError) as caught:
                generic.load_generic('modal')
        self.assertNotIsInstance(caught.exception, shared.ProviderSdkMissing)

    def test_an_unknown_environment_is_a_typed_error(self):
        with self.assertRaises(shared.ProviderError):
            registry.load_provider('no-such-sandbox')


if __name__ == '__main__':
    unittest.main()
