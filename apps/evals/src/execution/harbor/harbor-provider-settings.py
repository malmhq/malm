"""Provider-neutral pieces every Harbor sandbox provider module shares."""

import re

# A sandbox outliving its attempt is an orphan; one hour covers a trial and
# still frees a leaked sandbox the same day. The controller may pass its own.
DEFAULT_SANDBOX_TIMEOUT_SEC = 3600
MAX_SANDBOX_TIMEOUT_SEC = 86_400
# Fixed metadata identifies Malm's own sandboxes; per-attempt labels are extra.
MALM_METADATA = {'malm_managed': 'true'}
SETTINGS_KEYS = {'sandbox_timeout_sec', 'labels', 'model_secret'}
SECRET_KEYS = {'name', 'host', 'header'}
# Sandbox label keys are free text; Malm's intent label carries dots and a slash.
LABEL_KEY = re.compile(r'[a-z0-9][a-z0-9._/-]{0,63}')
MAX_LABEL_VALUE = 253
# The launcher installs this to report a created sandbox and await the controller.
# Harbor emits its trial start before it creates any sandbox, so the identity can
# only reach the controller from here.
SANDBOX_REPORTER = None
HOST = re.compile(r'[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?')
HEADER = re.compile(r'[A-Za-z0-9-]{1,64}')
PREFIX = re.compile(r'[A-Za-z]{0,16} ?')
SECRET_NAME = re.compile(r'[A-Za-z0-9_.-]{1,64}')


def _read_labels(value):
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError('Sandbox labels must be a mapping of names to values.')
    labels = {}
    for key, text in value.items():
        if not isinstance(key, str) or not LABEL_KEY.fullmatch(key):
            raise ValueError(
                f'Sandbox label name {key!r} must match [a-z0-9][a-z0-9._/-]{{0,63}}.'
            )
        if (
            not isinstance(text, str)
            or not text
            or len(text) > MAX_LABEL_VALUE
            or any(ord(character) < 32 for character in text)
        ):
            raise ValueError(
                f'Sandbox label {key!r} must be a printable value of 1 to {MAX_LABEL_VALUE} characters.'
            )
        labels[key] = text
    return labels


def _read_model_secret(value):
    if value is None:
        return None
    if (
        not isinstance(value, dict)
        or not SECRET_KEYS <= set(value) <= SECRET_KEYS | {'prefix'}
        or not isinstance(value['name'], str)
        or not SECRET_NAME.fullmatch(value['name'])
        or not isinstance(value['host'], str)
        or not HOST.fullmatch(value['host'].lower())
        or not isinstance(value['header'], str)
        or not HEADER.fullmatch(value['header'])
        or not PREFIX.fullmatch(value.get('prefix', ''))
    ):
        raise ValueError(
            'The model secret rule needs a secret name, the model provider host and its auth header.'
        )
    return {'name': value['name'], 'host': value['host'].lower(), 'header': value['header'], 'prefix': value.get('prefix', '')}


def read_provider_settings(value):
    """Validate the provider settings the controller passes through Harbor's kwargs."""
    if value is None:
        value = {}
    if not isinstance(value, dict):
        raise ValueError('Sandbox provider settings must be a mapping.')
    unknown = set(value) - SETTINGS_KEYS
    if unknown:
        raise ValueError(
            'Sandbox provider settings name unknown fields: ' + ', '.join(sorted(unknown)) + '.'
        )
    timeout = value.get('sandbox_timeout_sec', DEFAULT_SANDBOX_TIMEOUT_SEC)
    if (
        type(timeout) is not int
        or not 60 <= timeout <= MAX_SANDBOX_TIMEOUT_SEC
    ):
        raise ValueError(
            f'The sandbox lifetime {timeout!r} must be a whole number of seconds from 60 to {MAX_SANDBOX_TIMEOUT_SEC}.'
        )
    return {
        'sandbox_timeout_sec': timeout,
        'labels': _read_labels(value.get('labels')),
        'model_secret': _read_model_secret(value.get('model_secret')),
    }


class ProviderError(Exception):
    """A sandbox provider refused or failed a request; `code` is stable for callers."""

    code = 'provider_error'


class ProviderKeyRejected(ProviderError):
    code = 'provider_key_rejected'


class ProviderQuotaExceeded(ProviderError):
    code = 'provider_quota_exceeded'


class SandboxLabelMismatch(ProviderError):
    code = 'sandbox_label_mismatch'


def set_sandbox_reporter(reporter):
    """Install the launcher's acknowledgement of a sandbox this process created."""
    global SANDBOX_REPORTER
    SANDBOX_REPORTER = reporter


async def report_sandbox(record, session_id):
    """Report a created sandbox; a no-op when no reporter is installed."""
    if SANDBOX_REPORTER is not None:
        await SANDBOX_REPORTER(record, session_id)
