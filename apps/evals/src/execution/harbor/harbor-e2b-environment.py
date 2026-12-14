"""Harbor's E2B adapter: Malm's bounded sandbox lifetime, labels and model-key proxy rule.

Harbor 0.22.0 creates every E2B sandbox with a 24-hour lifetime, no Malm
identity and no network rules, so a sandbox left behind by a crash outlives the
attempt and the model key would have to enter the sandbox. This subclass caps
the lifetime, tags the sandbox so an orphan can be found and removed, and adds
E2B's secret rule so the provider's proxy adds the model key for the model
provider's host.
"""

import re

from e2b import AsyncTemplate, TemplateBuildStatus, TemplateNotFoundException
from tenacity import retry, stop_after_attempt, wait_exponential
from harbor.environments.e2b import E2BEnvironment
from harbor.models.task.config import NetworkMode

# A sandbox outliving its attempt is an orphan; one hour covers a trial and
# still frees a leaked sandbox the same day. The controller may pass its own.
DEFAULT_SANDBOX_TIMEOUT_SEC = 3600
MAX_SANDBOX_TIMEOUT_SEC = 86_400
# Fixed metadata identifies Malm's own sandboxes; per-attempt labels are extra.
MALM_METADATA = {'malm_managed': 'true', 'malm_sandbox_provider': 'e2b'}
SETTINGS_KEYS = {'sandbox_timeout_sec', 'labels', 'model_secret'}
SECRET_KEYS = {'name', 'host', 'header'}
# E2B sandbox metadata keys are free text; Malm's intent label carries dots and a slash.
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


def secret_rule(model_secret, fill):
    """E2B's rule: only the model provider's host gets the key, added by its proxy."""
    value = fill(model_secret['name'])
    if model_secret.get('prefix'):
        value = model_secret['prefix'] + value
    return {model_secret['host']: [{'transform': {'headers': {model_secret['header']: value}}}]}


def set_sandbox_reporter(reporter):
    """Install the launcher's acknowledgement of a sandbox this process created."""
    global SANDBOX_REPORTER
    SANDBOX_REPORTER = reporter


class MalmE2BEnvironment(E2BEnvironment):
    # Provider sandboxes run Malm's one runtime template, which already carries the agent.
    prepared_agent_image = True

    @classmethod
    async def find_by_labels(cls, labels):
        """The running sandbox carrying every Malm label, as E2B reports it."""
        from e2b import AsyncSandbox, SandboxQuery

        paginator = AsyncSandbox.list(query=SandboxQuery(metadata=labels), limit=100)
        while paginator.has_next:
            for sandbox in await paginator.next_items():
                metadata = sandbox.metadata or {}
                if all(metadata.get(key) == value for key, value in labels.items()):
                    return {'sandbox_id': sandbox.sandbox_id, 'labels': metadata}
        return None

    @classmethod
    async def find_by_id(cls, sandbox_id):
        """The sandbox with this id, or None when the provider no longer holds it."""
        from e2b import AsyncSandbox
        from e2b.exceptions import SandboxNotFoundException

        try:
            sandbox = await AsyncSandbox.get_info(sandbox_id)
        except SandboxNotFoundException:
            return None
        return {'sandbox_id': sandbox.sandbox_id, 'labels': sandbox.metadata or {}}

    @classmethod
    async def kill_by_id(cls, sandbox_id):
        """Kill a sandbox by id; a sandbox E2B no longer knows (404, False) is already stopped."""
        from e2b import AsyncSandbox

        await AsyncSandbox.kill(sandbox_id)
        return True

    def __init__(self, *args, malm_provider=None, **kwargs):
        settings = read_provider_settings(malm_provider)
        self._sandbox_timeout_sec = settings['sandbox_timeout_sec']
        self._labels = settings['labels']
        self._model_secret = settings['model_secret']
        super().__init__(*args, **kwargs)
        # The candidate install runs as root; the agent runs as the image's own
        # user, and E2B names users rather than numeric ids.
        self.default_user = 'malm'

    def with_default_user(self, user):
        # Harbor scopes the task's agent user around the agent; a task naming none would
        # drop to the sandbox's root, which can read the root-only install directory.
        return super().with_default_user('malm' if user is None else user)

    def _model_key_rules(self):
        if self._model_secret is None:
            return None
        from e2b import Secret

        return secret_rule(self._model_secret, Secret.fill)

    def _sandbox_create_network_options(self, network_policy=None):
        # Harbor returns the allowlist only, or None for an open network. The
        # key rule applies on every mode that can reach the model host; a
        # sandbox with no network has no request to transform.
        options = super()._sandbox_create_network_options(network_policy)
        if (network_policy or self.network_policy).network_mode == NetworkMode.NO_NETWORK:
            return options
        rules = self._model_key_rules()
        if rules is None:
            return options
        return {**(options or {}), 'rules': rules}

    @retry(
        stop=stop_after_attempt(2),
        wait=wait_exponential(multiplier=1, min=1, max=10),
        reraise=True,
    )
    async def _create_sandbox(self):
        # Mirrors Harbor 0.22.0's E2B creation with Malm's lifetime and labels;
        # keep in step with harbor.environments.e2b.E2BEnvironment._create_sandbox.
        from e2b import AsyncSandbox

        metadata = {
            **self._labels,
            'environment_name': self.environment_name,
            'session_id': self.session_id,
            **MALM_METADATA,
        }
        self._sandbox = await AsyncSandbox.create(
            template=self._template_name,
            metadata=metadata,
            envs=self._startup_env(),
            timeout=self._sandbox_timeout_sec,
            allow_internet_access=(
                self.network_policy.network_mode != NetworkMode.NO_NETWORK
            ),
            network=self._sandbox_create_network_options(),
        )

    async def _does_template_exist(self):
        """An alias whose build errored is no template: remove it so this run rebuilds it."""
        if not await super()._does_template_exist():
            return False
        try:
            info = await AsyncTemplate.get_info(self._template_name)
        except TemplateNotFoundException:
            return False
        if info.build_status == TemplateBuildStatus.ERROR:
            self.logger.warning(f'Template {self._template_name} failed to build; rebuilding it')
            await AsyncTemplate.delete(self._template_name)
            return False
        return True

    async def start(self, force_build):
        """Create the sandbox, then report its identity before the agent may run."""
        await super().start(force_build)
        if SANDBOX_REPORTER is None:
            return
        # A denial raises here: Harbor records the trial failure and its
        # finalization stops (deletes) the sandbox this call created.
        await SANDBOX_REPORTER(
            {
                'kind': 'e2b',
                'id': self._sandbox.sandbox_id,
                'labels': dict(self._labels),
            },
            self.session_id,
        )
