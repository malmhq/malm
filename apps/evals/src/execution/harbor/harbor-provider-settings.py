"""What every Malm sandbox provider module shares: settings, the sandbox report and typed errors.

A provider module (see ``harbor-providers.py``) exposes:

* ``Environment``: a Harbor 0.22.0 environment class. ``__init__(..., malm_provider=None)``
  validates with ``read_provider_settings``; the agent runs as user ``malm``; ``start()``
  awaits ``report_sandbox`` before returning; the lifetime cap and labels apply; with a
  ``model_secret`` the provider's proxy adds the key header for its host only.
* ``find_by_labels(labels)``: a list of every match as ``{'sandbox_id', 'labels'}``.
* ``find_by_id(sandbox_id)``: ``{'sandbox_id', 'labels'}`` or None.
* ``kill_by_id(sandbox_id)``: True; a sandbox already gone counts as done.
* ``secret_store``: None, or an object with ``get``, ``create``, ``update`` and ``delete``.
* ``key_env``: the environment variable names the module reads for the provider's own key.
* ``keeps_key_out`` and ``can_find_and_delete`` (optional, true when absent): False for a
  generic Harbor driver, which has no key proxy and no find or delete.

Key rejection and quota raise the typed errors below, never matched on message text.
"""

import asyncio
import re
import time

# A sandbox outliving its attempt is an orphan; one hour covers a trial and
# still frees a leaked sandbox the same day. The controller may pass its own.
DEFAULT_SANDBOX_TIMEOUT_SEC = 3600
MAX_SANDBOX_TIMEOUT_SEC = 86_400
# How long one sandbox start waits for a full provider; `sandboxRoomWaitSeconds` in
# eval-contracts widens the controller's and Harbor's start limits by the same amount.
ROOM_WAIT_LIMIT_SEC = 900
ROOM_WAIT_FIRST_PAUSE_SEC = 5
ROOM_WAIT_MAX_PAUSE_SEC = 60
# Seconds each session has waited for room, so the trial's shown duration can leave them out.
ROOM_WAITED = {}
# Fixed metadata identifies Malm's own sandboxes; per-attempt labels are extra.
MALM_METADATA = {'malm_managed': 'true'}
SETTINGS_KEYS = {'sandbox_timeout_sec', 'labels', 'model_secret'}
SECRET_KEYS = {'name', 'host', 'header'}
# Provider label keys are free text; Malm's intent label carries dots and a slash.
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


def set_sandbox_reporter(reporter):
    """Install the launcher's acknowledgement of a sandbox this process created."""
    global SANDBOX_REPORTER
    SANDBOX_REPORTER = reporter


class ProviderError(Exception):
    """A provider failure with a stable code the controller understands."""

    code = 'SANDBOX_PROVIDER_FAILED'


class ProviderKeyRejected(ProviderError):
    code = 'SANDBOX_PROVIDER_KEY_REJECTED'


class ProviderQuotaExceeded(ProviderError):
    code = 'SANDBOX_PROVIDER_QUOTA_EXCEEDED'


class ProviderSizeNotAllowed(ProviderError):
    """The plan does not allow a sandbox this large; a smaller one may open."""


class ProviderSdkMissing(ProviderError):
    code = 'SANDBOX_PROVIDER_SDK_MISSING'


class SandboxLabelMismatch(ProviderError):
    code = 'SANDBOX_LABEL_MISMATCH'


class RoomWait:
    """One sandbox start's allowance for waiting on a provider with no room."""

    def __init__(self, session_id):
        self._session_id = session_id
        self._left = ROOM_WAIT_LIMIT_SEC

    async def __call__(self, create):
        """Repeat `create` while it is refused for lack of room; a refused create made nothing.

        Any other failure may have created a sandbox, so it is not repeated here.
        """
        pause = ROOM_WAIT_FIRST_PAUSE_SEC
        while True:
            try:
                return await create()
            except ProviderQuotaExceeded:
                if self._left <= 0:
                    raise
                slept = min(pause, self._left)
                self._left -= slept
                started = time.monotonic()
                try:
                    await asyncio.sleep(slept)
                finally:  # a wait cut short by cancellation still counts
                    waited = ROOM_WAITED.get(self._session_id, 0) + time.monotonic() - started
                    ROOM_WAITED[self._session_id] = waited
                pause = min(pause * 2, ROOM_WAIT_MAX_PAUSE_SEC)


async def report_sandbox(record, session_id):
    """Report a created sandbox to the controller; a no-op when no launcher installed a reporter."""
    if SANDBOX_REPORTER is not None:
        await SANDBOX_REPORTER(record, session_id)
