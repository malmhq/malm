import { modelRouteForAgent, type EvalAgent } from '@malm/eval-contracts';
import type { CredentialBlocker } from './credentials.ts';
import type { ServedModels } from '../facts/live-prices.ts';

const closestCount = 5;

/** Levenshtein distance, to put the likeliest intended names first. */
const distance = (from: string, to: string) => {
  let row = Array.from({ length: to.length + 1 }, (_, index) => index);
  for (const [i, left] of Array.from(from).entries()) {
    const next = [i + 1];
    for (const [j, right] of Array.from(to).entries()) {
      next.push(
        Math.min(
          (next[j] ?? 0) + 1,
          (row[j + 1] ?? 0) + 1,
          (row[j] ?? 0) + (left === right ? 0 : 1),
        ),
      );
    }
    row = next;
  }
  return row[to.length] ?? 0;
};

const routeOf = (agent: EvalAgent) => {
  try {
    return modelRouteForAgent(agent);
  } catch {
    return undefined; // requireSupportedAgents already reports an unsupported model
  }
};

const unknownModel = (agent: EvalAgent, name: string, served: readonly string[]) => {
  const closest = served
    .toSorted((a, b) => distance(name, a) - distance(name, b) || a.localeCompare(b))
    .slice(0, closestCount);
  return {
    code: 'EXECUTION_MODEL_UNKNOWN' as const,
    message: `Host ${agent.host} does not serve "${name}" for the ${agent.harness} agent. Closest names it serves: ${closest.join(', ')}. A listed name does not prove that your key or plan login offers it.`,
    hint: 'Change the agent model in eval.json to lab/name, then run malm eval setup.',
    fix: { command: 'malm ai-providers models', actor: 'agent' as const },
  } satisfies CredentialBlocker;
};

/** Refuses a model its host does not list, and names the ones no list covers. */
export const checkModelNames = (agents: readonly EvalAgent[], served: ServedModels) => {
  const blockers = new Map<string, CredentialBlocker>();
  const notChecked = new Set<string>();
  for (const agent of agents) {
    const route = routeOf(agent);
    if (!route) {
      continue;
    }
    const key = `${route.provider}/${route.model}`;
    const names = served.get(route.provider);
    if (!names) {
      notChecked.add(key);
    } else if (!names.includes(route.model)) {
      blockers.set(key, unknownModel(agent, route.model, names));
    }
  }
  return { blockers: [...blockers.values()], notChecked: [...notChecked] };
};
