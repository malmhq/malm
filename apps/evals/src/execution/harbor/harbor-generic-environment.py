"""Any Harbor 0.22.0 environment, by name, behind Malm's provider contract.

``load_generic(name)`` returns a provider module for a Harbor environment that has no module
of Malm's own. Harbor has no common option for a sandbox lifetime or labels, so the module
applies neither and says so through its capability flags: ``keeps_key_out`` and
``can_find_and_delete`` are False. The agent runs as ``malm`` and the settings are still
validated, so a controller passing them to any provider gets one answer.
"""

import importlib
import sys
from types import ModuleType

from harbor.environments import factory
from harbor.models.environment_type import EnvironmentType

shared = sys.modules['malm_provider_settings']


def _entry(name):
    try:
        return factory._ENVIRONMENT_REGISTRY[EnvironmentType(name)]
    except (KeyError, ValueError):
        raise shared.ProviderError(
            f'Harbor 0.22.0 has no {name} sandbox environment.'
        ) from None


def _load_class(name):
    entry = _entry(name)
    try:
        loaded = importlib.import_module(entry.module)
    except ImportError as error:
        # Only the provider's own SDK being absent is a missing SDK; a broken Harbor import must surface.
        if not isinstance(error, ModuleNotFoundError) or (error.name or 'harbor').split('.')[0] == 'harbor':
            raise
        extra = f'harbor[{entry.pip_extra}]' if entry.pip_extra else 'harbor'
        raise shared.ProviderSdkMissing(
            f"The {name} sandbox provider's SDK is not installed in this runtime. "
            f"Add '{extra}==0.22.0' to the controller image's pip install and rebuild it."
        ) from error
    return getattr(loaded, entry.class_name)


def load_generic(name):
    base = _load_class(name)

    class Environment(base):
        # Drivers that build the Dockerfile get Malm's runtime definition, which already carries the agent;
        # Malm's version check replaces Harbor's network install. Prebuilt-image-only drivers cannot take it.
        prepared_agent_image = True

        def __init__(self, *args, malm_provider=None, **kwargs):
            self._malm_settings = shared.read_provider_settings(malm_provider)
            super().__init__(*args, **kwargs)
            # Candidate setup asks for root explicitly; the agent never inherits a driver's root.
            self.default_user = 'malm'

        def with_default_user(self, user):
            return super().with_default_user('malm' if user is None else user)

        async def start(self, force_build):
            """Start the sandbox, then report the Malm identity: a generic driver has no id to give."""
            await super().start(force_build)
            await shared.report_sandbox(
                {'kind': name, 'id': self.session_id, 'labels': dict(self._malm_settings['labels'])},
                self.session_id,
            )

    module = ModuleType(f'malm_provider_{name}')
    module.Environment = Environment
    Environment.__module__ = module.__name__
    module.KIND = name
    module.key_env = ()
    module.keeps_key_out = False
    module.can_find_and_delete = False
    module.secret_store = None
    sys.modules[module.__name__] = module
    return module
