"""Harbor's E2B adapter: Malm's bounded sandbox lifetime, labels and model-key proxy rule.

Harbor 0.22.0 creates every E2B sandbox with a 24-hour lifetime, no Malm
identity and no network rules, so a sandbox left behind by a crash outlives the
attempt and the model key would have to enter the sandbox. This subclass caps
the lifetime, tags the sandbox so an orphan can be found and removed, and adds
E2B's secret rule so the provider's proxy adds the model key for the model
provider's host.
"""

import asyncio
import sys
import time

from e2b import (
    AsyncTemplate,
    AuthenticationException,
    BuildException,
    RateLimitException,
    Secret,
    SecretException,
    SecretNotFoundException,
    TemplateBuildStatus,
    TemplateNotFoundException,
)
from tenacity import retry, retry_if_not_exception_type, stop_after_attempt, wait_exponential
from harbor.environments.e2b import E2BEnvironment
from harbor.models.task.config import NetworkMode

# The registry loads the shared module before any provider module.
shared = sys.modules['malm_provider_settings']

KIND = 'e2b'
key_env = ('E2B_API_KEY',)
# A build whose own run died never finishes, so the wait ends and this run builds instead.
TEMPLATE_BUILD_WAIT_SEC = 600
TEMPLATE_POLL_SEC = 3


def typed_errors(error):
    """E2B's exceptions as the typed errors the controller maps to stable codes."""
    if isinstance(error, AuthenticationException):
        return shared.ProviderKeyRejected('E2B rejected the sandbox key.')
    if isinstance(error, RateLimitException):
        return shared.ProviderQuotaExceeded('E2B refused the request: a rate or plan limit was reached.')
    return error


def secret_rule(model_secret, fill):
    """E2B's rule: only the model provider's host gets the key, added by its proxy."""
    value = fill(model_secret['name'])
    if model_secret.get('prefix'):
        value = model_secret['prefix'] + value
    return {model_secret['host']: [{'transform': {'headers': {model_secret['header']: value}}}]}


class Environment(E2BEnvironment):
    # Provider sandboxes run Malm's one runtime template, which already carries the agent.
    prepared_agent_image = True

    @classmethod
    async def find_by_labels(cls, labels):
        """Every running sandbox carrying all the Malm labels, as E2B reports them."""
        from e2b import AsyncSandbox, SandboxQuery

        matches = []
        try:
            paginator = AsyncSandbox.list(query=SandboxQuery(metadata=labels), limit=100)
            while paginator.has_next:
                for sandbox in await paginator.next_items():
                    metadata = sandbox.metadata or {}
                    if all(metadata.get(key) == value for key, value in labels.items()):
                        matches.append({'sandbox_id': sandbox.sandbox_id, 'labels': metadata})
        except Exception as error:
            raise typed_errors(error) from error
        return matches

    @classmethod
    async def find_by_id(cls, sandbox_id):
        """The sandbox with this id, or None when the provider no longer holds it."""
        from e2b import AsyncSandbox
        from e2b.exceptions import SandboxNotFoundException

        try:
            sandbox = await AsyncSandbox.get_info(sandbox_id)
        except SandboxNotFoundException:
            return None
        except Exception as error:
            raise typed_errors(error) from error
        return {'sandbox_id': sandbox.sandbox_id, 'labels': sandbox.metadata or {}}

    @classmethod
    async def kill_by_id(cls, sandbox_id):
        """Kill a sandbox by id; a sandbox E2B no longer knows (404, False) is already stopped."""
        from e2b import AsyncSandbox

        try:
            await AsyncSandbox.kill(sandbox_id)
        except Exception as error:
            raise typed_errors(error) from error
        return True

    def __init__(self, *args, malm_provider=None, **kwargs):
        settings = shared.read_provider_settings(malm_provider)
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
        retry=retry_if_not_exception_type(shared.ProviderError),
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
            **shared.MALM_METADATA,
            'malm_sandbox_provider': KIND,
        }
        async def create():
            try:
                return await AsyncSandbox.create(
                    template=self._template_name,
                    metadata=metadata,
                    envs=self._startup_env(),
                    timeout=self._sandbox_timeout_sec,
                    allow_internet_access=(
                        self.network_policy.network_mode != NetworkMode.NO_NETWORK
                    ),
                    network=self._sandbox_create_network_options(),
                )
            except Exception as error:
                raise typed_errors(error) from error

        self._sandbox = await shared.RoomWait(self.session_id)(create)

    async def _does_template_exist(self):
        """Whether a sandbox can start from the template, after waiting for a build another run started.

        E2B claims the name when a build begins, and a second build would cancel the first.
        """
        deadline = time.monotonic() + TEMPLATE_BUILD_WAIT_SEC
        waited_for = None
        while True:
            try:
                info = await AsyncTemplate.get_info(self._template_name)
            except TemplateNotFoundException:
                return False
            except AuthenticationException as error:
                raise typed_errors(error) from error
            except Exception as error:
                # One failed look says nothing about the build, so look again.
                if time.monotonic() >= deadline:
                    raise typed_errors(error) from error
            else:
                if info.build_status == TemplateBuildStatus.ERROR:
                    self.logger.warning(f'Template {self._template_name} failed to build; rebuilding it')
                    await AsyncTemplate.delete(self._template_name)
                    return False
                if info.default_build is not None:
                    return True
                build = (info.template_id, info.build_count)
                if build != waited_for:
                    # A newer build gets the full time, or each waiter would cancel the last one's.
                    waited_for, deadline = build, time.monotonic() + TEMPLATE_BUILD_WAIT_SEC
                elif time.monotonic() >= deadline:
                    self.logger.warning(f'Template {self._template_name} is still building; replacing that build')
                    return False
            await asyncio.sleep(TEMPLATE_POLL_SEC)

    @retry(stop=stop_after_attempt(2), wait=wait_exponential(multiplier=1, min=1, max=10), reraise=True)
    async def _create_template(self):
        try:
            # Harbor's own retry, moved out here: inside, it would cancel the other run's build.
            await E2BEnvironment._create_template.__wrapped__(self)
        except BuildException:
            # Another run claimed the name first, or its build replaced this one: use its template.
            if not await self._does_template_exist():
                raise

    async def start(self, force_build):
        """Create the sandbox, then report its identity before the agent may run."""
        await super().start(force_build)
        await shared.report_sandbox(
            {'kind': KIND, 'id': self._sandbox.sandbox_id, 'labels': dict(self._labels)},
            self.session_id,
        )


class SecretStore:
    """E2B's secret store: a stored value is never read back, only its metadata."""

    @staticmethod
    def _call(action):
        try:
            return action()
        except Exception as error:
            raise typed_errors(error) from error

    def get(self, name):
        try:
            info = self._call(lambda: Secret.get_info(name))
        except SecretNotFoundException:
            return None
        return {'name': name, 'secret_id': info.secret_id, 'metadata': dict(info.metadata)}

    def create(self, name, value, metadata):
        """Create the value; a concurrent create means it is already there, so replace it."""
        try:
            info = self._call(lambda: Secret.create(name, value, metadata=metadata))
        except SecretException as error:
            if not str(error).startswith('409'):
                raise
            try:
                info = self._call(lambda: Secret.update(name, value, metadata=metadata))
            except SecretNotFoundException:
                # Nobody else created it, so the 409 is the project's live-secret limit.
                raise shared.ProviderQuotaExceeded(
                    'E2B holds its maximum number of secrets for the project.'
                ) from error
        return {'secret_id': info.secret_id, 'version': info.version}

    def update(self, name, value, metadata):
        info = self._call(lambda: Secret.update(name, value, metadata=metadata))
        return {'secret_id': info.secret_id, 'version': info.version}

    def delete(self, name):
        self._call(lambda: Secret.destroy(name))


secret_store = SecretStore()


find_by_labels = Environment.find_by_labels
find_by_id = Environment.find_by_id
kill_by_id = Environment.kill_by_id
