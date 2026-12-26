/**
 * The canary evals the shared suite drives: one passing, one failing and one MCP
 * trial, all on Claude Code because the suite holds only the Anthropic model key.
 * The suite copies each `eval.json` into its run directory so setup never writes
 * a lock file into the checkout.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { isJsonObject, parseJson } from '@malm/contracts';
import { evaluationSetupConfigSchema } from '@malm/eval-contracts';
import type { z } from 'zod';

type SuiteEvalConfig = z.infer<typeof evaluationSetupConfigSchema>;

export type SuiteEvalPick = {
  readonly check: 'passing' | 'failing' | 'mcp';
  readonly name: string;
  readonly agentKind: 'claude';
  readonly interfaceKind: 'cli' | 'mcp-stdio';
};

export const suiteEvals: readonly SuiteEvalPick[] = [
  {
    check: 'passing',
    name: 'claude-cli-npm',
    agentKind: 'claude',
    interfaceKind: 'cli',
  },
  {
    check: 'failing',
    name: 'claude-fail-call-limit',
    agentKind: 'claude',
    interfaceKind: 'cli',
  },
  {
    check: 'mcp',
    name: 'claude-mcp-stdio-npm',
    agentKind: 'claude',
    interfaceKind: 'mcp-stdio',
  },
];

/** The one reviewable expectation the passing trial must meet, so the reviewer runs in every sandbox. */
export const passingExpectation = {
  id: 'reports-version',
  text: 'The answer reports the version 1.2.3.',
} as const;

export type LoadedEval = {
  readonly pick: SuiteEvalPick;
  readonly text: string;
  readonly config: SuiteEvalConfig;
};

const describeEvalMismatch = (pick: SuiteEvalPick, problem: string) =>
  `${pick.name}: ${problem}. The shared suite starts from the canary evals; update tests/acceptance/sandbox-suite/evals.ts with the canary change.`;

const hasOneAgent = (pick: SuiteEvalPick, config: SuiteEvalConfig) =>
  config.agents.trials.length === 1 && config.agents.trials[0]?.harness === pick.agentKind;
const hasOneTrial = (config: SuiteEvalConfig) =>
  config.settings.concurrency === 1 && config.settings.repetitions === 1;

const evalProblem = (pick: SuiteEvalPick, config: SuiteEvalConfig): string | null => {
  if (!hasOneAgent(pick, config)) {
    return `expected one ${pick.agentKind} agent`;
  }
  if (config.interface.kind !== pick.interfaceKind) {
    return `expected interface kind ${pick.interfaceKind}`;
  }
  if (!hasOneTrial(config)) {
    return 'expected one trial with concurrency 1';
  }
  if (config.source?.kind === 'local') {
    return 'local sources need their sibling files, which the suite does not copy';
  }
  return null;
};

export const checkSuiteEval = (pick: SuiteEvalPick, config: SuiteEvalConfig): void => {
  const problem = evalProblem(pick, config);
  if (problem !== null) {
    throw new Error(describeEvalMismatch(pick, problem));
  }
};

/** The canary's own text, except that the passing eval gains its one expectation. */
const withExpectation = (pick: SuiteEvalPick, text: string): string => {
  if (pick.check !== 'passing') {
    return text;
  }
  const raw = parseJson(text);
  if (!isJsonObject(raw) || !Array.isArray(raw['scenarios']) || raw['scenarios'].length !== 1) {
    throw new Error(`${pick.name}: expected one scenario.`);
  }
  const [scenario] = raw['scenarios'];
  if (!isJsonObject(scenario)) {
    throw new Error(`${pick.name}: expected one scenario.`);
  }
  return JSON.stringify(
    { ...raw, scenarios: [{ ...scenario, expectations: [passingExpectation] }] },
    null,
    2,
  );
};

/** Pay each agent with the saved Claude plan login and drop the API-key env entry it no longer needs. */
const withPlanLogin = (pick: SuiteEvalPick, text: string): string => {
  const raw = parseJson(text);
  if (
    !isJsonObject(raw) ||
    !isJsonObject(raw['agents']) ||
    !Array.isArray(raw['agents']['trials'])
  ) {
    throw new Error(`${pick.name}: expected trial agents.`);
  }
  const env = raw['env'];
  const rest = {
    ...raw,
    ...(isJsonObject(env)
      ? {
          env: Object.fromEntries(
            Object.entries(env).filter(([name]) => name !== 'ANTHROPIC_API_KEY'),
          ),
        }
      : {}),
  };
  const trials = raw['agents']['trials'].map((trial) =>
    isJsonObject(trial) ? { ...trial, auth: { kind: 'claude-plan' } } : trial,
  );
  return JSON.stringify({ ...rest, agents: { ...raw['agents'], trials } }, null, 2);
};

const loadSuiteEval = async (
  canaryDirectory: string,
  pick: SuiteEvalPick,
  planLogin: boolean,
): Promise<LoadedEval> => {
  const source = join(canaryDirectory, pick.name, 'eval.json');
  const withKey = withExpectation(pick, await readFile(source, 'utf8'));
  const text = planLogin ? withPlanLogin(pick, withKey) : withKey;
  const config = evaluationSetupConfigSchema.parse(parseJson(text));
  checkSuiteEval(pick, config);
  return { pick, text, config };
};

export const loadSuiteEvals = async (
  canaryDirectory: string,
  planLogin = false,
): Promise<readonly LoadedEval[]> => {
  const loaded: LoadedEval[] = [];
  for (const pick of suiteEvals) {
    loaded.push(await loadSuiteEval(canaryDirectory, pick, planLogin));
  }
  return loaded;
};
