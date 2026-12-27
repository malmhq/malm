import type { PreparedEvalCandidate } from '@malm/eval-contracts';
import type { TaskTrajectory } from './call-observation-helpers.ts';
import { skillArgumentsSchema } from './call-observation-helpers.schema.ts';

type Plugin = Extract<PreparedEvalCandidate, { kind: 'plugin' }>;
type ToolCall = NonNullable<TaskTrajectory['data']['steps'][number]['tool_calls']>[number];

const escaped = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** The harness's own Skill tool: Claude names a plugin Skill `plugin:skill`, OpenCode `skill`. */
const invokes = ({ function_name: tool, arguments: args }: ToolCall, plugin: Plugin): boolean => {
  const parsed = skillArgumentsSchema.safeParse(args);
  const name = { Skill: parsed.data?.skill, skill: parsed.data?.name }[tool];
  return plugin.inspection.skills.some(
    (skill) => name === skill || name === `${plugin.identity.name}:${skill}`,
  );
};

/**
 * Reading a Skill's SKILL.md inside the installed plugin loads it; Codex loads Skills only this way.
 * shortcut: the call must name the plugin's folder and `<skill>/SKILL.md`, so a glob or a path kept
 * in a variable is missed; match more forms if a harness starts reading Skills that way.
 */
const reads = (call: ToolCall, plugin: Plugin): boolean => {
  const text = JSON.stringify(call.arguments);
  const installed = [plugin.root, `plugins/cache/malm-evaluation/${plugin.identity.name}/`];
  return (
    installed.some((folder) => text.includes(folder)) &&
    plugin.inspection.skills.some((skill) =>
      new RegExp(`(?<![\\w.-])${escaped(skill)}/SKILL\\.md`, 'u').test(text),
    )
  );
};

/** Task calls that loaded or invoked a Skill of the plugin under test. */
export const readSkillUses = (source: TaskTrajectory, plugin: Plugin) => {
  const uses = source.data.steps.flatMap((step) =>
    (step.tool_calls ?? [])
      .filter((call) => invokes(call, plugin) || reads(call, plugin))
      .map((call) => ({ id: call.tool_call_id, evidence: [step.reference] })),
  );
  return [...new Map(uses.map((use) => [use.id, use])).values()];
};
