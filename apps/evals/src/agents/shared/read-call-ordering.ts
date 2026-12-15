import type { CallObservations, TaskTrajectory } from './call-observation-helpers.ts';
import type { CallOrdering } from '../../evidence/observations.schema.ts';

const addIndex = (positions: Map<string, number[]>, id: string, index: number): void => {
  positions.set(id, [...(positions.get(id) ?? []), index]);
};

const indexTrajectory = (source: TaskTrajectory) => {
  const starts = new Map<string, number[]>();
  const ends = new Map<string, number[]>();
  source.data.steps.forEach((step, index) => {
    for (const call of step.tool_calls ?? []) {
      addIndex(starts, call.tool_call_id, index);
    }
    for (const result of step.observation?.results ?? []) {
      if (result.source_call_id) {
        addIndex(ends, result.source_call_id, index);
      }
    }
  });
  return { starts, ends };
};

const onlyIndex = (indexes: number[] | undefined): number | undefined =>
  indexes?.length === 1 ? indexes[0] : undefined;

export const trajectoryOrdering = (source: TaskTrajectory) => {
  const { starts, ends } = indexTrajectory(source);
  const position = (id: string): CallOrdering | undefined => {
    const start = onlyIndex(starts.get(id));
    if (start === undefined) {
      return undefined;
    }
    const end = onlyIndex(ends.get(id));
    const completed = end !== undefined && end >= start ? end : null;
    const references = [
      start,
      ...(completed !== null && completed !== start ? [completed] : []),
    ].map((index) => ({ path: source.path, pointer: `/steps/${String(index)}` }));
    return {
      scope: source.path,
      basis: 'trace',
      started: start * 2,
      completed: completed === null ? null : completed * 2 + 1,
      evidence: references,
    };
  };
  return position;
};

const linkCliOrdering = (observations: CallObservations): void => {
  for (const call of observations.cli) {
    const shell = observations.shell.find((entry) => entry.id === call.shell_call_id);
    if (shell?.ordering && call.execution.status === 'known') {
      call.ordering = shell.ordering;
    }
  }
};

export const readCallOrdering = (observations: CallObservations, source: TaskTrajectory): void => {
  const position = trajectoryOrdering(source);
  for (const call of [
    ...observations.shell,
    ...observations.mcp,
    ...(observations.native_tools ?? []),
  ]) {
    const ordering = position(call.id);
    if (ordering) {
      call.ordering = [...(call.ordering ?? []), ordering];
    }
  }
  linkCliOrdering(observations);
};
