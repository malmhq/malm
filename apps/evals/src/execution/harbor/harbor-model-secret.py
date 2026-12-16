"""Store the model key in the provider's secret store, outside every sandbox.

The controller runs this beside Harbor with the provider's own API key in the
variable its module names. The model key arrives on stdin, never on the command
line, and is written once: the sandbox only names it in the proxy rule. A provider
never returns a stored value, so callers compare the metadata written with it.
"""

import json
import re
import sys
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path


def _registry():
    spec = spec_from_file_location('malm_providers', Path(__file__).with_name('harbor-providers.py'))
    module = module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


providers = _registry()
load_provider = providers.load_provider
settings = providers.load_settings()
ProviderError = settings.ProviderError
ProviderKeyRejected = settings.ProviderKeyRejected
ProviderQuotaExceeded = settings.ProviderQuotaExceeded

NAME = re.compile(r'[A-Za-z0-9_.-]{1,128}')
KEY_REJECTED = 'SANDBOX_PROVIDER_KEY_REJECTED'
SECRET_LIMIT = 'SANDBOX_PROVIDER_SECRET_LIMIT'


class RequestError(ValueError):
    """The controller sent a request this helper cannot carry out."""


def require_name(request):
    name = request.get('name')
    if not isinstance(name, str) or not NAME.fullmatch(name):
        raise RequestError('A provider secret name is 1 to 128 letters, digits, dots, dashes or underscores.')
    return name


def require_metadata(request):
    metadata = request.get('metadata')
    if not isinstance(metadata, dict) or not all(
        isinstance(key, str) and isinstance(value, str) for key, value in metadata.items()
    ):
        raise RequestError('Provider secret metadata must map strings to strings.')
    return metadata


def require_value(request):
    value = request.get('value')
    if not isinstance(value, str) or not value:
        raise RequestError('A provider secret needs a non-empty value.')
    return value


def read(request, store):
    """Answer whether the secret exists, and the metadata Malm recorded with it."""
    info = store.get(require_name(request))
    if info is None:
        return {'action': 'get', 'found': False}
    return {
        'action': 'get',
        'found': True,
        'secret_id': info['secret_id'],
        'metadata': dict(info['metadata']),
    }


def write(request, store):
    """Create or replace the stored value."""
    name = require_name(request)
    value = require_value(request)
    metadata = require_metadata(request)
    save = store.create if request['mode'] == 'create' else store.update
    info = save(name, value, metadata)
    return {'action': 'write', 'secret_id': info['secret_id'], 'version': info['version']}


def delete(request, store):
    """Remove the stored secret; one already gone is a deletion that happened."""
    store.delete(require_name(request))
    return {'action': 'delete'}


def handle(request, store):
    action = request.get('action')
    if action == 'delete':
        return delete(request, store)
    if action == 'get':
        return read(request, store)
    if action in ('create', 'update'):
        return write({**request, 'mode': action}, store)
    raise RequestError('A provider secret request names get, create, update or delete.')


def main():
    try:
        request = json.load(sys.stdin)
        if not isinstance(request, dict):
            raise RequestError('A provider secret request is a JSON object.')
        provider = request.get('provider')
        if not isinstance(provider, str):
            raise RequestError('A provider secret request names its sandbox provider.')
        try:
            module = load_provider(provider)
        except ImportError:
            # Permanent: the controller runtime was built without the provider's SDK.
            print(f'The {provider} SDK is not installed in this runtime.', file=sys.stderr)
            sys.exit(4)
        if module.secret_store is None:
            raise RequestError(f'The {provider} sandbox has no secret store.')
        answer = handle(request, module.secret_store)
    except ProviderKeyRejected:
        # Only the stable marker crosses the process boundary; the key never does.
        print(KEY_REJECTED, file=sys.stderr)
        sys.exit(3)
    except ProviderQuotaExceeded:
        print(SECRET_LIMIT, file=sys.stderr)
        sys.exit(5)
    except (RequestError, ProviderError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
    print(json.dumps(answer))


if __name__ == '__main__':
    main()
