import type { Scenario } from '#/features/evaluation-detail/evaluation-data';
import type { components } from '#/lib/api-schema.gen';

type JsonValue = components['schemas']['shared_schema1'];

export interface Condition {
  key: string;
  operator: string;
  value: string;
}
export interface RequirementNode {
  id: string;
  tag: string;
  description?: string | undefined;
  subtitle?: string | undefined;
  step?: number;
  /** run: checked over the whole trial; step: one of the ordered steps; check: any time. */
  scope: 'run' | 'step' | 'check';
  conditions: Condition[];
}

type Description = Omit<RequirementNode, 'id' | 'step' | 'scope' | 'description'>;
type Requirement = NonNullable<Scenario['requirements']>[number];
interface Check {
  kind: 'equals' | 'same-as';
  path: string[];
  value?: JsonValue;
  requirement_id?: string;
  from?: 'arguments' | 'output';
  from_path?: string[];
}

const condition = (key: string, operator: string, value: JsonValue | undefined): Condition => ({
  key,
  operator,
  value: typeof value === 'string' ? value : JSON.stringify(value),
});

const check = (item: Check) =>
  item.kind === 'equals'
    ? condition(item.path.join('.'), 'equals', item.value)
    : condition(
        item.path.join('.'),
        'same as',
        `${item.requirement_id}.${item.from}.${item.from_path?.join('.')}`,
      );

const contains = (key: string, values: string[] = []) =>
  values.map((value) => condition(key, 'contains', value));

const describeCli = (requirement: Extract<Requirement, { kind: 'cli' }>): Description => {
  const [alternative] = requirement.match.any_of;
  const { expect } = requirement;
  return {
    tag: 'CLI call',
    subtitle: requirement.match.any_of.map(({ prefix }) => prefix.join(' ')).join(' or '),
    conditions: [
      ...(alternative?.flags ?? []).map((flag) => condition(flag, 'is', 'present')),
      ...Object.entries(alternative?.options ?? {}).map(([name, value]) =>
        condition(name, 'equals', value),
      ),
      ...(expect.exit_code === undefined
        ? []
        : [condition('exit_code', 'equals', expect.exit_code)]),
      ...contains('output', expect.output_contains),
      ...(expect.output ?? []).map(check),
    ],
  };
};

const describeMcp = (requirement: Extract<Requirement, { kind: 'mcp' | 'tool' }>): Description => {
  const { match, expect } = requirement;
  const server = 'server' in match ? match.server : undefined;
  const tool = Array.isArray(match.tool) ? match.tool.join(' or ') : match.tool;
  return {
    tag: requirement.kind === 'mcp' ? 'MCP tool' : 'Tool call',
    subtitle: [server, tool].filter(Boolean).join(' '),
    conditions: [
      ...(match.arguments ?? []).map((argument) =>
        check({ ...argument, path: ['arguments', ...argument.path] }),
      ),
      ...(expect.success === undefined ? [] : [condition('success', 'is', expect.success)]),
      ...contains('output', expect.output_contains),
      ...(expect.output ?? []).map(check),
    ],
  };
};

const describeFile = (requirement: Extract<Requirement, { kind: 'file' }>): Description => {
  const { expect } = requirement;
  return {
    tag: 'File',
    subtitle: requirement.path,
    conditions: [
      ...(expect.exists === undefined ? [] : [condition('exists', 'is', expect.exists)]),
      ...(expect.nonempty === undefined ? [] : [condition('nonempty', 'is', expect.nonempty)]),
      ...(expect.sha256 === undefined ? [] : [condition('sha256', 'equals', expect.sha256)]),
    ],
  };
};

const describe = (requirement: Requirement): Description => {
  if (requirement.kind === 'cli') {
    return describeCli(requirement);
  }
  if (requirement.kind === 'mcp' || requirement.kind === 'tool') {
    return describeMcp(requirement);
  }
  if (requirement.kind === 'file') {
    return describeFile(requirement);
  }
  if (requirement.kind === 'call-limit') {
    return {
      tag: 'Call limit',
      conditions: [condition('interface calls', 'at most', requirement.max_calls)],
    };
  }
  if (requirement.kind === 'sequence') {
    return {
      tag: 'Sequence',
      conditions: requirement.steps.map((id, index) => condition(`step ${index + 1}`, 'is', id)),
    };
  }
  return { tag: requirement.kind, conditions: [] };
};

/** The requirements of a scenario, with the step number a sequence requirement gives each one. */
export const requirementNodes = (scenario: Scenario): RequirementNode[] => {
  const requirements = scenario.requirements ?? [];
  const steps = requirements.flatMap((requirement) =>
    requirement.kind === 'sequence' ? requirement.steps : [],
  );
  return requirements.map((requirement) => {
    const index = steps.indexOf(requirement.id);
    const runLevel = requirement.kind === 'sequence' || requirement.kind === 'call-limit';
    let scope: RequirementNode['scope'] = 'check';
    if (runLevel) {
      scope = 'run';
    } else if (index !== -1) {
      scope = 'step';
    }
    return {
      scope,
      id: requirement.id,
      description: requirement.description,
      ...describe(requirement),
      ...(index === -1 ? {} : { step: index + 1 }),
    };
  });
};
