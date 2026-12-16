"""The registry loads SlashInfra and its module exposes the provider contract names."""

import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

spec = spec_from_file_location('malm_providers', Path(__file__).parent.parent / 'harbor-providers.py')
registry = module_from_spec(spec)
spec.loader.exec_module(registry)


class SlashInfraRegistryTest(unittest.TestCase):
    def test_the_registry_loads_the_module_with_the_contract_names(self):
        module = registry.load_provider('slashinfra')
        for name in ('Environment', 'find_by_labels', 'find_by_id', 'kill_by_id', 'secret_store', 'key_env'):
            self.assertTrue(hasattr(module, name), name)
        self.assertEqual(module.key_env, ('SI_API_KEY',))


if __name__ == '__main__':
    unittest.main()
