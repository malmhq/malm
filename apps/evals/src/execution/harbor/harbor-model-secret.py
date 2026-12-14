"""Store the model key in the provider's secret store, outside every sandbox.

The controller runs this beside Harbor with the provider's own API key in
``E2B_API_KEY``. The model key arrives on stdin, never on the command line, and
is written once: the sandbox only names it in the proxy rule. E2B never returns
a stored value, so callers compare the metadata written with it.
"""

import json
import re
import sys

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


def read(request, namespace):
    """Answer whether the secret exists, and the metadata Malm recorded with it."""
    Secret = namespace.Secret
    name = require_name(request)
    try:
        info = Secret.get_info(name)
    except namespace.SecretNotFoundException:
        return {'action': 'get', 'found': False}
    return {
        'action': 'get',
        'found': True,
        'secret_id': info.secret_id,
        'metadata': dict(info.metadata),
    }


def write(request, namespace):
    """Create or replace the stored value; a concurrent create means the value is already there."""
    Secret = namespace.Secret
    name = require_name(request)
    value = require_value(request)
    metadata = require_metadata(request)
    create = request.get('mode') == 'create'
    try:
        info = Secret.create(name, value, metadata=metadata) if create else Secret.update(
            name, value, metadata=metadata
        )
    except namespace.SecretException as error:
        # Two controllers may push the same organization's first key at once.
        if create and str(error).startswith('409'):
            try:
                info = Secret.update(name, value, metadata=metadata)
            except namespace.SecretNotFoundException:
                # Nobody else created it, so the 409 is the project's live-secret limit.
                print(SECRET_LIMIT, file=sys.stderr)
                sys.exit(5)
        else:
            raise
    return {'action': 'write', 'secret_id': info.secret_id, 'version': info.version}


def delete(request, namespace):
    """Remove the stored secret; one already gone is a deletion that happened."""
    namespace.Secret.destroy(require_name(request))
    return {'action': 'delete'}


def handle(request, namespace):
    action = request.get('action')
    if action == 'delete':
        return delete(request, namespace)
    if action == 'get':
        return read(request, namespace)
    if action in ('create', 'update'):
        request = {**request, 'mode': action}
        return write(request, namespace)
    raise RequestError('A provider secret request names get, create, update or delete.')


def main():
    try:
        from e2b import (
            AuthenticationException,
            Secret,
            SecretException,
            SecretNotFoundException,
        )
    except ImportError:
        # Permanent: the controller runtime was built without the provider's SDK.
        print('The e2b SDK is not installed in this runtime.', file=sys.stderr)
        sys.exit(4)
    namespace = type(
        'E2B',
        (),
        {
            'Secret': Secret,
            'SecretException': SecretException,
            'SecretNotFoundException': SecretNotFoundException,
        },
    )
    try:
        request = json.load(sys.stdin)
        if not isinstance(request, dict):
            raise RequestError('A provider secret request is a JSON object.')
        answer = handle(request, namespace)
    except AuthenticationException:
        # Only the stable marker crosses the process boundary; the key never does.
        print(KEY_REJECTED, file=sys.stderr)
        sys.exit(3)
    except (RequestError, SecretException) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
    print(json.dumps(answer))


if __name__ == '__main__':
    main()
