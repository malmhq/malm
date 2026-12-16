/**
 * The shared sandbox suite: which sandboxes it can drive, what it checks and how
 * a check result reads. Everything here is pure, so the plan mode and the unit
 * tests exercise the same selection and result logic the real suite uses.
 *
 * Issue #144 step 3. The suite takes any provider in the sandbox profile table
 * and reads each expected answer from that profile's facts, never from its name.
 */
import { parseArgs } from 'node:util';

import {
  isSandboxProvider,
  sandboxProfile,
  sandboxProfiles,
  sandboxProviderList,
  type SandboxProfile,
} from '@malm/contracts';

/** The one model key the suite reads from the repo `.env`; it never reaches a trial. */
export const modelKeyEnv = 'ANTHROPIC_API_KEY_DUC';
/** The server-wide provider reads this variable, so the suite maps the key into it once. */
export const modelProviderKeyEnv = 'ANTHROPIC_API_KEY';
/** The variable the plan login travels in to `malm ai-providers add claude-plan --from-env`. */
export const planLoginEnv = 'CLAUDE_PLAN_TOKEN';
/** What the model-key row and the closing summary say when a plan login pays for the models. */
export const planLoginKeyNote = 'not checked: plan login';
/** MALM_SUITE_PORT lets a second suite run beside another server on 3100. */
export const suitePort = process.env['MALM_SUITE_PORT'] ?? '3100';
export const localOrigin = `http://127.0.0.1:${suitePort}`;
export const defaultTimeoutSeconds = 1800;
/** The CLI's own per-watch maximum. */
export const maxTimeoutSeconds = 2_147_483;
/** Harbor and Malm label every trial container with the run it belongs to. */
export const trialContainerLabel = 'com.malm.evaluation-run';
/**
 * The label Malm records before a provider sandbox exists, so the provider can
 * find it again. One execution is one provider run.
 */
export const providerExecutionLabel = 'malm.io/execution';

/** The only names the suite may read from the repo `.env` or the environment: the model key and every profile's variables. */
export const suiteKeyNames: readonly string[] = [
  ...new Set([
    modelKeyEnv,
    ...Object.values(sandboxProfiles).flatMap((profile) =>
      profile.credentials.map((credential) => credential.name),
    ),
  ]),
];

/**
 * Where the model key is expected while a trial runs. `absent` is the provider
 * case: the sandbox sees a placeholder the proxy fills in. `present` is for a
 * sandbox that cannot hide it; the suite then proves delivery instead.
 */
export type ModelKeyExpectation = 'absent' | 'present';

export type Sandbox = SandboxProfile;

export const modelKeyExpectation = (sandbox: Sandbox): ModelKeyExpectation =>
  sandbox.keepsKeyOut ? 'absent' : 'present';

export const modelKeyReason = (sandbox: Sandbox): string =>
  sandbox.keepsKeyOut
    ? 'The provider proxy adds the key to model calls, so the sandbox holds nothing.'
    : 'The provider cannot keep the key out, so Malm delivers it into the sandbox and the check proves delivery.';

type SandboxSelection =
  | { readonly ok: true; readonly sandbox: Sandbox }
  | { readonly ok: false; readonly message: string };

export const selectSandbox = (name: string): SandboxSelection =>
  isSandboxProvider(name)
    ? { ok: true, sandbox: sandboxProfile(name) }
    : {
        ok: false,
        message: `Unknown sandbox "${name}". Supported: ${sandboxProviderList()}.`,
      };

/** The keys a run of this sandbox needs: the model key and every variable its profile names. */
export const requiredKeyNames = (sandbox: Sandbox, planLogin = false): readonly string[] => [
  ...(planLogin ? [] : [modelKeyEnv]),
  ...sandbox.credentials.map((credential) => credential.name),
];

/** The sandbox secret name the suite stores a provider's variables under; never a value. */
export const providerSecretName = (sandbox: Sandbox): string | null =>
  sandbox.credentials.length === 0 ? null : sandbox.name;

export type SuiteOptions = {
  readonly sandbox: string;
  readonly plan: boolean;
  readonly timeoutSeconds: number;
  readonly output: string | null;
  /** A 0600 file holding a Claude plan token, used instead of the API key. */
  readonly planLoginFile: string | null;
  readonly help: boolean;
};

type ParsedArguments =
  | { readonly ok: true; readonly options: SuiteOptions }
  | { readonly ok: false; readonly message: string };

export const usageText = `Usage: pnpm suite:sandbox --sandbox <name> [--plan] [--timeout <seconds>] [--output <directory>] [--plan-login-file <path>]

Runs the shared sandbox checks with one command. Supported: ${sandboxProviderList()}.

  --plan      Print the sandbox, keys and checks without starting a server
  --timeout   Bound each execution watch in seconds (default ${String(defaultTimeoutSeconds)})
  --output    Put evidence and logs in a new directory under this path
  --plan-login-file  Pay with the Claude plan token in this 0600 file instead of ${modelKeyEnv};
                     the model-key check then reports "${planLoginKeyNote}"
  --help      Print this message`;

type ParsedValues = {
  readonly sandbox?: string;
  readonly plan?: boolean;
  readonly timeout?: string;
  readonly output?: string;
  readonly 'plan-login-file'?: string;
  readonly help?: boolean;
};

const describeError = (error: unknown) =>
  error instanceof Error ? error.message : 'Invalid arguments.';

const helpOptions = (values: ParsedValues): SuiteOptions => ({
  sandbox: values.sandbox ?? '',
  plan: false,
  timeoutSeconds: defaultTimeoutSeconds,
  output: null,
  planLoginFile: null,
  help: true,
});

const parseTimeout = (value: string | undefined): number | null => {
  const timeoutSeconds = value === undefined ? defaultTimeoutSeconds : Number(value);
  return Number.isInteger(timeoutSeconds) &&
    timeoutSeconds >= 60 &&
    timeoutSeconds <= maxTimeoutSeconds
    ? timeoutSeconds
    : null;
};

const validateArguments = (values: ParsedValues): ParsedArguments => {
  if (values.help === true) {
    return { ok: true, options: helpOptions(values) };
  }
  const sandbox = values.sandbox?.trim() ?? '';
  if (sandbox === '') {
    return { ok: false, message: `--sandbox is required.\n\n${usageText}` };
  }
  const timeoutSeconds = parseTimeout(values.timeout);
  if (timeoutSeconds === null) {
    return {
      ok: false,
      message: `--timeout must be a whole number of seconds from 60 to ${String(maxTimeoutSeconds)}.\n\n${usageText}`,
    };
  }
  return {
    ok: true,
    options: {
      sandbox,
      plan: values.plan === true,
      timeoutSeconds,
      output: values.output ?? null,
      planLoginFile: values['plan-login-file'] ?? null,
      help: false,
    },
  };
};

export const parseSuiteArguments = (argv: readonly string[]): ParsedArguments => {
  try {
    const { values } = parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        sandbox: { type: 'string' },
        plan: { type: 'boolean' },
        timeout: { type: 'string' },
        output: { type: 'string' },
        'plan-login-file': { type: 'string' },
        help: { type: 'boolean' },
      },
    });
    return validateArguments(values);
  } catch (error) {
    return { ok: false, message: `${describeError(error)}\n\n${usageText}` };
  }
};

export type SuiteCheckId =
  | 'passing'
  | 'analysis'
  | 'review'
  | 'failing'
  | 'mcp'
  | 'cancel'
  | 'rerun'
  | 'model-key'
  | 'evidence'
  | 'leftovers';

export type SuiteCheck = {
  readonly id: SuiteCheckId;
  readonly label: string;
  readonly evalName: string | null;
  readonly expected: string;
};

export const suiteChecks = (sandbox: Sandbox): readonly SuiteCheck[] => [
  {
    id: 'passing',
    label: 'passing trial',
    evalName: 'claude-cli-npm',
    expected: 'checks pass (exit 0)',
  },
  {
    id: 'analysis',
    label: 'analysis',
    evalName: 'claude-cli-npm',
    expected: 'analysis completed',
  },
  {
    id: 'review',
    label: 'review',
    evalName: 'claude-cli-npm',
    expected: 'the one expectation is reviewed and passed',
  },
  {
    id: 'failing',
    label: 'failing trial',
    evalName: 'claude-fail-call-limit',
    expected: 'checks fail (exit 2)',
  },
  {
    id: 'mcp',
    label: 'MCP trial',
    evalName: 'claude-mcp-stdio-npm',
    expected: 'checks pass (exit 0)',
  },
  {
    id: 'cancel',
    label: 'cancel mid-trial',
    evalName: 'claude-cli-npm',
    expected: 'cancelled while running',
  },
  {
    id: 'rerun',
    label: 'controller stopped mid-trial',
    evalName: 'claude-cli-npm',
    expected: 'the interrupted attempt is discarded and the trial reruns once',
  },
  {
    id: 'model-key',
    label: 'model key',
    evalName: null,
    expected: `${modelKeyExpectation(sandbox)} in the sandbox`,
  },
  {
    id: 'evidence',
    label: 'evidence complete',
    evalName: 'claude-cli-npm',
    expected: 'every recorded file present',
  },
  {
    id: 'leftovers',
    label: 'nothing left running',
    evalName: null,
    expected: sandbox.canFindAndDelete
      ? 'no trial, reviewer or child sandboxes'
      : 'unverified: Malm cannot search this provider, so the status reports "released, unverified"',
  },
];

/** `skipped` is neither pass nor fail: the check could not be made. */
export type Verdict = 'ok' | 'bad' | 'skipped';

export const verdictLabel = (verdict: Verdict): string =>
  verdict === 'ok' ? 'ok' : verdict === 'bad' ? 'FAIL' : 'not checked';

/** What one check observed; `null` means the suite could not observe it. */
export type Observation = {
  readonly resultsExit: number | null;
  readonly status: string | null;
  readonly modelKeyFound: boolean | null;
  /** A plan login pays for the models, so there is no API key to look for. */
  readonly planLogin: boolean;
  readonly evidenceProblems: readonly string[] | null;
  readonly leftoverSandboxes: number | null;
  /** What the leftovers check could not look at (for example volumes), or null. */
  readonly leftoversNotChecked: string | null;
  /** Distinct attempts that ever had a sandbox, counted across the controller stop. */
  readonly attemptsSeen: number | null;
  readonly analysisState: string | null;
  /** Grade of each review in the passing trial's downloaded grade files. */
  readonly reviewGrades: readonly string[] | null;
  /** The `resource_release` the passing trial's status output ended with. */
  readonly resourceRelease: string | null;
};

export const emptyObservation = (): Observation => ({
  resultsExit: null,
  status: null,
  modelKeyFound: null,
  planLogin: false,
  evidenceProblems: null,
  leftoverSandboxes: null,
  leftoversNotChecked: null,
  attemptsSeen: null,
  analysisState: null,
  reviewGrades: null,
  resourceRelease: null,
});

const resultsVerdict = (observed: Observation, expectedExit: number): Verdict =>
  observed.resultsExit === expectedExit ? 'ok' : 'bad';
const statusVerdict = (observed: Observation): Verdict =>
  observed.status === 'cancelled' ? 'ok' : 'bad';
const keyVerdict = (observed: Observation, sandbox: Sandbox): Verdict => {
  if (observed.planLogin) {
    return 'skipped';
  }
  if (observed.modelKeyFound === null) {
    return 'bad';
  }
  return observed.modelKeyFound === (modelKeyExpectation(sandbox) === 'present') ? 'ok' : 'bad';
};
/** Two attempts: the one the stop interrupted, and the single rerun that finished. */
const rerunVerdict = (observed: Observation): Verdict =>
  observed.status === 'completed' && observed.attemptsSeen === 2 ? 'ok' : 'bad';
const evidenceVerdict = (observed: Observation): Verdict =>
  (observed.evidenceProblems?.length ?? 1) === 0 ? 'ok' : 'bad';
const reviewVerdict = (observed: Observation): Verdict =>
  observed.reviewGrades?.length === 1 && observed.reviewGrades[0] === 'passed' ? 'ok' : 'bad';
const analysisVerdict = (observed: Observation): Verdict =>
  observed.analysisState === 'completed' ? 'ok' : 'bad';
/** A provider Malm cannot search is never reported clean: the status must say "released, unverified". */
const leftoverVerdict = (observed: Observation, sandbox: Sandbox): Verdict => {
  const clean = sandbox.canFindAndDelete
    ? observed.leftoverSandboxes === 0
    : observed.resourceRelease === 'released_unverified';
  if (!clean) {
    return 'bad';
  }
  return observed.leftoversNotChecked === null ? 'ok' : 'skipped';
};

const verdicts: Record<SuiteCheckId, (observed: Observation, sandbox: Sandbox) => Verdict> = {
  passing: (observed) => resultsVerdict(observed, 0),
  analysis: (observed) => analysisVerdict(observed),
  review: (observed) => reviewVerdict(observed),
  failing: (observed) => resultsVerdict(observed, 2),
  mcp: (observed) => resultsVerdict(observed, 0),
  cancel: (observed) => statusVerdict(observed),
  rerun: (observed) => rerunVerdict(observed),
  'model-key': (observed, sandbox) => keyVerdict(observed, sandbox),
  evidence: (observed) => evidenceVerdict(observed),
  leftovers: (observed, sandbox) => leftoverVerdict(observed, sandbox),
};

export const verdictFor = (check: SuiteCheck, observed: Observation, sandbox: Sandbox): Verdict =>
  verdicts[check.id](observed, sandbox);

export const describeResultsExit = (exit: number | null, failure: string | null = null): string => {
  if (exit === null) {
    return 'not run';
  }
  if (exit === 0) {
    return 'checks passed (exit 0)';
  }
  if (exit === 2) {
    return 'checks failed (exit 2)';
  }
  if (exit === 3) {
    return 'incomplete (exit 3)';
  }
  return failure ?? `exit ${String(exit)}`;
};

export const describeStatus = (status: string | null): string => status ?? 'not observed';

export const describeKey = (
  found: boolean | null,
  planLogin = false,
  problem: string | null = null,
): string => {
  if (planLogin) {
    return problem === null ? planLoginKeyNote : `${planLoginKeyNote}; probe problem: ${problem}`;
  }
  if (found === null) {
    return problem ?? 'not observed';
  }
  return found ? 'present in the sandbox' : 'absent from the sandbox';
};

export const describeEvidence = (problems: readonly string[] | null): string => {
  if (problems === null) {
    return 'not checked';
  }
  return problems.length === 0 ? 'every file present' : problems.join('; ');
};

export const describeRelease = (release: string | null): string =>
  release === 'released_unverified'
    ? 'released, unverified (the provider cannot be searched)'
    : `${release ?? 'not observed'}, expected released_unverified`;

export const describeLeftovers = (
  count: number | null,
  notChecked: string | null = null,
): string => {
  if (count === null) {
    return 'not checked';
  }
  const found = count === 0 ? 'none left running' : `${String(count)} left running`;
  return notChecked === null ? found : `${found}; ${notChecked}`;
};

export const describeAttempts = (status: string | null, attempts: number | null): string =>
  attempts === null
    ? 'not observed'
    : `${describeStatus(status)} after ${String(attempts)} attempt(s)`;

type KeyPresence = { readonly name: string; readonly present: boolean };

/** The plan text, built from names and presence only so no key value can be printed. */
export const planLines = (
  sandbox: Sandbox,
  checks: readonly SuiteCheck[],
  keys: readonly KeyPresence[],
): readonly string[] => [
  'Shared sandbox suite (issue #144 step 3)',
  `Sandbox        ${sandbox.name}`,
  `Model key      ${modelKeyExpectation(sandbox)} in the sandbox: ${modelKeyReason(sandbox)}`,
  `Keys           ${keys.map((key) => `${key.name} (${key.present ? 'found' : 'missing'})`).join(', ')}`,
  'Checks',
  ...checks.map(
    (check) => `  ${check.label.padEnd(22)} ${(check.evalName ?? '').padEnd(24)} ${check.expected}`,
  ),
  'No network calls, no server and no model spend in plan mode.',
];

/** `unknown` ends a watch in the CLI too: stop waiting rather than poll out the timeout. */
export const isTerminalStatus = (status: string): boolean =>
  status === 'completed' || status === 'failed' || status === 'cancelled' || status === 'unknown';

export const sleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
