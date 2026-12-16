"""The one place Malm names its Harbor sandbox providers, and the one loader for their modules.

Every provider is a module beside this file that follows the contract in
``harbor-provider-settings.py``; a Harbor environment with none of its own loads through
``harbor-generic-environment.py``. Nothing else in the runtime names a provider.
"""

import sys
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

SETTINGS_FILE = 'harbor-provider-settings.py'
GENERIC_FILE = 'harbor-generic-environment.py'
SETTINGS_MODULE = 'malm_provider_settings'
PROVIDERS = {
    'e2b': 'harbor-e2b-environment.py',
    'slashinfra': 'harbor-slashinfra-environment.py',
}


def _load(name, filename):
    loaded = sys.modules.get(name)
    if loaded is not None:
        return loaded
    spec = spec_from_file_location(name, Path(__file__).with_name(filename))
    module = module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def load_settings():
    return _load(SETTINGS_MODULE, SETTINGS_FILE)


def load_provider(name):
    """Import the provider's module by name; the shared settings module loads first."""
    load_settings()
    if name not in PROVIDERS:
        return load_generic(name)
    return _load(f'malm_provider_{name}', PROVIDERS[name])


def load_generic(name):
    """Any other Harbor environment, by name, through the one generic module."""
    loaded = sys.modules.get(f'malm_provider_{name}')
    if loaded is not None:
        return loaded
    return _load('malm_generic_environment', GENERIC_FILE).load_generic(name)
