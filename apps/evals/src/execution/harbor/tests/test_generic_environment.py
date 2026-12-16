"""Any Harbor environment loads by name behind Malm's provider contract."""

import re
import sys
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from unittest.mock import patch

spec = spec_from_file_location('malm_providers', Path(__file__).parent.parent / 'harbor-providers.py')
registry = module_from_spec(spec)
spec.loader.exec_module(registry)
shared = registry.load_settings()
PROFILES = Path(__file__).parents[6] / 'packages/contracts/src/sandbox-profiles.ts'


class GenericEnvironmentTest(unittest.TestCase):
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
            patch.object(generic.importlib, 'import_module', side_effect=ModuleNotFoundError('no sdk', name='daytona')),
            self.assertRaises(shared.ProviderSdkMissing) as caught,
        ):
            generic.load_generic('daytona')
        self.assertEqual(caught.exception.code, 'SANDBOX_PROVIDER_SDK_MISSING')
        self.assertIn('daytona', str(caught.exception))
        self.assertIn('harbor[daytona]==0.22.0', str(caught.exception))

    def test_any_other_import_error_propagates(self):
        generic = registry._load('malm_generic_environment', registry.GENERIC_FILE)
        with patch.object(generic.importlib, 'import_module', side_effect=ImportError('broken')):
            with self.assertRaises(ImportError) as caught:
                generic.load_generic('daytona')
        self.assertNotIsInstance(caught.exception, shared.ProviderSdkMissing)

    def test_an_unknown_environment_is_a_typed_error(self):
        with self.assertRaises(shared.ProviderError):
            registry.load_provider('no-such-sandbox')

    def test_every_profile_provider_loads_with_its_sdk_importable(self):
        table = re.search(r'sandboxProviderNames = \[(.*?)\] as const', PROFILES.read_text(), re.S)
        names = [name for name in re.findall(r"'([^']+)'", table.group(1)) if name != 'docker']
        self.assertGreater(len(names), 10)
        for name in names:
            with self.subTest(provider=name):
                environment = registry.load_provider(name).Environment
                # Harbor sets a module's _HAS_* flag false when its SDK import fails, and only raises later.
                missing = [
                    f'{cls.__module__}.{flag}'
                    for cls in environment.__mro__
                    for flag, value in vars(sys.modules.get(cls.__module__, object)).items()
                    if flag.startswith('_HAS_') and value is False
                ]
                self.assertEqual(missing, [])


if __name__ == '__main__':
    unittest.main()
