import asyncio
import json
import os
import signal
import sys
import socket
from datetime import datetime, timezone
from importlib.metadata import version
from pathlib import Path

from harbor import Job
from harbor.models.environment_type import EnvironmentType
from harbor.models.job.config import JobConfig
from harbor.trial.hooks import TrialEvent
import importlib.util

agent_spec = importlib.util.spec_from_file_location('malm_agents', Path(__file__).with_name('harbor-agents.py'))
agents = importlib.util.module_from_spec(agent_spec)
sys.modules[agent_spec.name] = agents
agent_spec.loader.exec_module(agents)


assignment_spec = importlib.util.spec_from_file_location('malm_assignment', Path(__file__).with_name('harbor-assignment.py'))
assignment_module = importlib.util.module_from_spec(assignment_spec)
sys.modules[assignment_spec.name] = assignment_module
assignment_spec.loader.exec_module(assignment_module)


KUBERNETES_IMPORT = 'malm_kubernetes:KubernetesEnvironment'
E2B_IMPORT = 'malm_e2b:MalmE2BEnvironment'
# The launcher accepts Malm's Kubernetes environment, Harbor's own local Docker
# environment, and stock provider environments by name. A provider with a Malm
# subclass (E2B today) caps the sandbox lifetime and adds the model-key rule
# instead of Harbor's stock class. Local Docker runs Harbor's stock environment:
# there is no provider proxy, so the key is delivered into the sandbox.
ADAPTERS = {
    KUBERNETES_IMPORT: ('kubernetes', 'malm_kubernetes', 'harbor-kubernetes-environment.py'),
    E2B_IMPORT: ('provider', 'malm_e2b', 'harbor-e2b-environment.py'),
}
PROVIDER_ENVIRONMENTS = {EnvironmentType.E2B: E2B_IMPORT}
# Stock environments Malm adds no subclass to; Harbor builds its own class.
LOCAL_ENVIRONMENTS = {EnvironmentType.DOCKER}
DIRECT_AGENTS = (
    'malm_agents:DirectClaudeCode',
    'malm_agents:PreparedCodex',
    'malm_agents:PreinstalledOpenCode',
)
# The real model key stays with Malm; the provider's proxy adds it for the model
# host only, so the sandbox gets a placeholder that cannot authenticate anywhere.
SANDBOX_PROXY_KEY_ENV = 'MALM_SANDBOX_PROXY_KEY'
SANDBOX_PROXY_KEY = 'malm-sandbox-proxy-placeholder'


def configure_environment(config):
    """Accept a stock local or provider environment, or Malm's own; return how it runs."""
    environment = config.environment
    if environment.import_path is None:
        if environment.type in LOCAL_ENVIRONMENTS:
            # Harbor constructs its own DockerEnvironment; Malm adds no subclass.
            return 'local', None, None
        replacement = PROVIDER_ENVIRONMENTS.get(environment.type)
        if replacement is None:
            name = environment.type.value if environment.type is not None else 'unknown'
            raise RuntimeError(f'The {name} sandbox environment is not supported by Malm yet.')
        environment.import_path = replacement
        environment.type = None
    adapter = ADAPTERS.get(environment.import_path)
    if adapter is None:
        raise RuntimeError('Unsupported Malm environment adapter')
    return adapter


def load_environment_module(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def provider_agent_binding(planned_agent):
    """Keep the real model key out of a provider sandbox: the provider's proxy adds it."""
    if planned_agent.kwargs.get('mounted_oauth_token_path'):
        raise RuntimeError(
            'A Claude plan run needs the local Docker sandbox; a provider run is not supported yet. '
            'Add an Anthropic model secret and run the evaluation on an API key.'
        )
    if planned_agent.kwargs.get('mounted_auth_json_path'):
        raise RuntimeError(
            'A ChatGPT plan run needs the local Docker sandbox; a provider run is not supported yet. '
            'Add an OpenAI model secret and run the evaluation on an API key.'
        )
    direct = planned_agent.kwargs.get('direct_credential')
    if planned_agent.import_path not in DIRECT_AGENTS or not isinstance(direct, dict):
        raise RuntimeError('A provider run requires a supported API-key agent')
    target = direct.get('target')
    if not isinstance(target, str):
        raise RuntimeError('A provider run requires a supported API-key agent')
    agent = planned_agent.model_copy(deep=True)
    agent.kwargs['direct_credential'] = {'source': SANDBOX_PROXY_KEY_ENV, 'target': target}
    return agent


def plan_agent_for_trial(planned_agent, binding):
    """A plan trial's agent: its own login when delivered, else the Kubernetes gateway grant."""
    if planned_agent.kwargs.get('plan_login_file') is not None:
        # Local Docker uploaded the login into the sandbox; the agent keeps no key.
        return planned_agent.model_copy(deep=True)
    if planned_agent.import_path != 'malm_agents:DirectClaudeCode':
        raise RuntimeError('A ChatGPT plan agent needs a delivered login or its mounted Secret')
    return agents.plan_agent_binding(planned_agent, binding)


def require_provider_model_rule(settings):
    """A provider sandbox holds only a placeholder; refuse a run with no rule to fill it."""
    if settings['model_secret'] is None:
        raise RuntimeError(
            'A provider run needs the model secret rule so its proxy adds the key; no sandbox was started.'
        )


def _raise_keyboard_interrupt(_signum, _frame):
    raise KeyboardInterrupt


def _sanitize_compose_project(name):
    """Harbor names its docker project exactly like this; find the sandbox by it."""
    import re

    name = name.lower()
    if not re.match(r'^[a-z0-9]', name):
        name = '0' + name
    return re.sub(r'[^a-z0-9_-]', '-', name)


def stock_docker_settings(config, kind, environment_module):
    """A stock Docker trial reports the labels the controller recorded before Harbor started it.

    Harbor's own DockerEnvironment has no module of Malm's, so its settings come
    from the job config; `kind` is the value `configure_environment` chose for it.
    """
    if kind not in ('docker', 'local'):
        return None
    read_settings = getattr(environment_module, 'read_provider_settings', None)
    if read_settings is not None:
        return read_settings(config.environment.kwargs.get('malm_provider'))
    return {'labels': (config.environment.kwargs.get('malm_provider') or {}).get('labels', {})}


def trial_sandbox_report(kind, trial_name, provider_settings):
    """A local Docker sandbox at its start; a provider reports later, after creation."""
    session_id = f'{trial_name}__env'
    if kind in ('docker', 'local'):
        settings = provider_settings or {'labels': {}}
        return {
            'kind': 'docker',
            'id': _sanitize_compose_project(session_id),
            'labels': settings.get('labels', {}),
        }
    return None


def sandbox_report_message(scope, report, timestamp):
    """The trial identity a provider report rides on; the controller grants it here."""
    return {
        'event': 'trial_sandbox',
        'timestamp': timestamp,
        'harbor_trial_id': scope['harbor_trial_id'],
        'trial_id': scope['trial_id'],
        'attempt': scope['attempt'],
        'harbor_directory': scope['harbor_directory'],
        'sandbox': report,
    }


def install_sigterm_handler():
    """SIGTERM must stop the sandbox and record the cancel; Harbor ignores SIGINT for minutes."""
    signal.signal(signal.SIGTERM, _raise_keyboard_interrupt)


def trial_setup_failure(errors):
    """An install that failed inside the sandbox is a setup failure with its log, not a grade."""
    for error in errors:
        message = getattr(error, 'exception_message', '') or ''
        marker = 'MALM_SETUP_FAILED'
        if marker not in message:
            continue
        log = message.split(marker, 1)[1].lstrip(': ').strip()
        return {'code': 'TRIAL_SETUP_FAILED', 'log': log[-8192:] or 'No install log was returned.'}
    return None


def load_handoff():
    """The handoff module is copied next to the launcher in the job directory."""
    spec = importlib.util.spec_from_file_location('malm_task_handoff', Path(__file__).with_name('harbor-task-handoff.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def main():
    if version("harbor") != "0.22.0":
        raise RuntimeError("Evaluation requires Harbor 0.22.0")
    root = Path(sys.argv[1])
    config = JobConfig.model_validate(json.loads((root / "harbor-job.json").read_text()))
    assignment = json.loads((root / 'malm-assignment.json').read_text())
    workspace_value = assignment.get('workspace_directory') if isinstance(assignment, dict) else None
    if not isinstance(workspace_value, str):
        raise RuntimeError('Assignment workspace differs from the launcher directory')
    workspace = Path(workspace_value).resolve()
    if workspace != root.resolve().parent.parent:
        raise RuntimeError('Assignment workspace differs from the launcher directory')
    passed = list(sys.argv[2:])
    kind, module_name, module_file = configure_environment(config)
    environment_module = load_environment_module(module_name, module_file) if module_file else None
    provider = kind == 'provider'
    provider_settings = None
    if provider:
        # `read_assignment` still checks the controller's own binding; the sandbox
        # never reads it. The provider's proxy supplies the key at the model host.
        provider_settings = environment_module.read_provider_settings(
            config.environment.kwargs.get('malm_provider')
        )
        require_provider_model_rule(provider_settings)
        os.environ[SANDBOX_PROXY_KEY_ENV] = SANDBOX_PROXY_KEY
    elif kind in ('docker', 'local'):
        provider_settings = stock_docker_settings(config, kind, environment_module)
    selected, names, bindings_required = assignment_module.read_assignment(assignment)
    install_sigterm_handler()

    # Harbor 0.22.0 builds a Cartesian matrix; narrow its plan before any trial starts.
    class AssignedJob(Job):
        def _init_trial_configs(self):
            super()._init_trial_configs()
            narrowed = []
            for planned in self._trial_configs:
                key = (Path(planned.task.path).name, self.config.agents.index(planned.agent))
                if not selected[key]:
                    continue
                trial = selected[key].popleft()
                planned.trial_name = f"{trial['trial_id']}__a{trial['attempt']}"
                planned.trials_dir = workspace / 'trials' / trial['trial_id'] / 'attempts' / str(trial['attempt']) / 'evidence' / 'harbor'
                if provider:
                    # The proxy adds the real key at the model host, so the agent
                    # always holds the placeholder, with or without a binding.
                    planned.agent = provider_agent_binding(planned.agent)
                elif bindings_required:
                    binding = trial['model_credential']
                    # A plan execution never carries an API key: the agent reads its
                    # own login. A delivered login (local Docker) is uploaded into the
                    # sandbox; a Kubernetes plan reads its mounted Secret instead.
                    plan_agent = planned.agent.kwargs.get('mounted_oauth_token_path') or planned.agent.kwargs.get('mounted_auth_json_path')
                    if plan_agent:
                        planned.agent = plan_agent_for_trial(planned.agent, binding)
                    else:
                        planned.environment = assignment_module.without_plan_secret(planned.environment)
                        if planned.agent.import_path not in DIRECT_AGENTS or not planned.agent.kwargs.get('direct_credential'):
                            raise RuntimeError('Per-trial model forwarding requires a supported API-key agent')
                        planned.agent = planned.agent.model_copy(deep=True)
                        target = planned.agent.kwargs['direct_credential']['target']
                        planned.agent.kwargs['direct_credential'] = {'source': binding['credential_env'], 'target': target}
                        base = binding['base_url']
                        if planned.agent.import_path == 'malm_agents:PreinstalledOpenCode':
                            provider_name = planned.agent.model_name.split('/', 1)[0]
                            planned.agent.kwargs['opencode_config'] = {**planned.agent.kwargs.get('opencode_config', {}), 'provider': {provider_name: {'options': {'baseURL': base.rstrip('/') + '/v1'}}}}
                        else:
                            planned.agent.env.update(
                                agents.direct_agent_environment(
                                    planned.agent.import_path, target, base
                                )
                            )
                narrowed.append(planned)
            if len(narrowed) != len(names) or any(selected.values()):
                raise RuntimeError('Assigned trials differ from the prepared Harbor matrix')
            self._trial_configs = narrowed

    job = await AssignedJob.create(config)
    if passed == ['--check-plan']:
        planned = []
        for trial in job._trial_configs:
            entry = {**names[trial.trial_name], 'trials_dir': str(trial.trials_dir)}
            if bindings_required:
                entry['model_credential'] = {'credential_env': names[trial.trial_name]['model_credential']['credential_env'], 'base_url': names[trial.trial_name]['model_credential']['base_url']}
            planned.append(entry)
        print(json.dumps({'trials': planned}))
        return
    # Node provides FD 3 separately from stdout/stderr. TypeScript acknowledges
    # each event only after validating and saving the Malm trial record.
    reader, writer = await asyncio.open_connection(sock=socket.socket(fileno=3))
    handoff_module = load_handoff()
    bridge = handoff_module.HostBridge(reader, writer)
    handoff_module.install_task_handoff(bridge)

    # Harbor emits its start hook before it creates a sandbox, so a provider's
    # identity arrives here after creation and the controller grants it then.
    trial_scopes = {}

    async def report_sandbox(report, session_id):
        scope = trial_scopes.get(session_id)
        if scope is None:
            raise RuntimeError('A provider sandbox was reported before its trial started.')
        message = sandbox_report_message(
            scope,
            report,
            datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z'),
        )
        reply = await bridge.request(message)
        if reply.get('status') != 'recorded':
            raise RuntimeError(
                'The controller denied the provider sandbox; the trial is stopping.'
            )

    if provider:
        environment_module.set_sandbox_reporter(report_sandbox)

    async def record_trial(event):
        message = {
            'harbor_trial_id': str(event.trial_id),
            'timestamp': event.timestamp.isoformat().replace('+00:00', 'Z'),
        }
        if event.event == TrialEvent.START:
            selected_trial = names[event.config.trial_name]
            if provider or kind in ('docker', 'local'):
                trial_scopes[f'{event.config.trial_name}__env'] = {
                    'harbor_trial_id': str(event.trial_id),
                    'trial_id': selected_trial['trial_id'],
                    'attempt': selected_trial['attempt'],
                    'harbor_directory': str(event.config.trials_dir / event.config.trial_name),
                }
            message.update(
                event='trial_started',
                trial_id=selected_trial['trial_id'],
                attempt=selected_trial['attempt'],
                coding_agent_index=selected_trial['coding_agent_index'],
                scenario_id=Path(event.config.task.path).name,
                harbor_directory=str(event.config.trials_dir / event.trial_name),
            )
        elif event.event == TrialEvent.CANCEL:
            message['event'] = 'trial_cancelled'
        else:
            # Task exceptions affect execution; a failed debrief alone does not.
            errors = [event.result.exception_info] + [step.exception_info for step in event.result.step_results or [] if step.step_name == 'task']
            message.update(event='trial_finished', execution_failed=bool(any(errors)))
            setup_failure = trial_setup_failure(errors)
            if setup_failure is not None:
                message['setup_failure'] = setup_failure
            if event.result.agent_info and event.result.agent_info.version:
                message['observed_coding_agent_version'] = event.result.agent_info.version

        reply = await bridge.request(message)
        if event.event == TrialEvent.START:
            # A local Docker sandbox has a deterministic id, so it is reported at start.
            report = trial_sandbox_report(kind, event.config.trial_name, provider_settings)
            if report is not None:
                await report_sandbox(report, f'{event.config.trial_name}__env')
        if event.event == TrialEvent.START and kind == 'kubernetes':
            if config.environment.kwargs['malm_kubernetes'].get('controller_managed'):
                grant = reply['placement']
                # Missing authority is enforced in the individual environment setup.
                # Raising from Harbor's START hook would fail the whole job.
                if grant is None:
                    return
                if not grant or grant['intent']['pod_name'] != 'trial-' + str(event.trial_id).replace('-', ''):
                    raise RuntimeError('Trusted controller placement is required before preparation')
                environment_module.placements[str(event.trial_id)] = grant

    for event in (TrialEvent.START, TrialEvent.CANCEL, TrialEvent.END):
        job.add_hook(event, record_trial)
    try:
        result = await job.run()
        # Keep the exported aggregate beside Harbor's native evidence, not its launch files.
        (Path(config.jobs_dir) / "harbor-result.json").write_text(result.model_dump_json(indent=2) + "\n")
    finally:
        await bridge.close()


if __name__ == '__main__':
    asyncio.run(main())
