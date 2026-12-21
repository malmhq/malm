/** The agents of a list row: each kind and model once, however many trials use it. */
export const listedAgents = (trials: { kind: string; model: string }[]) => [
  ...new Map(
    trials.map(({ kind, model }) => [JSON.stringify([kind, model]), { kind, model }]),
  ).values(),
];
